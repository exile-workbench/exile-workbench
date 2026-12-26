//! Windows' text recognition (`Windows.Media.Ocr`) behind the [`Reader`] port (S39 R8).
use crate::output::{ErrorCode, Failure};
use crate::picture::Picture;
use crate::png::bitmap_of;
use crate::reader::{Area, Reader, TextLine, Word};
use windows::Globalization::Language;
use windows::Media::Ocr::{OcrEngine, OcrResult};
use windows::core::{Error, HSTRING, Result as WindowsResult};

/// The one language read, never the user's profile languages: the Russian recogniser answers
/// Cyrillic letters for English names (S39, the probe).
const LANGUAGE: &str = "en-US";

/// The recogniser that comes with Windows.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowsOcr;

fn reader_failed(error: &Error) -> Failure {
    Failure::windows(ErrorCode::ReaderFailed, "Windows.Media.Ocr", error)
}

fn engine() -> Result<OcrEngine, Failure> {
    let language = Language::CreateLanguage(&HSTRING::from(LANGUAGE))
        .map_err(|error| reader_failed(&error))?;
    if !OcrEngine::IsLanguageSupported(&language).map_err(|error| reader_failed(&error))? {
        return Err(Failure::new(
            ErrorCode::NoEnglishOcr,
            "Windows has no English (United States) text recognition",
        ));
    }
    OcrEngine::TryCreateFromLanguage(&language).map_err(|error| reader_failed(&error))
}

fn lines_of(result: &OcrResult) -> WindowsResult<Vec<TextLine>> {
    let mut lines = Vec::new();
    for line in result.Lines()? {
        let mut words = Vec::new();
        for word in line.Words()? {
            let rect = word.BoundingRect()?;
            words.push(Word {
                area: Area {
                    x: rect.X.max(0.0),
                    y: rect.Y.max(0.0),
                    w: rect.Width,
                    h: rect.Height,
                },
                text: word.Text()?.to_string_lossy(),
            });
        }
        lines.extend(TextLine::new(words));
    }
    Ok(lines)
}

impl Reader for WindowsOcr {
    fn ready(&self) -> Result<(), Failure> {
        engine().map(|_| ())
    }

    fn read(&self, picture: &Picture) -> Result<Vec<TextLine>, Failure> {
        let engine = engine()?;
        let read = || lines_of(&engine.RecognizeAsync(&bitmap_of(picture)?)?.join()?);
        read().map_err(|error| reader_failed(&error))
    }
}
