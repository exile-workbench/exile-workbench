//! Time: the [`Clock`] port and its real adapter [`SystemClock`] (S9 R34).
//!
//! Waits, paces and deadlines use monotonic time, day names and timestamps the wall clock. The
//! two are apart: a wall clock step never moves a wait. The fake is `mem_fs::FakeClock`.
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// The time port. The program reads time and sleeps only through it.
pub trait Clock {
    /// Monotonic milliseconds since an arbitrary start, never going back.
    fn mono_ms(&self) -> u64;
    /// Wall clock milliseconds since the Unix epoch, which may step either way.
    fn wall_ms(&self) -> i64;
    /// Waits `ms` milliseconds of monotonic time.
    fn sleep_ms(&self, ms: u64);
}

/// The real clock: [`Instant`] for monotonic time, [`SystemTime`] for the wall clock.
#[derive(Debug, Clone, Copy)]
pub struct SystemClock {
    start: Instant,
}

impl SystemClock {
    /// A clock whose monotonic time starts at 0 now.
    pub fn new() -> Self {
        Self {
            start: Instant::now(),
        }
    }
}

impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for SystemClock {
    fn mono_ms(&self) -> u64 {
        u64::try_from(self.start.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    fn wall_ms(&self) -> i64 {
        match SystemTime::now().duration_since(UNIX_EPOCH) {
            Ok(after) => i64::try_from(after.as_millis()).unwrap_or(i64::MAX),
            Err(before) => i64::try_from(before.duration().as_millis()).map_or(i64::MIN, |ms| -ms),
        }
    }

    fn sleep_ms(&self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mem_fs::FakeClock;

    #[test]
    fn the_fake_clock_moves_wall_and_monotonic_time_apart_and_sleep_advances_only_monotonic_time() {
        let clock = FakeClock::new(1_000, 1_761_782_400_000);
        clock.sleep_ms(250);
        assert_eq!(clock.mono_ms(), 1_250);
        assert_eq!(clock.wall_ms(), 1_761_782_400_000);

        // The wall clock steps back (a time sync): monotonic time does not follow.
        clock.set_wall_ms(1_761_782_300_000);
        assert_eq!(clock.mono_ms(), 1_250);
        assert_eq!(clock.wall_ms(), 1_761_782_300_000);

        // Time passing moves both. A clone shares the same time.
        clock.advance_ms(100);
        let shared = clock.clone();
        shared.sleep_ms(10);
        assert_eq!(clock.mono_ms(), 1_360);
        assert_eq!(clock.wall_ms(), 1_761_782_300_100);
        assert_eq!(clock.sleeps(), vec![250, 10]);
    }

    #[test]
    fn the_system_clock_never_goes_back_and_reads_a_wall_time_after_2020() {
        let clock = SystemClock::new();
        let first = clock.mono_ms();
        clock.sleep_ms(0);
        assert!(clock.mono_ms() >= first);
        assert!(clock.wall_ms() > 1_577_836_800_000);
    }
}
