//! The library of `ew-vision`, the Exile Workbench vision program (ADR-0012).
//!
//! [`run::run`] is the whole program over two ports: [`window::Screen`] for the game window and its
//! picture, [`reader::Reader`] for the text recognition. The real adapters are
//! [`platform::WindowsScreen`] and [`ocr::WindowsOcr`].
#![warn(missing_docs, missing_debug_implementations)]
#![warn(
    clippy::undocumented_unsafe_blocks,
    clippy::unwrap_used,
    clippy::expect_used
)]

#[deny(unsafe_code)]
pub mod args;
#[deny(unsafe_code)]
pub mod keep;
#[deny(unsafe_code)]
pub mod ocr;
#[deny(unsafe_code)]
pub mod output;
#[deny(unsafe_code)]
pub mod panel;
#[deny(unsafe_code)]
pub mod picture;
// Not denied here: the raw Win32 calls (ADR-0012). ew-backup's tests/source_rules.rs checks this list.
pub mod platform;
#[deny(unsafe_code)]
pub mod png;
#[deny(unsafe_code)]
pub mod reader;
#[deny(unsafe_code)]
pub mod rows;
#[deny(unsafe_code)]
pub mod run;
#[deny(unsafe_code)]
pub mod window;
