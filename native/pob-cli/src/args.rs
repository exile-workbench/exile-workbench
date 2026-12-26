//! The words after the command's name, read by the JSON schema of its arguments (S40 R25).
use crate::Failure;
use crate::daemon::{Command, Members};
use serde_json::value::{RawValue, to_raw_value};
use serde_json::{Number, Value};
use std::collections::BTreeMap;
use std::fmt::Display;
use std::io::Read;

/// The schema's `format` word of an argument that names a file or a folder.
const PATH_FORMAT: &str = "path";

/// A read command line.
#[derive(Debug)]
pub(crate) enum Line {
    /// `--help` stands in it.
    Help,
    /// The command is to run.
    Run(Asked),
}

/// What to run and how to print it.
#[derive(Debug)]
pub(crate) struct Asked {
    pub(crate) args: Members,
    /// `--json`: print the data, not the text.
    pub(crate) json: bool,
}

fn bad(message: impl Display) -> Failure {
    Failure::refused("bad-arguments", message)
}

/// The command of that name, else a refusal with the names there are.
pub(crate) fn find<'a>(commands: &'a [Command], name: &str) -> Result<&'a Command, Failure> {
    commands
        .iter()
        .find(|command| command.name == name)
        .ok_or_else(|| {
            let names: Vec<&str> = commands.iter().map(|c| c.name.as_str()).collect();
            let message = format!("no command {name}\nhint: {}", names.join(", "));
            Failure::refused("unknown-command", message)
        })
}

/// The kinds of value a schema takes.
#[derive(Debug, Default)]
struct Kinds<'a> {
    text: bool,
    path: bool,
    number: bool,
    yes_no: bool,
    object: bool,
    null: bool,
    /// A list, with the schema of its items.
    list: Option<&'a Value>,
}

impl<'a> Kinds<'a> {
    fn of(schema: &'a Value) -> Self {
        let mut kinds = Self::default();
        kinds.add(schema);
        kinds
    }

    fn add(&mut self, schema: &'a Value) {
        for branches in [&schema["anyOf"], &schema["oneOf"]] {
            for branch in branches.as_array().into_iter().flatten() {
                self.add(branch);
            }
        }
        let named = &schema["type"];
        let names = named
            .as_array()
            .map_or_else(|| std::slice::from_ref(named), Vec::as_slice);
        for name in names.iter().filter_map(Value::as_str) {
            match name {
                "string" => {
                    self.text = true;
                    self.path |= schema["format"] == PATH_FORMAT;
                }
                "number" | "integer" => self.number = true,
                "boolean" => self.yes_no = true,
                "object" => self.object = true,
                "null" => self.null = true,
                "array" => self.list = Some(&schema["items"]),
                _ => {}
            }
        }
    }

    fn words(&self) -> Vec<String> {
        let plain = [
            (self.path, "path"),
            (self.text && !self.path, "text"),
            (self.number, "number"),
            (self.yes_no, "yes|no"),
            (self.object, "JSON object"),
            (self.null, "null"),
        ];
        let plain = plain.into_iter().filter(|(taken, _)| *taken);
        let list = self
            .list
            .map(|items| format!("{}, repeated for a list", describe(items)));
        plain.map(|(_, word)| word.into()).chain(list).collect()
    }
}

/// What a value of this schema looks like on the command line.
pub(crate) fn describe(schema: &Value) -> String {
    if let Some(choices) = schema["enum"].as_array() {
        let word = |choice: &Value| choice.as_str().map_or(choice.to_string(), Into::into);
        return choices.iter().map(word).collect::<Vec<_>>().join("|");
    }
    let words = Kinds::of(schema).words();
    if words.is_empty() {
        "JSON or text".into()
    } else {
        words.join(" or ")
    }
}

fn raw(json: String) -> Result<Box<RawValue>, Failure> {
    RawValue::from_string(json).map_err(bad)
}

/// One word as the JSON its schema asks for.
fn scalar(name: &str, word: &str, schema: &Value) -> Result<Box<RawValue>, Failure> {
    let kinds = Kinds::of(schema);
    let unknown = kinds.words().is_empty();
    match word {
        "yes" | "true" if kinds.yes_no => return raw("true".into()),
        "no" | "false" if kinds.yes_no => return raw("false".into()),
        _ => {}
    }
    // The digits go on as typed: no round trip through a binary number.
    let json = (kinds.number && serde_json::from_str::<Number>(word).is_ok())
        || serde_json::from_str::<Value>(word).is_ok_and(|value| {
            unknown
                || (kinds.object && value.is_object())
                || (kinds.null && value.is_null())
                || (kinds.list.is_some() && value.is_array())
        });
    if json {
        raw(word.into())
    } else if kinds.text || unknown {
        raw(Value::from(word).to_string())
    } else {
        let takes = describe(schema);
        Err(bad(format!("--{name} takes {takes}, not {word}")))
    }
}

/// The words given for one argument as its JSON value.
fn value(name: &str, words: &[String], schema: &Value) -> Result<Box<RawValue>, Failure> {
    match (words, Kinds::of(schema).list) {
        ([word], None) => scalar(name, word, schema),
        ([word], Some(_)) if serde_json::from_str::<Vec<Value>>(word).is_ok() => raw(word.clone()),
        (words, Some(items)) => {
            let items = words.iter().map(|word| scalar(name, word, items));
            to_raw_value(&items.collect::<Result<Vec<_>, _>>()?).map_err(bad)
        }
        (_, None) => Err(bad(format!("--{name} is given twice and takes one value"))),
    }
}

/// `value` with each path in it made absolute against the caller's folder: the daemon has another.
fn absolute(value: Box<RawValue>, schema: &Value) -> Result<Box<RawValue>, Failure> {
    let kinds = Kinds::of(schema);
    if kinds.path
        && let Ok(path) = serde_json::from_str::<String>(value.get())
    {
        let full = std::path::absolute(&path)
            .map_err(|error| bad(format!("the path \"{path}\": {error}")))?;
        let full = full
            .to_str()
            .ok_or_else(|| bad("the folder's name is not valid Unicode"))?;
        return raw(Value::from(full).to_string());
    }
    if let Some(items) = kinds.list
        && let Ok(values) = serde_json::from_str::<Vec<Box<RawValue>>>(value.get())
    {
        let values = values.into_iter().map(|value| absolute(value, items));
        return to_raw_value(&values.collect::<Result<Vec<_>, _>>()?).map_err(bad);
    }
    Ok(value)
}

/// `--args`: a JSON object from a file, or from standard input for `-`.
fn whole(source: &str) -> Result<Members, Failure> {
    let mut bytes = Vec::new();
    let read = if source == "-" {
        std::io::stdin().lock().read_to_end(&mut bytes).map(|_| ())
    } else {
        std::fs::read(source).map(|file| bytes = file)
    };
    read.map_err(|error| Failure::refused("file-unreadable", format!("--args {source}: {error}")))?;
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| bad(format!("--args {source}: the text is not UTF-8")))?;
    // Windows editors put a byte order mark before the text.
    serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|error| bad(format!("--args {source} is not a JSON object: {error}")))
}

/// The argument `name` in the schema, else a refusal with the names there are.
fn property<'a>(properties: &'a Value, name: &str) -> Result<&'a Value, Failure> {
    properties.get(name).ok_or_else(|| {
        let names = properties.as_object().into_iter().flatten();
        let names: Vec<String> = names.map(|(name, _)| format!("--{name}")).collect();
        bad(if names.is_empty() {
            format!("no argument --{name}, the command takes none")
        } else {
            format!("no argument --{name}\nhint: {}", names.join(", "))
        })
    })
}

/// The words sorted by what they are, their values unread.
#[derive(Default)]
struct Sorted {
    /// The words given for each argument.
    given: BTreeMap<String, Vec<String>>,
    /// The value of `--args`.
    source: Option<String>,
    json: bool,
}

/// Sorts the words by name; `None` when `--help` stands among them.
fn sort(words: Vec<String>, properties: &Value) -> Result<Option<Sorted>, Failure> {
    let mut sorted = Sorted::default();
    let mut words = words.into_iter().peekable();
    while let Some(word) = words.next() {
        let Some(flag) = word.strip_prefix("--") else {
            return Err(bad(format!("{word}: an argument is written --name value")));
        };
        let (name, inline) = match flag.split_once('=') {
            Some((name, value)) => (name, Some(value.to_string())),
            None => (flag, None),
        };
        if name == "help" {
            return Ok(None);
        }
        if name == "json" && inline.is_none() {
            sorted.json = true;
            continue;
        }
        let is_source = name == "args";
        // `--flag` alone is yes.
        let bare = !is_source
            && Kinds::of(property(properties, name)?).yes_no
            && words.peek().is_none_or(|next| next.starts_with("--"));
        let value = match inline {
            Some(value) => value,
            None if bare => "yes".into(),
            None => words
                .next()
                .ok_or_else(|| bad(format!("--{name} needs a value")))?,
        };
        if !is_source {
            sorted.given.entry(name.into()).or_default().push(value);
        } else if sorted.source.replace(value).is_some() {
            return Err(bad("--args is given twice"));
        }
    }
    Ok(Some(sorted))
}

/// Reads the words after the command's name.
pub(crate) fn read(words: Vec<String>, schema: &Value) -> Result<Line, Failure> {
    let properties = &schema["properties"];
    let Some(sorted) = sort(words, properties)? else {
        return Ok(Line::Help);
    };
    let Sorted {
        given,
        source,
        json,
    } = sorted;
    let args = match source {
        Some(_) if !given.is_empty() => {
            return Err(bad("--args holds all arguments, no other one beside it"));
        }
        Some(source) => whole(&source)?,
        None => given
            .iter()
            .map(|(name, words)| Ok((name.clone(), value(name, words, &properties[name])?)))
            .collect::<Result<_, Failure>>()?,
    };
    let args = args
        .into_iter()
        .map(|(name, value)| {
            let value = absolute(value, &properties[name.as_str()])?;
            Ok((name, value))
        })
        .collect::<Result<_, Failure>>()?;
    Ok(Line::Run(Asked { args, json }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schema() -> Value {
        json!({ "type": "object", "properties": {
            "file": { "type": "string", "format": "path" },
            "files": { "type": "array", "items": { "type": "string", "format": "path" } },
            "label": { "type": "string" },
            "level": { "type": "integer" },
            "all": { "type": "boolean" },
            "names": { "type": "array", "items": { "type": "string" } },
            "config": { "type": "object" },
            "value": { "type": ["string", "number", "boolean"] },
            "either": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "open": {}
        } })
    }

    /// The arguments as JSON, or `help`.
    fn args(words: &[&str]) -> Result<String, Failure> {
        let words = words.iter().map(|word| word.to_string()).collect();
        match read(words, &schema())? {
            Line::Run(asked) => serde_json::to_string(&asked.args).map_err(bad),
            Line::Help => Ok("help".into()),
        }
    }

    #[test]
    fn a_word_is_read_by_its_arguments_type() {
        let cases: [(&[&str], &str); 20] = [
            (&["--label", "12"], r#"{"label":"12"}"#),
            (&["--label=--json"], r#"{"label":"--json"}"#),
            (&["--label", "--json"], r#"{"label":"--json"}"#),
            (&["--label", ""], r#"{"label":""}"#),
            (&["--level", "-12"], r#"{"level":-12}"#),
            // More digits than a binary number holds, kept.
            (
                &["--value", "0.12345678901234567891"],
                r#"{"value":0.12345678901234567891}"#,
            ),
            (&["--all", "no"], r#"{"all":false}"#),
            (&["--all", "yes"], r#"{"all":true}"#),
            (&["--all", "--level", "1"], r#"{"all":true,"level":1}"#),
            (&["--all"], r#"{"all":true}"#),
            (&["--names", "a,b"], r#"{"names":["a,b"]}"#),
            (&["--names", "a", "--names", "1"], r#"{"names":["a","1"]}"#),
            (&["--names", r#"["a","b"]"#], r#"{"names":["a","b"]}"#),
            (&["--config", r#"{"a":1}"#], r#"{"config":{"a":1}}"#),
            (&["--value", "Boss"], r#"{"value":"Boss"}"#),
            (&["--value", "true"], r#"{"value":true}"#),
            (&["--either", "null"], r#"{"either":null}"#),
            (&["--open", "[1]"], r#"{"open":[1]}"#),
            (&["--open", "word"], r#"{"open":"word"}"#),
            (&["--label", "x", "--help"], "help"),
        ];
        for (words, expected) in cases {
            assert_eq!(args(words), Ok(expected.to_string()), "{words:?}");
        }
    }

    #[test]
    fn a_word_that_is_not_its_type_is_refused_by_name() {
        let cases: [(&[&str], &str); 11] = [
            (&["--level", "ten"], "--level takes number, not ten"),
            (&["--level", "010"], "--level takes number, not 010"),
            (&["--all", "maybe"], "--all takes yes|no, not maybe"),
            (&["--config", "[1]"], "--config takes JSON object"),
            (&["--level", "1", "--level", "2"], "--level is given twice"),
            (&["--label"], "--label needs a value"),
            (&["label"], "label: an argument is written --name value"),
            (&["--lable", "x"], "no argument --lable\nhint: --all, "),
            (&["--file", ""], "the path \"\""),
            (&["--args", "a", "--args", "b"], "--args is given twice"),
            (&["--args", "a", "--level", "1"], "--args holds all"),
        ];
        for (words, expected) in cases {
            let got = args(words);
            let expected = format!("bad-arguments: {expected}");
            let refused = matches!(&got, Err(failure) if failure.text.starts_with(&expected));
            assert!(refused, "{words:?}: {got:?}");
        }
    }

    #[test]
    fn a_path_is_absolute_and_a_text_that_looks_like_one_is_left() -> std::io::Result<()> {
        let here = std::path::absolute("b.xml")?;
        let expected = json!({ "file": here, "files": [here, r"D:\c.xml"], "label": "b.xml" });
        let got = args(&[
            "--file",
            "b.xml",
            "--files",
            r"x\..\b.xml",
            "--files",
            "D:/c.xml",
            "--label",
            "b.xml",
        ]);
        assert_eq!(got, Ok(expected.to_string()));
        Ok(())
    }

    /// S48 R24: a plugin's command is `<plugin>_<name>`, found by its whole name like a built-in.
    #[test]
    fn a_plugin_command_is_found_by_its_whole_name() {
        let command = |name: &str| Command {
            name: name.into(),
            purpose: "p".into(),
            args: schema(),
        };
        let commands = [command("load"), command("my-plugin_scan-all")];
        let found = find(&commands, "my-plugin_scan-all").map(|c| c.name.as_str());
        assert_eq!(found.ok(), Some("my-plugin_scan-all"));
        assert!(find(&commands, "my-plugin.scan-all").is_err());
    }
}
