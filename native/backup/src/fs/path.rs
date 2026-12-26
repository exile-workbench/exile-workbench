//! Path keys and real paths (S9 R15, R43): what the guards compare, `\\?\` stripped, junctions resolved.
use super::FsError;
use std::io;
use std::path::{Path, PathBuf};

/// `path` without the `\\?\` prefix std's canonicalize adds, `\\?\UNC\` read as `\\`.
pub fn strip_verbatim(path: &Path) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path.to_path_buf();
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

/// The real path of `path` (R43): the canonical path of its nearest existing ancestor with the
/// rest appended, or `path` itself when no ancestor exists (an absent volume).
pub fn real_path(path: &Path) -> Result<PathBuf, FsError> {
    let mut existing = path;
    let mut rest = Vec::new();
    loop {
        match std::fs::canonicalize(existing) {
            Ok(real) => {
                let mut out = strip_verbatim(&real);
                out.extend(rest.iter().rev());
                return Ok(out);
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                match (existing.parent(), existing.file_name()) {
                    (Some(parent), Some(name)) => {
                        rest.push(name);
                        existing = parent;
                    }
                    _ => return Ok(path.to_path_buf()),
                }
            }
            Err(error) => return Err(FsError::from_io(existing, &error)),
        }
    }
}

/// True when `path` exists as an entry (a junction or symlink) but its target does not.
pub(super) fn is_dangling(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
        && std::fs::metadata(path).is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
}

/// The form paths compare in: trailing separators removed, `/` read as `\`, lower case.
pub fn path_key(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    text.trim_end_matches('\\').to_lowercase()
}

/// True when the path keyed `key` is `base` or lies under it.
pub fn key_contains(base: &str, key: &str) -> bool {
    key.strip_prefix(base)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;

    #[test]
    fn path_keys_drop_the_verbatim_prefix_trailing_separators_and_case() {
        assert_eq!(
            strip_verbatim(Path::new(r"\\?\C:\Ew\Data")),
            PathBuf::from(r"C:\Ew\Data")
        );
        assert_eq!(
            strip_verbatim(Path::new(r"\\?\UNC\host\share\x")),
            PathBuf::from(r"\\host\share\x")
        );
        assert_eq!(path_key(Path::new(r"D:\EW\Data\\")), r"d:\ew\data");
        assert_eq!(path_key(Path::new(r"B:\")), "b:");
        let data = path_key(Path::new(r"D:\ew\data"));
        assert!(key_contains(
            &data,
            &path_key(Path::new(r"d:\EW\data\backups"))
        ));
        assert!(key_contains(&data, &data));
        assert!(!key_contains(
            &data,
            &path_key(Path::new(r"D:\ew\database"))
        ));
        assert!(key_contains(
            &path_key(Path::new(r"B:\")),
            &path_key(Path::new(r"b:\x"))
        ));
    }

    #[test]
    fn the_real_path_of_an_absent_path_is_its_nearest_existing_ancestor_then_the_lexical_path()
    -> Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let absent = root.path().join("a").join("b");
        let expected = real_path(root.path())?.join("a").join("b");
        assert_eq!(path_key(&real_path(&absent)?), path_key(&expected));
        assert!(
            !real_path(root.path())?
                .to_string_lossy()
                .starts_with(r"\\?\")
        );

        let free_letter = (b'D'..=b'Z')
            .map(|letter| format!("{}:\\", char::from(letter)))
            .find(|root| !Path::new(root).exists())
            .ok_or("no free drive letter")?;
        let on_absent_volume = Path::new(&free_letter).join("Backups");
        assert_eq!(real_path(&on_absent_volume)?, on_absent_volume);
        Ok(())
    }
}
