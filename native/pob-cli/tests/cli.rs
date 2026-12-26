//! The built program against a small HTTP server of the test's own (S40 AC34, AC35), over the wire
//! shapes of `packages/contracts/fixtures/pob/run.json`. Never the live daemon: each run gets its own
//! `LOCALAPPDATA`, whose `settings.json` names the test's port.
use serde_json::{Value, json};
use std::error::Error;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;
use tempfile::TempDir;

type TestResult<T = ()> = Result<T, Box<dyn Error>>;

/// `CREATE_NO_WINDOW`: no child opens a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/// One request as the server saw it, header names lower-cased.
#[derive(Debug)]
struct Seen {
    line: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl Seen {
    fn header(&self, name: &str) -> Option<&str> {
        let found = self.headers.iter().find(|(key, _)| key == name)?;
        Some(&found.1)
    }

    fn json(&self) -> TestResult<Value> {
        Ok(serde_json::from_str(&self.body)?)
    }
}

/// A reply: the status line's end, extra header lines and the body.
type Reply = (&'static str, String, String);

fn ok(body: &Value) -> Reply {
    ("200 OK", String::new(), body.to_string())
}

fn serve(stream: &TcpStream, reply: &impl Fn(&str) -> Reply) -> TestResult<Seen> {
    let mut reader = BufReader::new(stream);
    let mut lines = Vec::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let line = line.trim_end().to_string();
        if line.is_empty() {
            break;
        }
        lines.push(line);
    }
    let headers: Vec<(String, String)> = lines
        .iter()
        .skip(1)
        .filter_map(|line| line.split_once(": "))
        .map(|(name, value)| (name.to_lowercase(), value.to_string()))
        .collect();
    let mut seen = Seen {
        line: lines.first().ok_or("an empty request")?.clone(),
        headers,
        body: String::new(),
    };
    let length = seen.header("content-length").unwrap_or("0").parse()?;
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    seen.body = String::from_utf8(body)?;
    let path = seen.line.split(' ').nth(1).ok_or("no path")?;
    let (status, extra, body) = reply(path);
    let length = body.len();
    write!(
        &*stream,
        "HTTP/1.1 {status}\r\n{extra}content-length: {length}\r\nconnection: close\r\n\r\n{body}"
    )?;
    Ok(seen)
}

/// Starts the server; what it saw comes on the channel. Its thread ends with the test's process.
fn server(reply: impl Fn(&str) -> Reply + Send + 'static) -> TestResult<(u16, Receiver<Seen>)> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let (tell, seen) = channel();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let told = serve(&stream, &reply).map(|request| tell.send(request));
            if !matches!(told, Ok(Ok(()))) {
                return;
            }
        }
    });
    Ok((port, seen))
}

/// The daemon's data folder in a folder of its own, beside a caller's folder with a Cyrillic name.
fn home(port: u16, token: Option<&str>) -> TestResult<TempDir> {
    let home = tempfile::tempdir()?;
    let data = home.path().join("ExileWorkbench");
    std::fs::create_dir(&data)?;
    std::fs::create_dir(home.path().join("Збірки"))?;
    let settings = json!({ "daemon": { "port": port }, "other": 1 });
    std::fs::write(data.join("settings.json"), settings.to_string())?;
    if let Some(token) = token {
        std::fs::write(data.join("daemon-token"), token)?;
    }
    Ok(home)
}

/// A run's exit code, stdout and stderr, both strict UTF-8.
type Ran = (Option<i32>, String, String);

/// Runs the program from the Cyrillic folder of `home`. Every run also proves that no token is printed.
fn ran_with(home: &Path, argv: &[&str], stdin: &str, env: &[(&str, &str)]) -> TestResult<Ran> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_ew-pob"))
        .args(argv)
        .current_dir(home.join("Збірки"))
        .env("LOCALAPPDATA", home)
        .envs(env.iter().copied())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    // The write fails when the program ended without reading stdin, as it should without `--args -`.
    let _ = child
        .stdin
        .take()
        .ok_or("no stdin pipe")?
        .write_all(stdin.as_bytes());
    let ended = child.wait_with_output()?;
    let out = String::from_utf8(ended.stdout)?;
    let err = String::from_utf8(ended.stderr)?;
    assert!(!out.contains(TOKEN) && !err.contains(TOKEN), "{argv:?}");
    Ok((ended.status.code(), out, err))
}

fn ran(home: &TempDir, argv: &[&str]) -> TestResult<Ran> {
    ran_with(home.path(), argv, "", &[])
}

fn fixture() -> TestResult<Value> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/contracts/fixtures/pob/run.json");
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

/// The fixture's list with two commands more: the fixture's request names `change`.
fn commands() -> TestResult<Value> {
    let mut list = fixture()?["commands"].take();
    let more = [
        json!({ "name": "change", "purpose": "Changes a build.", "args": {
            "type": "object",
            "properties": {
                "build": { "type": "string" },
                "config": { "type": "object" },
                "main_skill": { "type": "string" }
            },
            "required": ["build"]
        } }),
        json!({ "name": "load", "purpose": "Завантажує збірку.", "args": {
            "type": "object",
            "properties": {
                "file": { "type": "string", "format": "path" },
                "stage": { "type": "string" }
            }
        } }),
    ];
    list["commands"]
        .as_array_mut()
        .ok_or("the fixture has a command list")?
        .extend(more);
    Ok(list)
}

/// A server that answers the list, and `answer` to a run.
fn pob(answer: Value) -> TestResult<(TempDir, Receiver<Seen>)> {
    let list = commands()?;
    let (port, seen) = server(move |path| match path {
        "/pob/commands" => ok(&list),
        _ => ok(&answer),
    })?;
    Ok((home(port, Some(TOKEN))?, seen))
}

#[test]
fn prints_the_daemons_text_and_exits_0_1_2() -> TestResult {
    let fixture = fixture()?;
    let cases = [
        ("answer", 0, "Spark, hits per second: infinite\n", ""),
        ("answerNull", 0, "No build is held.\n", ""),
        (
            "refusal",
            1,
            "",
            "unknown-build: No build b0123456789ab is held.\nhint: bba9876543210\n",
        ),
        (
            "refusalNoHint",
            1,
            "",
            "engine-timeout: Path of Building did not answer in 60 s.\n",
        ),
    ];
    for (name, exit, out, err) in cases {
        let (home, _seen) = pob(fixture[name].clone())?;
        let expected = (Some(exit), out.to_string(), err.to_string());
        assert_eq!(ran(&home, &["builds"])?, expected, "{name}");
    }

    // No daemon: the port of a listener that is gone.
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let (exit, out, err) = ran(&home(port, Some(TOKEN))?, &["builds"])?;
    assert_eq!((exit, out.as_str()), (Some(2), ""));
    assert!(err.starts_with("did not run: the daemon is not running"));
    assert!(err.contains("Start Exile Workbench"), "{err}");
    Ok(())
}

#[test]
fn help_shows_a_command_the_list_gained() -> TestResult {
    let mut list = commands()?;
    let gained = json!({ "name": "brand-new", "purpose": "Came later.", "args": {
        "properties": { "depth": { "type": "integer", "description": "how deep" } },
        "required": ["depth"]
    } });
    list["commands"]
        .as_array_mut()
        .ok_or("the list has commands")?
        .push(gained);
    let (port, _seen) = server(move |_| ok(&list))?;
    let home = home(port, Some(TOKEN))?;
    for argv in [&["help"][..], &[], &["--help"]] {
        let (exit, out, _) = ran(&home, argv)?;
        assert_eq!(exit, Some(0));
        for line in ["  builds        Lists", "  brand-new     Came later."] {
            assert!(out.contains(line), "{out}");
        }
        assert!(out.contains("Завантажує збірку."), "{out}");
    }
    for argv in [["help", "brand-new"], ["brand-new", "--help"]] {
        let (exit, out, _) = ran(&home, &argv)?;
        assert_eq!(exit, Some(0));
        assert!(
            out.contains("  --depth <number>  needed; how deep"),
            "{out}"
        );
    }
    let (exit, _, err) = ran(&home, &["help", "absent"])?;
    assert_eq!(exit, Some(1));
    assert!(err.starts_with("unknown-command: no command absent\nhint: builds, "));
    Ok(())
}

#[test]
fn a_run_sends_the_fixtures_request_with_the_token_to_loopback() -> TestResult {
    let (home, seen) = pob(fixture()?["answer"].clone())?;
    let argv = [
        "change",
        "--build",
        "b0123456789ab",
        "--config",
        r#"{"enemyLevel":80}"#,
        "--main_skill",
        "Spark",
    ];
    assert_eq!(ran(&home, &argv)?.0, Some(0));
    let (list, run) = (seen.recv()?, seen.recv()?);
    assert_eq!(list.line, "GET /pob/commands HTTP/1.1");
    assert_eq!(run.line, "POST /pob/run HTTP/1.1");
    assert_eq!(run.json()?, fixture()?["request"]);
    assert_eq!(run.header("content-type"), Some("application/json"));
    for request in [list, run] {
        assert_eq!(request.header("x-apt-token"), Some(TOKEN));
        assert_eq!(request.header("origin"), None);
        let host = request.header("host").ok_or("no Host")?;
        assert!(host.starts_with("127.0.0.1:"), "{host}");
    }
    Ok(())
}

#[test]
fn json_prints_the_data_with_its_own_digits() -> TestResult {
    let list = commands()?;
    let data = r#"{"z":0.12345678901234567891,"a":[1e2,"Іскра"]}"#;
    let answer = format!(r#"{{"ok":true,"text":"t","data":{data}}}"#);
    let (port, _seen) = server(move |path| match path {
        "/pob/commands" => ok(&list),
        _ => ("200 OK", String::new(), answer.clone()),
    })?;
    let (exit, out, _) = ran(&home(port, Some(TOKEN))?, &["builds", "--json"])?;
    assert_eq!((exit, out), (Some(0), format!("{data}\n")));

    let (home, _seen) = pob(fixture()?["answerNull"].clone())?;
    assert_eq!(ran(&home, &["builds", "--json"])?.1, "null\n");
    Ok(())
}

#[test]
fn a_path_is_made_absolute_against_the_callers_folder_in_every_form() -> TestResult {
    let (home, seen) = pob(fixture()?["answer"].clone())?;
    let caller = home.path().join("Збірки");
    let file = caller.join("іскра.xml");
    let expected = json!({ "command": "load", "args": { "file": file, "stage": "іскра.xml" } });
    let args = r#"{"file":"іскра.xml","stage":"іскра.xml"}"#;
    // A byte order mark, as Windows editors write it.
    std::fs::write(caller.join("args.json"), format!("\u{feff}{args}"))?;

    let named = ["load", "--file", r".\іскра.xml", "--stage", "іскра.xml"];
    for (argv, stdin) in [
        (&named[..], ""),
        (&["load", "--args", "args.json"], ""),
        (&["load", "--args", "-"], args),
    ] {
        assert_eq!(ran_with(home.path(), argv, stdin, &[])?.0, Some(0));
        seen.recv()?;
        assert_eq!(seen.recv()?.json()?, expected, "{argv:?}");
    }
    Ok(())
}

#[test]
fn a_command_line_the_list_does_not_allow_is_refused_before_a_run() -> TestResult {
    let (home, seen) = pob(fixture()?["answer"].clone())?;
    let cases: [(&[&str], &str); 6] = [
        (&["absent"], "unknown-command: no command absent"),
        (
            &["--json", "builds"],
            "bad-arguments: the command comes before --json",
        ),
        (
            &["builds", "--x", "1"],
            "bad-arguments: no argument --x, the command takes none",
        ),
        (
            &["load", "--args", "none.json"],
            "file-unreadable: --args none.json",
        ),
        (
            &["load", "--args", "-"],
            "bad-arguments: --args - is not a JSON object",
        ),
        (&["help", "a", "b"], "bad-arguments: help takes one command"),
    ];
    for (argv, expected) in cases {
        let (exit, out, err) = ran_with(home.path(), argv, "[1]", &[])?;
        assert_eq!((exit, out.as_str()), (Some(1), ""), "{argv:?}");
        assert!(err.starts_with(expected), "{argv:?}: {err}");
    }
    assert!(
        seen.try_iter()
            .all(|request| request.line.starts_with("GET "))
    );
    Ok(())
}

#[test]
fn a_code_it_does_not_know_is_a_refusal_and_off_did_not_run() -> TestResult {
    for (code, exit, expected) in [
        ("from-tomorrow", 1, "from-tomorrow: Нове слово."),
        ("off", 2, "did not run: the pob module is off: Нове слово."),
    ] {
        let refusal = json!({ "ok": false, "code": code, "message": "Нове слово." });
        let (home, _seen) = pob(refusal)?;
        let (got, out, err) = ran(&home, &["builds"])?;
        assert_eq!((got, out.as_str()), (Some(exit), ""), "{code}");
        assert_eq!(err.trim_end(), expected);
    }
    Ok(())
}

#[test]
fn an_answer_outside_the_contract_did_not_run() -> TestResult {
    let guard = json!({ "ok": false, "error": "missing or wrong X-APT-Token" });
    let broken = json!({ "code": "internal_error", "message": "It broke." });
    for (status, body, expected) in [
        (
            "401 Unauthorized",
            guard.to_string(),
            "refused the token of",
        ),
        ("404 Not Found", "{}".into(), "has no pob module"),
        ("500 Error", broken.to_string(), "answered 500: It broke."),
        (
            "200 OK",
            "<html>".into(),
            "answered 200 and nothing of the pob module",
        ),
    ] {
        let (port, _seen) = server(move |_| (status, String::new(), body.clone()))?;
        let (exit, out, err) = ran(&home(port, Some(TOKEN))?, &["builds"])?;
        assert_eq!((exit, out.as_str()), (Some(2), ""), "{status}");
        assert!(err.contains(expected), "{status}: {err}");
    }
    Ok(())
}

#[test]
fn a_missing_or_broken_token_calls_nobody_and_is_never_quoted() -> TestResult {
    let (port, seen) = server(|_| ok(&Value::Null))?;
    let almost = format!("{TOKEN}\n");
    for (token, expected) in [
        (None, "daemon-token is missing. Start Exile Workbench"),
        (
            Some(almost.as_str()),
            "daemon-token is not 64 lower-case hex",
        ),
    ] {
        let (exit, _, err) = ran(&home(port, token)?, &["builds"])?;
        assert_eq!(exit, Some(2));
        assert!(err.contains(expected), "{err}");
    }
    assert!(seen.try_recv().is_err());
    Ok(())
}

#[test]
fn the_token_goes_past_a_proxy_and_not_after_a_redirect() -> TestResult {
    let (elsewhere, stolen) = server(|_| ok(&json!({ "commands": [] })))?;
    let proxy = format!("http://127.0.0.1:{elsewhere}");
    let env = ["HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"].map(|name| (name, &*proxy));
    let (through, _seen) = pob(fixture()?["answer"].clone())?;
    let direct = ran_with(through.path(), &["builds"], "", &env)?;
    assert_eq!(direct.0, Some(0), "{}", direct.2);

    let location = format!("location: {proxy}/pob/commands\r\n");
    let (port, _seen) = server(move |_| ("302 Found", location.clone(), String::new()))?;
    let (exit, _, err) = ran(&home(port, Some(TOKEN))?, &["builds"])?;
    assert_eq!(exit, Some(2));
    assert!(err.contains("answered 302"), "{err}");
    assert!(stolen.try_recv().is_err());
    Ok(())
}

/// The wait is the behaviour under test: the daemon may hold a run behind others for minutes.
#[test]
fn a_run_waits_as_long_as_the_daemon_works() -> TestResult {
    let (list, answer) = (commands()?, fixture()?["answer"].clone());
    let (_silent, works) = channel::<()>();
    let (port, _seen) = server(move |path| {
        if path == "/pob/commands" {
            return ok(&list);
        }
        let _ = works.recv_timeout(Duration::from_millis(500));
        ok(&answer)
    })?;
    let (exit, out, err) = ran(&home(port, Some(TOKEN))?, &["builds"])?;
    assert_eq!((exit, err.as_str()), (Some(0), ""));
    assert_eq!(out, "Spark, hits per second: infinite\n");
    Ok(())
}

#[test]
fn a_daemon_that_hangs_up_in_the_middle_of_a_run_ends_it_at_once() -> TestResult {
    let list = commands()?;
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    std::thread::spawn(move || {
        let mut calls = listener.incoming().flatten();
        let listed = calls.next().map(|call| serve(&call, &|_| ok(&list)));
        // The run is read, then its connection and the listener are dropped, as when the process dies.
        let cut = calls.next().map(|call| (&call).read(&mut [0; 4096]));
        matches!((listed, cut), (Some(Ok(_)), Some(Ok(_))))
    });
    let (exit, out, err) = ran(&home(port, Some(TOKEN))?, &["builds"])?;
    assert_eq!((exit, out.as_str()), (Some(2), ""));
    let expected = format!("did not run: the call to http://127.0.0.1:{port} broke: ");
    assert!(err.starts_with(&expected), "{err}");
    Ok(())
}
