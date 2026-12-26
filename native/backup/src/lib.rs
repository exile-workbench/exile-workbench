//! The library of `ew-backup`, the Exile Workbench backup program (ADR-0012).
//!
//! Every effect the program has is a port, so its rules run on fakes in tests:
//! [`fs::Fs`] for files, [`clock::Clock`] for time, [`sqlite::Sqlite`] for the snapshot,
//! [`platform::Platform`] for the Windows calls and [`hash::Hasher`] for sha256.
//! The real adapters sit beside each port, the test doubles in [`mem_fs`].
#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]
#![warn(
    clippy::undocumented_unsafe_blocks,
    clippy::unwrap_used,
    clippy::expect_used
)]

pub mod clock;
pub mod fs;
pub mod hash;
pub mod lock;
pub mod log;
pub mod mem_fs;
pub mod pace;
pub mod platform;
pub mod sqlite;
