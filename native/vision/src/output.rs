//! The stdout lines and the exit codes.
use crate::reader::{Area, TextLine};
use crate::rows::Band;
use serde_json::{Value, json};
use std::io::{self, Write};

/// Why a run ended without its answer: the Rust twin of `VISION_PROGRAM_ERRORS` in
/// `packages/contracts/src/vision/`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    /// The game window is not the foreground window.
    NotInFront,
    /// The picture is too flat to read.
    BadPicture,
    /// The PC has no `en-US` recogniser.
    NoEnglishOcr,
    /// The command line is none of the contract's forms.
    BadArgs,
    /// `--image`: the file is missing or no PNG.
    BadImage,
    /// Windows refused the picture.
    CaptureFailed,
    /// The recogniser failed.
    ReaderFailed,
    /// The verdict was `keep` and the picture was not written.
    KeepFailed,
}

impl ErrorCode {
    /// Every code, in the contract's order.
    pub const ALL: [Self; 8] = [
        Self::NotInFront,
        Self::BadPicture,
        Self::NoEnglishOcr,
        Self::BadArgs,
        Self::BadImage,
        Self::CaptureFailed,
        Self::ReaderFailed,
        Self::KeepFailed,
    ];

    /// The `error` member of the line.
    pub fn name(self) -> &'static str {
        match self {
            Self::NotInFront => "not-in-front",
            Self::BadPicture => "bad-picture",
            Self::NoEnglishOcr => "no-english-ocr",
            Self::BadArgs => "bad-args",
            Self::BadImage => "bad-image",
            Self::CaptureFailed => "capture-failed",
            Self::ReaderFailed => "reader-failed",
            Self::KeepFailed => "keep-failed",
        }
    }

    /// 1 = refused, 2 = did not run.
    pub fn exit(self) -> u8 {
        match self {
            Self::NotInFront | Self::BadPicture => 1,
            Self::NoEnglishOcr
            | Self::BadArgs
            | Self::BadImage
            | Self::CaptureFailed
            | Self::ReaderFailed
            | Self::KeepFailed => 2,
        }
    }
}

/// A run's failure. `detail` never holds a window title, a path or a text that was read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    /// What failed.
    pub code: ErrorCode,
    /// The cause in English.
    pub detail: String,
}

impl Failure {
    /// A failure with its cause.
    pub fn new(code: ErrorCode, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }

    /// A failure of the Windows call `call`: its HRESULT only, the system's text is in the PC's language.
    pub fn windows(code: ErrorCode, call: &str, error: &windows::core::Error) -> Self {
        Self::new(code, format!("{call} answered {:#010x}", error.code().0))
    }
}

/// A coordinate with at most one decimal, a whole one without a fraction: `12`, `210.5`.
fn number(value: f32) -> Value {
    let tenths = (f64::from(value) * 10.0).round();
    if tenths % 10.0 == 0.0 {
        // A picture's side is far below 2^53: the cast is exact.
        json!((tenths / 10.0) as i64)
    } else {
        json!(tenths / 10.0)
    }
}

fn area_members(area: Area) -> serde_json::Map<String, Value> {
    [("x", area.x), ("y", area.y), ("w", area.w), ("h", area.h)]
        .into_iter()
        .map(|(name, value)| (name.to_string(), number(value)))
        .collect()
}

/// The contract's lines.
#[derive(Debug)]
pub enum Line<'a> {
    /// One line of the reader.
    Text(&'a TextLine),
    /// One line of the panel's place, read enlarged.
    Panel(&'a TextLine),
    /// The read ended over a picture of `w` x `h`.
    Done {
        /// The picture's width.
        w: u32,
        /// The picture's height.
        h: u32,
        /// The rows of the reward panel, read or not.
        rows: &'a [Band],
    },
    /// `--check`: the recogniser is there.
    Ready,
    /// The picture was written.
    Kept,
    /// The run ended without its answer.
    Error(&'a Failure),
}

/// The members of a read line: its box and its words.
fn line_members(line: &TextLine) -> serde_json::Map<String, Value> {
    let mut members = area_members(line.area());
    let words = line.words().iter().map(|word| {
        let mut members = area_members(word.area);
        members.insert("text".into(), word.text.as_str().into());
        Value::Object(members)
    });
    members.insert("words".into(), words.collect());
    members
}

impl Line<'_> {
    fn json(&self) -> Value {
        match self {
            Self::Text(line) => Value::Object(line_members(line)),
            Self::Panel(line) => {
                let mut members = line_members(line);
                members.insert("panel".into(), true.into());
                Value::Object(members)
            }
            Self::Done { w, h, rows: [] } => json!({ "done": true, "w": w, "h": h }),
            Self::Done { w, h, rows } => {
                let rows = rows.iter().map(|Band { y, h }| json!({ "y": y, "h": h }));
                json!({ "done": true, "w": w, "h": h, "rows": rows.collect::<Vec<_>>() })
            }
            Self::Ready => json!({ "ready": true }),
            Self::Kept => json!({ "kept": true }),
            Self::Error(failure) => {
                json!({ "error": failure.code.name(), "detail": failure.detail })
            }
        }
    }
}

/// Writes one line and flushes it: the daemon reads it live from a pipe.
pub fn write_line(out: &mut impl Write, line: &Line<'_>) -> io::Result<()> {
    out.write_all(format!("{}\n", line.json()).as_bytes())?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reader::Word;
    use std::error::Error;

    const CONTRACT: &str =
        include_str!("../../../packages/contracts/fixtures/vision/program-output.json");

    fn printed(line: &Line<'_>) -> Result<Value, Box<dyn Error>> {
        let mut out = Vec::new();
        write_line(&mut out, line)?;
        let text = String::from_utf8(out)?;
        assert_eq!(text.matches('\n').count(), 1);
        Ok(serde_json::from_str(&text)?)
    }

    fn contract_line(case: &str, at: usize) -> Result<Value, Box<dyn Error>> {
        let contract: Value = serde_json::from_str(CONTRACT)?;
        let line = contract["cases"]
            .as_array()
            .and_then(|cases| cases.iter().find(|found| found["name"] == case))
            .and_then(|found| found["stdout"][at].as_str())
            .ok_or("no such contract line")?;
        Ok(serde_json::from_str(line)?)
    }

    #[test]
    fn every_kind_of_line_equals_the_contract_fixture() -> Result<(), Box<dyn Error>> {
        let word = |x: f32, w: f32, text: &str| Word {
            area: Area {
                x,
                y: 30.0,
                w,
                h: 18.0,
            },
            text: text.into(),
        };
        let line = TextLine::new(vec![
            word(12.0, 20.0, "1x"),
            word(40.0, 182.5, "Artificer's"),
        ])
        .ok_or("a line with words")?;
        let flat = Failure::new(ErrorCode::BadPicture, "the picture is too flat to read");
        assert_eq!(printed(&Line::Text(&line))?, contract_line("list", 0)?);
        assert_eq!(printed(&Line::Panel(&line))?, contract_line("panel", 0)?);
        assert_eq!(
            printed(&Line::Done {
                w: 2560,
                h: 1440,
                rows: &[]
            })?,
            contract_line("list", 1)?
        );
        let rows = &[Band { y: 204, h: 95 }, Band { y: 311, h: 52 }];
        assert_eq!(
            printed(&Line::Done {
                w: 2560,
                h: 1440,
                rows
            })?,
            contract_line("panel", 1)?
        );
        assert_eq!(printed(&Line::Ready)?, contract_line("ready", 0)?);
        assert_eq!(printed(&Line::Kept)?, contract_line("kept", 1)?);
        assert_eq!(
            printed(&Line::Error(&flat))?,
            contract_line("bad-picture-kept", 0)?
        );
        Ok(())
    }

    #[test]
    fn the_error_codes_and_their_exits_equal_the_contract_list_in_order()
    -> Result<(), Box<dyn Error>> {
        let contract: Value = serde_json::from_str(CONTRACT)?;
        let codes: Vec<Value> = ErrorCode::ALL
            .iter()
            .map(|code| json!({ "error": code.name(), "exit": code.exit() }))
            .collect();
        assert_eq!(Value::Array(codes), contract["errors"]);
        Ok(())
    }

    #[test]
    fn a_coordinate_keeps_one_decimal_and_a_whole_one_has_no_fraction() {
        assert_eq!(number(12.0).to_string(), "12");
        assert_eq!(number(0.04).to_string(), "0");
        assert_eq!(number(210.46).to_string(), "210.5");
    }
}
