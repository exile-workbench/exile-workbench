// Test support (S4 D1): drives the walk's pure generator synchronously over scripted answers.
import type { Answer, Command } from '../types.ts';

/** A walk yields at most a few dozen commands: past this the generator is looping, not walking. */
const MAX_COMMANDS = 1000;

/** A list replayed in order, or a responder that answers each command (`scriptedMarket`). */
type Answers = readonly Answer[] | ((command: Command) => Answer);

const answerAt = (answers: Answers, command: Command, index: number): Answer => {
  if (typeof answers === 'function') {
    return answers(command);
  }
  const answer = answers[index];
  if (answer === undefined) {
    throw new Error(
      `drive: command ${String(index + 1)} (${command.kind}) has no scripted answer, the list holds ${String(answers.length)}`,
    );
  }
  return answer;
};

/** Runs `gen` to its end, answering its n-th command with the n-th answer; every command is kept in order. */
export const drive = <R>(
  gen: Generator<Command, R, Answer>,
  answers: Answers,
): { readonly commands: readonly Command[]; readonly result: R } => {
  const commands: Command[] = [];
  let step = gen.next();
  while (step.done !== true) {
    if (commands.length === MAX_COMMANDS) {
      throw new Error(`drive: more than ${String(MAX_COMMANDS)} commands`);
    }
    const command = step.value;
    const answer = answerAt(answers, command, commands.length);
    commands.push(command);
    step = gen.next(answer);
  }
  return { commands, result: step.value };
};
