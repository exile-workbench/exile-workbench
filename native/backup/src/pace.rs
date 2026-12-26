//! The paced copy (S9 R36): chunks of at most 1 MiB, at most 8 MiB moved per second of
//! monotonic time, the source and the read-back of the copy both counted.
//!
//! The machine this runs on hard-hangs under load, so the copy sleeps on the [`Clock`] before a
//! chunk that would pass the second's budget. The caller compares the two hashes.
use crate::clock::Clock;
use crate::fs::{FileWriter, Fs, FsError};
use crate::hash::{Hasher, Sha256Hasher};
use std::fmt;
use std::path::{Path, PathBuf};

/// The largest read or write: 1,048,576 bytes.
pub const CHUNK_BYTES: usize = 1_048_576;
/// The most bytes moved in one second of monotonic time: 8,388,608.
pub const BYTES_PER_SECOND: u64 = 8_388_608;

/// The byte budget of the current monotonic second, shared by every copy of a run.
#[derive(Debug, Clone)]
pub struct Pace {
    per_second: u64,
    second: Option<u64>,
    moved: u64,
}

impl Pace {
    /// A budget of [`BYTES_PER_SECOND`].
    pub fn new() -> Self {
        Self {
            per_second: BYTES_PER_SECOND,
            second: None,
            moved: 0,
        }
    }

    /// Accounts `bytes` about to move, sleeping into the next second first when they would pass
    /// this second's budget. Seconds are `mono_ms / 1000`.
    pub fn before(&mut self, clock: &impl Clock, bytes: u64) {
        let now = clock.mono_ms();
        let second = now / 1000;
        if self.second != Some(second) {
            self.second = Some(second);
            self.moved = 0;
        }
        if self.moved > 0 && self.moved.saturating_add(bytes) > self.per_second {
            clock.sleep_ms((second + 1) * 1000 - now);
            self.second = Some(clock.mono_ms() / 1000);
            self.moved = 0;
        }
        self.moved = self.moved.saturating_add(bytes);
    }
}

impl Default for Pace {
    fn default() -> Self {
        Self::new()
    }
}

/// A finished copy: what was read from the source and what the copy reads back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copied {
    /// Bytes read from the source.
    pub bytes: u64,
    /// Bytes the copy holds, by its read-back.
    pub copy_bytes: u64,
    /// sha256 over the source chunks read.
    pub source_sha256: String,
    /// sha256 over the copy read back from the disk.
    pub copy_sha256: String,
}

impl Copied {
    /// True when the copy holds exactly the bytes read (R10's length and sha256 check).
    pub fn matches(&self) -> bool {
        self.bytes == self.copy_bytes && self.source_sha256 == self.copy_sha256
    }
}

/// Why a copy did not finish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CopyFailure {
    /// A file operation failed.
    Fs(FsError),
    /// The source ended before `expected` bytes.
    SourceShrank {
        /// The source.
        path: PathBuf,
        /// The size the caller gave.
        expected: u64,
        /// The bytes there were.
        read: u64,
    },
}

impl From<FsError> for CopyFailure {
    fn from(error: FsError) -> Self {
        Self::Fs(error)
    }
}

impl fmt::Display for CopyFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Fs(error) => error.fmt(f),
            Self::SourceShrank {
                path,
                expected,
                read,
            } => {
                write!(
                    f,
                    "{} ended after {read} of {expected} bytes",
                    path.display()
                )
            }
        }
    }
}

impl std::error::Error for CopyFailure {}

/// Copies bytes `[0, size)` of `source` into the new file `dest`, syncs it, and reads `dest` back
/// in the same chunks, each read and write paced by `pace`.
pub fn copy_paced<F: Fs, C: Clock>(
    fs: &F,
    clock: &C,
    pace: &mut Pace,
    source: &Path,
    dest: &Path,
    size: u64,
) -> Result<Copied, CopyFailure> {
    let mut buf = vec![0u8; CHUNK_BYTES];
    let mut source_hash = Sha256Hasher::new();
    let mut writer = fs.write_new(dest)?;
    let mut offset = 0u64;
    while offset < size {
        let want = chunk_len(size - offset, &mut buf);
        pace.before(clock, want.len() as u64);
        let read = fs.read_chunk(source, offset, want)?;
        let chunk = want.get(..read).unwrap_or_default();
        if read == 0 {
            return Err(CopyFailure::SourceShrank {
                path: source.to_path_buf(),
                expected: size,
                read: offset,
            });
        }
        source_hash.update(chunk);
        pace.before(clock, read as u64);
        writer.write_chunk(chunk)?;
        offset += read as u64;
    }
    writer.fsync()?;
    drop(writer);

    let copy_bytes = fs
        .stat(dest)?
        .ok_or_else(|| FsError::NotFound(dest.to_path_buf()))?
        .len;
    let mut copy_hash = Sha256Hasher::new();
    let mut back = 0u64;
    while back < copy_bytes {
        let want = chunk_len(copy_bytes - back, &mut buf);
        pace.before(clock, want.len() as u64);
        let read = fs.read_chunk(dest, back, want)?;
        if read == 0 {
            break;
        }
        copy_hash.update(want.get(..read).unwrap_or_default());
        back += read as u64;
    }
    Ok(Copied {
        bytes: offset,
        copy_bytes: back,
        source_sha256: source_hash.hex(),
        copy_sha256: copy_hash.hex(),
    })
}

/// The front of `buf` the next chunk reads into: at most `left` bytes.
fn chunk_len(left: u64, buf: &mut [u8]) -> &mut [u8] {
    let len = usize::try_from(left).map_or(buf.len(), |left| left.min(buf.len()));
    let (front, _) = buf.split_at_mut(len);
    front
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::sha256_hex;
    use crate::mem_fs::{FakeClock, IoKind, MemFs};
    use std::collections::BTreeMap;
    use std::error::Error;

    const MIB: usize = 1_048_576;

    #[test]
    fn three_3_mib_files_move_in_chunks_of_at_most_1_mib_and_at_most_8_mib_per_fake_second_read_back_included()
    -> Result<(), Box<dyn Error>> {
        let clock = FakeClock::new(0, 0);
        let fs = MemFs::new().with_clock(clock.clone());
        let data = Path::new(r"D:\ew\data\archive\poe2\trade2-fetch");
        let backup = Path::new(r"E:\Backups\poe2\archive\trade2-fetch");
        fs.add_dir(backup);
        let mut pace = Pace::new();

        for (salt, name) in [
            (1u8, "2026-10-01.jsonl"),
            (2, "2026-10-02.jsonl"),
            (3, "2026-10-03.jsonl"),
        ] {
            let bytes: Vec<u8> = (0..3 * MIB).map(|n| (n % 251) as u8 ^ salt).collect();
            let source = data.join(name);
            fs.add_file(&source, bytes.clone());
            let dest = backup.join(format!("{name}.tmp"));
            let copied = copy_paced(&fs, &clock, &mut pace, &source, &dest, bytes.len() as u64)?;
            assert_eq!(copied.bytes, (3 * MIB) as u64);
            assert_eq!(copied.copy_bytes, copied.bytes);
            assert_eq!(copied.source_sha256, sha256_hex(&bytes));
            assert_eq!(copied.copy_sha256, copied.source_sha256);
            assert_eq!(fs.file(&dest), Some(bytes));
        }

        let log = fs.io_log();
        assert!(log.iter().all(|op| op.requested <= MIB && op.bytes <= MIB));
        let mut per_second: BTreeMap<u64, usize> = BTreeMap::new();
        for op in &log {
            *per_second.entry(op.mono_ms / 1000).or_default() += op.bytes;
        }
        assert!(
            per_second.values().all(|&moved| moved <= 8 * MIB),
            "{per_second:?}"
        );
        let read_back: usize = log
            .iter()
            .filter(|op| op.kind == IoKind::Read && op.path.starts_with(backup))
            .map(|op| op.bytes)
            .sum();
        assert_eq!(read_back, 9 * MIB);
        assert_eq!(log.iter().map(|op| op.bytes).sum::<usize>(), 27 * MIB);
        // 27 MiB at 8 MiB a second: the run waited on the fake clock, never on a real one.
        assert!(clock.mono_ms() >= 3_000, "{}", clock.mono_ms());
        Ok(())
    }

    #[test]
    fn the_copy_hash_is_taken_over_the_tmp_file_read_back_and_a_corrupt_write_makes_the_two_hashes_differ()
    -> Result<(), Box<dyn Error>> {
        let clock = FakeClock::new(0, 0);
        let fs = MemFs::new().with_clock(clock.clone());
        let source = Path::new(r"D:\ew\data\settings.json");
        let bytes = br#"{"store":{"durableFull":false}}"#.repeat(40_000);
        fs.add_file(source, bytes.clone());
        let settings = Path::new(r"E:\Backups\settings");
        fs.add_dir(settings);
        let size = bytes.len() as u64;
        let expected = sha256_hex(&bytes);

        let good = settings.join("good.json.tmp");
        let copied = copy_paced(&fs, &clock, &mut Pace::new(), source, &good, size)?;
        assert_eq!(
            (copied.source_sha256.as_str(), copied.copy_sha256.as_str()),
            (expected.as_str(), expected.as_str())
        );

        let bad = settings.join("bad.json.tmp");
        fs.corrupt_writes_to(&bad);
        let broken = copy_paced(&fs, &clock, &mut Pace::new(), source, &bad, size)?;
        let stored = fs.file(&bad).ok_or("no tmp file")?;
        assert_ne!(stored, bytes);
        assert_eq!(broken.source_sha256, expected);
        assert_eq!(broken.copy_sha256, sha256_hex(&stored));
        assert_ne!(broken.source_sha256, broken.copy_sha256);
        let read_back: usize = fs
            .io_log()
            .iter()
            .filter(|op| op.kind == IoKind::Read && op.path == bad)
            .map(|op| op.bytes)
            .sum();
        assert_eq!(read_back, bytes.len());
        Ok(())
    }

    #[test]
    fn a_source_shorter_than_its_size_fails_and_an_existing_dest_is_refused()
    -> Result<(), Box<dyn Error>> {
        let clock = FakeClock::new(0, 0);
        let fs = MemFs::new();
        let source = Path::new(r"D:\ew\data\vision\poe2\a.png");
        fs.add_file(source, vec![7; 10]);
        let dest = Path::new(r"E:\Backups\poe2\vision\a.png.tmp");
        fs.add_dir(Path::new(r"E:\Backups\poe2\vision"));

        let short = copy_paced(&fs, &clock, &mut Pace::new(), source, dest, 11);
        assert!(
            matches!(
                short,
                Err(CopyFailure::SourceShrank {
                    expected: 11,
                    read: 10,
                    ..
                })
            ),
            "{short:?}"
        );
        let exists = copy_paced(&fs, &clock, &mut Pace::new(), source, dest, 10);
        assert!(
            matches!(exists, Err(CopyFailure::Fs(FsError::Exists(_)))),
            "{exists:?}"
        );
        Ok(())
    }
}
