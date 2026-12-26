//! `ew-pob`: the command line of the daemon's pob module (S40 R25, R26, D-S40-7).
//!
//! It knows no command: the list, each command's arguments and every answer come from the daemon.
//! Exit codes: 0 answered, 1 refused, 2 did not run.
#![forbid(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations)]
#![warn(clippy::unwrap_used, clippy::expect_used)]

mod args;
mod daemon;
mod help;

use daemon::Daemon;
use std::fmt::Display;
use std::io::{self, Write};
use std::process::ExitCode;

/// Why no answer was printed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stop {
    /// The command was refused, by the daemon or by its list.
    Refused,
    /// Nothing ran: no daemon, no token, the module off.
    DidNotRun,
}

/// A run with no answer: its exit code and the words for the caller.
#[derive(Debug, PartialEq, Eq)]
struct Failure {
    stop: Stop,
    text: String,
}

impl Failure {
    /// A refusal in the daemon's form, its code first.
    fn refused(code: &str, message: impl Display) -> Self {
        Self {
            stop: Stop::Refused,
            text: format!("{code}: {message}"),
        }
    }

    /// Nothing ran.
    fn did_not_run(text: impl Display) -> Self {
        Self {
            stop: Stop::DidNotRun,
            text: format!("did not run: {text}"),
        }
    }

    fn exit(&self) -> u8 {
        match self.stop {
            Stop::Refused => 1,
            Stop::DidNotRun => 2,
        }
    }
}

/// Answers one command line with the text for stdout.
fn run(argv: Vec<String>) -> Result<String, Failure> {
    let mut argv = argv.into_iter();
    let first = argv.next().unwrap_or_else(|| "help".into());
    let rest: Vec<String> = argv.collect();
    let wants_help = matches!(first.as_str(), "help" | "--help" | "-h");
    if wants_help && rest.len() > 1 {
        return Err(Failure::refused("bad-arguments", "help takes one command"));
    }
    if !wants_help && first.starts_with('-') {
        return Err(Failure::refused(
            "bad-arguments",
            format!("the command comes before {first}\nhint: ew-pob help"),
        ));
    }
    let daemon = Daemon::find()?;
    let commands = daemon.commands()?;
    if wants_help {
        return Ok(match rest.first() {
            None => help::list(&commands),
            Some(name) => help::command(args::find(&commands, name)?),
        });
    }
    let command = args::find(&commands, &first)?;
    let asked = match args::read(rest, &command.args)? {
        args::Line::Help => return Ok(help::command(command)),
        args::Line::Run(asked) => asked,
    };
    let answer = daemon.run(&command.name, &asked.args)?;
    Ok(if asked.json { answer.data } else { answer.text })
}

/// Reads the command line, runs it and prints the answer.
fn main() -> ExitCode {
    let argv: Result<Vec<String>, _> = std::env::args_os()
        .skip(1)
        .map(|arg| arg.into_string())
        .collect();
    let answered = match argv {
        Ok(argv) => run(argv),
        Err(_) => Err(Failure::refused(
            "bad-arguments",
            "an argument is not valid Unicode",
        )),
    };
    match answered {
        Ok(text) => {
            let mut out = io::stdout().lock();
            match writeln!(out, "{}", text.trim_end_matches('\n')).and_then(|()| out.flush()) {
                Ok(()) => ExitCode::SUCCESS,
                // The caller did not get the answer: never exit 0.
                Err(_) => ExitCode::from(2),
            }
        }
        Err(failure) => {
            // With stderr closed the exit code still says it.
            let _ = writeln!(io::stderr(), "{}", failure.text);
            ExitCode::from(failure.exit())
        }
    }
}
