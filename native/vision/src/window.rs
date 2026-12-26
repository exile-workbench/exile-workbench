//! The picture of the game window (S39 R5): the [`Screen`] port and the rule over it.
use crate::args::Game;
use crate::output::{ErrorCode, Failure};
use crate::picture::Picture;

/// A rectangle of the screen in physical pixels. A monitor left of the first one has a negative `x`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScreenArea {
    /// The left edge.
    pub x: i32,
    /// The top edge.
    pub y: i32,
    /// The width, 0 or more.
    pub w: i32,
    /// The height, 0 or more.
    pub h: i32,
}

/// The foreground window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Front {
    /// The window's handle value: two windows may share a title.
    pub id: usize,
    /// Its title.
    pub title: String,
    /// The file name of the program it belongs to, `None` when Windows does not name it.
    pub image: Option<String>,
    /// Minimised or not.
    pub minimised: bool,
    /// Its client rectangle on the screen.
    pub client: ScreenArea,
}

/// The game's client programs, lower-cased: the overlay's `GAME_IMAGES`, held equal by a test. One
/// program serves both games, the title tells which.
const GAME_IMAGES: [&str; 6] = [
    "pathofexile.exe",
    "pathofexile_x64.exe",
    "pathofexile_kg.exe",
    "pathofexile_x64_kg.exe",
    "pathofexilesteam.exe",
    "pathofexile_x64steam.exe",
];

impl Front {
    /// R5: a window of a game client with the game's exact title, not minimised. Another program's
    /// window of that title, a folder named like the game, is never the game.
    fn shows(&self, game: Game) -> bool {
        let is_client = self
            .image
            .as_ref()
            .is_some_and(|image| GAME_IMAGES.contains(&image.to_lowercase().as_str()));
        is_client && self.title == game.title() && !self.minimised
    }
}

/// The screen port.
pub trait Screen {
    /// The foreground window, `None` when there is none.
    fn front(&self) -> Result<Option<Front>, Failure>;
    /// A copy of `area` of the screen.
    fn copy(&self, area: ScreenArea) -> Result<Picture, Failure>;
}

/// A picture of the client rectangle of `game`'s window, taken only while that window is the
/// foreground window, before the copy and after it: a window switched to in between is never read.
pub fn photograph(screen: &impl Screen, game: Game) -> Result<Picture, Failure> {
    let front = screen
        .front()?
        .filter(|front| front.shows(game))
        .ok_or_else(|| {
            Failure::new(
                ErrorCode::NotInFront,
                "the game window is not the foreground window",
            )
        })?;
    let picture = screen.copy(front.client)?;
    if screen.front()?.as_ref() == Some(&front) {
        Ok(picture)
    } else {
        Err(Failure::new(
            ErrorCode::NotInFront,
            "the game window changed while the picture was taken",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;

    /// Answers `fronts` in turn and records every copied area.
    struct FakeScreen {
        fronts: RefCell<VecDeque<Option<Front>>>,
        copied: Cell<Option<ScreenArea>>,
    }

    impl FakeScreen {
        fn new(fronts: impl IntoIterator<Item = Option<Front>>) -> Self {
            Self {
                fronts: RefCell::new(fronts.into_iter().collect()),
                copied: Cell::new(None),
            }
        }
    }

    impl Screen for FakeScreen {
        fn front(&self) -> Result<Option<Front>, Failure> {
            Ok(self.fronts.borrow_mut().pop_front().flatten())
        }

        fn copy(&self, area: ScreenArea) -> Result<Picture, Failure> {
            self.copied.set(Some(area));
            Picture::new(1, 1, vec![0; 4])
                .ok_or_else(|| Failure::new(ErrorCode::CaptureFailed, "fake"))
        }
    }

    const SECOND_MONITOR: ScreenArea = ScreenArea {
        x: -1920,
        y: 31,
        w: 1920,
        h: 1049,
    };

    fn window(title: &str) -> Front {
        Front {
            id: 7,
            title: title.into(),
            image: Some("PathOfExileSteam.exe".into()),
            minimised: false,
            client: SECOND_MONITOR,
        }
    }

    fn refusal(screen: &FakeScreen, game: Game) -> Option<ErrorCode> {
        photograph(screen, game).err().map(|failure| failure.code)
    }

    #[test]
    fn with_another_window_in_front_the_answer_is_not_in_front_and_no_picture_is_taken() {
        let minimised = Front {
            minimised: true,
            ..window("Path of Exile")
        };
        let others = [
            None,
            Some(minimised),
            Some(window("Path of Exile 2")),
            Some(window("Path of Exile - Trade - Browser")),
            Some(window("path of exile")),
        ];
        for other in others {
            let screen = FakeScreen::new([other.clone()]);
            assert_eq!(
                refusal(&screen, Game::Poe1),
                Some(ErrorCode::NotInFront),
                "{other:?}"
            );
            assert_eq!(screen.copied.get(), None, "{other:?}");
        }
    }

    #[test]
    fn a_window_of_another_program_with_the_games_title_is_never_pictured() {
        for image in [
            Some("explorer.exe"),
            Some("chrome.exe"),
            Some("PathOfExile.exe.exe"),
            None,
        ] {
            let image = image.map(String::from);
            let foreign = Front {
                image: image.clone(),
                ..window("Path of Exile 2")
            };
            let screen = FakeScreen::new([Some(foreign.clone()), Some(foreign)]);
            assert_eq!(
                refusal(&screen, Game::Poe2),
                Some(ErrorCode::NotInFront),
                "{image:?}"
            );
            assert_eq!(screen.copied.get(), None, "{image:?}");
        }
    }

    #[test]
    fn the_client_programs_are_the_overlays_list() {
        let overlay = include_str!("../../../apps/overlay/src/main/game-choice/detect.ts");
        let list = overlay
            .split_once("const GAME_IMAGES: readonly string[] = [")
            .and_then(|(_, rest)| rest.split_once(']'))
            .map(|(list, _)| list.split('\'').skip(1).step_by(2).collect::<Vec<_>>());
        assert_eq!(list, Some(GAME_IMAGES.to_vec()));
    }

    #[test]
    fn the_client_rectangle_of_the_game_in_front_is_copied() {
        let game = || Some(window("Path of Exile 2"));
        let screen = FakeScreen::new([game(), game()]);
        assert_eq!(refusal(&screen, Game::Poe2), None);
        assert_eq!(screen.copied.get(), Some(SECOND_MONITOR));
    }

    #[test]
    fn a_window_that_took_the_front_or_moved_during_the_copy_drops_the_picture() {
        let game = || window("Path of Exile");
        let moved = Front {
            client: ScreenArea {
                x: 0,
                ..SECOND_MONITOR
            },
            ..game()
        };
        let twin = Front { id: 8, ..game() };
        for after in [None, Some(window("Chat")), Some(twin), Some(moved)] {
            let screen = FakeScreen::new([Some(game()), after.clone()]);
            assert_eq!(
                refusal(&screen, Game::Poe1),
                Some(ErrorCode::NotInFront),
                "{after:?}"
            );
        }
    }
}
