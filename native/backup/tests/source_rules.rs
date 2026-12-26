//! Source rules a compiler flag cannot hold alone, for every crate of the workspace (S9 R32, R42, AC69, S39).
use std::error::Error;
use std::path::{Path, PathBuf};

/// R32's list: name and the exact version requirement.
const DEPENDENCIES: [(&str, &str); 5] = [
    ("rusqlite", "=0.43.0"),
    ("libsqlite3-sys", "=0.40.0"),
    ("windows-sys", "=0.61.2"),
    ("sha2", "=0.11.1"),
    ("serde_json", "1.0.157"),
];
/// The vision program's list (S39 D-S39-3).
const VISION_DEPENDENCIES: [(&str, &str); 2] = [("serde_json", "1.0.157"), ("windows", "=0.62.2")];
const DEV_DEPENDENCIES: [(&str, &str); 1] = [("tempfile", "3.27.0")];

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            rust_files(&path, out)?;
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
    Ok(())
}

fn is_ident(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// Byte offsets just past each `unsafe` token of `line` (not `unsafe_code`).
fn unsafe_tokens(line: &str) -> Vec<usize> {
    let bytes = line.as_bytes();
    line.match_indices("unsafe")
        .filter(|(at, word)| {
            let before = at.checked_sub(1).and_then(|i| bytes.get(i)).copied();
            let after = bytes.get(at + word.len()).copied();
            !before.is_some_and(is_ident) && !after.is_some_and(is_ident)
        })
        .map(|(at, word)| at + word.len())
        .collect()
}

/// True when the comment lines right above `index` hold a `// SAFETY:` line.
fn safety_above(lines: &[&str], index: usize) -> bool {
    lines
        .get(..index)
        .unwrap_or_default()
        .iter()
        .rev()
        .map(|line| line.trim_start())
        .take_while(|line| line.starts_with("//"))
        .any(|line| line.starts_with("// SAFETY:"))
}

/// `name = "version"` or `name = { version = "..." ... }` lines of one manifest table.
fn table(manifest: &str, header: &str) -> Vec<(String, String)> {
    let mut inside = false;
    let mut entries = Vec::new();
    for line in manifest.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line == header;
            continue;
        }
        if !inside || line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        let version = match value.strip_prefix('"') {
            Some(rest) => rest.split('"').next(),
            None => value
                .split("version = \"")
                .nth(1)
                .and_then(|rest| rest.split('"').next()),
        };
        entries.push((
            name.trim().to_string(),
            version.unwrap_or_default().to_string(),
        ));
    }
    entries
}

fn expected(pins: &[(&str, &str)]) -> Vec<(String, String)> {
    pins.iter()
        .map(|(name, version)| (name.to_string(), version.to_string()))
        .collect()
}

#[test]
fn unsafe_only_in_platform_rs_after_a_safety_line_and_the_manifest_names_exactly_the_pinned_dependencies()
-> Result<(), Box<dyn Error>> {
    let backup = Path::new(env!("CARGO_MANIFEST_DIR"));
    check_crate(backup, &DEPENDENCIES)?;
    check_crate(&backup.join("..").join("vision"), &VISION_DEPENDENCIES)?;
    let manifest = std::fs::read_to_string(backup.join("Cargo.toml"))?;
    assert!(
        manifest
            .lines()
            .any(|line| line.starts_with("rusqlite") && line.contains("\"bundled\""))
    );
    Ok(())
}

/// The rules over the crate at `root`, whose dependencies are exactly `pins`.
fn check_crate(root: &Path, pins: &[(&str, &str)]) -> Result<(), Box<dyn Error>> {
    let mut files = Vec::new();
    rust_files(&root.join("src"), &mut files)?;
    let mut blocks = 0;
    for file in &files {
        let text = std::fs::read_to_string(file)?;
        let lines: Vec<&str> = text.lines().collect();
        let in_platform = file.file_name().is_some_and(|name| name == "platform.rs");
        for (index, line) in lines.iter().enumerate() {
            for end in unsafe_tokens(line) {
                let place = format!("{}:{}", file.display(), index + 1);
                assert!(in_platform, "{place}: unsafe outside platform.rs");
                let rest = line.get(end..).unwrap_or_default().trim_start();
                assert!(rest.starts_with('{'), "{place}: only unsafe blocks");
                assert!(
                    safety_above(&lines, index),
                    "{place}: no // SAFETY: line above"
                );
                blocks += 1;
            }
        }
        if !in_platform {
            assert!(!text.contains("allow(unsafe_code)"), "{}", file.display());
            assert!(!text.contains("expect(unsafe_code)"), "{}", file.display());
        }
    }
    // The scan saw platform.rs's blocks: it is not blind.
    assert!(blocks > 0);
    // The compiler holds it too: denied for the crate, or for each module but platform.
    let lib = std::fs::read_to_string(root.join("src").join("lib.rs"))?;
    let lines: Vec<&str> = lib.lines().collect();
    let denied = |pair: &[&str]| match pair {
        [above, line] => {
            !line.starts_with("pub mod ")
                || *line == "pub mod platform;"
                || *above == "#[deny(unsafe_code)]"
        }
        _ => false,
    };
    assert!(lib.contains("#![deny(unsafe_code)]") || lines.windows(2).all(denied));

    let manifest = std::fs::read_to_string(root.join("Cargo.toml"))?;
    let headers: Vec<&str> = manifest
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with('[') && line.contains("dependencies"))
        .collect();
    assert_eq!(headers, ["[dependencies]", "[dev-dependencies]"]);
    let dependencies = table(&manifest, "[dependencies]");
    assert_eq!(dependencies, expected(pins));
    assert_eq!(
        table(&manifest, "[dev-dependencies]"),
        expected(&DEV_DEPENDENCIES)
    );
    for (name, version) in &dependencies {
        let pre_1_0 = version.trim_start_matches('=').starts_with("0.");
        assert!(
            !pre_1_0 || version.starts_with('='),
            "{name} {version} is pre-1.0 without `=`"
        );
    }
    Ok(())
}
