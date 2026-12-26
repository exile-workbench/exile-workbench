//! The built program over the fixture pictures (S39 AC11) with Windows' own recogniser. A PC
//! without the English one fails here, naming it: a test that cannot read is never a pass.
//! `--game` is not run: it would look at the developer's screen.
use serde_json::Value;
use std::error::Error;
use std::ffi::OsStr;
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

type TestResult<T = ()> = Result<T, Box<dyn Error>>;

/// `CREATE_NO_WINDOW`: no child opens a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Past it a child is killed and the test fails: a bound on a hang, not a speed check.
const DEADLINE: Duration = Duration::from_secs(60);

/// Runs the program with `stdin` as its whole input: the exit code and the stdout lines.
fn ran(argv: &[&OsStr], stdin: &str) -> TestResult<(Option<i32>, Vec<Value>)> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_ew-vision"))
        .args(argv)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    // The write fails when the program ended without reading stdin, as it should without the flag.
    let _ = child
        .stdin
        .take()
        .ok_or("no stdin pipe")?
        .write_all(stdin.as_bytes());
    let mut out = child.stdout.take().ok_or("no stdout pipe")?;
    let text = std::thread::spawn(move || {
        let mut text = String::new();
        out.read_to_string(&mut text).map(|_| text)
    });
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if start.elapsed() > DEADLINE {
            child.kill()?;
            return Err(format!("the program ran past {DEADLINE:?}").into());
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let text = text.join().map_err(|_| "the stdout reader panicked")??;
    let lines = text
        .lines()
        .map(serde_json::from_str)
        .collect::<Result<_, _>>()?;
    Ok((status.code(), lines))
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/contracts/fixtures/vision")
}

/// The captures of the game, kept in the private repository alone (ADR-0009): absent in every
/// worktree and every public checkout.
fn captures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../private/fixtures/vision")
}

/// The words of a text line joined, `None` for any other line.
fn text_of(line: &Value) -> Option<String> {
    let words: Vec<&str> = line["words"]
        .as_array()?
        .iter()
        .filter_map(|word| word["text"].as_str())
        .collect();
    Some(words.join(" "))
}

#[test]
fn check_finds_the_english_recogniser() -> TestResult {
    let (exit, lines) = ran(&["--check".as_ref()], "")?;
    assert_eq!(
        (exit, lines),
        (Some(0), vec![serde_json::json!({ "ready": true })]),
        "did not run: this PC has no en-US text recognition"
    );
    Ok(())
}

#[test]
fn every_fixture_picture_gives_its_recorded_lines() -> TestResult {
    pictures_give_their_recorded_lines(&fixtures())
}

#[test]
fn every_capture_gives_its_recorded_lines_where_the_private_repository_is() -> TestResult {
    let folder = captures();
    if !folder.join("pictures.json").exists() {
        println!("skipped: no {}", folder.display());
        return Ok(());
    }
    pictures_give_their_recorded_lines(&folder)
}

fn pictures_give_their_recorded_lines(folder: &Path) -> TestResult {
    let recorded: Value =
        serde_json::from_str(&std::fs::read_to_string(folder.join("pictures.json"))?)?;
    let pictures = recorded["pictures"].as_array().ok_or("no pictures")?;
    assert!(!pictures.is_empty());
    for picture in pictures {
        let file = picture["file"].as_str().ok_or("a picture has a file")?;
        let path = folder.join(file).canonicalize()?;
        let (exit, mut lines) = ran(&["--image".as_ref(), path.as_os_str()], "")?;
        let last = lines.pop().ok_or("the program printed nothing")?;
        if let Some(error) = picture["error"].as_str() {
            assert_eq!(
                (last["error"].as_str(), exit),
                (Some(error), Some(1)),
                "{file}"
            );
        } else {
            assert_eq!(
                (last["done"].as_bool(), exit),
                (Some(true), Some(0)),
                "{file}: {last}"
            );
        }
        let read: Vec<String> = lines.iter().filter_map(text_of).collect();
        let expected: Vec<&str> = picture["lines"]
            .as_array()
            .ok_or("a picture has lines")?
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(read, expected, "{file}");
        assert_eq!(lines.len(), expected.len(), "{file}: a line with no words");
    }
    Ok(())
}

#[test]
fn a_kept_picture_reads_the_same_again_and_without_the_flag_no_file_is_written() -> TestResult {
    let data = tempfile::tempdir()?;
    let source = fixtures().join("list-drawn.png").canonicalize()?;
    let image: [&OsStr; 2] = ["--image".as_ref(), source.as_os_str()];
    let (_, first) = ran(&image, "keep\n")?;
    assert_eq!(std::fs::read_dir(data.path())?.count(), 0);

    let keep: [&OsStr; 2] = ["--keep-unsure".as_ref(), data.path().as_os_str()];
    let (exit, kept) = ran(&[image, keep].concat(), "keep\n")?;
    assert_eq!(exit, Some(0));
    assert_eq!(kept.last(), Some(&serde_json::json!({ "kept": true })));
    let mut files = std::fs::read_dir(data.path().join("vision").join("unsure"))?;
    let file = files.next().ok_or("one kept picture")??.path();
    assert!(files.next().is_none());
    assert_eq!(ran(&["--image".as_ref(), file.as_os_str()], "")?.1, first);
    Ok(())
}

#[test]
fn a_bad_command_line_and_a_missing_or_foreign_file_answer_their_codes() -> TestResult {
    let absent = fixtures().join("absent.png");
    let absent = std::path::absolute(absent)?;
    let foreign = fixtures().join("pictures.json").canonicalize()?;
    let cases: [(&[&OsStr], &str); 3] = [
        (&[], "bad-args"),
        (&["--image".as_ref(), absent.as_os_str()], "bad-image"),
        (&["--image".as_ref(), foreign.as_os_str()], "bad-image"),
    ];
    for (argv, code) in cases {
        let (exit, lines) = ran(argv, "")?;
        assert_eq!(exit, Some(2), "{code}");
        assert_eq!(lines.len(), 1, "{code}");
        assert_eq!(lines[0]["error"], code);
    }
    Ok(())
}
