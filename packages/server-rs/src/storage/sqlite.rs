use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use rusqlite::{params, params_from_iter, types::Value, Connection, OptionalExtension, Row, TransactionBehavior};

use super::{BlobTable, DocStore};
use crate::error::{Error, Result};
use crate::types::{BlobRow, BlockRow, BlockState, Commit, Content, DocHead, PushRecord, ScanQuery, Write};

/// The tables of the TypeScript core's SQL storage: a database can be used
/// with either. The last one is only known here.
const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS "yueditor_heads" (doc_id TEXT NOT NULL PRIMARY KEY, rev BIGINT NOT NULL, horizon BIGINT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS "yueditor_blocks" (doc_id TEXT NOT NULL, id TEXT NOT NULL, key TEXT NOT NULL, block TEXT, hash TEXT, rev BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY (doc_id, id));
CREATE INDEX IF NOT EXISTS "yueditor_blocks_by_key" ON "yueditor_blocks" (doc_id, key, id);
CREATE INDEX IF NOT EXISTS "yueditor_blocks_by_rev" ON "yueditor_blocks" (doc_id, rev);
CREATE TABLE IF NOT EXISTS "yueditor_pushes" (doc_id TEXT NOT NULL, push_id TEXT NOT NULL, digest TEXT NOT NULL, at BIGINT NOT NULL, response TEXT NOT NULL, PRIMARY KEY (doc_id, push_id));
CREATE TABLE IF NOT EXISTS "yueditor_blobs" (owner TEXT NOT NULL, name TEXT NOT NULL, store TEXT NOT NULL, size BIGINT, used_at BIGINT NOT NULL, PRIMARY KEY (owner, name, store));
"#;

/// Documents in one SQLite file, over one connection.
pub struct SqliteStore(Mutex<Connection>);

fn failed(error: rusqlite::Error) -> Error {
    Error::internal(error)
}

/// Shows the block straight from SQLite's memory.
fn show(db: &Connection, doc_id: &str, id: &str, read: &mut dyn FnMut(BlockRow<'_>)) -> rusqlite::Result<()> {
    db.prepare_cached("SELECT key, block, hash FROM yueditor_blocks WHERE doc_id = ? AND id = ?")?
        .query_row([doc_id, id], |row| {
            read(BlockRow {
                id,
                key: row.get_ref(0)?.as_str()?,
                block: row.get_ref(1)?.as_str_or_null()?,
                hash: row.get_ref(2)?.as_str_or_null()?,
            });
            Ok(())
        })
        .optional()
        .map(|_| ())
}

impl SqliteStore {
    /// Opens the file, and makes it if there is none.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        Self::new(Connection::open(path).map_err(failed)?)
    }

    pub fn new(connection: Connection) -> Result<Self> {
        connection
            .execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;")
            .and_then(|()| connection.execute_batch(SCHEMA))
            .map_err(failed)?;
        Ok(Self(Mutex::new(connection)))
    }

    /// The database itself, for the host's own tables. Nothing else is served
    /// meanwhile.
    pub fn connection(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The ids of all documents, for maintenance.
    pub fn documents(&self) -> Result<Vec<String>> {
        self.column("SELECT doc_id FROM yueditor_heads")
    }

    fn column(&self, sql: &str) -> Result<Vec<String>> {
        let db = self.connection();
        let mut query = db.prepare(sql).map_err(failed)?;
        let values = query.query_map([], |row| row.get(0)).map_err(failed)?;
        values.collect::<rusqlite::Result<_>>().map_err(failed)
    }
}

impl DocStore for SqliteStore {
    fn head(&self, doc_id: &str) -> Result<Option<DocHead>> {
        self.connection()
            .prepare_cached("SELECT rev, horizon, updated_at FROM yueditor_heads WHERE doc_id = ?")
            .and_then(|mut query| {
                query
                    .query_row([doc_id], |row| {
                        Ok(DocHead { rev: row.get(0)?, horizon: row.get(1)?, updated_at: row.get(2)? })
                    })
                    .optional()
            })
            .map_err(failed)
    }

    fn states(&self, doc_id: &str, ids: &[&str]) -> Result<Vec<BlockState>> {
        let db = self.connection();
        let mut query = db
            .prepare_cached("SELECT id, key, hash FROM yueditor_blocks WHERE doc_id = ? AND id = ?")
            .map_err(failed)?;
        let mut states = Vec::with_capacity(ids.len());
        for id in ids {
            let state = query.query_row([doc_id, id], |row| {
                Ok(BlockState { id: row.get(0)?, key: row.get(1)?, hash: row.get(2)? })
            });
            states.extend(state.optional().map_err(failed)?);
        }
        Ok(states)
    }

    fn block(&self, doc_id: &str, id: &str, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<()> {
        show(&self.connection(), doc_id, id, read).map_err(failed)
    }

    fn scan(&self, doc_id: &str, query: &ScanQuery<'_>, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<bool> {
        // Only sizes, which SQLite knows without loading the block: one that
        // does not fit never comes into memory.
        let mut sql = String::from(
            "SELECT id, octet_length(block) FROM yueditor_blocks WHERE doc_id = ? AND rev > ? AND rev <= ?",
        );
        let mut values: Vec<Value> =
            vec![doc_id.to_string().into(), query.since_rev.into(), query.up_to_rev.into()];
        if let Some((key, id)) = query.after {
            sql.push_str(" AND (key, id) > (?, ?)");
            values.extend([key.to_string().into(), id.to_string().into()]);
        }
        if !query.include_deleted {
            sql.push_str(" AND block IS NOT NULL");
        }
        sql.push_str(" ORDER BY key, id LIMIT ?");
        values.push((query.limit as i64 + 1).into());
        let db = self.connection();
        let scan = || -> rusqlite::Result<bool> {
            let mut sizes = db.prepare_cached(&sql)?;
            let mut rows = sizes.query(params_from_iter(values))?;
            let (mut count, mut bytes) = (0, 0);
            while let Some(row) = rows.next()? {
                bytes += row.get::<_, Option<usize>>(1)?.unwrap_or(0);
                if count == query.limit || (count > 0 && bytes > query.max_bytes) {
                    return Ok(true);
                }
                count += 1;
                show(&db, doc_id, row.get_ref(0)?.as_str()?, read)?;
            }
            Ok(false)
        };
        scan().map_err(failed)
    }

    fn places(&self, doc_id: &str, after: Option<(&str, &str)>, limit: usize) -> Result<Vec<(String, String)>> {
        // No key and no id is empty.
        let (key, id) = after.unwrap_or_default();
        let db = self.connection();
        let mut query = db
            .prepare_cached(
                "SELECT key, id FROM yueditor_blocks WHERE doc_id = ? AND (key, id) > (?, ?) AND block IS NOT NULL
                 ORDER BY key, id LIMIT ?",
            )
            .map_err(failed)?;
        let places = query
            .query_map(params![doc_id, key, id, limit as i64], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(failed)?;
        places.collect::<rusqlite::Result<_>>().map_err(failed)
    }

    fn get_push(&self, doc_id: &str, push_id: &str) -> Result<Option<PushRecord>> {
        self.connection()
            .prepare_cached(
                "SELECT push_id, digest, response FROM yueditor_pushes WHERE doc_id = ? AND push_id = ?",
            )
            .and_then(|mut query| {
                query
                    .query_row([doc_id, push_id], |row| {
                        Ok(PushRecord { push_id: row.get(0)?, digest: row.get(1)?, response: row.get(2)? })
                    })
                    .optional()
            })
            .map_err(failed)
    }

    fn commit(&self, doc_id: &str, commit: &Commit<'_>) -> Result<bool> {
        let mut db = self.connection();
        let write = |db: &mut Connection| -> rusqlite::Result<bool> {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let mut done = 0;
            if commit.expect_rev == 0 {
                done = tx.execute(
                    "INSERT INTO yueditor_heads (doc_id, rev, horizon, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT (doc_id) DO NOTHING",
                    params![doc_id, commit.rev, commit.now],
                )?;
            }
            if done == 0 {
                done = tx.execute(
                    "UPDATE yueditor_heads SET rev = ?, updated_at = ? WHERE doc_id = ? AND rev = ?",
                    params![commit.rev, commit.now, doc_id, commit.expect_rev],
                )?;
            }
            if done == 0 {
                return Ok(false);
            }
            {
                let mut put = tx.prepare_cached(
                    "INSERT INTO yueditor_blocks (doc_id, id, key, block, hash, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT (doc_id, id) DO UPDATE SET key = excluded.key, block = excluded.block, hash = excluded.hash, rev = excluded.rev, updated_at = excluded.updated_at",
                )?;
                let mut place = tx.prepare_cached(
                    "UPDATE yueditor_blocks SET key = ?, rev = ?, updated_at = ? WHERE doc_id = ? AND id = ?",
                )?;
                for Write { id, key, content } in &commit.blocks {
                    let (json, hash) = match content {
                        Content::Block { json, hash } => (Some(json), Some(hash)),
                        Content::Deleted => (None, None),
                        Content::Same => {
                            place.execute(params![key, commit.rev, commit.now, doc_id, id])?;
                            continue;
                        }
                    };
                    put.execute(params![doc_id, id, key, json, hash, commit.rev, commit.now])?;
                }
            }
            let push = commit.push;
            tx.execute(
                "INSERT INTO yueditor_pushes (doc_id, push_id, digest, at, response) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT (doc_id, push_id) DO UPDATE SET digest = excluded.digest, at = excluded.at, response = excluded.response",
                params![doc_id, push.push_id, push.digest, commit.now, push.response],
            )?;
            tx.commit()?;
            Ok(true)
        };
        write(&mut db).map_err(failed)
    }

    fn purge(&self, doc_id: &str, deleted_before: i64, pushed_before: i64) -> Result<()> {
        let mut db = self.connection();
        let write = |db: &mut Connection| -> rusqlite::Result<()> {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let old = "FROM yueditor_blocks WHERE doc_id = ? AND block IS NULL AND updated_at < ?";
            let last: Option<i64> =
                tx.query_row(&format!("SELECT MAX(rev) {old}"), params![doc_id, deleted_before], |row| {
                    row.get(0)
                })?;
            if let Some(last) = last {
                tx.execute(&format!("DELETE {old}"), params![doc_id, deleted_before])?;
                tx.execute(
                    "UPDATE yueditor_heads SET horizon = MAX(horizon, ?) WHERE doc_id = ?",
                    params![last, doc_id],
                )?;
            }
            tx.execute("DELETE FROM yueditor_pushes WHERE doc_id = ? AND at < ?", params![doc_id, pushed_before])?;
            tx.commit()
        };
        write(&mut db).map_err(failed)
    }

    fn delete_document(&self, doc_id: &str) -> Result<()> {
        let mut db = self.connection();
        let write = |db: &mut Connection| -> rusqlite::Result<()> {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            for table in ["heads", "blocks", "pushes"] {
                tx.execute(&format!("DELETE FROM yueditor_{table} WHERE doc_id = ?"), [doc_id])?;
            }
            tx.commit()
        };
        write(&mut db).map_err(failed)
    }

    fn blob_table(&self) -> Option<&dyn BlobTable> {
        Some(self)
    }
}

fn blob(row: &Row<'_>) -> rusqlite::Result<BlobRow> {
    Ok(BlobRow { name: row.get(0)?, store: row.get(1)?, size: row.get(2)?, used_at: row.get(3)? })
}

impl BlobTable for SqliteStore {
    fn find_blobs(&self, owner: &str, names: &[String], used_at: Option<i64>) -> Result<Vec<BlobRow>> {
        let mut db = self.connection();
        let find = |db: &mut Connection| -> rusqlite::Result<Vec<BlobRow>> {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let mut found = Vec::with_capacity(names.len());
            {
                let mut used = tx.prepare_cached(
                    "UPDATE yueditor_blobs SET used_at = ? WHERE owner = ? AND name = ? AND used_at > 0 AND size IS NOT NULL",
                )?;
                let mut find = tx.prepare_cached(
                    "SELECT name, store, size, used_at FROM yueditor_blobs WHERE owner = ? AND name = ? AND used_at > 0 AND size IS NOT NULL",
                )?;
                for name in names {
                    for row in find.query_map([owner, name], blob)? {
                        found.push(row?);
                    }
                    if let Some(at) = used_at {
                        used.execute(params![at, owner, name])?;
                    }
                }
            }
            tx.commit()?;
            Ok(found)
        };
        find(&mut db).map_err(failed)
    }

    fn put_blob(&self, owner: &str, blob: &BlobRow) -> Result<()> {
        self.connection()
            .prepare_cached(
                "INSERT INTO yueditor_blobs (owner, name, store, size, used_at) VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT (owner, name, store) DO UPDATE SET used_at = excluded.used_at,
                 size = coalesce(excluded.size, CASE WHEN used_at > 0 THEN size END)",
            )
            .and_then(|mut put| put.execute(params![owner, blob.name, blob.store, blob.size, blob.used_at]))
            .map(|_| ())
            .map_err(failed)
    }

    fn unused_blobs(&self, owner: &str, before: i64, after: (&str, &str), limit: usize) -> Result<Vec<BlobRow>> {
        let db = self.connection();
        let mut query = db
            .prepare_cached(
                "SELECT name, store, size, used_at FROM yueditor_blobs
                 WHERE owner = ? AND (name, store) > (?, ?) AND used_at < ? ORDER BY name, store LIMIT ?",
            )
            .map_err(failed)?;
        let rows =
            query.query_map(params![owner, after.0, after.1, before, limit as i64], blob).map_err(failed)?;
        rows.collect::<rusqlite::Result<_>>().map_err(failed)
    }

    fn retire_blob(&self, owner: &str, name: &str, store: &str, before: i64) -> Result<bool> {
        self.connection()
            .prepare_cached(
                "UPDATE yueditor_blobs SET used_at = 0 WHERE owner = ? AND name = ? AND store = ? AND used_at < ?",
            )
            .and_then(|mut retire| retire.execute(params![owner, name, store, before]))
            .map(|done| done > 0)
            .map_err(failed)
    }

    fn forget_blob(&self, owner: &str, name: &str, store: &str) -> Result<()> {
        self.connection()
            .prepare_cached(
                "DELETE FROM yueditor_blobs WHERE owner = ? AND name = ? AND store = ? AND used_at = 0",
            )
            .and_then(|mut forget| forget.execute([owner, name, store]))
            .map(|_| ())
            .map_err(failed)
    }

    fn blob_owners(&self) -> Result<Vec<String>> {
        self.column("SELECT DISTINCT owner FROM yueditor_blobs")
    }

    fn blob_stores(&self) -> Result<Vec<String>> {
        self.column("SELECT DISTINCT store FROM yueditor_blobs")
    }

    fn documents(&self) -> Result<Vec<String>> {
        self.documents()
    }
}
