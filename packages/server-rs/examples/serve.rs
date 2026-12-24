//! The core on its own, open to everybody: for trying it, and for the tests in
//! `conformance.test.ts`. `cargo run --example serve [address] [file.db]`
//! With `FILES=<directory>` it keeps files as well.

use std::sync::Arc;

use axum::http::HeaderMap;
use yueditor_server::blobs::{Blobs, DiskStore};
use yueditor_server::http::{router, HttpHost};
use yueditor_server::storage::SqliteStore;
use yueditor_server::{Action, Host, Policy, Result, ServerCore};

struct Open;

impl Host for Open {
    type Ctx = ();

    fn authorize(&self, (): &(), _doc_id: &str, _action: Action) -> bool {
        true
    }

    fn policy(&self, _doc_id: &str) -> Policy {
        let mut policy = Policy::default();
        // Small enough for a test to get more than one page.
        if let Some(limit) = std::env::var("MAX_PULL").ok().and_then(|limit| limit.parse().ok()) {
            policy.limits.max_pull_limit = limit;
        }
        policy
    }

    fn blob_owner(&self, (): &(), _action: Action) -> Option<String> {
        Some("everybody".into())
    }

    fn document_owner(&self, _doc_id: &str) -> Option<String> {
        Some("everybody".into())
    }
}

impl HttpHost for Open {
    fn context(&self, _headers: &HeaderMap) -> Result<()> {
        Ok(())
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let address = args.next().unwrap_or_else(|| "127.0.0.1:8787".into());
    let storage = SqliteStore::open(args.next().unwrap_or_else(|| ":memory:".into()))?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!("listening on {}", listener.local_addr()?);
    let mut core = ServerCore::new(storage, Open);
    if let Some(folder) = std::env::var_os("FILES") {
        core = core.with_blobs(Blobs::new(DiskStore::open(folder)?))?;
    }
    axum::serve(listener, axum::Router::new().nest("/api", router(Arc::new(core)))).await?;
    Ok(())
}
