//! Where the rows of PoE2's Runeshape Combinations panel stand, by their parchment and not by their text: a row the
//! recogniser did not read is still counted.
use crate::panel::{HEIGHT, MEASURED_HEIGHT, TOP};
use crate::picture::{PIXEL, Picture, luma};

/// The strip of bare parchment between a row's text and its right end, in a window of 1440 lines.
const LEFT: f64 = 714.0;
const RIGHT: f64 = 722.0;
/// Rows are brighter than this, the panel's ground beside and below them is darker (27.12.2026, 41 pictures).
const PARCHMENT: usize = 138;
/// A dark stroke across the parchment is lower than this, the ground between two rows is 9 lines or more.
const STROKE: f64 = 6.0;
/// A whole row: 41 to 55 lines of parchment, up to 97 with two lines of text. A row cut by the panel's edge is lower.
const LOWEST: f64 = 36.0;
const TALLEST: f64 = 125.0;

/// One row's parchment in the window's pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Band {
    /// Its first line.
    pub y: usize,
    /// How many lines it has.
    pub h: usize,
}

/// The rows of the panel's place in a window's `picture`, top down; none when the panel is not open there.
pub fn bands(picture: &Picture) -> Vec<Band> {
    let scale = f64::from(picture.height()) / MEASURED_HEIGHT;
    // Places of a picture: far below 2^53 and never negative.
    let side = |value: f64| (value * scale).round() as usize;
    let Some(row) = usize::try_from(picture.width())
        .ok()
        .and_then(|width| width.checked_mul(PIXEL))
    else {
        return Vec::new();
    };
    let strip = side(LEFT) * PIXEL..side(RIGHT) * PIXEL;
    let bright = picture
        .bgra()
        .chunks_exact(row)
        .enumerate()
        .skip(side(TOP))
        .take(side(HEIGHT))
        .filter(|(_, line)| {
            line.get(strip.clone())
                .and_then(middle)
                .is_some_and(|middle| middle > PARCHMENT)
        })
        .map(|(y, _)| y);
    let mut bands: Vec<Band> = Vec::new();
    for y in bright {
        match bands.last_mut() {
            Some(band) if y - (band.y + band.h) < side(STROKE) => band.h = y + 1 - band.y,
            _ => bands.push(Band { y, h: 1 }),
        }
    }
    bands.retain(|band| (side(LOWEST)..=side(TALLEST)).contains(&band.h));
    bands
}

/// The middle luminance of some pixels: a speck in the strip does not move it.
fn middle(pixels: &[u8]) -> Option<usize> {
    let mut lumas: Vec<usize> = pixels.as_chunks::<PIXEL>().0.iter().map(luma).collect();
    lumas.sort_unstable();
    lumas.get(lumas.len() / 2).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A window of `height` lines whose panel ground is 130 and its rows, given at 1440 lines, 160.
    fn found(height: u32, rows: &[(u32, u32)]) -> Option<Vec<(usize, usize)>> {
        let width = height * 6 / 10;
        let bytes = (0..height)
            .flat_map(|y| {
                let at = y * 1440 / height;
                let is_row = rows.iter().any(|(top, h)| (*top..top + h).contains(&at));
                std::iter::repeat_n(if is_row { 160 } else { 130 }, width as usize * PIXEL)
            })
            .collect();
        let picture = Picture::new(width, height, bytes)?;
        Some(
            bands(&picture)
                .iter()
                .map(|band| (band.y, band.h))
                .collect(),
        )
    }

    #[test]
    fn rows_of_one_and_of_two_lines_are_found_at_any_window_height() {
        let rows = [(204, 96), (312, 96), (528, 52), (592, 52)];
        assert_eq!(
            found(1440, &rows),
            Some(vec![(204, 96), (312, 96), (528, 52), (592, 52)])
        );
        assert_eq!(
            found(720, &rows),
            Some(vec![(102, 48), (156, 48), (264, 26), (296, 26)])
        );
    }

    #[test]
    fn a_dark_stroke_across_a_row_does_not_part_it() {
        assert_eq!(found(1440, &[(204, 20), (229, 27)]), Some(vec![(204, 52)]));
    }

    #[test]
    fn a_cut_row_a_bright_wall_and_a_place_outside_the_panel_are_no_rows() {
        assert_eq!(
            found(1440, &[(60, 52), (204, 20), (300, 300), (1100, 52)]),
            Some(Vec::new())
        );
    }

    #[test]
    fn a_window_too_narrow_for_the_panel_has_none() -> Result<(), String> {
        let picture = Picture::new(100, 1440, vec![200; 100 * 1440 * PIXEL]).ok_or("a picture")?;
        assert_eq!(bands(&picture), []);
        Ok(())
    }
}
