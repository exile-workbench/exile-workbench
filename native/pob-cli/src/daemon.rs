//! The daemon's HTTP door (S40 R23, R26): where it listens, its token, the command list and a run.
//!
//! Found as the overlay finds it: `%LOCALAPPDATA%\ExileWorkbench` holds `settings.json`, whose
//! `daemon.port` may move the port, and `daemon-token`. Only 127.0.0.1 is called, past any proxy and
//! with no redirect followed, so the token reaches nobody else. No message here holds the token.
use crate::Failure;
use serde_json::Value;
use serde_json::value::RawValue;
use std::collections::BTreeMap;
use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;
use ureq::{Agent, Error, Timeout};

const DATA_FOLDER: &str = "ExileWorkbench";
/// `DEFAULT_DAEMON_PORT` of `packages/contracts/src/settings/settings.ts`.
const DEFAULT_PORT: u16 = 17860;
const TOKEN_HEADER: &str = "x-apt-token";
const TOKEN_LENGTH: usize = 64;
const CONNECT_LIMIT: Duration = Duration::from_secs(5);
/// The list comes from memory: the overlay gives such a call the same time.
const LIST_LIMIT: Duration = Duration::from_secs(10);
/// None: a command may wait behind others of minutes each, and the daemon bounds its own work.
/// A daemon that dies closes the connection, which ends the call.
const RUN_LIMIT: Option<Duration> = None;
const MAX_ANSWER_BYTES: u64 = 64 * 1024 * 1024;
const HOW_TO_START: &str = "Start Exile Workbench, it starts its daemon; \
     from the repository: pwsh -File scripts/live/start-daemon.ps1 -Alone";

/// The members of a JSON object, each value as its own JSON text.
pub(crate) type Members = BTreeMap<String, Box<RawValue>>;

/// One command of the daemon's list.
#[derive(Debug)]
pub(crate) struct Command {
    pub(crate) name: String,
    pub(crate) purpose: String,
    /// The JSON schema of its arguments.
    pub(crate) args: Value,
}

/// What a command answered.
#[derive(Debug)]
pub(crate) struct Answer {
    pub(crate) text: String,
    /// The JSON text of the data, as the daemon sent it.
    pub(crate) data: String,
}

/// The daemon's token. It has no `Debug`, so no message can print it.
struct Token(String);

impl Token {
    fn read(path: &Path) -> Result<Self, Failure> {
        let place = path.display();
        let bytes = std::fs::read(path).map_err(|error| {
            Failure::did_not_run(if error.kind() == ErrorKind::NotFound {
                format!("no daemon has run on this account, {place} is missing. {HOW_TO_START}")
            } else {
                format!("{place}: {error}")
            })
        })?;
        let hex = |byte: u8| matches!(byte, b'0'..=b'9' | b'a'..=b'f');
        String::from_utf8(bytes)
            .ok()
            .filter(|text| text.len() == TOKEN_LENGTH && text.bytes().all(hex))
            .map(Self)
            .ok_or_else(|| {
                Failure::did_not_run(format!("{place} is not 64 lower-case hex characters"))
            })
    }
}

/// The port `settings.json` names, else the default.
fn port(data: &Path) -> Result<u16, Failure> {
    let path = data.join("settings.json");
    let refused = |why: &dyn Display| Failure::did_not_run(format!("{}: {why}", path.display()));
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(DEFAULT_PORT),
        Err(error) => return Err(refused(&error)),
    };
    let settings: Value = serde_json::from_slice(&bytes).map_err(|error| refused(&error))?;
    match &settings["daemon"]["port"] {
        Value::Null => Ok(DEFAULT_PORT),
        port => port
            .as_u64()
            .and_then(|port| u16::try_from(port).ok())
            .filter(|port| *port > 0)
            .ok_or_else(|| refused(&"daemon.port is not a port")),
    }
}

fn agent() -> Agent {
    Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_connect(Some(CONNECT_LIMIT))
        .build()
        .new_agent()
}

/// The text of a member that is a string.
fn text_of(members: &Members, name: &str) -> Option<String> {
    serde_json::from_str(members.get(name)?.get()).ok()
}

/// R23's union: the answer, or the refusal. `None` when the body is neither.
fn parse_answer(body: &str) -> Option<Result<Answer, Failure>> {
    let members: Members = serde_json::from_str(body).ok()?;
    let text = |name| text_of(&members, name);
    if serde_json::from_str(members.get("ok")?.get()).ok()? {
        return Some(Ok(Answer {
            text: text("text")?,
            data: members.get("data")?.get().into(),
        }));
    }
    let (code, message) = (text("code")?, text("message")?);
    let hint = text("hint").map_or_else(String::new, |hint| format!("\nhint: {hint}"));
    // The code is open: a newer daemon may know one more.
    Some(Err(if code == "off" {
        Failure::did_not_run(format!("the pob module is off: {message}{hint}"))
    } else {
        Failure::refused(&code, format!("{message}{hint}"))
    }))
}

/// The daemon of this Windows account.
pub(crate) struct Daemon {
    agent: Agent,
    base: String,
    token: Token,
    token_path: PathBuf,
}

impl Daemon {
    /// Reads the port and the token; calls nothing.
    pub(crate) fn find() -> Result<Self, Failure> {
        let local = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or_else(|| Failure::did_not_run("LOCALAPPDATA is not set to an absolute path"))?;
        let data = local.join(DATA_FOLDER);
        let token_path = data.join("daemon-token");
        Ok(Self {
            agent: agent(),
            base: format!("http://127.0.0.1:{}", port(&data)?),
            token: Token::read(&token_path)?,
            token_path,
        })
    }

    /// `GET /pob/commands`.
    pub(crate) fn commands(&self) -> Result<Vec<Command>, Failure> {
        let (status, body) = self.ask("/pob/commands", None, Some(LIST_LIMIT))?;
        let read = |entry: &Value| {
            Some(Command {
                name: entry["name"].as_str()?.into(),
                purpose: entry["purpose"].as_str()?.into(),
                args: entry["args"].clone(),
            })
        };
        serde_json::from_str::<Value>(&body)
            .ok()
            .filter(|_| status == 200)
            .and_then(|list| list["commands"].as_array()?.iter().map(read).collect())
            .ok_or_else(|| self.unexpected(status, &body))
    }

    /// `POST /pob/run`.
    pub(crate) fn run(&self, command: &str, args: &Members) -> Result<Answer, Failure> {
        let args = serde_json::to_string(args)
            .map_err(|error| Failure::refused("bad-arguments", error))?;
        let request = format!(r#"{{"command":{},"args":{args}}}"#, Value::from(command));
        let (status, body) = self.ask("/pob/run", Some(&request), RUN_LIMIT)?;
        parse_answer(&body).unwrap_or_else(|| Err(self.unexpected(status, &body)))
    }

    /// One call: the status and the body.
    fn ask(
        &self,
        path: &str,
        body: Option<&str>,
        limit: Option<Duration>,
    ) -> Result<(u16, String), Failure> {
        let url = format!("{}{path}", self.base);
        let sent = match body {
            None => self
                .agent
                .get(&url)
                .header(TOKEN_HEADER, &self.token.0)
                .config()
                .timeout_global(limit)
                .build()
                .call(),
            Some(body) => self
                .agent
                .post(&url)
                .header(TOKEN_HEADER, &self.token.0)
                .content_type("application/json")
                .config()
                .timeout_global(limit)
                .build()
                .send(body),
        };
        let (status, bytes) = sent
            .and_then(|mut answer| {
                let body = answer.body_mut().with_config().limit(MAX_ANSWER_BYTES);
                let bytes = body.read_to_vec()?;
                Ok((answer.status().as_u16(), bytes))
            })
            .map_err(|error| self.unreached(&error))?;
        String::from_utf8(bytes)
            .map(|text| (status, text))
            .map_err(|_| Failure::did_not_run("the daemon's answer is not UTF-8"))
    }

    fn unreached(&self, error: &Error) -> Failure {
        let base = &self.base;
        Failure::did_not_run(match error {
            Error::Io(cause) if cause.kind() == ErrorKind::ConnectionRefused => {
                format!("the daemon is not running, nothing listens on {base}. {HOW_TO_START}")
            }
            Error::ConnectionFailed | Error::Timeout(Timeout::Connect) => {
                format!("the daemon is not running, {base} takes no connection. {HOW_TO_START}")
            }
            // The list alone has a limit.
            Error::Timeout(_) => format!("the daemon on {base} did not answer in time"),
            other => format!("the call to {base} broke: {other}"),
        })
    }

    /// An answer outside the pob contract: a guard's refusal, an `ApiError`, another program.
    fn unexpected(&self, status: u16, body: &str) -> Failure {
        let base = &self.base;
        let said = serde_json::from_str::<Members>(body)
            .ok()
            .and_then(|said| text_of(&said, "message").or_else(|| text_of(&said, "error")));
        Failure::did_not_run(match (status, said) {
            (401, _) => format!(
                "the daemon on {base} refused the token of {}: it serves another data folder",
                self.token_path.display()
            ),
            (404, _) => format!("the daemon on {base} has no pob module, it is older than ew-pob"),
            (_, Some(said)) => format!("the daemon on {base} answered {status}: {said}"),
            (_, None) => format!("{base} answered {status} and nothing of the pob module"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_agent_takes_no_proxy_follows_no_redirect_and_bounds_the_connection() {
        let agent = agent();
        let config = agent.config();
        assert!(config.proxy().is_none());
        assert_eq!(config.max_redirects(), 0);
        let limits = config.timeouts();
        assert_eq!(limits.connect, Some(Duration::from_secs(5)));
        // A run waits for its answer with no limit (S40 R19).
        let answer = [
            limits.global,
            limits.per_call,
            limits.recv_response,
            limits.recv_body,
        ];
        assert_eq!(answer, [None; 4]);
        assert_eq!(RUN_LIMIT, None);
    }
}
