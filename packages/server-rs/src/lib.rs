//! Embeddable document service core for Yueditor.
//!
//! It stores documents as ordered blocks and speaks the `blocks/v1` protocol
//! that `createHttpSync` of `@yumg/yueditor/sync` uses: incremental pulls,
//! pushes that may be retried, and conflicts per block. The host decides who
//! may do what ([`Host`]), where it is mounted, and when to call
//! [`ServerCore::maintenance`].
//!
//! The rules are those of the TypeScript core in `packages/server`; both are
//! run against each other by `conformance.test.ts`.

pub mod blobs;
pub mod canonical;
mod core;
mod cursor;
mod error;
#[cfg(feature = "axum")]
pub mod http;
pub mod order;
pub mod storage;
mod types;
mod validate;

pub use crate::core::{PullOptions, ServerCore};
pub use cursor::{decode_cursor, encode_cursor};
pub use error::{Error, ErrorCode, Result};
pub use types::*;
