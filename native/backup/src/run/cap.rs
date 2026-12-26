//! R38's cap over the listed copy jobs: `apply_cap`, and `split`, which lifts it for `--no-cap`
//! (D-S9-10) and, in both arms, stops when the backup volume lacks room for the copies it keeps.
use crate::args::{Args, Cap};
use crate::copy::Job;
use crate::output::{Event, Output};
use crate::preflight::{self, Stop};
use ew_backup::clock::Clock;
use ew_backup::platform::Platform;
use serde_json::json;
use std::io::Write;

/// Splits the listed jobs by R38's cap: a file starts only while the bytes started are under it.
pub fn apply_cap(jobs: impl IntoIterator<Item = Job>, cap: u64) -> (Vec<Job>, Vec<Job>) {
    let mut started = 0u64;
    let mut now = Vec::new();
    let mut later = Vec::new();
    for job in jobs {
        if started < cap {
            started = started.saturating_add(job.bytes);
            now.push(job);
        } else {
            later.push(job);
        }
    }
    (now, later)
}

/// Whether the backup volume held the room for this run's copies (R48).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Room {
    /// The copies run.
    Enough,
    /// A capped run defers every copy and exits 1; its snapshot, settings and retention run.
    Short,
}

/// The jobs this run copies and the ones it defers (an uncapped run defers none), the deferred
/// ones logged. When the volume lacks room for the snapshot, `settings` and the jobs it copies
/// (R48), an uncapped run stops `backup.full` before the snapshot, and a capped run warns
/// `backup.full` and defers every job.
pub fn split(
    platform: &impl Platform,
    out: &mut Output<impl Write, impl Write, impl Clock>,
    args: &Args,
    (snapshot, settings): (u64, u64),
    listed: impl IntoIterator<Item = Job>,
    cap: u64,
) -> Result<(Vec<Job>, Vec<Job>, Room), Stop> {
    let (mut jobs, mut later) = match args.cap {
        Cap::Capped => apply_cap(listed, cap),
        Cap::Uncapped => (listed.into_iter().collect(), Vec::new()),
    };
    let fixed = snapshot.saturating_add(settings);
    let mut room = Room::Enough;
    match preflight::room_for_copies(platform, &args.backup_dir, fixed, bytes_of(&jobs)) {
        Ok(()) => {}
        // A deferred copy loses nothing; a missed snapshot loses a restore point (R9, R13).
        Err(stop @ Stop::Full { .. }) if args.cap == Cap::Capped => {
            out.warn(Event::Stopped(stop.reason()), &stop.members());
            jobs.append(&mut later);
            later = jobs;
            jobs = Vec::new();
            room = Room::Short;
        }
        Err(stop) => return Err(stop),
    }
    if !later.is_empty() {
        out.info(
            Event::Deferred,
            &[
                ("count", json!(later.len())),
                ("bytes", json!(bytes_of(&later))),
            ],
        );
    }
    Ok((jobs, later, room))
}

fn bytes_of(jobs: &[Job]) -> u64 {
    jobs.iter()
        .fold(0u64, |sum, job| sum.saturating_add(job.bytes))
}
