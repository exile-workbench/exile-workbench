//! The command line: `--game poe1|poe2` for the game's window, `--image <abs png>` for a picture,
//! with `--game` a picture of that game's whole window, each with an optional
//! `--keep-unsure <abs data dir>`, or `--check` alone.
use crate::output::{ErrorCode, Failure};
use std::ffi::OsString;
use std::path::PathBuf;

const GAME: &str = "--game";
const IMAGE: &str = "--image";
const KEEP_UNSURE: &str = "--keep-unsure";
const CHECK: &str = "--check";

/// A game whose window the program may picture.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Game {
    /// Path of Exile 1.
    Poe1,
    /// Path of Exile 2.
    Poe2,
}

impl Game {
    /// The exact title of the game's window.
    pub fn title(self) -> &'static str {
        match self {
            Self::Poe1 => "Path of Exile",
            Self::Poe2 => "Path of Exile 2",
        }
    }
}

/// Where the picture comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// The window of the game.
    Window(Game),
    /// A PNG file, absolute, and the game whose whole window it shows, when it does.
    Image(PathBuf, Option<Game>),
}

impl Source {
    /// The game whose whole window the picture shows.
    pub fn game(&self) -> Option<Game> {
        match self {
            Self::Window(game) => Some(*game),
            Self::Image(_, game) => *game,
        }
    }
}

/// What the run does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    /// `--check`: answer whether the recogniser is there.
    Check,
    /// One read.
    Read {
        /// The picture's source.
        source: Source,
        /// The data folder of `--keep-unsure`, absolute.
        keep_unsure: Option<PathBuf>,
    },
}

fn bad(detail: impl Into<String>) -> Failure {
    Failure::new(ErrorCode::BadArgs, detail)
}

fn game_of(name: &OsString) -> Result<Game, Failure> {
    match name.to_str() {
        Some("poe1") => Ok(Game::Poe1),
        Some("poe2") => Ok(Game::Poe2),
        _ => Err(bad("--game is poe1 or poe2")),
    }
}

fn absolute(flag: &str, value: OsString) -> Result<PathBuf, Failure> {
    let path = PathBuf::from(value);
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(bad(format!("{flag} needs an absolute path")))
    }
}

/// Parses the arguments after the program name.
pub fn parse(argv: impl IntoIterator<Item = OsString>) -> Result<Command, Failure> {
    let mut game = None;
    let mut image = None;
    let mut keep_unsure = None;
    let mut check = false;
    let mut argv = argv.into_iter();
    while let Some(arg) = argv.next() {
        let (flag, slot) = match arg.to_str() {
            Some(CHECK) if !check => {
                check = true;
                continue;
            }
            Some(GAME) => (GAME, &mut game),
            Some(IMAGE) => (IMAGE, &mut image),
            Some(KEEP_UNSURE) => (KEEP_UNSURE, &mut keep_unsure),
            _ => return Err(bad("an unknown or repeated argument")),
        };
        let value = argv
            .next()
            .ok_or_else(|| bad(format!("{flag} needs a value")))?;
        if slot.replace(value).is_some() {
            return Err(bad(format!("{flag} given twice")));
        }
    }
    let game = game.as_ref().map(game_of).transpose()?;
    let source = match (game, image, check) {
        (None, None, true) if keep_unsure.is_none() => return Ok(Command::Check),
        (Some(game), None, false) => Source::Window(game),
        (game, Some(image), false) => Source::Image(absolute(IMAGE, image)?, game),
        _ => return Err(bad("--game, --image or both, or --check alone")),
    };
    let keep_unsure = keep_unsure
        .map(|dir| absolute(KEEP_UNSURE, dir))
        .transpose()?;
    Ok(Command::Read {
        source,
        keep_unsure,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(argv: &[&str]) -> Result<Command, ErrorCode> {
        parse(argv.iter().map(OsString::from)).map_err(|failure| failure.code)
    }

    fn read(source: Source, keep_unsure: Option<&str>) -> Result<Command, ErrorCode> {
        Ok(Command::Read {
            source,
            keep_unsure: keep_unsure.map(PathBuf::from),
        })
    }

    #[test]
    fn each_form_of_the_contract_parses() {
        let poe2 = Source::Window(Game::Poe2);
        assert_eq!(parsed(&["--check"]), Ok(Command::Check));
        assert_eq!(
            parsed(&["--game", "poe1"]),
            read(Source::Window(Game::Poe1), None)
        );
        assert_eq!(
            parsed(&["--keep-unsure", r"D:\ew", "--game", "poe2"]),
            read(poe2, Some(r"D:\ew"))
        );
        assert_eq!(
            parsed(&["--image", r"D:\a.png"]),
            read(Source::Image(PathBuf::from(r"D:\a.png"), None), None)
        );
        assert_eq!(
            parsed(&["--game", "poe2", "--image", r"D:\a.png"]),
            read(
                Source::Image(PathBuf::from(r"D:\a.png"), Some(Game::Poe2)),
                None
            )
        );
    }

    #[test]
    fn anything_else_is_bad_args() {
        let refused: [&[&str]; 13] = [
            &[],
            &["--game"],
            &["--game", "poe3"],
            &["--game", "poe1", "--game", "poe1"],
            &["--game", "poe3", "--image", r"D:\a.png"],
            &["--image", "a.png"],
            &["--keep-unsure", r"D:\ew"],
            &["--game", "poe1", "--keep-unsure", "ew"],
            &["--check", "--check"],
            &["--check", "--game", "poe1"],
            &["--check", "--keep-unsure", r"D:\ew"],
            // No rectangle and no window from the caller.
            &["--game", "poe1", "--rect", "0,0,1,1"],
            &["poe1"],
        ];
        for argv in refused {
            assert_eq!(parsed(argv), Err(ErrorCode::BadArgs), "{argv:?}");
        }
    }
}
