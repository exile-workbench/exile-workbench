//! The place of PoE2's Runeshape Combinations panel, cut out of a window's picture and enlarged: at its
//! own size the recogniser loses the counts of the rows (`1x` read as `nx`, or not at all).
use crate::picture::{PIXEL, Picture};
use crate::reader::{Area, TextLine, Word};

/// The window height the place was measured in. The game scales its panels with the height.
const MEASURED_HEIGHT: f64 = 1440.0;
/// A length measured there, in the pixels of a window of `height` lines.
pub(crate) fn scaled(height: u32) -> impl Fn(f64) -> usize {
    let scale = f64::from(height) / MEASURED_HEIGHT;
    // A place in a picture: far below 2^53 and never negative.
    move |length| (length * scale).round() as usize
}
/// The place in such a window: the panel stands at the left edge.
pub(crate) const TOP: f64 = 140.0;
const WIDTH: f64 = 780.0;
pub(crate) const HEIGHT: f64 = 860.0;
/// The window height whose text the recogniser reads whole: 1.5 times the measured one (27.12.2026).
const READ_HEIGHT: f64 = 2160.0;
/// A window of 720 lines. A lower one is no text any more, and its cut stays small.
const MOST: f64 = 3.0;

/// The enlarged place, and how its pixels lie in the window's picture.
#[derive(Debug)]
pub struct Panel {
    /// What the recogniser reads.
    pub picture: Picture,
    top: f32,
    factor: f32,
}

/// One pixel of the enlarged picture along one side: its two nearest of the source, and the share of the second in 256ths.
struct Sample {
    near: usize,
    next: usize,
    share: u32,
}

/// `length` source pixels as the samples of an enlarged side.
fn samples(length: usize, factor: f64) -> impl Iterator<Item = Sample> {
    // Both are a picture's side: the casts are exact, and a negative one saturates to 0.
    let last = length.saturating_sub(1);
    let count = (length as f64 * factor).round() as usize;
    (0..count).map(move |at| {
        let place = ((at as f64 + 0.5) / factor - 0.5).clamp(0.0, last as f64);
        let near = place as usize;
        Sample {
            near,
            next: (near + 1).min(last),
            share: (place.fract() * 256.0) as u32,
        }
    })
}

fn mixed(a: u8, b: u8, share: u32) -> u8 {
    // A mean of two bytes: the cast cannot truncate.
    ((u32::from(a) * (256 - share) + u32::from(b) * share) >> 8) as u8
}

/// The panel's place in a window, in its pixels, and how many times it is enlarged.
#[derive(Debug, PartialEq)]
struct Place {
    top: usize,
    width: usize,
    height: usize,
    factor: f64,
}

impl Place {
    fn of(width: u32, height: u32) -> Option<Self> {
        let side = scaled(height);
        Some(Self {
            top: side(TOP),
            width: side(WIDTH).min(usize::try_from(width).ok()?),
            height: side(HEIGHT),
            factor: (READ_HEIGHT / f64::from(height)).clamp(1.0, MOST),
        })
    }
}

impl Panel {
    /// The panel's place in a window's `picture`, `None` when the picture has no room for one.
    pub fn cut(picture: &Picture) -> Option<Self> {
        let place = Place::of(picture.width(), picture.height())?;
        let row = usize::try_from(picture.width()).ok()?.checked_mul(PIXEL)?;
        let rows: Vec<&[u8]> = picture
            .bgra()
            .chunks_exact(row)
            .skip(place.top)
            .take(place.height)
            .collect();
        let columns: Vec<Sample> = samples(place.width, place.factor).collect();
        let lines: Vec<Sample> = samples(rows.len(), place.factor).collect();
        let mut enlarged = Vec::with_capacity(columns.len() * lines.len() * PIXEL);
        let mut blended = Vec::with_capacity(place.width * PIXEL);
        for line in &lines {
            let (near, next) = (rows.get(line.near)?, rows.get(line.next)?);
            blended.clear();
            blended.extend(
                near.iter()
                    .zip(next.iter())
                    .take(place.width * PIXEL)
                    .map(|(a, b)| mixed(*a, *b, line.share)),
            );
            let pixels = blended.as_chunks::<PIXEL>().0;
            for column in &columns {
                let (near, next) = (pixels.get(column.near)?, pixels.get(column.next)?);
                enlarged.extend(
                    near.iter()
                        .zip(next)
                        .map(|(a, b)| mixed(*a, *b, column.share)),
                );
            }
        }
        Some(Self {
            picture: Picture::new(
                u32::try_from(columns.len()).ok()?,
                u32::try_from(lines.len()).ok()?,
                enlarged,
            )?,
            top: place.top as f32,
            factor: place.factor as f32,
        })
    }

    /// The lines read in [`Self::picture`] where they stand in the window's picture.
    pub fn in_window(&self, lines: &[TextLine]) -> Vec<TextLine> {
        let word = |word: &Word| Word {
            area: Area {
                x: word.area.x / self.factor,
                y: word.area.y / self.factor + self.top,
                w: word.area.w / self.factor,
                h: word.area.h / self.factor,
            },
            text: word.text.clone(),
        };
        lines
            .iter()
            .filter_map(|line| TextLine::new(line.words().iter().map(word).collect()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_place_follows_the_windows_height_and_its_text_is_enlarged_to_one_size() {
        let place = |width, height| {
            Place::of(width, height)
                .map(|place| (place.top, place.width, place.height, place.factor))
        };
        assert_eq!(place(2560, 1440), Some((140, 780, 860, 1.5)));
        assert_eq!(place(1920, 1080), Some((105, 585, 645, 2.0)));
        // 720 lines are enlarged 3 times, lower ones no more than that, and 2160 or more not at all.
        assert_eq!(place(1280, 720), Some((70, 390, 430, 3.0)));
        assert_eq!(place(640, 360), Some((35, 195, 215, 3.0)));
        assert_eq!(place(3840, 2160), Some((210, 1170, 1290, 1.0)));
        assert_eq!(place(7680, 4320), Some((420, 2340, 2580, 1.0)));
        // A window narrower than the panel.
        assert_eq!(place(600, 1440), Some((140, 600, 860, 1.5)));
    }

    /// A 72 x 72 window, its panel's place 39 x 43 from the 7th row on: black but for the place's last 42 rows.
    fn window() -> Option<Picture> {
        let bytes = (0..72 * 72)
            .flat_map(|at| [if at / 72 > 7 { 255 } else { 0 }; PIXEL])
            .collect();
        Picture::new(72, 72, bytes)
    }

    #[test]
    fn the_cut_starts_at_the_panels_top_and_blends_the_pixels_between() -> Result<(), String> {
        let panel = Panel::cut(&window().ok_or("a window")?).ok_or("a panel")?;
        assert_eq!((panel.picture.width(), panel.picture.height()), (117, 129));
        let first_of_rows: Vec<u8> = panel
            .picture
            .bgra()
            .iter()
            .step_by(117 * PIXEL)
            .take(5)
            .copied()
            .collect();
        // Enlarged 3 times, the rows stand at 0, 0, a third, two thirds and 1 of the place's own.
        assert_eq!(first_of_rows, [0, 0, 84, 169, 255]);
        Ok(())
    }

    #[test]
    fn a_picture_of_one_line_has_a_place_of_one_pixel() -> Result<(), String> {
        let line = Picture::new(2, 1, vec![0; 8]).ok_or("a picture")?;
        let panel = Panel::cut(&line).ok_or("a panel")?;
        assert_eq!((panel.picture.width(), panel.picture.height()), (3, 3));
        Ok(())
    }

    #[test]
    fn a_line_is_told_where_it_stands_in_the_window() -> Result<(), String> {
        let panel = Panel::cut(&window().ok_or("a window")?).ok_or("a panel")?;
        let area = Area {
            x: 30.0,
            y: 60.0,
            w: 12.0,
            h: 9.0,
        };
        let text = "1x".to_string();
        let read = TextLine::new(vec![Word { area, text }]).ok_or("a line")?;
        let told = panel.in_window(&[read]);
        assert_eq!(
            told.iter().map(TextLine::area).collect::<Vec<_>>(),
            [Area {
                x: 10.0,
                y: 27.0,
                w: 4.0,
                h: 3.0
            }]
        );
        assert_eq!(told[0].words()[0].text, "1x");
        Ok(())
    }
}
