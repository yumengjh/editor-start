use std::fs::{self, File};
use std::io::{self, ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use super::{BlobStore, Upload};
use crate::error::{Error, Result};

/// Files in a directory: `<owner>/<name>`.
pub struct DiskStore {
    folder: PathBuf,
    uploads: AtomicU64,
}

/// Where files are until they have arrived. No owner is written with a dot.
const PARTS: &str = ".parts";

/// An owner as part of a path, whatever the host calls them. No two get the
/// same, not even where upper and lower case are.
pub(super) fn folder_of(owner: &str) -> String {
    if owner.is_empty() {
        return "%".into();
    }
    let plain = |byte: u8| matches!(byte, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-');
    let write = |byte: u8| if plain(byte) { char::from(byte).into() } else { format!("%{byte:02x}") };
    owner.bytes().map(write).collect()
}

fn unless_missing<T>(result: io::Result<T>) -> Result<Option<T>> {
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        result => result.map(Some).map_err(Error::internal),
    }
}

impl DiskStore {
    /// Makes the directory if there is none. One server at a time: uploads that
    /// were interrupted are removed.
    pub fn open(folder: impl Into<PathBuf>) -> Result<Self> {
        let folder = folder.into();
        let parts = folder.join(PARTS);
        unless_missing(fs::remove_dir_all(&parts))?;
        fs::create_dir_all(&parts).map_err(|error| Error::internal(format!("{}: {error}", parts.display())))?;
        Ok(Self { folder, uploads: AtomicU64::new(0) })
    }

    fn path(&self, owner: &str, name: &str) -> PathBuf {
        self.folder.join(folder_of(owner)).join(name)
    }
}

impl BlobStore for DiskStore {
    fn id(&self) -> &str {
        "disk"
    }

    fn size(&self, owner: &str, name: &str) -> Result<Option<u64>> {
        Ok(unless_missing(fs::metadata(self.path(owner, name)))?.map(|file| file.len()))
    }

    fn delete(&self, owner: &str, name: &str) -> Result<()> {
        unless_missing(fs::remove_file(self.path(owner, name))).map(|_| ())
    }

    fn create(&self, owner: &str, name: &str) -> Result<Box<dyn Upload>> {
        let number = self.uploads.fetch_add(1, Ordering::Relaxed);
        let part = self.folder.join(PARTS).join(number.to_string());
        let file = File::create(&part).map_err(Error::internal)?;
        Ok(Box::new(Part { file, part, target: self.path(owner, name) }))
    }

    fn open(&self, owner: &str, name: &str) -> Result<Option<Box<dyn Read + Send>>> {
        Ok(unless_missing(File::open(self.path(owner, name)))?.map(|file| Box::new(file) as _))
    }
}

struct Part {
    file: File,
    part: PathBuf,
    target: PathBuf,
}

impl Write for Part {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.file.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

impl Upload for Part {
    fn finish(self: Box<Self>) -> io::Result<()> {
        // Else a power cut could leave the name with half of the file.
        self.file.sync_all()?;
        if let Some(folder) = self.target.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::rename(&self.part, &self.target)?;
        // And the block that names the file could outlive it.
        #[cfg(unix)]
        self.target.parent().map_or(Ok(()), |folder| File::open(folder)?.sync_all())?;
        Ok(())
    }
}

impl Drop for Part {
    fn drop(&mut self) {
        // Once it is finished, there is nothing under this name.
        let _ = fs::remove_file(&self.part);
    }
}
