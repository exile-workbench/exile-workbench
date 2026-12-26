//! The log: one JSON object per line (S9 R44), `level`, `time`, `event`, `msg` and the event's
//! own members, written through `serde_json` into any [`Write`].
use crate::clock::Clock;
use serde_json::{Map, Value};
use std::io::{self, Write};

/// A log level, pino's numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    /// 30: a step went as planned.
    Info,
    /// 40: something to look at that did not stop the step.
    Warn,
    /// 50: a step failed.
    Error,
}

impl Level {
    /// The number written as `level`.
    pub fn number(self) -> u8 {
        match self {
            Self::Info => 30,
            Self::Warn => 40,
            Self::Error => 50,
        }
    }
}

/// A JSON-lines log over `out` (stderr in the program, a `Vec<u8>` in tests).
#[derive(Debug)]
pub struct Log<W: Write> {
    out: W,
}

impl<W: Write> Log<W> {
    /// A log writing into `out`.
    pub fn new(out: W) -> Self {
        Self { out }
    }

    /// Writes one line and flushes it. `time` is the wall clock's. An `extra` member named like
    /// one of the four fixed ones is overwritten by it.
    pub fn write(
        &mut self,
        clock: &impl Clock,
        level: Level,
        event: &str,
        msg: &str,
        extra: &[(&str, Value)],
    ) -> io::Result<()> {
        let mut line: Map<String, Value> = extra
            .iter()
            .map(|(name, value)| ((*name).to_string(), value.clone()))
            .collect();
        line.insert("level".into(), level.number().into());
        line.insert("time".into(), clock.wall_ms().into());
        line.insert("event".into(), event.into());
        line.insert("msg".into(), msg.into());
        serde_json::to_writer(&mut self.out, &line)?;
        self.out.write_all(b"\n")?;
        self.out.flush()
    }

    /// The writer back, for a test to read.
    pub fn into_inner(self) -> W {
        self.out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mem_fs::FakeClock;
    use serde_json::{Value, json};
    use std::error::Error;

    #[test]
    fn each_line_is_one_json_object_with_level_time_event_msg_and_the_extra_members()
    -> Result<(), Box<dyn Error>> {
        let clock = FakeClock::new(0, 1_761_782_400_123);
        let mut log = Log::new(Vec::new());
        log.write(
            &clock,
            Level::Warn,
            "backup.priority",
            "priority set",
            &[("class", json!(64)), ("time", json!("not the clock"))],
        )?;
        log.write(&clock, Level::Info, "backup.done", "done", &[])?;
        let text = String::from_utf8(log.into_inner())?;
        assert!(text.ends_with('\n'));
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2);

        let first: Value = serde_json::from_str(lines[0])?;
        assert_eq!(first["level"], 40);
        assert_eq!(first["time"], 1_761_782_400_123_i64);
        assert_eq!(first["event"], "backup.priority");
        assert_eq!(first["msg"], "priority set");
        assert_eq!(first["class"], 64);
        let second: Value = serde_json::from_str(lines[1])?;
        assert_eq!(second["level"], 30);
        assert_eq!(second.as_object().map(|members| members.len()), Some(4));
        Ok(())
    }
}
