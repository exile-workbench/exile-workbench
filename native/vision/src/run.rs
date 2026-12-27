//! One run of the program over its ports.
use crate::args::{self, Command, Game, Source};
use crate::keep;
use crate::output::{ErrorCode, Failure, Line, write_line};
use crate::panel::Panel;
use crate::picture::Picture;
use crate::png;
use crate::reader::{Reader, TextLine};
use crate::rows;
use crate::window::{Screen, photograph};
use std::ffi::OsString;
use std::io::{self, BufRead, Read, Write};
use std::path::Path;
use std::time::SystemTime;

/// The exit code when stdout is gone: nobody reads the answer.
const STDOUT_GONE: u8 = 2;
/// The verdict that writes the picture.
const KEEP: &str = "keep";
/// No verdict is longer: a caller that sends no line end cannot fill the memory.
const VERDICT_LIMIT: u64 = 64;

/// What the program works with.
#[derive(Debug)]
pub struct Ports<S, R, V, O> {
    /// The game window's screen.
    pub screen: S,
    /// The text recogniser.
    pub reader: R,
    /// Where the verdict comes from: stdin.
    pub verdict: V,
    /// Where the lines go: stdout.
    pub stdout: O,
}

/// Runs the command line `argv` and answers the exit code.
pub fn run<S: Screen, R: Reader + Sync, V: BufRead, O: Write>(
    mut ports: Ports<S, R, V, O>,
    argv: impl IntoIterator<Item = OsString>,
    now: SystemTime,
) -> u8 {
    answer(&mut ports, argv, now).unwrap_or(STDOUT_GONE)
}

fn answer<S: Screen, R: Reader + Sync, V: BufRead, O: Write>(
    ports: &mut Ports<S, R, V, O>,
    argv: impl IntoIterator<Item = OsString>,
    now: SystemTime,
) -> io::Result<u8> {
    let command = match args::parse(argv) {
        Ok(command) => command,
        Err(failure) => return print_error(&mut ports.stdout, &failure),
    };
    let (source, keep_unsure) = match command {
        Command::Check => {
            return match ports.reader.ready() {
                Ok(()) => write_line(&mut ports.stdout, &Line::Ready).map(|()| 0),
                Err(failure) => print_error(&mut ports.stdout, &failure),
            };
        }
        Command::Read {
            source,
            keep_unsure,
        } => (source, keep_unsure),
    };
    let picture = match take(&ports.screen, &source) {
        Ok(picture) => picture,
        Err(failure) => return print_error(&mut ports.stdout, &failure),
    };
    let exit = read(ports, &picture, source.game())?;
    match keep_unsure {
        // `done` and `bad-picture` wait for the verdict, a reader that failed has nothing to judge.
        Some(data_dir) if exit != ErrorCode::ReaderFailed.exit() => {
            if wants_to_keep(&mut ports.verdict)? {
                write_kept(&mut ports.stdout, &data_dir, &picture, now, exit)
            } else {
                // Best effort: a folder that cannot be pruned is named by the next kept picture.
                let _ = keep::prune(&data_dir, now);
                Ok(exit)
            }
        }
        _ => Ok(exit),
    }
}

fn print_error(out: &mut impl Write, failure: &Failure) -> io::Result<u8> {
    write_line(out, &Line::Error(failure))?;
    Ok(failure.code.exit())
}

/// The picture of the window, or of the file.
fn take(screen: &impl Screen, source: &Source) -> Result<Picture, Failure> {
    match source {
        Source::Window(game) => photograph(screen, *game),
        Source::Image(path, _) => {
            let bytes = std::fs::read(path).map_err(|error| {
                // The kind only: the message of some errors names the path.
                Failure::new(
                    ErrorCode::BadImage,
                    format!("the file was not read: {}", error.kind()),
                )
            })?;
            png::decode(&bytes)
                .map_err(|error| Failure::windows(ErrorCode::BadImage, "the PNG decoder", &error))
        }
    }
}

/// What was read: the whole picture, then the panel's place of a PoE2 window once more, enlarged.
struct Lines {
    whole: Vec<TextLine>,
    panel: Vec<TextLine>,
}

fn panel_lines(reader: &impl Reader, picture: &Picture) -> Result<Vec<TextLine>, Failure> {
    Panel::cut(picture).map_or(Ok(Vec::new()), |panel| {
        Ok(panel.in_window(&reader.read(&panel.picture)?))
    })
}

/// Both reads side by side: the smaller one ends within the time of the whole picture's. It only adds to the whole
/// picture's lines, so its failure leaves them as they are.
fn read_lines(
    reader: &(impl Reader + Sync),
    picture: &Picture,
    game: Option<Game>,
) -> Result<Lines, Failure> {
    std::thread::scope(|scope| {
        let panel =
            (game == Some(Game::Poe2)).then(|| scope.spawn(|| panel_lines(reader, picture)));
        let whole = reader.read(picture)?;
        // The default is no line: with none of the panel's the rule reads the list from the whole picture's.
        let panel = match panel.map(|panel| panel.join()) {
            Some(Ok(Ok(lines))) => lines,
            Some(Ok(Err(_)) | Err(_)) | None => Vec::new(),
        };
        Ok(Lines { whole, panel })
    })
}

/// Judges the picture, then reads it: its lines and `done`, or one `error`.
fn read<S, R: Reader + Sync, V, O: Write>(
    ports: &mut Ports<S, R, V, O>,
    picture: &Picture,
    game: Option<Game>,
) -> io::Result<u8> {
    let lines = if picture.is_flat() {
        Err(Failure::new(
            ErrorCode::BadPicture,
            "the picture is too flat to read",
        ))
    } else {
        read_lines(&ports.reader, picture, game)
    };
    match lines {
        Ok(lines) => {
            for line in &lines.whole {
                write_line(&mut ports.stdout, &Line::Text(line))?;
            }
            for line in &lines.panel {
                write_line(&mut ports.stdout, &Line::Panel(line))?;
            }
            let (w, h) = (picture.width(), picture.height());
            let rows = if game == Some(Game::Poe2) {
                rows::bands(picture)
            } else {
                Vec::new()
            };
            write_line(&mut ports.stdout, &Line::Done { w, h, rows: &rows })?;
            Ok(0)
        }
        Err(failure) => print_error(&mut ports.stdout, &failure),
    }
}

/// Waits for the verdict line. The end of stdin is no verdict.
fn wants_to_keep(verdict: &mut impl BufRead) -> io::Result<bool> {
    let mut line = String::new();
    match verdict.take(VERDICT_LIMIT).read_line(&mut line) {
        Ok(_) => Ok(line.trim_end() == KEEP),
        Err(error) if error.kind() == io::ErrorKind::InvalidData => Ok(false),
        Err(error) => Err(error),
    }
}

fn write_kept(
    out: &mut impl Write,
    data_dir: &Path,
    picture: &Picture,
    now: SystemTime,
    exit: u8,
) -> io::Result<u8> {
    let kept = png::encode(picture)
        .map_err(|error| Failure::windows(ErrorCode::KeepFailed, "the PNG encoder", &error))
        .and_then(|file| {
            keep::keep(data_dir, &file, now).map_err(|error| {
                Failure::new(
                    ErrorCode::KeepFailed,
                    format!("the file was not written: {}", error.kind()),
                )
            })
        });
    match kept {
        Ok(()) => write_line(out, &Line::Kept).map(|()| exit),
        Err(failure) => print_error(out, &failure),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reader::{Area, TextLine, Word};
    use crate::window::{Front, ScreenArea};
    use serde_json::{Value, json};
    use std::error::Error;
    use std::time::{Duration, UNIX_EPOCH};

    type TestResult = Result<(), Box<dyn Error>>;

    /// A game window in front whose picture is `pixels` grey values in one row.
    struct FakeScreen(Vec<u8>);

    impl Screen for FakeScreen {
        fn front(&self) -> Result<Option<Front>, Failure> {
            Ok(Some(Front {
                id: 1,
                title: "Path of Exile 2".into(),
                image: Some("PathOfExile.exe".into()),
                minimised: false,
                client: ScreenArea {
                    x: 0,
                    y: 0,
                    w: 2,
                    h: 1,
                },
            }))
        }

        fn copy(&self, _area: ScreenArea) -> Result<Picture, Failure> {
            let bytes: Vec<u8> = self.0.iter().flat_map(|value| [*value; 4]).collect();
            u32::try_from(self.0.len())
                .ok()
                .and_then(|width| Picture::new(width, 1, bytes))
                .ok_or_else(|| Failure::new(ErrorCode::CaptureFailed, "fake"))
        }
    }

    /// A recogniser that reads one word, or is not there.
    enum FakeReader {
        Word,
        Absent,
        Broken,
        /// The picture of the window alone: the enlarged panel fails.
        WholeOnly,
    }

    impl Reader for FakeReader {
        fn ready(&self) -> Result<(), Failure> {
            match self {
                Self::Word | Self::Broken | Self::WholeOnly => Ok(()),
                Self::Absent => Err(Failure::new(ErrorCode::NoEnglishOcr, "absent")),
            }
        }

        fn read(&self, picture: &Picture) -> Result<Vec<TextLine>, Failure> {
            self.ready()?;
            let is_window = picture.width() == 2;
            if matches!(self, Self::Broken) || (matches!(self, Self::WholeOnly) && !is_window) {
                return Err(Failure::new(ErrorCode::ReaderFailed, "broken"));
            }
            let area = Area {
                x: 0.0,
                y: 0.0,
                w: 2.0,
                h: 1.0,
            };
            let text = "Orb".to_string();
            Ok(TextLine::new(vec![Word { area, text }])
                .into_iter()
                .collect())
        }
    }

    const SHARP: [u8; 2] = [0, 255];
    const FLAT: [u8; 2] = [90, 90];

    /// What a run printed and answered, and whether it left stdin unread.
    struct Ran {
        exit: u8,
        lines: Vec<Value>,
        stdin_left: usize,
    }

    impl Ran {
        /// The member that names each line's kind.
        fn kinds(&self) -> Vec<&str> {
            self.lines
                .iter()
                .filter_map(|line| {
                    ["panel", "words", "done", "ready", "kept", "error"]
                        .into_iter()
                        .find(|kind| line.get(kind).is_some())
                })
                .collect()
        }
    }

    fn ran(
        pixels: [u8; 2],
        reader: FakeReader,
        stdin: &str,
        argv: &[&str],
    ) -> Result<Ran, Box<dyn Error>> {
        let mut verdict = stdin.as_bytes();
        let mut stdout = Vec::new();
        let ports = Ports {
            screen: FakeScreen(pixels.to_vec()),
            reader,
            verdict: &mut verdict,
            stdout: &mut stdout,
        };
        let now = UNIX_EPOCH + Duration::from_millis(1_797_143_712_123);
        let exit = run(ports, argv.iter().map(OsString::from), now);
        let lines = String::from_utf8(stdout)?
            .lines()
            .map(serde_json::from_str)
            .collect::<Result<_, _>>()?;
        Ok(Ran {
            exit,
            lines,
            stdin_left: verdict.len(),
        })
    }

    const GAME: [&str; 2] = ["--game", "poe2"];

    #[test]
    fn a_read_prints_its_lines_then_done_with_the_size_and_exits_0() -> TestResult {
        let ran = ran(SHARP, FakeReader::Word, "keep\n", &GAME)?;
        assert_eq!(ran.kinds(), ["words", "panel", "done"]);
        assert_eq!(
            ran.lines.last(),
            Some(&json!({ "done": true, "w": 2, "h": 1 }))
        );
        assert_eq!((ran.exit, ran.stdin_left), (0, 5));
        Ok(())
    }

    #[test]
    fn the_panel_is_read_once_more_only_where_the_picture_is_a_poe2_window() -> TestResult {
        let data = tempfile::tempdir()?;
        let file = data.path().join("a.png");
        let picture = Picture::new(2, 1, vec![0, 0, 0, 0, 255, 255, 255, 0]).ok_or("a picture")?;
        std::fs::write(&file, png::encode(&picture)?)?;
        let image = ["--image", file.to_str().ok_or("a UTF-8 temp folder")?];
        for (game, panel) in [(None, false), (Some("poe1"), false), (Some("poe2"), true)] {
            let of = game.map_or(Vec::new(), |game| vec!["--game", game]);
            let ran = ran(SHARP, FakeReader::Word, "", &[&image[..], &of].concat())?;
            assert_eq!(ran.kinds().contains(&"panel"), panel, "{game:?}");
        }
        Ok(())
    }

    #[test]
    fn only_the_done_line_of_a_poe2_window_tells_the_rows_of_the_panel() -> TestResult {
        let data = tempfile::tempdir()?;
        let file = data.path().join("a.png");
        let bytes = (0..720)
            .flat_map(|y| vec![if (102..128).contains(&y) { 160 } else { 100 }; 432 * 4])
            .collect();
        let picture = Picture::new(432, 720, bytes).ok_or("a picture")?;
        std::fs::write(&file, png::encode(&picture)?)?;
        let image = ["--image", file.to_str().ok_or("a UTF-8 temp folder")?];
        let done = |game| -> Result<Option<Value>, Box<dyn Error>> {
            let argv = [&image[..], &["--game", game]].concat();
            Ok(ran(SHARP, FakeReader::Word, "", &argv)?.lines.pop())
        };
        let size = json!({ "done": true, "w": 432, "h": 720 });
        let mut with_rows = size.clone();
        with_rows["rows"] = json!([{ "y": 102, "h": 26 }]);
        assert_eq!(done("poe1")?, Some(size));
        assert_eq!(done("poe2")?, Some(with_rows));
        Ok(())
    }

    #[test]
    fn a_failed_read_of_the_panel_leaves_the_lines_of_the_whole_picture() -> TestResult {
        let ran = ran(SHARP, FakeReader::WholeOnly, "", &GAME)?;
        assert_eq!((ran.kinds(), ran.exit), (vec!["words", "done"], 0));
        Ok(())
    }

    #[test]
    fn a_flat_picture_is_bad_picture_and_is_never_read() -> TestResult {
        let ran = ran(FLAT, FakeReader::Broken, "", &GAME)?;
        assert_eq!(ran.lines.len(), 1);
        assert_eq!(ran.lines[0]["error"], "bad-picture");
        assert_eq!(ran.exit, 1);
        Ok(())
    }

    #[test]
    fn check_answers_ready_or_no_english_ocr() -> TestResult {
        let there = ran(SHARP, FakeReader::Word, "", &["--check"])?;
        assert_eq!((there.kinds(), there.exit), (vec!["ready"], 0));
        let absent = ran(SHARP, FakeReader::Absent, "", &["--check"])?;
        assert_eq!(absent.lines[0]["error"], "no-english-ocr");
        assert_eq!(absent.exit, 2);
        Ok(())
    }

    /// Runs a read with `--keep-unsure` on a fresh data folder: the run, and the files it left.
    fn kept(
        pixels: [u8; 2],
        reader: FakeReader,
        stdin: &str,
    ) -> Result<(Ran, usize), Box<dyn Error>> {
        let data = tempfile::tempdir()?;
        let dir = data.path().to_str().ok_or("a UTF-8 temp folder")?;
        let ran = ran(
            pixels,
            reader,
            stdin,
            &["--game", "poe2", "--keep-unsure", dir],
        )?;
        let files = match std::fs::read_dir(data.path().join("vision").join("unsure")) {
            Ok(entries) => entries.count(),
            Err(_) => std::fs::read_dir(data.path())?.count(),
        };
        Ok((ran, files))
    }

    #[test]
    fn only_the_verdict_keep_writes_the_picture() -> TestResult {
        let (ran, files) = kept(SHARP, FakeReader::Word, "keep\n")?;
        assert_eq!(ran.kinds(), ["words", "panel", "done", "kept"]);
        assert_eq!((ran.exit, files), (0, 1));
        for verdict in ["", "drop\n", "KEEP\n", "keep it\n", "\nkeep\n"] {
            let (ran, files) = kept(SHARP, FakeReader::Word, verdict)?;
            assert_eq!(ran.kinds(), ["words", "panel", "done"], "{verdict:?}");
            assert_eq!((ran.exit, files), (0, 0), "{verdict:?}");
        }
        Ok(())
    }

    #[test]
    fn a_bad_picture_can_be_kept_and_a_failed_reader_asks_for_no_verdict() -> TestResult {
        let (flat, files) = kept(FLAT, FakeReader::Word, "keep\n")?;
        assert_eq!(flat.kinds(), ["error", "kept"]);
        assert_eq!((flat.exit, files), (1, 1));
        let (broken, files) = kept(SHARP, FakeReader::Broken, "keep\n")?;
        assert_eq!(broken.kinds(), ["error"]);
        assert_eq!((broken.exit, broken.stdin_left, files), (2, 5, 0));
        Ok(())
    }

    #[test]
    fn a_picture_that_cannot_be_written_is_keep_failed_and_names_no_path() -> TestResult {
        let data = tempfile::tempdir()?;
        // A file where the folder should be.
        std::fs::write(data.path().join("vision"), b"")?;
        let dir = data.path().to_str().ok_or("a UTF-8 temp folder")?;
        let argv = ["--game", "poe2", "--keep-unsure", dir];
        let ran = ran(SHARP, FakeReader::Word, "keep\n", &argv)?;
        assert_eq!(ran.kinds(), ["words", "panel", "done", "error"]);
        let error = ran.lines.last().ok_or("three lines")?;
        assert_eq!(error["error"], "keep-failed");
        assert!(!error["detail"].to_string().contains("vision"));
        assert_eq!(ran.exit, 2);
        Ok(())
    }
}
