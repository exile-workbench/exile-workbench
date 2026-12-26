//! The command line (S9 R6): `--data-dir <abs> --backup-dir <dir> --game poe1|poe2`, each once,
//! and the operator's switch `--no-cap` (R38), nothing else. The backup folder is judged by the
//! target guard, not here (R43).
use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::PathBuf;

const DATA_DIR: &str = "--data-dir";
const BACKUP_DIR: &str = "--backup-dir";
const GAME: &str = "--game";
const NO_CAP: &str = "--no-cap";

/// Whether R38's cap holds this run. S10's job never passes `--no-cap`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cap {
    /// The daily run: at most the cap of archive and vision bytes.
    Capped,
    /// An operator's catch-up run: every closed file, `deferred` 0.
    Uncapped,
}

/// A game whose store the program copies: every path it builds comes from [`Game::folder`] (S26 R2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Game {
    /// Path of Exile 1.
    Poe1,
    /// Path of Exile 2.
    Poe2,
}

impl Game {
    /// The game's folder name, also its part of a state file's name.
    pub fn folder(self) -> &'static str {
        match self {
            Self::Poe1 => "poe1",
            Self::Poe2 => "poe2",
        }
    }

    /// The game whose folder is `name`.
    fn named(name: &OsStr) -> Option<Self> {
        [Self::Poe1, Self::Poe2]
            .into_iter()
            .find(|game| name == game.folder())
    }
}

/// The parsed command line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    /// The data folder, absolute.
    pub data_dir: PathBuf,
    /// The backup folder, as given: the target guard judges it.
    pub backup_dir: PathBuf,
    /// The game whose files are copied.
    pub game: Game,
    /// `--no-cap` given or not.
    pub cap: Cap,
}

/// Why the command line was refused: `backup.bad_args`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArgsError {
    /// An argument that is not one of the three flags.
    Unknown(String),
    /// A flag with no value after it.
    MissingValue(&'static str),
    /// A flag given twice.
    Repeated(&'static str),
    /// A flag never given.
    Missing(&'static str),
    /// `--game` other than `poe1` or `poe2`.
    Game(String),
    /// `--data-dir` not absolute.
    DataDirNotAbsolute(PathBuf),
}

impl fmt::Display for ArgsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unknown(arg) => write!(f, "unknown argument {arg}"),
            Self::MissingValue(flag) => write!(f, "{flag} needs a value"),
            Self::Repeated(flag) => write!(f, "{flag} given twice"),
            Self::Missing(flag) => write!(f, "{flag} is required"),
            Self::Game(game) => write!(f, "--game {game}: only poe1 and poe2 are backed up"),
            Self::DataDirNotAbsolute(dir) => {
                write!(f, "--data-dir {} is not absolute", dir.display())
            }
        }
    }
}

impl std::error::Error for ArgsError {}

/// Parses the arguments after the program name.
pub fn parse(argv: impl IntoIterator<Item = OsString>) -> Result<Args, ArgsError> {
    let mut data = None;
    let mut backup = None;
    let mut game = None;
    let mut cap = Cap::Capped;
    let mut argv = argv.into_iter();
    while let Some(arg) = argv.next() {
        if arg.to_str() == Some(NO_CAP) {
            if cap == Cap::Uncapped {
                return Err(ArgsError::Repeated(NO_CAP));
            }
            cap = Cap::Uncapped;
            continue;
        }
        let flag = match arg.to_str() {
            Some(DATA_DIR) => DATA_DIR,
            Some(BACKUP_DIR) => BACKUP_DIR,
            Some(GAME) => GAME,
            _ => return Err(ArgsError::Unknown(arg.to_string_lossy().into_owned())),
        };
        let value = match argv.next() {
            Some(value) if !value.to_string_lossy().starts_with("--") => value,
            _ => return Err(ArgsError::MissingValue(flag)),
        };
        let slot = match flag {
            DATA_DIR => &mut data,
            BACKUP_DIR => &mut backup,
            _ => &mut game,
        };
        if slot.replace(value).is_some() {
            return Err(ArgsError::Repeated(flag));
        }
    }
    let data_dir = PathBuf::from(data.ok_or(ArgsError::Missing(DATA_DIR))?);
    let backup_dir = PathBuf::from(backup.ok_or(ArgsError::Missing(BACKUP_DIR))?);
    let game = game.ok_or(ArgsError::Missing(GAME))?;
    let game =
        Game::named(&game).ok_or_else(|| ArgsError::Game(game.to_string_lossy().into_owned()))?;
    if !data_dir.is_absolute() {
        return Err(ArgsError::DataDirNotAbsolute(data_dir));
    }
    Ok(Args {
        data_dir,
        backup_dir,
        game,
        cap,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{archive, state, vision};
    use std::path::Path;

    fn parse_strs(argv: &[&str]) -> Result<Args, ArgsError> {
        parse(argv.iter().map(OsString::from))
    }

    #[test]
    fn the_three_flags_parse_once_each_and_a_missing_value_an_unknown_flag_a_repeated_flag_or_game_poe3_answer_bad_args()
     {
        let full = [
            "--game",
            "poe2",
            "--backup-dir",
            r"E:\bk",
            "--data-dir",
            r"D:\ew\data",
        ];
        assert_eq!(
            parse_strs(&full),
            Ok(Args {
                data_dir: PathBuf::from(r"D:\ew\data"),
                backup_dir: PathBuf::from(r"E:\bk"),
                game: Game::Poe2,
                cap: Cap::Capped,
            })
        );
        let data = ["--data-dir", r"D:\ew\data", "--game", "poe2"];
        assert_eq!(
            parse_strs(&[&data[..], &["--backup-dir"]].concat()),
            Err(ArgsError::MissingValue(BACKUP_DIR))
        );
        assert_eq!(
            parse_strs(&[&data[..], &["--backup-dir", "--x"]].concat()),
            Err(ArgsError::MissingValue(BACKUP_DIR))
        );
        assert_eq!(
            parse_strs(&[&full[..], &["--verbose"]].concat()),
            Err(ArgsError::Unknown("--verbose".into()))
        );
        assert_eq!(
            parse_strs(&[&full[..], &["--game", "poe2"]].concat()),
            Err(ArgsError::Repeated(GAME))
        );
        assert_eq!(
            parse_strs(&[
                "--data-dir",
                r"D:\a",
                "--backup-dir",
                r"E:\b",
                "--game",
                "poe3"
            ]),
            Err(ArgsError::Game("poe3".into()))
        );
        assert_eq!(parse_strs(&data), Err(ArgsError::Missing(BACKUP_DIR)));
        assert_eq!(parse_strs(&[]), Err(ArgsError::Missing(DATA_DIR)));
        assert_eq!(
            parse_strs(&[
                "--data-dir",
                "data",
                "--backup-dir",
                r"E:\b",
                "--game",
                "poe2"
            ]),
            Err(ArgsError::DataDirNotAbsolute(PathBuf::from("data")))
        );
    }

    fn argv(game: &str) -> Vec<&str> {
        vec![
            "--data-dir",
            r"D:\a",
            "--backup-dir",
            r"E:\b",
            "--game",
            game,
        ]
    }

    #[test]
    fn game_poe1_and_game_poe2_parse_once_each_and_game_poe3_answers_bad_args_naming_both_games() {
        for (name, game) in [("poe1", Game::Poe1), ("poe2", Game::Poe2)] {
            assert_eq!(
                parse_strs(&argv(name)),
                Ok(Args {
                    data_dir: PathBuf::from(r"D:\a"),
                    backup_dir: PathBuf::from(r"E:\b"),
                    game,
                    cap: Cap::Capped,
                })
            );
            assert_eq!(
                parse_strs(&[&argv(name)[..], &["--game", name]].concat()),
                Err(ArgsError::Repeated(GAME))
            );
        }
        for name in ["poe3", "POE1", "poe1 ", ""] {
            assert_eq!(
                parse_strs(&argv(name)),
                Err(ArgsError::Game(name.to_string()))
            );
        }
        assert_eq!(
            ArgsError::Game("poe3".into()).to_string(),
            "--game poe3: only poe1 and poe2 are backed up"
        );
    }

    #[test]
    fn no_cap_anywhere_once_turns_the_cap_off_takes_no_value_and_twice_answers_bad_args() {
        let uncapped = |argv: &[&str]| parse_strs(argv).map(|args| args.cap);
        assert_eq!(uncapped(&argv("poe1")), Ok(Cap::Capped));
        assert_eq!(
            uncapped(&[&argv("poe1")[..], &["--no-cap"]].concat()),
            Ok(Cap::Uncapped)
        );
        assert_eq!(
            uncapped(&[&["--no-cap"][..], &argv("poe1")[..]].concat()),
            Ok(Cap::Uncapped)
        );
        assert_eq!(
            uncapped(&[&argv("poe1")[..], &["--no-cap", "--no-cap"]].concat()),
            Err(ArgsError::Repeated(NO_CAP))
        );
        assert_eq!(
            uncapped(&[&argv("poe1")[..], &["--no-cap", "1"]].concat()),
            Err(ArgsError::Unknown("1".into()))
        );
        assert_eq!(
            uncapped(&[
                "--data-dir",
                r"D:\a",
                "--backup-dir",
                "--no-cap",
                "--game",
                "poe1"
            ]),
            Err(ArgsError::MissingValue(BACKUP_DIR))
        );
    }

    #[test]
    fn game_poe2_and_game_poe1_name_the_folder_poe2_and_poe1_and_every_poe2_path_equals_the_m2_string()
     {
        let paths = |game: Game| -> Vec<String> {
            let (data, backup) = (Path::new(r"D:\ew\data"), Path::new(r"E:\bk"));
            [
                state::source(data, game),
                state::wal(data, game),
                state::dir(backup, game).join(state::day_file(game, "2026-10-30")),
                archive::source_root(data, game),
                archive::dest_root(backup, game),
                vision::source_dir(data, game),
                vision::dest_dir(backup, game),
            ]
            .iter()
            .map(|path| path.display().to_string())
            .collect()
        };
        let m2 = [
            r"D:\ew\data\state-poe2.db",
            r"D:\ew\data\state-poe2.db-wal",
            r"E:\bk\poe2\state\state-poe2-2026-10-30.db",
            r"D:\ew\data\archive\poe2",
            r"E:\bk\poe2\archive",
            r"D:\ew\data\vision\poe2",
            r"E:\bk\poe2\vision",
        ];
        assert_eq!(Game::Poe2.folder(), "poe2");
        assert_eq!(paths(Game::Poe2), m2);
        assert_eq!(Game::Poe1.folder(), "poe1");
        assert_eq!(
            paths(Game::Poe1),
            m2.map(|path| path.replace("poe2", "poe1"))
        );
    }
}
