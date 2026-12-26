//! The backup-folder guard (S9 R43, S10 R23): a `--backup-dir` the preflight could harm is
//! refused before the lock, naming its rule.
//!
//! Paths compare as real paths ([`Fs::canonicalize`]), then as path keys, then by the file
//! identity of each existing ancestor ([`Fs::identity`]), so an alias the keys miss is caught.
use ew_backup::fs::path::{key_contains, path_key};
use ew_backup::fs::{FileId, Fs, FsError};
use std::ffi::OsStr;
use std::fmt;
use std::path::{Component, Path};

/// A target rule a backup folder broke: `backup.bad_target`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    /// The folder is not an absolute path.
    NotAbsolute,
    /// The folder is a drive or share root.
    Root,
    /// The folder is the data folder.
    IsDataDir,
    /// The folder holds the data folder.
    ContainsDataDir,
    /// The folder lies under `<dataDir>\archive`.
    UnderArchive,
    /// The folder lies under `<dataDir>\vision`.
    UnderVision,
}

impl Rule {
    /// The rule's name in `target-cases.json` and in the log.
    pub fn name(self) -> &'static str {
        match self {
            Self::NotAbsolute => "not-absolute",
            Self::Root => "root",
            Self::IsDataDir => "is-data-dir",
            Self::ContainsDataDir => "contains-data-dir",
            Self::UnderArchive => "under-archive",
            Self::UnderVision => "under-vision",
        }
    }
}

/// Why a backup folder was not accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// It broke a rule: exit 2 `backup.bad_target`.
    Rule(Rule),
    /// Its real path could not be read: exit 2 `backup.target_unavailable`.
    Unresolved(FsError),
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rule(rule) => write!(f, "the backup folder breaks rule {}", rule.name()),
            Self::Unresolved(error) => error.fmt(f),
        }
    }
}

impl From<FsError> for Refusal {
    fn from(error: FsError) -> Self {
        Self::Unresolved(error)
    }
}

/// True when `path` is only a prefix and a root: `B:\`, `\\host\share\`.
fn is_root(path: &Path) -> bool {
    path.components()
        .all(|part| matches!(part, Component::Prefix(_) | Component::RootDir))
}

/// R43's first rule, which reads no file: the program runs it before it binds the file system to
/// the folder, so a relative path that cannot be resolved still answers `not-absolute` (R6).
pub fn absolute(dir: &Path) -> Result<(), Refusal> {
    if dir.is_absolute() {
        Ok(())
    } else {
        Err(Refusal::Rule(Rule::NotAbsolute))
    }
}

/// Judges `dir` as the backup folder of `data_dir`, rules in R43's order.
pub fn judge(fs: &impl Fs, dir: &Path, data_dir: &Path) -> Result<(), Refusal> {
    absolute(dir)?;
    // A `:` in a name is a stream (`data::$INDEX_ALLOCATION` is the data folder itself), which
    // the path keys cannot judge, so the target is refused.
    let stream = dir.components().any(
        |part| matches!(part, Component::Normal(name) if name.to_string_lossy().contains(':')),
    );
    if stream {
        return Err(Refusal::Unresolved(FsError::Unjudgeable(dir.to_path_buf())));
    }
    let real = fs.canonicalize(dir)?;
    let data = fs.canonicalize(data_dir)?;
    let key = path_key(&real);
    let data_key = path_key(&data);
    let rule = if is_root(&real) {
        Some(Rule::Root)
    } else if key == data_key {
        Some(Rule::IsDataDir)
    } else if key_contains(&key, &data_key) {
        Some(Rule::ContainsDataDir)
    } else if key_contains(&path_key(&data.join("archive")), &key) {
        Some(Rule::UnderArchive)
    } else if key_contains(&path_key(&data.join("vision")), &key) {
        Some(Rule::UnderVision)
    } else {
        by_identity(fs, &real, &data)?
    };
    rule.map_or(Ok(()), |rule| Err(Refusal::Rule(rule)))
}

/// An existing ancestor of a path, the path itself included: its identity and the names below
/// it, folded as Windows compares them.
#[derive(Debug)]
struct Anchor {
    id: FileId,
    below: Vec<String>,
}

/// A name as Windows compares it: lower case, trailing dots and spaces dropped.
fn fold(name: &OsStr) -> String {
    name.to_string_lossy()
        .trim_end_matches(['.', ' '])
        .to_lowercase()
}

/// Every existing ancestor of `path`, nearest first. A `.` or `..` below one (a `\\?\` path the
/// OS did not normalise) cannot be judged, so the path is refused.
fn anchors(fs: &impl Fs, path: &Path) -> Result<Vec<Anchor>, Refusal> {
    let mut out = Vec::new();
    for ancestor in path.ancestors() {
        let Some(id) = fs.identity(ancestor)? else {
            continue;
        };
        let rest = path.strip_prefix(ancestor).unwrap_or(Path::new(""));
        let below = rest
            .components()
            .map(|part| match part {
                Component::Normal(name) => Ok(fold(name)),
                _ => Err(Refusal::Unresolved(FsError::Refused(path.to_path_buf()))),
            })
            .collect::<Result<_, _>>()?;
        out.push(Anchor { id, below });
    }
    Ok(out)
}

/// The rules again by file identity, so an alias the path keys miss (a UNC loopback or admin
/// share) is judged as the folder it names. `real` and `data` are real paths.
///
/// No existing ancestor of `real` (an absent volume or host): nothing there can be the data
/// folder, and creating the folder fails next. No existing ancestor of `data`: nothing to harm.
fn by_identity(fs: &impl Fs, real: &Path, data: &Path) -> Result<Option<Rule>, Refusal> {
    let dir = anchors(fs, real)?;
    let data_anchors = anchors(fs, data)?;
    let Some(data_anchor) = data_anchors.first() else {
        return Ok(None);
    };
    // The folder itself exists and is the data folder or one of its ancestors.
    if let Some(own) = dir.first().filter(|anchor| anchor.below.is_empty()) {
        if data_anchor.below.is_empty() && data_anchor.id == own.id {
            return Ok(Some(Rule::IsDataDir));
        }
        if data_anchors.iter().any(|anchor| anchor.id == own.id) {
            return Ok(Some(Rule::ContainsDataDir));
        }
    }
    // Under the archive or vision folder, which may be links of their own.
    for (name, rule) in [
        ("archive", Rule::UnderArchive),
        ("vision", Rule::UnderVision),
    ] {
        if let Some(id) = fs.identity(&data.join(name))?
            && dir.iter().any(|anchor| anchor.id == id)
        {
            return Ok(Some(rule));
        }
    }
    // At or under the data folder: below a shared ancestor, the names of the data folder first.
    for anchor in &dir {
        let inside = data_anchors
            .iter()
            .filter(|data_side| data_side.id == anchor.id)
            .find_map(|data_side| anchor.below.strip_prefix(data_side.below.as_slice()));
        if let Some(inside) = inside {
            return Ok(match inside.first().map(String::as_str) {
                None => Some(Rule::IsDataDir),
                Some("archive") => Some(Rule::UnderArchive),
                Some("vision") => Some(Rule::UnderVision),
                // Any other folder inside, the default `<dataDir>\backups` among them (R15).
                Some(_) => None,
            });
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ew_backup::fs::StdFs;
    use ew_backup::mem_fs::MemFs;
    use serde_json::Value;
    use std::error::Error;

    const CASES: &str =
        include_str!("../../../packages/contracts/fixtures/backup/target-cases.json");

    #[test]
    fn every_case_of_target_cases_json_answers_its_rule_or_is_accepted()
    -> Result<(), Box<dyn Error>> {
        let fixture: Value = serde_json::from_str(CASES)?;
        let cases = fixture["cases"].as_array().ok_or("no cases")?;
        assert!(cases.len() >= 12);
        let fs = MemFs::new();
        for case in cases {
            let dir = case["dir"].as_str().ok_or("no dir")?;
            let data = case["dataDir"].as_str().ok_or("no dataDir")?;
            let expected = case["rule"].as_str();
            let answer = match judge(&fs, Path::new(dir), Path::new(data)) {
                Ok(()) => None,
                Err(Refusal::Rule(rule)) => Some(rule.name()),
                Err(Refusal::Unresolved(error)) => return Err(error.into()),
            };
            assert_eq!(answer, expected, "{dir} beside {data}");
        }
        Ok(())
    }

    /// `D:\ew\data` with `archive\` and `state-poe2.db`, and `\\localhost\D$` aliasing `D:\`
    /// for identity only, as the loopback admin share does.
    fn aliased() -> MemFs {
        let fs = MemFs::new();
        fs.add_dir(Path::new(r"D:\ew\data\archive"));
        fs.add_dir(Path::new(r"D:\ew\Backups"));
        fs.add_file(Path::new(r"D:\ew\data\state-poe2.db"), b"db".to_vec());
        fs.add_alias(Path::new(r"\\localhost\D$\"), Path::new(r"D:\"));
        fs
    }

    fn rule_of(fs: &MemFs, dir: &str) -> Option<&'static str> {
        match judge(fs, Path::new(dir), Path::new(r"D:\ew\data")) {
            Ok(()) => None,
            Err(Refusal::Rule(rule)) => Some(rule.name()),
            Err(Refusal::Unresolved(error)) => Some(match error {
                FsError::Refused(_) => "unresolved-refused",
                FsError::Unjudgeable(_) => "unresolved-unjudgeable",
                FsError::NotFound(_) | FsError::Exists(_) | FsError::Io { .. } => "unresolved",
            }),
        }
    }

    #[test]
    fn an_alias_the_path_keys_miss_is_judged_by_file_identity_as_the_folder_it_names() {
        let fs = aliased();
        let cases = [
            (r"\\localhost\D$\ew\data", Some("is-data-dir")),
            (r"\\localhost\D$\ew\data.", Some("is-data-dir")),
            (r"\\localhost\D$\ew", Some("contains-data-dir")),
            (r"\\localhost\D$\ew\data\archive\x", Some("under-archive")),
            (r"\\localhost\D$\ew\data\vision\x", Some("under-vision")),
            (r"\\localhost\D$\ew\data\new\deeper", None),
            (r"\\localhost\D$\ew\data\backups", None),
            (r"\\localhost\D$\ew\Backups", None),
            (r"\\localhost\D$\ew\Backups\new", None),
            (r"D:\ew\Backups", None),
        ];
        for (dir, expected) in cases {
            assert_eq!(rule_of(&fs, dir), expected, "{dir}");
        }
    }

    #[test]
    fn an_absent_data_folder_is_still_held_by_an_alias_of_its_existing_parent() {
        let fs = MemFs::new();
        fs.add_dir(Path::new(r"D:\ew"));
        fs.add_alias(Path::new(r"\\localhost\D$\"), Path::new(r"D:\"));
        assert_eq!(
            rule_of(&fs, r"\\localhost\D$\ew"),
            Some("contains-data-dir")
        );
        assert_eq!(rule_of(&fs, r"\\localhost\D$\ew\data"), Some("is-data-dir"));
        assert_eq!(
            rule_of(&fs, r"\\localhost\D$\ew\data\archive"),
            Some("under-archive")
        );
        assert_eq!(rule_of(&fs, r"\\localhost\D$\ew\other"), None);
    }

    #[test]
    fn an_archive_folder_that_is_a_link_elsewhere_is_judged_by_its_identity() {
        let fs = aliased();
        fs.add_dir(Path::new(r"E:\arch"));
        fs.add_alias(Path::new(r"D:\ew\data\archive"), Path::new(r"E:\arch"));
        assert_eq!(rule_of(&fs, r"E:\arch\x"), Some("under-archive"));
    }

    #[test]
    fn an_identity_that_cannot_be_read_or_a_dot_dot_left_below_an_existing_folder_refuses_the_target()
     {
        let fs = aliased();
        fs.fail_on(
            Path::new(r"\\localhost\D$\ew"),
            FsError::Io {
                path: r"\\localhost\D$\ew".into(),
                code: Some(5),
                msg: "access denied".into(),
            },
        );
        assert_eq!(
            rule_of(&fs, r"\\localhost\D$\ew\Backups"),
            Some("unresolved")
        );
        let fs = aliased();
        assert_eq!(
            rule_of(&fs, r"\\localhost\D$\ew\Backups\..\data"),
            Some("unresolved-refused")
        );
    }

    #[test]
    fn on_the_real_file_system_a_sibling_folder_the_default_folder_and_an_absent_volume_are_admitted_and_the_data_folder_is_not()
    -> Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("data");
        std::fs::create_dir_all(data.join("archive"))?;
        std::fs::create_dir_all(root.path().join("existing"))?;
        let free_letter = (b'D'..=b'Z')
            .map(|letter| format!("{}:\\", char::from(letter)))
            .find(|root| !Path::new(root).exists())
            .ok_or("no free drive letter")?;
        let fs = StdFs::new(&data, &data)?;
        for dir in [
            root.path().join("backups"),
            root.path().join("existing"),
            data.join("backups"),
            Path::new(&free_letter).join("Backups"),
        ] {
            assert_eq!(judge(&fs, &dir, &data), Ok(()), "{}", dir.display());
        }
        for (dir, rule) in [
            (data.clone(), Rule::IsDataDir),
            (root.path().to_path_buf(), Rule::ContainsDataDir),
            (data.join("archive").join("x"), Rule::UnderArchive),
        ] {
            assert_eq!(
                judge(&fs, &dir, &data),
                Err(Refusal::Rule(rule)),
                "{}",
                dir.display()
            );
        }
        Ok(())
    }

    #[test]
    fn a_stream_name_on_the_data_folder_or_beside_it_refuses_the_target() {
        let fs = aliased();
        for dir in [
            r"D:\ew\data:bk",
            r"D:\ew\data::$INDEX_ALLOCATION",
            r"D:\ew\Backups:x\y",
        ] {
            assert_eq!(rule_of(&fs, dir), Some("unresolved-unjudgeable"), "{dir}");
            let text = judge(&fs, Path::new(dir), Path::new(r"D:\ew\data"))
                .err()
                .map(|refusal| refusal.to_string());
            assert_eq!(
                text,
                Some(format!(
                    "refused: {dir} names a stream or a link whose target is absent"
                )),
            );
        }
        assert_eq!(rule_of(&fs, r"D:\ew\Backups"), None);
    }

    #[test]
    fn a_folder_on_another_volume_whose_file_index_equals_the_data_folders_is_not_the_data_folder()
    -> Result<(), Box<dyn Error>> {
        let fs = MemFs::new();
        let (data, dir) = (Path::new(r"D:\ew\data"), Path::new(r"E:\bk"));
        fs.add_dir(data);
        fs.add_dir(dir);
        let data_id = fs.identity(data)?.ok_or("no data id")?;
        let dir_id = fs.identity(dir)?.ok_or("no dir id")?;
        assert_eq!(data_id.index, dir_id.index);
        assert_ne!(data_id.volume, dir_id.volume);
        assert_eq!(judge(&fs, dir, data), Ok(()));
        Ok(())
    }

    #[test]
    fn a_junction_to_the_data_folders_parent_is_contains_data_dir() {
        let fs = MemFs::new();
        fs.add_junction(Path::new(r"E:\link"), Path::new(r"D:\ew"));
        assert_eq!(
            judge(&fs, Path::new(r"E:\link"), Path::new(r"D:\ew\data")),
            Err(Refusal::Rule(Rule::ContainsDataDir))
        );
    }
}
