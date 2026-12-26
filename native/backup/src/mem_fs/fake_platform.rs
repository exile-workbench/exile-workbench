//! [`FakePlatform`], the test double of [`Platform`]: test support, never used by the program.
use super::Journal;
use crate::platform::Platform;
use std::path::Path;

/// Test double of [`Platform`]: every call succeeds unless the test set an error, and each is
/// journaled. The defaults read back as a low process: class 64 (`IDLE_PRIORITY_CLASS`), memory
/// priority 1, and 1 TiB free.
#[derive(Debug, Clone)]
pub struct FakePlatform {
    journal: Journal,
    idle: Result<(), u32>,
    background: Result<(), u32>,
    class: Result<u32, u32>,
    memory: Result<u32, u32>,
    free: Result<u64, u32>,
}

impl FakePlatform {
    /// A platform whose calls all succeed.
    pub fn new() -> Self {
        Self {
            journal: Journal::new(),
            idle: Ok(()),
            background: Ok(()),
            class: Ok(64),
            memory: Ok(1),
            free: Ok(1 << 40),
        }
    }

    /// Records every call into `journal`.
    pub fn with_journal(mut self, journal: Journal) -> Self {
        self.journal = journal;
        self
    }

    /// Makes [`Platform::set_idle_class`] fail with `code`.
    pub fn with_idle_error(mut self, code: u32) -> Self {
        self.idle = Err(code);
        self
    }

    /// Makes [`Platform::begin_background`] fail with `code`.
    pub fn with_background_error(mut self, code: u32) -> Self {
        self.background = Err(code);
        self
    }

    /// What [`Platform::priority_class`] answers.
    pub fn with_class(mut self, class: Result<u32, u32>) -> Self {
        self.class = class;
        self
    }

    /// What [`Platform::memory_priority`] answers.
    pub fn with_memory_priority(mut self, priority: Result<u32, u32>) -> Self {
        self.memory = priority;
        self
    }

    /// What [`Platform::free_bytes`] answers.
    pub fn with_free_bytes(mut self, free: Result<u64, u32>) -> Self {
        self.free = free;
        self
    }
}

impl Default for FakePlatform {
    fn default() -> Self {
        Self::new()
    }
}

impl Platform for FakePlatform {
    fn set_idle_class(&self) -> Result<(), u32> {
        self.journal.record("platform.set_idle_class");
        self.idle
    }

    fn begin_background(&self) -> Result<(), u32> {
        self.journal.record("platform.begin_background");
        self.background
    }

    fn priority_class(&self) -> Result<u32, u32> {
        self.journal.record("platform.priority_class");
        self.class
    }

    fn memory_priority(&self) -> Result<u32, u32> {
        self.journal.record("platform.memory_priority");
        self.memory
    }

    fn free_bytes(&self, dir: &Path) -> Result<u64, u32> {
        self.journal
            .record(format!("platform.free_bytes {}", dir.display()));
        self.free
    }
}
