//! `help` and `help <command>`: the daemon's list and one command's arguments, in words (S40 R25).
use crate::args::describe;
use crate::daemon::Command;
use serde_json::Value;

const USAGE: &str = "\
ew-pob <command> [--name value ...]   run a command
ew-pob help <command>                 its arguments

  --json            print the data as JSON, not the text
  --args <file|->   all arguments as one JSON object, from a file or from standard input

Exit codes: 0 answered, 1 refused, 2 did not run.";

/// Two columns, the first as wide as its longest cell.
fn table(rows: &[(String, String)]) -> String {
    let width = rows
        .iter()
        .map(|(left, _)| left.chars().count())
        .fold(0, usize::max);
    rows.iter()
        .map(|(left, right)| format!("  {left:width$}  {right}").trim_end().to_string())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Every command with its purpose.
pub(crate) fn list(commands: &[Command]) -> String {
    let rows: Vec<_> = commands
        .iter()
        .map(|command| (command.name.clone(), command.purpose.clone()))
        .collect();
    format!("{USAGE}\n\nCommands:\n{}", table(&rows))
}

fn row(name: &str, schema: &Value, needed: bool) -> (String, String) {
    let about = [
        needed.then(|| "needed".to_string()),
        schema["description"].as_str().map(Into::into),
        schema
            .get("default")
            .map(|default| format!("default {default}")),
    ];
    let about: Vec<String> = about.into_iter().flatten().collect();
    (format!("--{name} <{}>", describe(schema)), about.join("; "))
}

/// One command with its arguments, the needed ones first.
pub(crate) fn command(command: &Command) -> String {
    let needed: Vec<&str> = command.args["required"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let (first, then): (Vec<_>, Vec<_>) = command.args["properties"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, schema)| (needed.contains(&name.as_str()), name, schema))
        .partition(|(needed, ..)| *needed);
    let rows: Vec<_> = first
        .into_iter()
        .chain(then)
        .map(|(needed, name, schema)| row(name, schema, needed))
        .collect();
    let arguments = if rows.is_empty() {
        "It takes no arguments.".into()
    } else {
        format!("Arguments:\n{}", table(&rows))
    };
    format!("{}: {}\n\n{arguments}", command.name, command.purpose)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_commands_help_names_each_argument_its_values_and_whether_it_is_needed() {
        let load = Command {
            name: "load".into(),
            purpose: "Loads a build.".into(),
            args: json!({ "required": ["path"], "properties": {
                "game": { "enum": ["poe1", "poe2"], "type": "string", "default": "poe2" },
                "names": { "type": "array", "items": { "type": "string" } },
                "path": { "type": "string", "format": "path", "description": "a build file" }
            } }),
        };
        assert_eq!(
            command(&load),
            [
                "load: Loads a build.",
                "",
                "Arguments:",
                "  --path <path>                        needed; a build file",
                "  --game <poe1|poe2>                   default \"poe2\"",
                "  --names <text, repeated for a list>",
            ]
            .join("\n")
        );
    }
}
