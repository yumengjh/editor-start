//! The core's routes, for an axum application to mount where it likes:
//!
//! - `GET  /docs/{docId}/info`
//! - `GET  /docs/{docId}/changes?since=…|page=…&limit=…`
//! - `POST /docs/{docId}/push`
//!
//! and with [files](crate::blobs), names as `{"names": […]}`:
//!
//! - `POST /blobs/check`, `/blobs/stored`, `/blobs/links`
//! - `PUT  /blobs/{name}`, `GET /blobs/{name}`

use std::future::{poll_fn, Future};
use std::io::{self, Read};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};

use axum::body::{Body, Bytes, HttpBody};
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use futures_core::Stream;
use serde::{Deserialize, Serialize};
use tokio::task::{spawn_blocking, JoinHandle};

use crate::core::{PullOptions, ServerCore};
use crate::error::{Error, ErrorCode, Result};
use crate::storage::DocStore;
use crate::types::{Action, Host};

/// 1000 names, with room for how they are written.
const MAX_NAMES_BYTES: usize = 256 << 10;
/// How much of a file is in memory at a time, per request.
const PART: usize = 64 << 10;

/// What the core does not know about a request.
pub trait HttpHost: Host {
    /// Who asks. An [`ErrorCode::Unauthenticated`] error if nobody known does.
    fn context(&self, headers: &HeaderMap) -> Result<Self::Ctx>;

    /// The id a document is stored under; by default the one in the address.
    /// With several users, each needs their own.
    fn document(&self, _ctx: &Self::Ctx, doc_id: String) -> String {
        doc_id
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        #[derive(Serialize)]
        struct Body<'a> {
            error: Detail<'a>,
        }
        #[derive(Serialize)]
        struct Detail<'a> {
            code: &'a str,
            message: &'a str,
        }
        let message = if self.code == ErrorCode::Internal {
            eprintln!("yueditor-server: {}", self.message);
            "Internal error"
        } else {
            &self.message
        };
        let body = Body { error: Detail { code: self.code.as_str(), message } };
        let status = StatusCode::from_u16(self.code.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, json(serde_json::to_string(&body).unwrap_or_default())).into_response()
    }
}

fn json(body: String) -> Response {
    let headers = [(header::CONTENT_TYPE, "application/json; charset=utf-8"), (header::CACHE_CONTROL, "no-store")];
    (headers, body).into_response()
}

pub fn router<S: DocStore, H: HttpHost>(core: Arc<ServerCore<S, H>>) -> Router {
    Router::new().fallback(handle::<S, H>).with_state(core)
}

async fn handle<S: DocStore, H: HttpHost>(
    State(core): State<Arc<ServerCore<S, H>>>,
    request: Request,
) -> Response {
    let path: Vec<&str> = request.uri().path().split('/').filter(|part| !part.is_empty()).collect();
    let answer = if let ["blobs", route] = path[..] {
        let route = route.to_string();
        blobs(core, &route, request).await
    } else {
        answer(core, request).await.map(json)
    };
    answer.unwrap_or_else(IntoResponse::into_response)
}

fn no_route(code: ErrorCode) -> Error {
    Error::new(code, "No such route")
}

async fn answer<S: DocStore, H: HttpHost>(core: Arc<ServerCore<S, H>>, request: Request) -> Result<String> {
    let path: Vec<&str> = request.uri().path().split('/').filter(|part| !part.is_empty()).collect();
    let ["docs", doc_id, route, rest @ ..] = path.as_slice() else { return Err(no_route(ErrorCode::NotFound)) };
    let doc_id = decode(doc_id).ok_or_else(|| Error::bad_request("Bad document id"))?;
    let ctx = core.host().context(request.headers())?;
    let doc_id = core.host().document(&ctx, doc_id);
    let method = request.method().clone();
    match (method, *route, rest) {
        (_, "versions", _) => {
            if !core.host().authorize(&ctx, &doc_id, Action::Read) {
                return Err(Error::new(ErrorCode::Forbidden, "Not allowed to read this document"));
            }
            Err(Error::new(ErrorCode::Unsupported, "Versions are not enabled on this server"))
        }
        (Method::GET, "info", []) => {
            blocking(move || serde_json::to_string(&core.info(&ctx, &doc_id)?).map_err(Error::internal)).await
        }
        (Method::GET, "changes", []) => {
            let options = pull_options(request.uri().query().unwrap_or_default())?;
            blocking(move || core.pull(&ctx, &doc_id, &options)).await
        }
        (Method::POST, "push", []) => {
            let max = core.host().policy(&doc_id).limits.max_push_bytes;
            let body = read_json(request, "push", max).await?;
            blocking(move || core.push(&ctx, &doc_id, &body)).await
        }
        (_, "info" | "changes" | "push", []) => Err(no_route(ErrorCode::BadRequest)),
        _ => Err(no_route(ErrorCode::NotFound)),
    }
}

/// The storage waits for the disk, which other requests should not.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    spawn_blocking(work).await.map_err(Error::internal)?
}

async fn blobs<S: DocStore, H: HttpHost>(
    core: Arc<ServerCore<S, H>>,
    route: &str,
    request: Request,
) -> Result<Response> {
    let ctx = core.host().context(request.headers())?;
    match (request.method().clone(), route) {
        (Method::POST, "check" | "stored" | "links") => {
            let route = route.to_string();
            let body = read_json(request, "names", MAX_NAMES_BYTES).await?;
            let work = move || match route.as_str() {
                "check" => core.check_blobs(&ctx, &body),
                "stored" => core.confirm_blobs(&ctx, &body),
                _ => core.link_blobs(&ctx, &body),
            };
            blocking(work).await.map(json)
        }
        (Method::PUT, name) => {
            let (start, name) = (core.clone(), name.to_string());
            let mut upload = blocking(move || start.start_blob(&ctx, &name)).await;
            let mut body: Body = request.into_body();
            while let Some(part) = next_part(&mut body).await? {
                // After a failure the rest is dropped, as in `read_json`.
                if let Ok(mut open) = upload {
                    upload = blocking(move || open.write(&part).map(|()| open)).await;
                }
            }
            let upload = upload?;
            blocking(move || core.finish_blob(upload)).await?;
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        (Method::GET, name) => {
            let name = name.to_string();
            let (file, size) = blocking(move || core.open_blob(&ctx, &name)).await?;
            let headers = [
                (header::CONTENT_TYPE, "application/octet-stream".to_string()),
                (header::CONTENT_LENGTH, size.to_string()),
                (header::CACHE_CONTROL, "no-store".to_string()),
            ];
            Ok((headers, file_body(file)).into_response())
        }
        _ => Err(no_route(ErrorCode::BadRequest)),
    }
}

type Reading = JoinHandle<io::Result<(Box<dyn Read + Send>, Vec<u8>)>>;

/// Sends a file without reading all of it into memory.
pub fn file_body(file: Box<dyn Read + Send>) -> Body {
    Body::from_stream(FileBody(read_part(file)))
}

/// A file read a little at a time, the next part while the last one is sent.
struct FileBody(Reading);

fn read_part(mut file: Box<dyn Read + Send>) -> Reading {
    spawn_blocking(move || {
        let mut part = Vec::with_capacity(PART);
        file.by_ref().take(PART as u64).read_to_end(&mut part)?;
        Ok((file, part))
    })
}

impl Stream for FileBody {
    type Item = io::Result<Bytes>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let (file, part) = ready!(Pin::new(&mut self.0).poll(cx)).map_err(io::Error::other)??;
        if part.is_empty() {
            return Poll::Ready(None);
        }
        self.0 = read_part(file);
        Poll::Ready(Some(Ok(part.into())))
    }
}

fn pull_options(query: &str) -> Result<PullOptions> {
    #[derive(Deserialize)]
    struct Query {
        #[serde(default)]
        since: String,
        page: Option<String>,
        limit: Option<String>,
    }
    let uri = format!("/?{query}").parse().map_err(|_| Error::bad_request("Bad query"))?;
    let axum::extract::Query(query) =
        axum::extract::Query::<Query>::try_from_uri(&uri).map_err(|_| Error::bad_request("Bad query"))?;
    let limit = query.limit.and_then(|limit| limit.parse::<f64>().ok()).filter(|limit| *limit != 0.0);
    Ok(PullOptions {
        since: query.since,
        page: query.page.filter(|page| !page.is_empty()),
        // Out of range is brought into it: below 1 becomes 0, then 1.
        limit: limit.filter(|limit| !limit.is_nan()).map(|limit| limit as usize),
    })
}

/// What arrives of a body next, without keeping all of it in memory. `None`:
/// that was all. For hosts that take in files of their own.
pub async fn next_part(body: &mut Body) -> Result<Option<Bytes>> {
    while let Some(frame) = poll_fn(|cx| Pin::new(&mut *body).poll_frame(cx)).await {
        // Else the connection broke, and nobody reads this.
        let frame = frame.map_err(|_| Error::bad_request("Missing body"))?;
        if let Ok(part) = frame.into_data() {
            return Ok(Some(part));
        }
    }
    Ok(None)
}

async fn read_json(request: Request, what: &str, max: usize) -> Result<String> {
    let headers = request.headers();
    let is_json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("application/json"));
    if !is_json {
        return Err(Error::new(ErrorCode::Unsupported, format!("Send the {what} as application/json")));
    }
    let declared =
        headers.get(header::CONTENT_LENGTH).and_then(|value| value.to_str().ok()?.parse::<usize>().ok());
    // As large as it says at once: collecting the parts first, or growing by
    // doubling, would take the memory twice.
    let mut bytes = Vec::with_capacity(declared.filter(|size| *size <= max).unwrap_or(0));
    let mut size = 0;
    let mut body: Body = request.into_body();
    while let Some(part) = next_part(&mut body).await? {
        size += part.len();
        if size <= max {
            bytes.extend_from_slice(&part);
        } else {
            // The rest is read and dropped: a client that is still sending when
            // the connection ends sees no answer, and tries for ever.
            bytes = Vec::new();
        }
    }
    if size > max {
        return Err(Error::new(ErrorCode::TooLarge, format!("The body is over {max} bytes")));
    }
    String::from_utf8(bytes).map_err(|_| Error::bad_request("The body is not valid JSON"))
}

/// `decodeURIComponent`.
fn decode(part: &str) -> Option<String> {
    let mut out = Vec::with_capacity(part.len());
    let mut bytes = part.bytes();
    while let Some(byte) = bytes.next() {
        if byte != b'%' {
            out.push(byte);
            continue;
        }
        let digits = [bytes.next()?, bytes.next()?];
        out.push(u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?);
    }
    String::from_utf8(out).ok()
}
