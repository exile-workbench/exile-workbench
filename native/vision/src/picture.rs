//! The picture and its judge.

/// Bytes per pixel: blue, green, red, alpha.
pub const PIXEL: usize = 4;
/// A picture whose 1st and 99th luminance percentiles are closer than this is too flat to read:
/// an engineering guess until a bad picture is seen.
const MIN_SPREAD: usize = 24;

/// A pixel's luminance, 0 to 255.
pub(crate) fn luma([blue, green, red, _]: &[u8; PIXEL]) -> usize {
    let [red, green, blue] = [red, green, blue].map(|part| usize::from(*part));
    (red * 299 + green * 587 + blue * 114) / 1000
}

/// A BGRA picture, rows top to bottom, its size and bytes agreeing.
#[derive(Clone, PartialEq, Eq)]
pub struct Picture {
    width: u32,
    height: u32,
    bgra: Vec<u8>,
}

impl std::fmt::Debug for Picture {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Picture({}x{})", self.width, self.height)
    }
}

impl Picture {
    /// The picture, `None` when it is empty or `bgra` is not `width * height` pixels. Every pixel
    /// becomes opaque: a screen copy leaves the alpha byte 0.
    pub fn new(width: u32, height: u32, mut bgra: Vec<u8>) -> Option<Self> {
        let pixels = usize::try_from(width)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?;
        if pixels == 0 || pixels.checked_mul(PIXEL)? != bgra.len() {
            return None;
        }
        for [_, _, _, alpha] in bgra.as_chunks_mut::<PIXEL>().0 {
            *alpha = u8::MAX;
        }
        Some(Self {
            width,
            height,
            bgra,
        })
    }

    /// The width in pixels.
    pub fn width(&self) -> u32 {
        self.width
    }

    /// The height in pixels.
    pub fn height(&self) -> u32 {
        self.height
    }

    /// The pixels, four bytes each.
    pub fn bgra(&self) -> &[u8] {
        &self.bgra
    }

    /// Too flat to read. A picture of one colour has a spread of 0, so the percentiles cover it.
    pub fn is_flat(&self) -> bool {
        let mut counts = [0usize; 256];
        for pixel in self.bgra.as_chunks::<PIXEL>().0 {
            if let Some(count) = counts.get_mut(luma(pixel)) {
                *count += 1;
            }
        }
        let total = self.bgra.len() / PIXEL;
        // The lowest luminance with at least `percent` % of the pixels at or below it: as many levels
        // lie under it as hold fewer together.
        let percentile = |percent: usize| {
            let mut seen = 0;
            counts
                .iter()
                .take_while(|count| {
                    seen += **count;
                    seen * 100 < total * percent
                })
                .count()
        };
        percentile(99) - percentile(1) < MIN_SPREAD
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 100 x 10 grey picture whose first `bright` pixels are `level`, the rest 100.
    fn grey(bright: usize, level: u8) -> Option<Picture> {
        let bytes = (0..1000)
            .flat_map(|at| {
                let value = if at < bright { level } else { 100 };
                [value, value, value, 0]
            })
            .collect();
        Picture::new(100, 10, bytes)
    }

    #[test]
    fn a_picture_is_flat_below_a_spread_of_24_between_the_1st_and_the_99th_percentile() {
        let flat = |bright, level| grey(bright, level).map(|picture| picture.is_flat());
        assert_eq!(flat(0, 100), Some(true));
        assert_eq!(flat(500, 123), Some(true));
        assert_eq!(flat(500, 124), Some(false));
        // 1 % of outliers is no spread, one pixel more is.
        assert_eq!(flat(10, 255), Some(true));
        assert_eq!(flat(11, 255), Some(false));
    }

    #[test]
    fn a_picture_needs_the_bytes_of_its_size_and_becomes_opaque() {
        assert_eq!(Picture::new(2, 1, vec![0; 7]), None);
        assert_eq!(Picture::new(0, 1, Vec::new()), None);
        assert_eq!(Picture::new(u32::MAX, u32::MAX, vec![0; 4]), None);
        assert_eq!(
            Picture::new(1, 1, vec![1, 2, 3, 0]).map(|picture| picture.bgra().to_vec()),
            Some(vec![1, 2, 3, 255])
        );
    }
}
