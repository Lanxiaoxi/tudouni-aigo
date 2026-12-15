/**
 * The composer's slash completion, as pure rules.
 *
 * The runtime has **no** slash commands of its own: a `user_message` goes
 * straight to the model (`protocol.Server.startTurn` → `Runtime.RunTurn`). The
 * TUI and the CLI intercept `/…` before sending; this window used to send it,
 * so `/compact` typed into the box became a question for the model. These two
 * functions are the composer's half of the interception.
 */

import { filterCommands, lookup, type CommandDef } from '@/commands';

/**
 * The commands the menu offers for `draft`, or `null` when the menu is not up.
 *
 * Only while the whole draft is one word that starts with `/`: once a space
 * follows, the person is typing the argument, and a chip token (`⟦…⟧`) or a
 * second line means it is a sentence rather than a command. An empty result is
 * `null` too — a menu with nothing in it is not drawn, and `/usr/bin` in prose
 * must not swallow Enter.
 */
export function slashMatches(draft: string): CommandDef[] | null {
  if (!/^\/[^\s⟦]*$/.test(draft)) return null;
  const matches = filterCommands(draft);
  return matches.length > 0 ? matches : null;
}

/**
 * The command a sent draft names, or `null` when it is prose.
 *
 * Exact names only (`lookup`), and an argument only where the command takes
 * one: `/new something` is a sentence that happens to start with a command
 * name, not a command with an argument it would silently drop.
 */
export function slashCommandOf(draft: string): { cmd: CommandDef; arg: string } | null {
  if (draft.includes('\n') || draft.includes('⟦')) return null;
  const parsed = lookup(draft);
  if (parsed === null) return null;
  if (parsed.arg !== '' && !parsed.cmd.takesArg) return null;
  return parsed;
}

/** What Tab puts in the box for `cmd`: room for the argument when it takes one. */
export function completionOf(cmd: CommandDef): string {
  return cmd.takesArg ? `${cmd.name} ` : cmd.name;
}
