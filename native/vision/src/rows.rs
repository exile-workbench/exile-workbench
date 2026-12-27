//! Where the rows of PoE2's Runeshape Combinations panel stand, by their parchment and not by their text: a row the
//! recogniser did not read is still counted.
use crate::panel::{HEIGHT, TOP, scaled};
use crate::picture::{PIXEL, Picture, luma};

/// The strip of bare parchment between a row's text and its right end, in a window of 1440 lines.
const LEFT: f64 = 714.0;
const RIGHT: f64 = 722.0;
/// The panel's own ground in that strip, beside the title: the same picture whatever the list holds.
const GROUND: f64 = 40.0;
/// Under the title: the first row starts at 198 at the least.
const FIRST: f64 = 196.0;
/// Parchment is so many hundredths brighter than that ground, the ground beside and below the rows is not. At 109 no row
/// too many and none too few in 42 pictures, each at 7 heights, brightness 0.85 to 1.2 and gamma 0.8 to 1.2 (27.12.2026).
const PARCHMENT: usize = 109;
/// A dark stroke across the parchment is lower than this.
const STROKE: f64 = 6.0;
/// Two halves of one row, parted by the seam between its two lines, are 97 together; two rows are 111 at least.
const TOGETHER: f64 = 98.0;
/// A whole row is 41 lines of parchment at the least. A row cut by the panel's edge is lower.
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

/// The rows of the panel's place in a window's `picture`, top down; of no meaning where the panel is not open.
pub fn bands(picture: &Picture) -> Vec<Band> {
    let side = scaled(picture.height());
    let strip = strip_of(picture);
    let ground: Vec<usize> = strip.iter().take(side(GROUND)).copied().collect();
    let Some(ground) = middle(ground) else {
        return Vec::new();
    };
    let bright = strip
        .iter()
        .zip(side(TOP)..)
        .filter(|(luma, y)| *y >= side(FIRST) && **luma * 100 > ground * PARCHMENT)
        .map(|(_, y)| Band { y, h: 1 });
    let whole = joined(bright, |last, next| {
        next.y - (last.y + last.h) < side(STROKE)
    });
    let mut rows = joined(whole, |last, next| {
        next.y + next.h - last.y <= side(TOGETHER)
    });
    rows.retain(|band| (side(LOWEST)..=side(TALLEST)).contains(&band.h));
    rows
}

/// The middle luminance of the strip in each line of the panel's place; empty in a window with no room for it.
fn strip_of(picture: &Picture) -> Vec<usize> {
    let side = scaled(picture.height());
    let Some(row) = usize::try_from(picture.width())
        .ok()
        .and_then(|width| width.checked_mul(PIXEL))
    else {
        return Vec::new();
    };
    picture
        .bgra()
        .chunks_exact(row)
        .skip(side(TOP))
        .take(side(HEIGHT))
        .map_while(|line| line.get(side(LEFT) * PIXEL..side(RIGHT) * PIXEL))
        .map_while(|line| middle(line.as_chunks::<PIXEL>().0.iter().map(luma).collect()))
        .collect()
}

/// The bands with each run of neighbours that `are_one` made into one.
fn joined(
    bands: impl IntoIterator<Item = Band>,
    are_one: impl Fn(Band, Band) -> bool,
) -> Vec<Band> {
    let mut whole: Vec<Band> = Vec::new();
    for next in bands {
        match whole.last_mut() {
            Some(last) if are_one(*last, next) => last.h = next.y + next.h - last.y,
            _ => whole.push(next),
        }
    }
    whole
}

/// The value in the middle: a speck in the strip does not move it.
fn middle(mut values: Vec<usize>) -> Option<usize> {
    values.sort_unstable();
    values.get(values.len() / 2).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    const GREY: u8 = 100;
    /// The place beside the strip: brighter than any parchment, and none of it.
    const BESIDE: u8 = 250;

    /// The bands of a window of `height` lines whose ground is `GREY`; `spots` are the top, the height and the grey of
    /// lighter or darker places in the strip, all at 1440 lines, a later one over an earlier.
    fn found(height: u32, spots: &[(u32, u32, u8)]) -> Option<Vec<(usize, usize)>> {
        let width = height * 6 / 10;
        let bytes = (0..height)
            .flat_map(|y| {
                let at = y * 1440 / height;
                let in_strip = spots
                    .iter()
                    .rev()
                    .find(|(top, h, _)| (*top..top + h).contains(&at))
                    .map_or(GREY, |(_, _, grey)| *grey);
                (0..width).flat_map(move |x| {
                    let is_strip = (714..722).contains(&(x * 1440 / height));
                    [if is_strip { in_strip } else { BESIDE }; PIXEL]
                })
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
        let rows = [
            (204, 96, 120),
            (312, 96, 120),
            (528, 52, 120),
            (592, 52, 120),
        ];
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
    fn parchment_is_told_by_the_panels_own_ground_not_by_its_brightness() {
        let row = |grey| found(1440, &[(204, 52, grey)]);
        assert_eq!(row(GREY + 10), Some(vec![(204, 52)]));
        assert_eq!(row(GREY + 9), Some(Vec::new()));
        // The same row where the ground beside the title is brighter too.
        assert_eq!(
            found(1440, &[(140, 40, 130), (204, 52, 130)]),
            Some(Vec::new())
        );
    }

    #[test]
    fn a_seam_between_the_two_lines_of_a_row_does_not_part_it() {
        for seam in 6..=9 {
            assert_eq!(
                found(1440, &[(204, 96, 120), (249, seam, 90), (312, 52, 120)]),
                Some(vec![(204, 96), (312, 52)]),
                "a seam of {seam}"
            );
        }
        // Two rows of one line stand as near and are two.
        assert_eq!(
            found(1440, &[(204, 52, 120), (265, 52, 120)]),
            Some(vec![(204, 52), (265, 52)])
        );
    }

    #[test]
    fn a_cut_row_a_bright_wall_the_title_and_a_place_under_the_panel_are_no_rows() {
        assert_eq!(
            found(
                1440,
                &[
                    (150, 20, 120),
                    (185, 10, 120),
                    (204, 20, 120),
                    (330, 300, 120),
                    (1010, 52, 120)
                ]
            ),
            Some(Vec::new())
        );
        // A bright place beside the title is no part of the row under it.
        assert_eq!(
            found(1440, &[(185, 10, 120), (204, 52, 120)]),
            Some(vec![(204, 52)])
        );
    }

    #[test]
    fn a_dark_speck_in_the_strip_hides_no_row() -> Result<(), String> {
        let (width, height) = (864usize, 1440usize);
        let bytes = (0..width * height)
            .flat_map(|at| {
                let (x, y) = (at % width, at / width);
                let is_row = (204..256).contains(&y) && x != 717;
                [if is_row { 120 } else { GREY }; PIXEL]
            })
            .collect();
        let picture = Picture::new(864, 1440, bytes).ok_or("a picture")?;
        assert_eq!(bands(&picture), [Band { y: 204, h: 52 }]);
        Ok(())
    }

    #[test]
    fn a_window_too_narrow_for_the_panel_has_none() -> Result<(), String> {
        let picture = Picture::new(100, 1440, vec![200; 100 * 1440 * PIXEL]).ok_or("a picture")?;
        assert_eq!(bands(&picture), []);
        Ok(())
    }
}
