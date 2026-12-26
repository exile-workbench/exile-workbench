//! `ew-vision`: one picture of the game window, read by Windows' text recognition (S39 R5-R8).
//!
//! The command line, the stdout lines and the exit codes are the spec's section "The program's
//! contract". The picture never leaves the program (R23).
#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]
#![warn(clippy::unwrap_used, clippy::expect_used)]

use ew_vision::ocr::WindowsOcr;
use ew_vision::platform::WindowsScreen;
use ew_vision::run;
use std::process::ExitCode;
use std::time::SystemTime;

/// Builds the real ports and runs one read.
fn main() -> ExitCode {
    let ports = run::Ports {
        screen: WindowsScreen::new(),
        reader: WindowsOcr,
        verdict: std::io::stdin().lock(),
        stdout: std::io::stdout().lock(),
    };
    ExitCode::from(run::run(
        ports,
        std::env::args_os().skip(1),
        SystemTime::now(),
    ))
}
