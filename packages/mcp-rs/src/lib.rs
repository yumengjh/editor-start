//! Documents of Yueditor for AI agents, over MCP. Embedded in a Rust backend
//! that already keeps the documents with `yueditor-server`.
//!
//! The application is the [`Host`]: it knows the agents and what each may do,
//! and what an item of its library is. Everything a tool learns goes through a
//! [`View`](view::View), which has the permissions in it; `tools` never use
//! `library` or `vault` on their own.
//! See docs/design/2026-12-25-mcp.md.

pub mod change;
pub mod context;
pub mod gate;
pub mod host;
pub mod http;
pub mod library;
pub mod manage;
pub mod oauth;
pub mod picture;
pub mod policy;
pub mod requests;
pub mod script;
pub mod tools;
pub mod vault;
pub mod view;
pub mod write;

pub use host::{Agent, Host, Info};

/// A value of the document model, as JSON.
pub type Json = serde_json::Value;
