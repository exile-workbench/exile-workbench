//! The reading port (D-S39-2): another recogniser replaces Windows' behind [`Reader`].
use crate::output::Failure;
use crate::picture::Picture;

/// A box in the picture's pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    /// The left edge.
    pub x: f32,
    /// The top edge.
    pub y: f32,
    /// The width.
    pub w: f32,
    /// The height.
    pub h: f32,
}

impl Area {
    /// The smallest box holding both.
    fn around(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            w: (self.x + self.w).max(other.x + other.w) - x,
            h: (self.y + self.h).max(other.y + other.h) - y,
        }
    }
}

/// One word the reader found.
#[derive(Debug, Clone, PartialEq)]
pub struct Word {
    /// Where it stands.
    pub area: Area,
    /// Its text.
    pub text: String,
}

/// One line of words, never empty.
#[derive(Debug, Clone, PartialEq)]
pub struct TextLine {
    words: Vec<Word>,
    area: Area,
}

impl TextLine {
    /// The line of `words`, `None` when there are none.
    pub fn new(words: Vec<Word>) -> Option<Self> {
        let area = words.iter().map(|word| word.area).reduce(Area::around)?;
        Some(Self { words, area })
    }

    /// The words in the reader's order.
    pub fn words(&self) -> &[Word] {
        &self.words
    }

    /// The box around every word.
    pub fn area(&self) -> Area {
        self.area
    }
}

/// The text recogniser.
pub trait Reader {
    /// Answers `Ok` when the English recogniser is there, else `no-english-ocr`.
    fn ready(&self) -> Result<(), Failure>;
    /// The lines of `picture` in the recogniser's order.
    fn read(&self, picture: &Picture) -> Result<Vec<TextLine>, Failure>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_the_box_around_its_words_and_no_words_are_no_line() {
        let word = |x, y, w, h| Word {
            area: Area { x, y, w, h },
            text: "a".into(),
        };
        let line = TextLine::new(vec![
            word(40.0, 10.0, 5.0, 8.0),
            word(10.0, 12.0, 20.0, 9.0),
        ]);
        assert_eq!(
            line.map(|line| line.area()),
            Some(Area {
                x: 10.0,
                y: 10.0,
                w: 35.0,
                h: 11.0
            })
        );
        assert_eq!(TextLine::new(Vec::new()), None);
    }
}
