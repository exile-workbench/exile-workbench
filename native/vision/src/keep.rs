//! The kept pictures of unsure reads (S39 R24): `<data dir>\vision\unsure\<utc>.png`, at most
//! [`MAX_FILES`] of them and none older than [`MAX_AGE`], the oldest removed first.
use crate::platform;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The most files the folder holds after a write.
const MAX_FILES: usize = 100;
/// The age past which a file goes.
const MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);

/// The folder of the kept pictures. It is outside `vision\poe1` and `vision\poe2`, which the backup copies.
fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("vision").join("unsure")
}

/// `20261213T063512123Z`: names in this form sort by time.
fn stamp(time: SystemTime) -> Option<String> {
    let since = time.duration_since(UNIX_EPOCH).ok()?;
    let utc = platform::utc(u64::try_from(since.as_millis()).ok()?)?;
    Some(format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}{:03}Z",
        utc.wYear, utc.wMonth, utc.wDay, utc.wHour, utc.wMinute, utc.wSecond, utc.wMilliseconds
    ))
}

/// The stamp of a file this module wrote, a half-written one too. Any other file is not ours.
fn stamp_in(name: &str) -> Option<&str> {
    let stamp = name
        .strip_suffix(".tmp")
        .unwrap_or(name)
        .strip_suffix(".png")?;
    let ours = stamp.len() == "20261213T063512123Z".len()
        && stamp.bytes().enumerate().all(|(at, byte)| match at {
            8 => byte == b'T',
            18 => byte == b'Z',
            _ => byte.is_ascii_digit(),
        });
    ours.then_some(stamp)
}

fn no_stamp() -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, "the clock is out of range")
}

/// Removes the files past the age and the count. A missing folder holds none.
pub fn prune(data_dir: &Path, now: SystemTime) -> io::Result<()> {
    let folder = folder(data_dir);
    let entries = match fs::read_dir(&folder) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    let oldest_kept = now
        .checked_sub(MAX_AGE)
        .and_then(stamp)
        .ok_or_else(no_stamp)?;
    let mut names = Vec::new();
    for entry in entries {
        if let Ok(name) = entry?.file_name().into_string()
            && stamp_in(&name).is_some()
        {
            names.push(name);
        }
    }
    names.sort_unstable();
    let past_age = names.partition_point(|name| stamp_in(name) < Some(oldest_kept.as_str()));
    let past_count = names.len().saturating_sub(MAX_FILES);
    for name in names.iter().take(past_age.max(past_count)) {
        fs::remove_file(folder.join(name))?;
    }
    Ok(())
}

/// Writes the PNG file `png` under its time `now`, then prunes the folder. The name appears only
/// when the file is whole: the daemon may end the program at any moment (R20).
pub fn keep(data_dir: &Path, png: &[u8], now: SystemTime) -> io::Result<()> {
    let stamp = stamp(now).ok_or_else(no_stamp)?;
    let folder = folder(data_dir);
    fs::create_dir_all(&folder)?;
    let file = folder.join(format!("{stamp}.png"));
    let half = folder.join(format!("{stamp}.png.tmp"));
    fs::write(&half, png)?;
    fs::rename(&half, &file)?;
    prune(data_dir, now)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    const DAY: Duration = Duration::from_secs(24 * 60 * 60);
    /// 13.12.2026 06:35:12.123 UTC.
    const NOW_MS: u64 = 1_797_143_712_123;

    fn now() -> SystemTime {
        UNIX_EPOCH + Duration::from_millis(NOW_MS)
    }

    /// A data folder whose `vision\unsure` holds an empty file of each name.
    fn holding(names: &[String]) -> io::Result<tempfile::TempDir> {
        let data = tempfile::tempdir()?;
        fs::create_dir_all(folder(data.path()))?;
        for name in names {
            fs::write(folder(data.path()).join(name), b"")?;
        }
        Ok(data)
    }

    fn names(data: &Path) -> io::Result<Vec<String>> {
        let mut names = fs::read_dir(folder(data))?
            .map(|entry| Ok(entry?.file_name().to_string_lossy().into_owned()))
            .collect::<io::Result<Vec<_>>>()?;
        names.sort_unstable();
        Ok(names)
    }

    fn aged(age: Duration) -> Option<String> {
        stamp(now().checked_sub(age)?).map(|stamp| format!("{stamp}.png"))
    }

    #[test]
    fn a_kept_picture_is_the_one_file_named_by_its_utc_time() -> Result<(), Box<dyn Error>> {
        let data = tempfile::tempdir()?;
        keep(data.path(), b"png", now())?;
        assert_eq!(names(data.path())?, ["20261213T063512123Z.png"]);
        assert_eq!(
            fs::read(folder(data.path()).join("20261213T063512123Z.png"))?,
            b"png"
        );
        Ok(())
    }

    #[test]
    fn the_101st_picture_removes_the_oldest_and_no_other() -> Result<(), Box<dyn Error>> {
        let hundred: Vec<String> = (1..=100)
            .filter_map(|minutes| aged(Duration::from_secs(minutes * 60)))
            .collect();
        let data = holding(&hundred)?;
        keep(data.path(), b"png", now())?;
        let left = names(data.path())?;
        assert_eq!(left.len(), 100);
        assert!(left.contains(&"20261213T063512123Z.png".to_string()));
        let oldest = hundred.last().ok_or("100 names")?;
        assert!(!left.contains(oldest));
        Ok(())
    }

    #[test]
    fn a_picture_goes_after_14_days_and_a_file_of_another_name_stays() -> Result<(), Box<dyn Error>>
    {
        let last_day = aged(DAY * 14).ok_or("a name")?;
        let past = aged(DAY * 14 + Duration::from_millis(1)).ok_or("a name")?;
        let others = ["20200101T000000000X.png", "a.png", "notes.txt"].map(String::from);
        let half = format!("{}.tmp", aged(DAY * 15).ok_or("a name")?);
        let data = holding(&[&others[..], &[last_day.clone(), past, half]].concat())?;
        prune(data.path(), now())?;
        let mut kept = [&others[..], &[last_day]].concat();
        kept.sort_unstable();
        assert_eq!(names(data.path())?, kept);
        Ok(())
    }

    #[test]
    fn pruning_without_the_folder_makes_none() -> Result<(), Box<dyn Error>> {
        let data = tempfile::tempdir()?;
        prune(data.path(), now())?;
        assert!(!data.path().join("vision").exists());
        Ok(())
    }
}
