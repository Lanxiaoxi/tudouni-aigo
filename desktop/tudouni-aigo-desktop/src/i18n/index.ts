/**
 * Interface copy.
 *
 * **English only**, and that is a deliberate decision, not an omission.
 *
 * The runtime is English-only by construction — `internal/i18n` says so in its
 * package comment ("This build speaks English only"), the language-switching
 * machinery has been removed on purpose, and `en.go` is the only catalogue. A
 * desktop front end that offered a second language would be promising something
 * the thing behind it cannot deliver: half the screen would switch and the other
 * half (every `notice.text`, every approval hint) would not.
 *
 * That last point is the load-bearing one: text the runtime wrote — a notice, a
 * `remember_hint`, a `trust_all_hint` — is displayed **verbatim**. Translating it
 * would both invent a second source for the same fact and break the rule that
 * those hints are not altered by one character.
 *
 * **`zh` is filled, per fragment.** The catalogue lives in `zh-part-N.ts`
 * (one per region of `en`) and is merged into `zh` below. `makeT('zh')`
 * still falls back to `en` key by key, and the one-way fallback rule is
 * unchanged: a key missing in the active language shows the English
 * sentence, never a blank, and never a *half* translation — each entry
 * stands alone. In dev builds a consistency check throws if `zh` and `en`
 * disagree on key coverage, so a new English key cannot silently stay
 * English.
 *
 * The load-bearing point above (runtime text is displayed verbatim) is exactly
 * what the fallback enforces: a notice, an approval hint, a `remember_hint` —
 * nothing the runtime wrote has a key here at all, so it cannot be translated
 * by accident. When `zh` fills in, the screen stays intentionally mixed.
 *
 * Keys are grouped by the region that reads them.
 */

import { enTrack } from './en-track';

export type Lang = 'en' | 'zh';

/** Every language this build can render. `en` is the fallback source. */
export const LANGUAGES: readonly Lang[] = ['en', 'zh'];

export const en = {
  /* ---------------- application ---------------- */
  'app.name': 'tudouni-aigo',
  'app.booting': 'Starting the runtime…',
  'app.bootingSlow': 'First launch takes a moment — waiting for the runtime handshake.',
  'app.name.you': 'you',

  /* ---------------- start-up failure ---------------- */
  'startup.title': 'The runtime could not be started',
  'startup.retry': 'Try again',
  'startup.stderr': "What the runtime printed (stderr, last lines)",

  /* ---------------- one session's own failure ----------------
   *
   * The same two buttons as the window-level panel above, because the two are
   * answered the same way; only the heading differs, and it has to: this one is
   * about a session that was being opened while another was already running, so
   * saying "the runtime could not be started" would be a sentence about the
   * wrong process. See `SessionProblem`. */
  'problem.title': 'This session could not be started',
  /** The remote row's second button. It names the host because that is the
   *  thing being retried — "try again" beside it is the same act with the same
   *  words, and the two would be indistinguishable without it. */
  'problem.reconnectRemote': 'Reconnect {where}',

  /* ---------------- start-up notice ----------------
   *
   * Not a failure: the application runs, nothing is open yet, and this says why.
   * `{path}` is the workspace last worked in; `{reason}` is the runtime's own
   * sentence, passed through verbatim — it is the authority on why it refuses a
   * directory, and paraphrasing it here would be a second copy of that rule. */
  'notice.lastWorkspaceGone':
    'Nothing was opened: the workspace last used is no longer available — {path}. {reason}',
  'notice.pickWorkspace': 'Pick a workspace in the list to start, or add one.',
  /** No session to inherit a workspace from and nothing remembered, so a child
   *  was not started. A refusal rather than a failure: the app is fine, it just
   *  has nowhere to work.
   *
   *  **It names no direction on purpose.** This sentence is read in two places —
   *  the first screen, where the workspace list really is below it, and the
   *  conversation column, where that list may be folded away or hidden by the
   *  window being narrow. "Choose one below" would be false in the second, so
   *  the line states the fact and the button beside it is the way forward. */
  'notice.noWorkspace':
    'No workspace is open, so nothing was started. The runtime needs a directory to work in.',
  /** The button that goes with the two notices above. */
  'notice.chooseWorkspace': 'Choose a workspace…',

  /* ---------------- title bar ---------------- */
  'titlebar.minimize': 'Minimize',
  'titlebar.maximize': 'Maximize',
  'titlebar.restore': 'Restore',
  'titlebar.close': 'Close',

  /* ---------------- top bar ---------------- */
  'topbar.workspaceTip': 'Workspace path',
  /** The tooltip on a **remote** screen's workspace chip. Both halves are
   *  needed: the path alone is the one fact a local and a remote session can
   *  share, and `{where}` is what tells them apart. */
  'topbar.workspaceRemoteTip': '{where} — {path}',
  'topbar.palettePlaceholder': 'Type a command or search…',
  'topbar.commands': 'Command palette',
  /** The `?` button left of the palette box. The label is the panel's own title
   *  ("Help"), not "Keybindings": the panel holds the command table too, and now
   *  that it is the only place either list is reachable from, naming it after
   *  half its contents would understate what the click opens. */
  'topbar.help': 'Help',
  'topbar.pickWorkspace': 'Choose workspace…',
  'topbar.menu': 'Menu',

  /* ---------------- session bar ---------------- */
  'session.label': 'Session',
  'session.resumed': 'resumed',
  'session.fresh': 'new',
  'session.model': 'model',
  'session.route': 'route',
  'session.thinking': 'thinking',
  'session.thinkingOn': 'on',
  'session.thinkingOff': 'off',
  'session.effort': 'effort',
  'session.permScope': 'asks on',
  'session.permAuto': 'all auto',
  'session.permNone': 'nothing',

  /* ---------------- phases ---------------- */
  'phase.booting': 'Starting',
  'phase.idle': 'Idle',
  'phase.idleNever': 'Idle · nothing said yet',
  'phase.running': 'Running',
  'phase.done': 'Done',
  'phase.stepLimit': 'Step limit reached',
  'phase.failed': 'Failed',
  'phase.interrupted': 'Interrupted',
  /** The turn finished with no text at all. Not a failure, and not "done"
   *  either: "Done" over a blank body reads as "your answer was lost". */
  'phase.empty': 'Ended with an empty response',
  /** The turn was cut off because the runtime process went away. Its own word:
   *  "Done" would claim the answer finished and "Failed" would blame the model. */
  'phase.runtimeGone': 'Runtime exited',
  /** The composer's stop button. Distinct from `phase.interrupted`, which names
   *  the *result* of an interrupt; this is the action that causes one. */
  'composer.interrupt': 'Stop',
  /** The turn head's per-turn progress: "step 3 of this turn's 120". Both
   *  numbers come from the entry (`entry.step` / `entry.maxSteps`), so the
   *  fraction is meaningful — the denominator is the budget *this* turn is
   *  spending. */
  'status.step': 'step {n} / {max}',
  /** The status bar's cumulative count, and it deliberately has **no
   *  denominator**.
   *
   *  It used to reuse `status.step` with `session.steps` over
   *  `session.maxSteps`, which are two different quantities: the numerator is
   *  every assistant message in the conversation (cumulative, and large on a
   *  resumed session), the denominator is `--max-steps` — how many model calls
   *  **one turn** may take, reset each turn. Written as a fraction it reads
   *  `step 497 / 120`, which is not an overflow but two units wearing one
   *  shape. The word "steps" carries the absence of a limit; a bare `step 497`
   *  would still read as "497 of something unknown".
   *
   *  The cap is not a secret — it lives in the settings panel's `--max-steps`.
   *  The status bar does not need a second place to restate it. */
  'status.steps': '{n} steps',
  'status.autopilot': 'autopilot',
  'status.quiet': 'quiet',
  /** The status bar's terminals badge: the count of the workspace's shells, and
   *  the way into the terminal view.
   *
   *  **"terminals", not "shells", and the count is every row.** A row whose
   *  process has ended stays in the runtime's list on purpose — it is what
   *  answers "what was I running" — and the tab strip and the panel both count
   *  it, so counting only the live ones here would make one number disagree with
   *  the two screens it sits between. */
  'status.terminals': 'terminals',
  /** The tooltip with nothing to attach to. The button is disabled in this
   *  state, and a disabled control with no explanation is the kind of dead end
   *  the terminal panel's empty state exists to avoid — this says the same thing
   *  in the place the pointer already is. */
  'status.terminalsNone': 'no terminal in this workspace',
  'status.jobs': 'jobs',
  'status.jobsUncollected': 'uncollected',
  'status.subagents': 'subagents',
  'status.context': 'context',
  'status.contextUnknown': '{used} tok · window unknown',
  /** Shown when the provider has not reported a count for a successful call
   *  yet. The context layer's local estimate is never substituted here. */
  'status.contextNoPrompt': 'context · no request measured yet',
  'status.contextEstimate': 'context estimate · {used} tok · {percent} of the window',
  /** The cache figure is a ratio, and **of what** differs by source: the last
   *  successful call's own prompt (the live path), or the totals summed over the
   *  session (`ui(status).usage`, the fallback for a `/resume`d conversation
   *  whose calls this window never saw). The two are labelled apart so a figure
   *  that changes meaning between two sessions is never mistaken for one that
   *  changed value. The `/status` screen always reports the session totals. */
  'status.cache': 'cache',
  'status.cacheCall': 'cache · last call',
  'status.cacheSession': 'cache · session total',
  'status.elapsed': 'turn',
  'status.span': 'span',
  /** The status bar's resource chip: the whole application's CPU and memory,
   *  sampled by the host. `{cpu}` is a share of the whole machine (all cores),
   *  `{mem}` the bytes the shell and its runtimes hold. The chip shows the sum;
   *  the three lines below are the tooltip, one fact per line. */
  'status.resources': 'CPU {cpu} · {mem}',
  'status.resourcesCpu': 'CPU: shell {shellCpu} · runtimes {runtimesCpu} of the machine',
  'status.resourcesMem': 'Memory: shell {shellMem} · runtimes {runtimesMem} · webview {webviewMem}',
  'status.resourcesSystem': 'System memory in use: {systemUsed} of {systemTotal}',
  'status.audit': 'audit log',
  'status.runtimeGone': 'Runtime exited (code {code})',
  'status.runtimeEnded': 'Runtime ended',

  /* ---------------- first screen ---------------- */
  'welcome.greeting': 'Hi, {name}',
  'welcome.greetingAnon': 'Hi',
  'welcome.meta': 'desktop v{desktop} · runtime {runtime}',
  'welcome.where': '{model} · {workspace}',
  /** The motto under the identity block. The list and the day arithmetic are
   *  shared with the TUI (`internal/i18n/en.go`, `mottoOfDay` in
   *  `internal/frontends/tui/panels.go`): both front ends show the same line on
   *  the same day, so an edit here belongs in that file too. */
  'motto.1': 'Decide what you want before you start.',
  'motto.2': 'If you can write the test, you understand it.',
  'motto.3': 'Change one thing, and only that thing.',
  'motto.4': "Don't edit code you don't understand.",
  'motto.5': 'Small steps, look back often.',
  'motto.6': 'Write for the next person who reads it.',
  'motto.7': 'Failures should be loud, never swallowed.',
  'motto.8': 'Repeated a third time? Extract it.',
  'motto.9': 'Make it right first, then make it fast.',
  'motto.10': 'A wrong name leads to wrong code.',
  'motto.11': 'Comments explain why, not what.',
  'motto.12': 'Nothing is done until it has run.',
  'motto.13': 'Interfaces outlive implementations.',
  'motto.14': 'Deleting a line is worth as much as writing one.',
  'motto.15': "Today's decision is tomorrow's default.",
  'welcome.recent': 'Recent sessions',
  'welcome.recentEmpty': 'No past sessions',
  'welcome.recentEmptyHint': 'Sessions are written under .tudouni/ in this workspace.',
  'welcome.slotEmpty': 'empty',
  /** The remote workspace that was last worked in. Its own block, because a
   *  remote workspace cannot be reopened the way a local directory is: the
   *  start-up opens local paths *here*, and this one's directory is on a host
   *  that has to be dialled. One click, rather than a dial on every launch. */
  'welcome.lastRemote': 'Where you were last time',

  /* ---------------- first-run guide ---------------- */
  'onboarding.stepOf': 'Step {n} of 3',
  'onboarding.title.provider': 'Connect a model',
  'onboarding.lead.provider':
    'Pick a provider and paste its API key. It becomes your default route; you can add more later in the configuration panel.',
  'onboarding.title.workspace': 'Choose a workspace',
  'onboarding.lead.workspace':
    'The folder the assistant works in. Its files and terminal stay inside it. Your home folder and drive roots are not allowed.',
  'onboarding.loading': 'Reading your configuration…',
  'onboarding.unreadable': 'the configuration file could not be read',
  'onboarding.configBroken': 'Your configuration file cannot be edited from here: {problem}',
  'onboarding.openConfig': 'Open configuration',
  'onboarding.field.provider': 'Provider',
  'onboarding.preset.custom': 'Other (OpenAI-compatible)',
  'onboarding.field.key': 'API key',
  'onboarding.field.keyOptional': 'API key (optional)',
  'onboarding.showKey': 'Show key',
  'onboarding.hideKey': 'Hide key',
  'onboarding.ollamaNote': 'A local Ollama needs no key. If you leave it empty, the placeholder "ollama" is saved.',
  'onboarding.field.baseUrl': 'Base URL',
  'onboarding.field.model': 'Model',
  'onboarding.savedTo': 'Saved to {path}',
  'onboarding.problem.key': 'Paste the API key.',
  'onboarding.problem.baseUrl': 'Fill in the base URL.',
  'onboarding.problem.model': 'Fill in a model name.',
  'onboarding.chooseFolder': 'Choose a folder…',
  'onboarding.useLast': 'Use {path}',
  'onboarding.refused': 'That folder cannot be used: {reason}',
  'onboarding.hello.prompt': 'Hi! Please introduce yourself in one or two sentences.',
  'onboarding.hello.hint': 'Send the message below to check the model answers.',
  'onboarding.hello.done': 'The model answered. You are all set.',
  'onboarding.next': 'Next',
  'onboarding.back': 'Back',
  'onboarding.skip': 'Skip',
  'onboarding.saving': 'Saving…',
  'onboarding.finish': 'Done',
  'onboarding.restart': 'Run the first-run guide again',

  /* ---------------- stream entries ---------------- */
  'entry.turn': 'Turn {n}',
  'entry.turnRunning': 'in progress',
  'entry.turnDone': 'ended · completed',
  'entry.turnFailed': 'ended · failed',
  'entry.turnInterrupted': 'ended · interrupted',
  'entry.turnStepLimit': 'ended · step limit',
  'entry.turnEmpty': 'ended · empty response',
  /** The turn head's fold. It is the only way in and out of a folded turn, so
   *  the label says *which* turn's body — "Collapse" alone would be the same
   *  words for every turn on screen. */
  'entry.turnFold': 'Collapse this turn',
  'entry.turnUnfold': 'Expand this turn',
  /** What a folded **running** turn is doing, in the head's badge — the one line
   *  the fold leaves behind. The words are the loop's own stages, and they are
   *  the four a person can actually watch happen (`TurnPhase`): thinking, the
   *  call itself, a tool it asked for, and the answer being written. */
  'entry.turnPhaseThinking': 'thinking',
  'entry.turnPhaseModel': 'model call',
  'entry.turnPhaseTool': 'tool call',
  'entry.turnPhaseReply': 'reply',
  /** Copy button under the user's own bubble (`EntryView.tsx`, `UserEntry`). */
  'entry.userCopy': 'Copy message',
  'entry.userCopied': 'Copied',
  /** Copy button under the model's reply (`EntryView.tsx`, `AnswerEntry`). */
  'entry.answerCopy': 'Copy reply',
  'entry.answerCopied': 'Copied',
  /** Fork button beside the copy button under the model's reply: starts a new
   *  session that continues from this reply (`EntryView.tsx`, `AnswerEntry`).
   *  The runtime copies the conversation up to the end of the reply's turn,
   *  under a fresh id, and opens the copy. */
  'entry.fork': 'Fork from here',
  'entry.assistant': 'model',
  'entry.model': 'model call',
  'entry.modelRetry': 'retry · waiting {ms}ms',
  'entry.modelMetrics': '{ms} · in {input} · cached {cached}',
  /** The call's own output rate, appended where a measurement exists. It is
   *  the average over the whole call (prompt processing included), the same
   *  figure the reference front end draws — labelled "out" next to "in" so the
   *  pair reads as one ledger, and "out" rather than a bare number because an
   *  unexplained rate next to token counts does not survive the glance. */
  'entry.modelOut': 'out {n} tok/s',
  /** The step card's head metrics, as two labelled figures: what the call sent
   *  and what a cache served of it. Same numbers as `modelMetrics` drew as one
   *  line before; the labels move onto the head bar because a card's head is
   *  where a reader glances, and an unlabelled number pair there does not
   *  survive the glance. */
  'entry.modelIn': 'in {n}',
  'entry.modelCached': 'cached {n}',
  'entry.modelNoMetrics': 'in progress',
  'entry.toolResultOk': 'done',
  'entry.toolResultError': 'error',
  'entry.toolResultInvalid': 'bad arguments',
  'entry.toolResultDenied': 'not run',
  // Its own label rather than reusing `not run`. "Not run" is a decision the
  // runtime made about the call; this is the person's own stop, and the two read
  // very differently when you are scanning a transcript for what your stop did.
  'entry.toolResultInterrupted': 'stopped',
  'entry.toolChars': '{n} chars',
  'entry.toolExit': 'exit {n}',
  'entry.toolDuration': '{ms}',
  'entry.denied': 'not run — the runtime refused this call',
  'entry.batch': 'concurrent batch · {count} calls · wall {ms}ms',
  'entry.perm': 'permission',
  'entry.output': 'output',
  'entry.permAuto': 'autopilot',
  'entry.permRule': 'rule remembered: {rule}',
  'entry.permRemembered': 'remembered: {rules}',
  'entry.permWaited': 'waited {ms}',
  'entry.permNoWait': 'no wait',
  'entry.reasonCollapsed': 'reasoning · {n} chars',
  'entry.reasonLive': 'reasoning · {n} chars · live',
  'entry.quietRollup': '{n} tool calls collapsed',
  'entry.quietHint': 'switch to detail with /quiet',
  /** Simple quiet mode's step head. The normal head carries figures
   *  (duration, tokens, rate); simple is the one line a person actually
   *  asked for — what the call is doing, named by its tools, and how it
   *  ended. The list arrives pre-joined (de-duplicated, arrival order)
   *  because this catalogue knows no plurals and no tool names. */
  'entry.simpleStepExecuting': 'Executing {tools}',
  'entry.simpleStepDone': 'Done: {tools}',
  /** The settled step that ran no tools at all (the answer call): "Done: —"
   *  would print a dash as a tool name, so it is its own word. */
  'entry.simpleStepDonePlain': 'Completed',
  /** The status bar's quiet menu: the three states a press picks from.
   *  `normal` is the mode as it was before the menu existed; `simple`
   *  drops the card to its head line; `off` is the full detail. */
  'quiet.mode.normal': 'Normal',
  'quiet.mode.simple': 'Simple',
  'quiet.mode.off': 'Off',
  'quiet.menu.note':
    'Normal: one line per call · Simple: the call card shrinks to a single status line',
  'entry.showDetail': 'detail',
  'entry.params': 'params',
  'entry.builtin': 'built-in',
  'entry.external': 'external',
  'entry.parallelSafe': 'parallel-safe',
  'entry.occupiesInput': 'holds input',
  'entry.unknown': 'unknown',

  /* ---------------- declared deliverables ----------------
   *
   * A `present` call's cards. The note under each file name is the **model's own
   * sentence** when it wrote one, shown verbatim — it is not interface copy, and
   * nothing here may reword it. These keys are the other half: the fallback for a
   * declaration with no note, the two actions, and the label on the group.
   */
  'deliverable.label': 'Delivered files',
  'deliverable.preview': 'Preview {name}',
  'deliverable.open': 'Open {name} in its default application',
  /** The remote card's first step: pull the file down from the far host before
   *  anything local can open it. The second press reads as "open the copy"
   *  (the ordinary `deliverable.open` label), which is what it is. */
  'deliverable.download': 'Download {name} from the remote host',
  'deliverable.dismiss': 'Dismiss this message',
  /** Shown when the page is not hosted by the desktop shell, so there is nothing
   *  to hand a path to. It names the alternative rather than only the failure —
   *  the preview still works, and that is what this reader should do next. */
  'deliverable.noHost': 'Opening in another app needs the desktop window — use Preview here.',
  // The fallback notes, by kind. A word a person would use, not the extension in
  // capitals: `MD` is an identifier, "Markdown" is a thing someone asked for.
  'deliverable.kind.markdown': 'Markdown document',
  'deliverable.kind.pdf': 'PDF document',
  'deliverable.kind.sheet': 'Spreadsheet',
  'deliverable.kind.document': 'Document',
  'deliverable.kind.slides': 'Slides',
  'deliverable.kind.image': 'Image',
  'deliverable.kind.file': 'File',

  /* ---------------- left sidebar: workspaces and sessions ---------------- */
  'lb.workspaces': 'Workspaces',
  'lb.sessions': 'Sessions',
  'lb.newSession': 'New session',
  'lb.newSessionHint': 'Start from a clean context',
  'lb.addWorkspace': 'Add a workspace…',
  'lb.refreshSessions': 'Re-read the session list',
  /* The cross-session search: the button sits left of the refresh in the
     Sessions head, and the results replace the list while a query is in.
     The hint states what is searched, because the answer differs from the
     runtime's own session list — the host scans the files, and tool output
     is out of scope. */
  'lb.searchSessions': 'Search sessions',
  'lb.searchSessionsHint':
    'Finds saved sessions whose conversation text contains the word — this workspace only.',
  'lb.searchSessionsPlaceholder': 'Search saved sessions…',
  'lb.searchSessionsLoading': 'Searching…',
  'lb.searchSessions.noMatch': 'No session matches',
  'lb.searchSessions.noMatchHint': 'Try a shorter word, or check the spelling.',
  'lb.searchSessions.failed':
    'The search could not run — the session files could not be read.',
  /** A third state, and the reason it exists: the search scans **this**
   *  machine's `.tudouni/sessions`, while a remote workspace's files are on the
   *  other host. Answering "no match" there is a false negative the person
   *  cannot see through, and answering red would send them hunting for a
   *  permissions problem on the wrong machine. */
  'lb.searchSessions.remote':
    'Session search only scans this machine’s disk — remote workspaces are not searched.',
  'lb.searchSessions.remoteHint':
    'The sessions of this remote workspace are on the host. Use the Files panel there, or search after opening a local workspace.',
  'lb.searchSessions.open': 'Open this session',
  'lb.collapse': 'Hide this sidebar',
  'lb.settings': 'Settings',
  /* The configuration files, above Settings in the rail's foot. The tooltip
     says what the two are *apart* from each other, because the difference is the
     one thing a person needs to know before opening it: Settings is this
     session's start-up arguments, this is the file every session reads at open. */
  'lb.config': 'Config',
  'lb.configHint':
    'The configuration files: routes, keys, and MCP servers. Read when a session starts.',
  /* Workspace learning: the rail's entry, the configuration panel, and its
     fields. The panel's text is the person's half of what becomes the
     learning session's first message, so it says what will happen — a new
     session is created and the agent studies the workspace's history. */
  'lb.learn': 'Learn workspace',
  'lb.learnHint':
    'Study this workspace\u2019s past sessions and draft candidate knowledge assets for review.',
  'panel.learn.title': 'Learn this workspace',
  'panel.learn.about':
    'Studies this workspace\u2019s own history and drafts candidate knowledge assets for you to review.',
  'panel.learn.note':
    'Starts a new session that studies the workspace\u2019s history. Its answer is a set of candidates you review and apply in a normal conversation.',
  /* The side card. Its title names the whole card — every line under it is a fact
     about the run that is about to start, not a field — and the two fact labels
     are the same nouns the rows on the left use, so the summary and the thing it
     summarises cannot drift apart. */
  'panel.learn.sideTitle': 'This run',
  'panel.learn.factScope': 'Sessions in scope',
  'panel.learn.factDeliverables': 'Deliverable types',
  'panel.learn.factDeliverablesValue': '{n} of {total}',
  'panel.learn.scope': 'Session scope',
  'panel.learn.scope.all': 'All sessions',
  /* The two parameterised options are labelled by their **dimension**, with
     the number living in the field beside them. `Last {n} days` was the
     obvious phrasing and it is wrong for `n = 1` ("Last 1 days") — this
     catalogue has no plural machinery to fall back on, so the label is
     worded so that no value can make it ungrammatical. */
  'panel.learn.scope.days': 'Days to look back',
  'panel.learn.scope.last': 'Most recent sessions to use',
  'panel.learn.scope.hint':
    'The run reads only the sessions this range selects. Archived sessions are never included.',
  'panel.learn.scope.daysPlaceholder': 'Days',
  'panel.learn.scope.countPlaceholder': 'Sessions',
  'panel.learn.scope.none': 'The workspace has no saved sessions yet — nothing to learn from.',
  /* The empty *range* case, which is not the same fact as an empty workspace:
     the workspace has sessions, and the chosen window misses all of them. */
  'panel.learn.scope.empty': 'No session falls in this range — widen it, or pick another one.',
  'panel.learn.deliverables': 'Deliverable types',
  'panel.learn.deliverables.hint': 'Only these types may be produced as candidates.',
  'panel.learn.objectives': 'Focus (optional)',
  'panel.learn.objectives.placeholder':
    'e.g. recurring build errors, repeated user corrections, operations worth scripting…',
  'panel.learn.start': 'Start learning',
  /* The footer's calm state is now empty, and that is the change the side card
     made: "sessions in scope" is a *fact about the run*, so it sits with the
     other facts instead of in the slot reserved for whatever is stopping Start.
     What is left there is only ever the blocker, beside the button it disables. */
  'panel.learn.noneSelected': 'Pick at least one deliverable type',
  'panel.learn.invalidRange': 'Give a number of 1 or more',
  'panel.learn.noWorkspace': 'Open a workspace to start learning.',
  'panel.learn.modelNote': 'The run uses this workspace\u2019s current model and settings.',
  'lb.sessionLearning': 'learning run',
  'lb.sessionLearningHint': 'This session was started from Learn workspace: it is studying the workspace\u2019s history.',
  'lb.sessionRefine': 'refine run',
  'lb.sessionRefineHint': 'This session was started from a task\u2019s Refine: it is comparing the task\u2019s runs to improve its prompt.',
  /* Task templates: the rail's entry and the panel's copy. A task is the
     desktop's own repeatable session launcher — configure a prompt, a
     workspace and an optional model once, then Run opens a new session and
     speaks the prompt as its first message.

     The panel is one dialog with three surfaces — the shelf, the history and
     the editor — so the keys below are grouped that way: the shelf's header
     and rows, the history's own header and rows, then the editor's fields. */
  /* Subagent presets: the rail's entry and the panel. The panel edits the
     `subagents` section of config.json — the person's decision about which
     model a delegation runs on — so its sentences are about cost and choice. */
  'lb.subagentPresets': 'Subagents',
  'lb.subagentPresetsHint': 'Presets for delegated agents: which model and effort each one runs on.',
  'panel.sp.title': 'Subagent presets',
  'panel.sp.note': 'Named routes a delegation may run on. The model picks a preset by its purpose, never a model.',
  'panel.sp.about':
    'Each preset is a route, a model, an optional effort and a purpose. The subagent tool offers the preset names to the model; a call that names none uses the default below. With no presets, delegations follow the current session’s model.',
  'panel.sp.default': 'Default preset',
  'panel.sp.defaultHint': 'Used when a delegation names no preset.',
  'panel.sp.followSession': 'Follow the session (current model and effort)',
  'panel.sp.add': 'Add a preset',
  'panel.sp.cap': 'At most {n} presets.',
  'panel.sp.empty': 'No presets yet',
  'panel.sp.emptyHint': 'Delegations follow the session’s model. Add a preset to give them a cheaper or stronger one.',
  'panel.sp.name': 'Name',
  /* The label the preset page opens its own fields with, beside the count chip
     that says which preset this is — the sheet's `PRESET · 1`. */
  'panel.sp.section': 'Preset',
  'panel.sp.nameHint': 'What the model passes as `preset`: letters, digits, - or _.',
  'panel.sp.route': 'Route',
  'panel.sp.model': 'Model',
  'panel.sp.effort': 'Effort',
  'panel.sp.effortDefault': 'Model default',
  'panel.sp.purpose': 'Purpose',
  'panel.sp.purposeHint': 'Shown to the model so it can choose, e.g. “search, locate, read large files”.',
  'panel.sp.pick': 'Choose…',
  'select.noOptions': 'No matches',
  'panel.sp.remove': 'Remove this preset',
  'panel.sp.noRoutes': 'No routes are configured. Add one in Config first.',
  'lb.task': 'Tasks',
  'lb.taskHint': 'Reusable session launchers: a saved prompt, workspace and model, one click to run.',
  'panel.task.title': 'Tasks',
  'panel.task.note': 'Reusable prompts that open a new session.',
  'panel.task.about':
    'A task is a saved prompt, a workspace and an optional model. Run opens a new session and sends the prompt as its first message; nothing else about the session changes.',
  'panel.task.new': 'New task',
  /* The search is a filter over the shelf, not a query language: it matches the
     task's name and its description, and the list says so when nothing does. */
  'panel.task.search': 'Search tasks',
  'panel.task.filter.all': 'All',
  'panel.task.filter.enabled': 'Enabled',
  'panel.task.filter.disabled': 'Disabled',
  'panel.task.noMatch': 'No task matches that search',
  'panel.task.noMatchHint': 'Try a shorter word, or clear the search.',
  'panel.task.history': 'History',
  'panel.task.empty': 'No task yet',
  'panel.task.emptyHint': 'Save a prompt you run often — with its workspace and model — and start it from here.',
  'panel.task.unnamed': 'Untitled task',
  'panel.task.run': 'Run',
  'panel.task.runHint': 'Run: start a new session with this task\u2019s prompt',
  'panel.task.edit': 'Edit this task',
  'panel.task.copy': 'Duplicate this task',
  'panel.task.delete': 'Delete this task. Its past runs stay listed.',
  'panel.task.deleteConfirm': 'Delete? Click again to confirm',
  'panel.task.copyName': '{name} (copy)',
  'panel.task.disable': 'Disable this task',
  'panel.task.enable': 'Enable this task',
  'panel.task.disabled': 'Disabled',
  'panel.task.disabledHint': 'Disabled — shown in the list, cannot be run',
  'panel.task.workspaceMissing': 'workspace unavailable',
  'panel.task.modelDefault': 'Inherit model',
  'panel.task.running': 'Running',
  'panel.task.more': 'More actions',
  /* History — the runs a task produced, newest first, grouped by day. */
  'panel.task.historyTitle': 'History',
  'panel.task.historyNote': 'Runs started by your tasks, newest first.',
  'panel.task.historyBack': 'Back to the task list',
  'panel.task.historySearch': 'Search runs',
  'panel.task.historyAll': 'All',
  'panel.task.historySucceeded': 'Succeeded',
  'panel.task.historyFailed': 'Failed',
  'panel.task.historyEmpty': 'No run yet',
  'panel.task.historyEmptyHint': 'Press Run on a task and the session it starts is listed here.',
  'panel.task.historyNoMatch': 'No run matches that filter',
  'panel.task.day.today': 'Today',
  'panel.task.day.yesterday': 'Yesterday',
  'panel.task.day.earlier': 'Earlier',
  'panel.task.day.count': '{n} runs',
  'panel.task.day.countOne': '1 run',
  'panel.task.succeeded': 'Succeeded',
  'panel.task.failed': 'Failed',
  'panel.task.lastRunFailed': 'Last run failed',
  'panel.task.open': 'Open',
  'panel.task.retry': 'Retry',
  'panel.task.retryHint': 'Run this task again in the same workspace',
  'panel.task.openHint': 'Open this session',
  'panel.task.openGone': 'This session is not open and no longer on disk',
  'panel.task.historyLive': 'Running now',
  'panel.task.historySaved': 'Saved session',
  'panel.task.historyPending': 'Starting…',
  'panel.task.starting': 'starting…',
  'panel.task.onScreen': 'on screen',
  'panel.task.clearHistory': 'Clear run history',
  'panel.task.clearHistoryConfirm': 'Clear it? Click again to confirm',
  'panel.task.clearHistoryHint': 'Forgets the run list. The sessions themselves stay on disk.',
  'panel.task.problem.name': 'Give the task a name',
  'panel.task.problem.prompt': 'Write the prompt the run should send',
  /* The editor — two columns: what the run says, and where it says it. */
  'panel.task.editTitle': 'Edit task',
  'panel.task.newTitle': 'New task',
  'panel.task.editNote': 'Only the prompt, workspace and model are handed to the new session.',
  'panel.task.field.name': 'Name',
  'panel.task.field.desc': 'Description',
  'panel.task.optional': 'Optional',
  'panel.task.field.descPlaceholder': 'Short summary shown in the task list',
  'panel.task.field.prompt': 'Prompt',
  'panel.task.field.promptPlaceholder': 'What the new session should be asked to do…',
  'panel.task.promptHint': 'Sent verbatim as the first message of the new session.',
  'panel.task.field.environment': 'Environment',
  'panel.task.field.workspace': 'Workspace',
  'panel.task.field.model': 'Model',
  'panel.task.field.modelHint': 'Uses the workspace\u2019s current model.',
  'panel.task.field.modelPlaceholder': 'provider/model',
  'panel.task.modelInherit': 'Inherit from workspace',
  'panel.task.modelCustom': 'Type a model name…',
  'panel.task.modelAvailable': 'Available here',
  'panel.task.modelNoCatalogue': 'No catalogue yet — open a session, or type a name.',
  'panel.task.field.enabled': 'Enabled',
  'panel.task.field.enabledHint': 'Show Run in the task list.',
  /* The run's own approval mode: a task is an automated run, so its switch
     defaults to on — without it the run stops at the first approval nobody
     is sitting at to answer. Old templates without the field keep their old
     behaviour (the session default, off). */
  'panel.task.field.autopilot': 'Autopilot',
  'panel.task.field.autopilotHint': 'The run auto-approves tool calls and skips questions, so it can finish unattended.',
  'panel.task.autopilotBadge': 'autopilot',
  'panel.task.autopilotMenu': 'Toggle autopilot for this task',
  'panel.task.wsActive': 'The workspace on screen',
  'panel.task.wsLocal': 'A saved local folder',
  'panel.task.wsRemote': 'A saved remote workspace',
  'panel.task.discard': 'Esc to discard changes',
  'panel.task.save': 'Save task',
  'panel.task.error.name': 'A task needs a name.',
  'panel.task.error.prompt': 'A task needs a prompt.',
  /* Refine — a task's own run history, compared run against run, is the
     evidence; the only candidate it may produce is a replacement for that
     task's prompt. The copy mirrors the panel's existing voice: the reason
     for a disabled control sits in the tooltip next to the control itself,
     and the form's fields are the same nouns the prompt the run will be
     told carries. */
  'panel.task.refine': 'Refine',
  'panel.task.refineHint': 'Refine: compare this task\u2019s runs and propose an improved prompt',
  'panel.task.refine.noRuns': 'This task has no finished run yet \u2014 there is nothing to compare.',
  /* There is no `panel.task.refine.remote` any more, and its removal is the fix:
     a remote task can be refined like any other, because the child on that host
     reads its own `.tudouni/sessions/`. What still refuses is a task bound to a
     *different* place, which is `otherWorkspace` below \u2014 and that sentence now
     means the machine too, since two hosts can each have a `/srv/app`. */
  'panel.task.refine.otherWorkspace':
    'This task is bound to a different workspace \u2014 open it first, on the same host.',
  'panel.task.refine.title': 'Refine \u201c{name}\u201d',
  'panel.task.refine.note': 'Starts a new session that compares this task\u2019s finished runs. Its answer is a candidate new prompt, applied only when you pick it.',
  'panel.task.refine.scope': 'Runs to compare',
  'panel.task.refine.scope.hint': 'Runs are grouped by the prompt frozen at run time, so a prompt the task has since changed is compared under the version it was.',
  'panel.task.refine.scope.all': 'All finished runs',
  'panel.task.refine.scope.last': 'Most recent finished runs',
  'panel.task.refine.scope.failedOnly': 'Only the failed runs (plus the newest success as the reference)',
  'panel.task.refine.objectives': 'Focus (optional)',
  'panel.task.refine.objectives.placeholder': 'e.g. focus on the login step, the ranking table, the export format\u2026',
  'panel.task.refine.start': 'Start refine',
  'panel.task.refine.noneInScope': 'No finished run falls in this range.',
  'note.refine.applied': 'Refine applied: {n} candidate prompt written to the task.',
  'note.refine.appliedNone': 'Refine answer received: none of the candidates were recognised, so the task was left as it is.',
  'lb.show': 'Show the workspace sidebar',
  'rail.drag': 'Drag to resize the sidebar. Double-click to reset it.',
  'lb.foldSessions': 'Fold the session list',
  'lb.unfoldSessions': 'Unfold the session list',
  'lb.foldWorkspaces': 'Fold the workspace list',
  'lb.unfoldWorkspaces': 'Unfold the workspace list',
  /* The rail's foot, folded on its own. The seven rows under it — files,
     terminal, learning, board, tasks, config, settings — are the workbench:
     the things the runtime works *with*, beside the workspaces it works *in*. */
  'lb.workbench': 'Workbench',
  'lb.foldFoot': 'Fold the workbench',
  'lb.unfoldFoot': 'Unfold the workbench',
  /** The floating dock's tooltip, shown only while the left rail is folded —
   *  the drawer's second door standing in for the one inside the rail. */
  'lb.workbench.floatHint': 'Workbench (the sidebar is folded)',
  /* The drawer's two group names. They are the same nouns the rail already
     uses — a workspace's own surfaces, then the runtime's own settings — so
     the groups read as parts of this rail rather than as a second menu. */
  'lb.workbench.groupWorkspace': 'Workspace',
  'lb.workbench.groupRuntime': 'Runtime',
  'lb.workbench.search': 'Jump to or search',
  'lb.workbench.clear': 'Clear the workbench filter',
  'lb.workbench.none': 'Nothing matches',
  'lb.deleteSession': 'Delete this session',
  'lb.deleteConfirm': 'Delete? Click again to confirm',
  'lb.current': 'current',
  'lb.currentHint': 'The runtime is working in this directory',
  'lb.forget': 'Forget',
  'lb.forgetHint': 'Remove from this list. The directory itself is not touched.',
  'lb.forgetConfirm': 'Remove? Click again to confirm',
  /* The fallback for a saved session whose runtime preview is empty: it never
     spoke, so there is no topic. The name says exactly that and nothing more —
     the id is still on the row (in `title`, and to the screen reader), so the
     word does not have to stand in for a fact the row already carries. */
  'lb.untitled': 'Untitled',
  /* Starred and renamed sessions (protocol 23). The context menu is an
     increment over the row's own archive / delete buttons, so its labels
     repeat theirs where the action is the same. */
  'lb.starredOnly': 'Starred only',
  'lb.star': 'Star',
  'lb.unstar': 'Unstar',
  'lb.starredMark': 'Starred',
  'lb.starredEmpty.title': 'No starred sessions',
  'lb.starredEmpty.hint': 'Right-click a session to star it.',
  'lb.rename': 'Rename',
  'lb.renameLabel': 'Session name',
  'lb.sessionMenu': 'Session actions',
  /* The workspace row's context menu. Labels repeat the row buttons' where the
     act is the same; the `*Why` strings are the tooltips of disabled items. */
  'lb.workspaceMenu': 'Workspace actions',
  'lb.menu.reconnect': 'Reconnect',
  'lb.menu.disconnect': 'Disconnect',
  'lb.menu.disconnectBusy': 'A turn is running in this session. Stop it before disconnecting.',
  'lb.menu.open': 'Open',
  'lb.menu.newSession': 'New session',
  'lb.menu.newSessionWhy': 'Not available while a dialog or the session board is open.',
  'lb.menu.install': 'Install or update Runtime',
  'lb.menu.installWhy': 'Not available for the workspace on screen, or while an install is running.',
  'lb.menu.manageHosts': 'Manage hosts…',
  'lb.menu.copySsh': 'Copy SSH address',
  'lb.menu.copyRemotePath': 'Copy remote path',
  'lb.menu.reveal': 'Show in file manager',
  'lb.menu.copyPath': 'Copy path',
  'lb.menu.addToList': 'Add to list',
  'lb.menu.remove': 'Remove from list',
  'lb.menu.removeConfirm': 'Remove? Click again to confirm',
  'lb.remote.reconnect': 'Reconnect to this host and resume the conversation',
  'lb.sessionMetaNeedsNewer': 'This runtime is too old for this. It needs protocol 23 or newer.',
  'lb.emptyWorkspaces.title': 'No workspace listed',
  'lb.emptyWorkspaces.hint': 'Add the directory the runtime should work in.',
  /* The two flavours the add-workspace menu offers, and the tag a remote row
     carries in the merged list. Same two words in both places, so the tag on a
     row reads as the menu entry that created it. */
  'lb.workspaceKind.local': 'Local',
  'lb.workspaceKind.remote': 'Remote',
  'lb.emptySessions.title': 'No sessions yet',
  'lb.emptySessions.hint': 'Sessions are written under .tudouni/ in this workspace.',
  'lb.sessionsUnread': 'Could not read the session list',
  'lb.workspaceBad': 'Cannot be used',
  'lb.openWorkspace': 'Open this workspace',

  /* ---------------- remote workspaces (Workspace Manager, Phase 2) ---------------- */
  'lb.remoteWorkspaces': 'Remote',
  'lb.addRemoteWorkspace': 'Add a remote workspace…',
  'lb.addRemoteWorkspaceHint':
    'Connect over SSH to an already-installed runtime. The host and this workspace are saved together.',
  'lb.emptyRemoteWorkspaces.hint': 'Add a host and a directory on it.',
  'lb.remote.save': 'Save',

  /* ---------------- the add-remote-workspace wizard ----------------
   * Three steps, one question each: which host, connect, which directory.
   * The copy states what each step actually knows — a host list is the
   * *file's* contents (never a claim that a host is reachable), a failed
   * connection is its own sentence, and a directory is chosen from what the
   * far end reported rather than typed from memory. */
  'rw.title': 'Add a remote workspace',
  'rw.steps': 'Steps',
  'rw.step.host.name': 'Host',
  'rw.step.connect.name': 'Connect',
  'rw.step.workspace.name': 'Workspace',
  'rw.step.host.desc': 'Choose a host from your SSH configuration, or add a new one.',
  'rw.step.connect.desc': 'Connect and see what is on the other end before choosing anything.',
  'rw.step.workspace.desc': 'Pick the directory the agent should work in.',
  'rw.host.reading': 'Reading ~/.ssh/config…',
  'rw.host.list': 'Hosts from your SSH configuration',
  'rw.host.file': 'Read from {path}',
  'rw.host.noHosts': 'No named Host block in {path} — add one below.',
  'rw.host.noFile': 'No {path} yet — add your first host below.',
  'rw.host.unsupported': 'not usable',
  'rw.host.addNew': 'Add a new host',
  'rw.host.addNewHint':
    'Saved into your own ~/.ssh/config, so ssh and this application both see it. A password is never written there.',
  'rw.host.saveToConfig': 'Save and continue',
  /* The preview of the block about to be appended. This is the person's own
     ~/.ssh/config, so the exact lines are shown before the write rather than
     described — a summary of a config change is not the change. */
  'rw.host.preview': 'This block will be added:',
  'rw.host.previewWhere': 'Appended to {path} — nothing above it is changed.',
  'rw.newHost.incomplete': 'A name, an address and a user are all required.',
  'rw.newHost.badPort': 'The port must be a number between 1 and 65535.',
  'rw.newHost.badName':
    'That name cannot be used: it may not contain spaces, or any of * ? ! #.',
  'rw.field.alias': 'Name',
  'rw.field.hostname': 'Address',
  'rw.field.port': 'Port',
  'rw.field.user': 'User',
  'rw.field.identity': 'Private key paths (one per line, optional)',
  'rw.field.identityHint':
    'Leave blank to use the usual keys (~/.ssh/id_ed25519 and friends) if they exist.',
  'rw.password': 'Password (only if this host needs one)',
  'rw.passwordPlaceholder': 'leave blank for key authentication',
  'rw.passwordHint':
    'Kept in this application’s own preferences, never written to ~/.ssh/config — OpenSSH does not know that keyword and would refuse to start.',
  'rw.connect': 'Connect',
  'rw.connecting': 'Connecting…',
  'rw.up': 'Parent directory',
  'rw.noSubdirs': 'No subdirectories here.',
  'rw.newFolder': 'New folder',
  'rw.newFolderPlaceholder': 'folder name',
  'rw.pathLabel': 'Or type a directory path',
  'rw.pathHint': 'Absolute, or starting with ~ for the account’s home directory.',
  'rw.notAWorkspace': 'This directory cannot be the workspace:',
  'rw.willUse': 'The agent will work in',
  'rw.fact.home': 'home',
  'rw.fact.runtime': 'Runtime',
  'rw.fact.runtimeUnknown': 'installed (version unknown)',
  'rw.fact.noRuntime': 'no Runtime installed yet',
  'rw.fact.noConfig': 'no model configured yet',
  'rw.open': 'Open workspace',
  'rw.installAndOpen': 'Install Runtime and open',

  /* The host picker in the Add Remote Workspace form: it lists the
     `~/.ssh/config`'s concrete Host blocks so the form can prefill from
     what OpenSSH is already configured with. Each caption states the
     *state of the file* — it never claims a host is reachable, and a
     refused block's marker names the file's own field rather than
     rewording the parser's refusal. */
  'lb.remote.picker.title': 'From your ~/.ssh/config',
  'lb.remote.picker.manual': 'Enter manually…',
  'lb.remote.picker.caption':
    'Picking one fills in the fields below; you can still edit them before saving.',
  'lb.remote.picker.noHosts': 'The file names no concrete Host block — enter the details below.',
  'lb.remote.picker.unsupported': 'not supported',
  'lb.remote.hostLabel': 'Host name (for your own reference)',
  'lb.remote.hostLabelPlaceholder': 'e.g. prod-server',
  'lb.remote.host': 'Host or address',
  'lb.remote.port': 'Port',
  'lb.remote.user': 'User',
  'lb.remote.identityFiles': 'Private key paths (one per line)',
  'lb.remote.password': 'Password (optional)',
  'lb.remote.passwordWarning':
    'Stored on this machine in plain preferences, not an OS keychain. Prefer a key file when possible.',
  /** The binary field is optional on purpose: a host without the Runtime
   *  yet is a valid bookmark, and the install (the row's download button,
   *  or the automatic one on connect) fills this in for the person. */
  'lb.remote.remoteBinary': 'Runtime binary path on the remote host (optional)',
  'lb.remote.remoteBinaryPlaceholder': 'e.g. /opt/tudouni-aigo/bin/tudouni-aigo',
  'lb.remote.remoteBinaryHint':
    'Leave it blank if the Runtime is not installed on this host yet. You can install it later from the row\'s download button, or it is installed automatically when you open the workspace.',
  'lb.remote.remotePath': 'Workspace directory on the remote host',
  /** The row's own marker for "no binary path saved yet". It is a state, not
   *  a failure — the install that removes it may already be running (which
   *  the install badge then takes over the slot from). */
  'lb.remote.notInstalled': 'not installed',
  'lb.remote.notInstalledHint':
    'No Runtime on this host yet. Press the download button to install it, or open the workspace to install and connect in one go.',
  'lb.remote.workspaceLabel': 'Workspace name (for your own reference)',
  'lb.remote.forgetHostInUse':
    'This host is used by at least one saved remote workspace. Remove those first.',
  'lb.manageHosts': 'Saved hosts…',

  /* ---------------- the saved-hosts dialog ----------------
     The two things that had no surface at all: deleting a host record, and
     seeing or changing the config-sync policy a host was remembered with. */
  'hosts.title': 'Saved hosts',
  'hosts.note':
    'The accounts remote workspaces sit on. A host stays here until nothing references it.',
  'hosts.empty': 'No host has been saved yet — add a remote workspace and one is created with it.',
  'hosts.authKey': '{n} key file(s)',
  'hosts.authPassword': 'password',
  'hosts.authAgent': 'agent or default key',
  'hosts.usedBy': 'used by {names}',
  'hosts.remove': 'Forget {name}',
  'hosts.removeHint': 'Forget this host. Its saved workspaces keep their files; they just cannot be opened.',
  'hosts.policy': 'Configuration on open',
  'hosts.policy.ask': 'Ask',
  'hosts.policy.askHint': 'Ask when the two configuration files differ. The default.',
  'hosts.policy.syncLocal': 'Always use this machine’s',
  'hosts.policy.syncLocalHint':
    'Overwrite the host’s config.json with this machine’s on every open, without asking.',
  'hosts.policy.useRemote': 'Always use the host’s',
  'hosts.policy.useRemoteHint':
    'Never copy this machine’s config.json up. Opening the Config panel on a remote session still edits the host’s own file.',  /* Connection state badges — §5.1 of the design. Each is a short word for the
     sidebar row; the sentence (when there is one) lives in the badge's own
     tooltip, built from `ConnectionState.problem` rather than translated here,
     since that text already comes from the Rust/Go side as a sentence. */
  'conn.local': 'Local',
  'conn.disconnected': 'Disconnected',
  'conn.connecting': 'Connecting…',
  'conn.installing': 'Installing…',
  'conn.starting': 'Starting…',
  'conn.handshaking': 'Handshaking…',
  'conn.ready': 'Connected',
  'conn.interrupted': 'Interrupted',
  'conn.closing': 'Closing…',
  'conn.closed': 'Closed',
  'conn.failed': 'Failed',
  /* The banner over the conversation when a remote session's link is gone. The
     reason line under it is the runtime's own sentence, shown verbatim. */
  'conn.lost.title': 'The connection to {where} was lost',
  'conn.lost.reconnect': 'Reconnect',
  'conn.lost.turnInterrupted': 'The last turn was interrupted. After reconnecting you can ask it to continue.',
  /** The window-level toast for a remote workspace being opened (§5.1).
   *  `{name}` is the row's label, or its path when the label is blank. It
   *  stays on screen until the handshake lands — the phases it covers
   *  (config check, install, dial, handshake) all read as "connecting" to a
   *  person, and the distinction is the sidebar row's badges' to make. */
  'conn.toast.connecting': 'Connecting to {name}…',

  /* ---------------- remote install (Phase 3, §8 of the design) ---------------- */
  'lb.remote.install': 'Install or upgrade the Runtime on this host',
  'lb.remote.installFailed': 'Install failed',
  'lb.remote.installDone': 'Installed',
  'lb.remote.installUploading': 'Uploading {done}/{total}',
  'install.detecting_platform': 'Detecting platform…',
  'install.checking_existing_install': 'Checking…',
  'install.preparing_staging': 'Preparing…',
  'install.uploading': 'Uploading…',
  'install.verifying_and_switching': 'Verifying…',
  'install.done': 'Installed',

  /* ---------------- config sync (Phase 4, §9 of the design) ---------------- */
  'cfgsync.title': 'Configuration conflict',
  'cfgsync.subtitle':
    'The local and the remote model configuration disagree. Choose which one this workspace should use.',
  'cfgsync.noLocal': 'No local configuration file yet.',
  'cfgsync.hasLocal': 'A local configuration file exists.',
  'cfgsync.remoteMissing': 'The remote host has no configuration file yet.',
  'cfgsync.remoteValid': 'The remote host has a usable configuration.',
  'cfgsync.remoteOther': 'The remote host has a configuration file.',
  /* Why this was asked. The comparison is over content fingerprints (§9.5), so
     "it asked me again five minutes after I rewrote it" is answered by naming
     the side whose bytes actually moved — never a timestamp. */
  'cfgsync.reason.firstSync':
    'This host has never been synced, so there is no baseline to compare against yet.',
  'cfgsync.reason.remoteChanged':
    'The remote file changed since the last sync. The local file did not.',
  'cfgsync.reason.bothChanged':
    'Both files changed since the last sync, so neither side can be taken as the one the other is measured against.',
  'cfgsync.reason.localChanged':
    'The local file changed since the last sync. The remote file did not.',
  /* Answering is a fresh SSH connection plus an SFTP round trip, so it is not
     instant — the dialog has to say what it is waiting for. */
  'cfgsync.writing': 'Uploading the local configuration over SSH…',
  'cfgsync.reading': 'Recording the remote configuration over SSH…',
  'cfgsync.remember': 'Remember this answer for this host',
  'cfgsync.rememberHint':
    'Becomes this host’s config policy, so later opens follow it without asking — “use local” keeps overwriting the remote file.',
  'cfgsync.useLocal': 'Use local (overwrite remote)',
  'cfgsync.useRemote': 'Use remote (keep as is)',

  /* The sessions that are open but have no file yet.
     They need their own words because they are a different fact from a saved
     row: there is nothing on disk, so there is no message count, no preview and
     no time to show — and before this group existed a new session appeared in no
     list at all, which is why "New session" read as a button that did nothing. */
  'lb.unsaved': 'open now',
  'lb.sessionOpen': 'Nothing has run in it yet',
  'lb.sessionPending': 'starting…',

  /* The session status dots. Each one has to read as a sentence, because the
     colour alone is not a signal anybody should be asked to interpret — see
     `SessionDot`. */
  'lb.dot.asking': 'Waiting for you: an approval or a question',
  'lb.dot.broken': 'Stopped with an error',
  'lb.dot.running': 'Working now',
  'lb.dot.unseen': 'Finished — you have not looked at it yet',
  'lb.attention': '{n} need your attention',

  /* ---------------- session board ---------------- */
  /* The board is a view of the **whole workspace**, so its words are about
     "the sessions", never "this session" — the distinction the view's own
     comment is about. */
  'board.title': 'Session board',
  /* The ticket board: the work, not the sessions. "Ticket board" in the
     tooltip so the two icons beside each other can be told apart. */
  'board.tickets.title': 'Ticket board',
  'board.tickets.openHint': 'See the work: what is running, what is waiting on you',
  'board.tickets.subtitle': 'Work that outlives any one session.',
  /* The Ticket board. A Ticket is a piece of work; a session is only where it
     is being done, so the words here are about the work ("Run #2", "Not
     connected"), never about processes. */
  'ticket.untitled': 'Untitled Ticket',
  'ticket.loading': 'Reading your Tickets.',
  'ticket.readOnly': 'Tickets are read-only: {reason}',
  'ticket.empty.title': 'No Tickets yet',
  'ticket.empty.hint': 'Add a piece of work. It stays here until you accept it, whichever sessions it takes.',
  'ticket.col.open': 'Open',
  'ticket.col.running': 'Running',
  'ticket.col.needs_you': 'Needs you',
  'ticket.col.review': 'Review',
  'ticket.col.done': 'Done',
  'ticket.col.empty': 'Nothing here',
  'ticket.col.show': 'Show finished Tickets',
  'ticket.col.hide': 'Hide finished Tickets',
  'ticket.dropped': 'Dropped',
  /* The board's toolbar: one search box and one status filter. The filter is a
     way of *looking at the same tickets*, not a way of removing the other
     columns — a single selected status draws one full-width lane with a way
     back to the whole board. */
  'ticket.toolbar.search': 'Search tickets, briefs, workspaces',
  'ticket.search.clear': 'Clear search',
  'ticket.filter.all': 'All',
  'ticket.filter.label': 'Filter by status',
  'ticket.result.ofAll': '/ {total} tickets',
  'ticket.result.in': 'in {lane}',
  'ticket.lane.all': 'All tickets',
  /* Empty lanes say what the lane is *for*, so an empty board still explains
     its own flow. Done is reached through the filter, not a permanent column. */
  'ticket.lane.empty.open.title': 'No tickets waiting to start',
  'ticket.lane.empty.open.hint': 'Written-down work lands here first.',
  'ticket.lane.empty.running.title': 'Nothing is running',
  'ticket.lane.empty.running.hint': 'Start a card and its ticket moves here.',
  'ticket.lane.empty.needs_you.title': 'Nothing is waiting on you',
  'ticket.lane.empty.needs_you.hint': 'A blocked session brings its ticket here, with the question.',
  'ticket.lane.empty.review.title': 'Nothing to review',
  'ticket.lane.empty.review.hint': 'When a session hands work back, it waits here for you.',
  'ticket.lane.empty.done.title': 'Nothing finished yet',
  'ticket.lane.empty.done.hint': 'Accepted tickets stay here.',
  'ticket.requester': 'Requester: you',
  'ticket.clearFinished': 'Clear finished',
  'ticket.clearFinishedConfirm': 'Clear {n}? Click again',
  'ticket.clearFinishedHint': 'Remove every Done and Dropped Ticket. Sessions are not touched.',
  'ticket.new.open': 'New Ticket',
  /* The inbox: work that arrived as a file rather than from the dialog. It is
     read-only to a program — a drop becomes an OPEN Ticket and nothing more —
     so the words say "check" and "propose", never "run". */
  'ticket.inbox.scan': 'Check inbox',
  'ticket.inbox.scanHint': 'Read any files waiting in the ticket inbox folder',
  'ticket.inbox.created': '{n} from the inbox',
  'ticket.inbox.nothing': 'Nothing new in the inbox',
  'ticket.inbox.emptyFiles': 'Left in place: {names} (no brief in the file)',
  'ticket.inbox.origin': 'From {source}',
  'ticket.inbox.originHint': 'Dropped in the inbox as {file}. It arrived as Open: pressing Start is still your call.',
  'ticket.inbox.link': 'Link',
  'ticket.inbox.openLink': 'Open {url} in the browser',
  /* Ticket sources (docs/design/ticket-sources.md): the adapters in front of the
     inbox. They only ever write inbox files, so the words are "drop" and
     "scan", never "start" or "run a ticket". */
  'ticket.sources.scan': 'Scan sources',
  'ticket.sources.scanHint': 'Look at every enabled source and drop what changed into the inbox. It does not read the inbox.',
  'ticket.sources.settings': 'Ticket sources',
  'ticket.sources.settingsHint': 'Set up where tickets come from',
  'ticket.sources.note.emitted': '{n} dropped into the inbox',
  'ticket.sources.note.baseline': '{n} set a baseline',
  'ticket.sources.note.deferred': '{n} waiting for the next scan (over the limit)',
  'ticket.sources.note.failed': '{n} failed ({list})',
  'ticket.sources.note.configError': 'Sources were not scanned: {error}',
  'ticket.sources.note.scanFailed': 'Could not scan sources: {error}',
  'ticket.sources.note.noSources': 'No enabled sources to scan',
  'ticket.sources.note.nothing': 'Scanned. Nothing changed',
  'ticket.sources.note.goInbox': 'Press Check inbox to turn them into tickets',
  'ticket.sources.title': 'Ticket sources',
  'ticket.sources.desc': 'Watch GitHub, git, files, a web API or a command, and drop what changes into the inbox. Nothing here starts work.',
  'ticket.sources.list': 'Sources',
  'ticket.sources.new': 'New source',
  'ticket.sources.newTitle': 'What should it watch?',
  'ticket.sources.newHint': 'Pick a kind. The details come next.',
  'ticket.sources.empty': 'No sources yet',
  'ticket.sources.needsAttention': 'Needs attention',
  'ticket.sources.enable': 'Enable {name}',
  'ticket.sources.status.never': 'Not scanned yet',
  'ticket.sources.status.off': 'Off',
  'ticket.sources.status.ok': '{when} · {emitted} dropped',
  'ticket.sources.status.baseline': '{when} · baseline set ({total} seen)',
  'ticket.sources.status.error': '{when} · failed: {error}',
  'ticket.sources.loading': 'Loading…',
  'ticket.sources.loadFailed': 'Could not read sources.json: {error}',
  'ticket.sources.problem.json': 'sources.json is not valid JSON ({detail}). It is left alone: fix it in an editor, then reopen this panel.',
  'ticket.sources.problem.shape': 'sources.json does not have the expected shape ({detail}). It is left alone: fix it in an editor, then reopen this panel.',
  'ticket.sources.problem.schema': 'sources.json declares schema {detail}, and this version reads schema 1. It is left alone.',
  'ticket.sources.problem.entry': 'Source {detail} in sources.json is not an object. The file is left alone: fix it in an editor, then reopen this panel.',
  'ticket.sources.section.basic': 'Basics',
  'ticket.sources.section.basicHint': 'Who it is and whether it runs',
  'ticket.sources.section.probe': 'What to watch',
  'ticket.sources.section.detect': 'What counts as a change',
  'ticket.sources.section.detectHint': 'The same rules for every kind',
  'ticket.sources.section.emit': 'What to drop into the inbox',
  'ticket.sources.advanced': 'Advanced',
  'ticket.sources.field.id': 'ID',
  'ticket.sources.field.id.hint': 'Lowercase letters, digits, - and _. It is half of the dedupe key, so renaming it makes a different source.',
  'ticket.sources.field.name': 'Name',
  'ticket.sources.field.name.hint': 'Shown here only. Defaults to the ID.',
  'ticket.sources.field.enabled': 'Enabled',
  'ticket.sources.field.enabled.hint': 'A source that is off is not scanned. What it remembered stays.',
  'ticket.sources.field.kind': 'Kind',
  'ticket.sources.field.on': 'Report',
  'ticket.sources.field.on.hint': 'Which changes become inbox files. Removed is off by default: the inbox cannot close a Ticket.',
  'ticket.sources.field.filter': 'Filter',
  'ticket.sources.field.filter.hint': 'An item counts only if every row matches. The path is key, version or fields.title; * and ? match any text.',
  'ticket.sources.filter.path': 'Path',
  'ticket.sources.filter.glob': 'Glob',
  'ticket.sources.filter.add': 'Add filter',
  'ticket.sources.filter.remove': 'Remove this filter row',
  'ticket.sources.field.initial': 'First scan',
  'ticket.sources.field.initial.hint': 'A baseline records what is there now without dropping anything. It is also redone when the probe or filter changes.',
  'ticket.sources.field.limit': 'Limit per scan',
  'ticket.sources.field.limit.hint': 'At most this many drops each scan. The rest wait for the next one.',
  'ticket.sources.field.thread': 'Thread',
  'ticket.sources.field.thread.hint': 'The dedupe key: the same thread is the same Ticket. pr#{key} is one Ticket per pull request; pr#{key}@{version} is one per new commit.',
  'ticket.sources.field.title': 'Title',
  'ticket.sources.field.title.hint': 'Optional. Empty uses the first line of the brief.',
  'ticket.sources.field.brief': 'Brief',
  'ticket.sources.field.brief.hint': 'What the work is. It must not render to nothing.',
  'ticket.sources.field.url': 'Link',
  'ticket.sources.field.url.hint': 'Optional. An http(s) link shown on the card.',
  'ticket.sources.templateHint': 'Templates: {key} {version} {event} {source} {fields.x} and {x|short} (also lower, upper, trim). Write {{ and }} for literal braces.',
  'ticket.sources.event.added': 'Added',
  'ticket.sources.event.changed': 'Changed',
  'ticket.sources.event.removed': 'Removed',
  'ticket.sources.opt.open': 'Open',
  'ticket.sources.opt.closed': 'Closed',
  'ticket.sources.opt.all': 'All',
  'ticket.sources.opt.GET': 'GET',
  'ticket.sources.opt.POST': 'POST',
  'ticket.sources.opt.hourly': 'Hourly',
  'ticket.sources.opt.daily': 'Daily',
  'ticket.sources.opt.weekly': 'Weekly',
  'ticket.sources.opt.monthly': 'Monthly',
  'ticket.sources.opt.baseline': 'Record a baseline only',
  'ticket.sources.opt.emit': 'Drop everything there now',
  'ticket.sources.unknownKind': 'This version does not know the kind “{kind}”. You can still rename, disable or delete the source.',
  'ticket.sources.err.required': 'Required',
  'ticket.sources.err.format': 'Wrong format',
  'ticket.sources.err.idFormat': 'Start with a-z or 0-9, then use a-z, 0-9, - or _, up to 64 characters',
  'ticket.sources.err.duplicate': 'Another source already uses this ID',
  'ticket.sources.err.unknownKind': 'This kind is not known',
  'ticket.sources.err.empty': 'Pick at least one',
  'ticket.sources.err.range': 'Out of range',
  'ticket.sources.err.rangeBetween': 'A whole number from {min} to {max}',
  'ticket.sources.err.type': 'Wrong type',
  'ticket.sources.err.option': 'Not one of the allowed values',
  'ticket.sources.err.json': 'Not valid JSON of the expected shape',
  'ticket.sources.kind.github.pulls': 'GitHub pull requests',
  'ticket.sources.kind.github.pulls.hint': 'A Ticket for each pull request, or for each new commit on one.',
  'ticket.sources.kind.github.issues': 'GitHub issues',
  'ticket.sources.kind.github.issues.hint': 'A Ticket for each issue that opens or changes.',
  'ticket.sources.kind.github.branch': 'GitHub branch',
  'ticket.sources.kind.github.branch.hint': 'Fires when the branch gets a new commit.',
  'ticket.sources.kind.github.releases': 'GitHub releases',
  'ticket.sources.kind.github.releases.hint': 'Fires when a release is published.',
  'ticket.sources.kind.github.checks': 'GitHub checks (CI)',
  'ticket.sources.kind.github.checks.hint': 'Fires when the combined CI result of a ref changes.',
  'ticket.sources.kind.git.remote': 'Git remote',
  'ticket.sources.kind.git.remote.hint': 'The refs of any remote, read with git ls-remote.',
  'ticket.sources.kind.git.local': 'Local git repository',
  'ticket.sources.kind.git.local.hint': 'The branches of a repository on this machine.',
  'ticket.sources.kind.file': 'Files by glob',
  'ticket.sources.kind.file.hint': 'Files on this machine that appear or change.',
  'ticket.sources.kind.dir': 'Folder',
  'ticket.sources.kind.dir.hint': 'Files directly inside one folder.',
  'ticket.sources.kind.http.json': 'HTTP JSON API',
  'ticket.sources.kind.http.json.hint': 'A list in the JSON an endpoint returns.',
  'ticket.sources.kind.schedule': 'Schedule',
  'ticket.sources.kind.schedule.hint': 'Fires once per hour, day, week or month.',
  'ticket.sources.kind.command': 'Command',
  'ticket.sources.kind.command.hint': 'Any program that prints a JSON list. The way to add a source this app does not have.',
  'ticket.sources.param.repo': 'Repository',
  'ticket.sources.param.repo.hint': 'owner/name, for example org/repo.',
  'ticket.sources.param.state': 'State',
  'ticket.sources.param.state.hint': 'Which items to list. Default open.',
  'ticket.sources.param.base': 'Base branch',
  'ticket.sources.param.base.hint': 'Only pull requests into this branch. Empty means any.',
  'ticket.sources.param.perPage': 'Page size',
  'ticket.sources.param.perPage.hint': 'Items read per scan, 1 to 100. Only the first page is read. Default 50.',
  'ticket.sources.param.tokenEnv': 'Token variable',
  'ticket.sources.param.tokenEnv.hint': 'Environment variable holding a GitHub token. Default GITHUB_TOKEN, then gh auth token, then anonymous.',
  'ticket.sources.param.apiBase': 'API base URL',
  'ticket.sources.param.apiBase.hint': 'For GitHub Enterprise: https://host/api/v3. Default https://api.github.com.',
  'ticket.sources.param.proxy': 'Proxy',
  'ticket.sources.param.proxy.hint': 'Passed to curl -x. Empty lets curl read HTTPS_PROXY.',
  'ticket.sources.param.timeoutSec': 'Timeout (seconds)',
  'ticket.sources.param.timeoutSec.hint': 'For each external process this source starts, 1 to 600. Default 60.',
  'ticket.sources.param.labels': 'Labels',
  'ticket.sources.param.labels.hint': 'Comma separated. Only issues with these labels.',
  'ticket.sources.param.branch': 'Branch',
  'ticket.sources.param.branch.hint': 'The branch to watch. Default main.',
  'ticket.sources.param.includePrerelease': 'Include pre-releases',
  'ticket.sources.param.includePrerelease.hint': 'Off by default.',
  'ticket.sources.param.ref': 'Ref',
  'ticket.sources.param.ref.hint': 'A branch name or a commit sha.',
  'ticket.sources.param.url': 'URL',
  'ticket.sources.param.url.hint': 'Where to read from.',
  'ticket.sources.param.refs': 'Refs',
  'ticket.sources.param.refs.hint': 'Which refs to list. Default refs/heads/*.',
  'ticket.sources.param.path': 'Path',
  'ticket.sources.param.path.hint': 'A path on this machine. For a remote workspace, use a command that runs ssh.',
  'ticket.sources.param.branches': 'Branches',
  'ticket.sources.param.branches.hint': 'A glob over branch names. Default *.',
  'ticket.sources.param.glob': 'Glob',
  'ticket.sources.param.glob.hint': 'Files to watch. * stays inside one folder, ** crosses folders.',
  'ticket.sources.param.pattern': 'Pattern',
  'ticket.sources.param.pattern.hint': 'A glob over file names. Default *.',
  'ticket.sources.param.method': 'Method',
  'ticket.sources.param.method.hint': 'Default GET.',
  'ticket.sources.param.headers': 'Headers',
  'ticket.sources.param.headers.hint': 'A JSON object of header names and values. Optional.',
  'ticket.sources.param.body': 'Body',
  'ticket.sources.param.body.hint': 'The request body, for POST. Optional.',
  'ticket.sources.param.items': 'Items path',
  'ticket.sources.param.items.hint': 'Dotted path to the list in the response. Empty means the response itself.',
  'ticket.sources.param.key': 'Key path',
  'ticket.sources.param.key.hint': 'Dotted path, inside each item, to its unique id.',
  'ticket.sources.param.version': 'Version path',
  'ticket.sources.param.version.hint': 'Dotted path to the value that changes when the item does. Empty hashes the whole item.',
  'ticket.sources.param.every': 'Every',
  'ticket.sources.param.every.hint': 'How often a new period starts.',
  'ticket.sources.param.at': 'At',
  'ticket.sources.param.at.hint': 'HH:MM in local time at which a period starts. Default 00:00.',
  'ticket.sources.param.weekday': 'Weekday',
  'ticket.sources.param.weekday.hint': '1 is Monday, 7 is Sunday. Used by weekly. Default 1.',
  'ticket.sources.param.run': 'Command',
  'ticket.sources.param.run.hint': 'A JSON array of arguments. It must exit 0 and print a JSON array of key, version and optional fields.',
  'ticket.sources.param.cwd': 'Working directory',
  'ticket.sources.param.cwd.hint': 'Optional. Empty uses the application’s own.',
  'ticket.sources.dryRun': 'Dry run',
  'ticket.sources.dryRunning': 'Running…',
  'ticket.sources.dryRunHint': 'Run the probe once with what is on screen and show what it sees. Nothing is written.',
  'ticket.sources.probe.found': '{total} items found',
  'ticket.sources.probe.foundFirst': '{total} items found, showing the first {n}',
  'ticket.sources.probe.none': 'The probe ran and found nothing',
  'ticket.sources.probe.failed': 'The probe failed: {error}',
  'ticket.sources.probe.list': 'Items the probe returned',
  'ticket.sources.probe.key': 'Key',
  'ticket.sources.probe.version': 'Version',
  'ticket.sources.probe.fields': 'Fields you can use: {names}',
  'ticket.sources.delete': 'Delete',
  'ticket.sources.deleteConfirm': 'Delete? Click again',
  'ticket.sources.openFile': 'Open file',
  'ticket.sources.openFileHint': 'Open sources.json in your editor',
  'ticket.sources.openFileUnsaved': 'Save once to create sources.json',
  'ticket.sources.openFailed': 'Could not open the file: {error}',
  'ticket.sources.save': 'Save',
  'ticket.sources.saving': 'Saving…',
  'ticket.sources.saved': 'Saved',
  'ticket.sources.saveFailed': 'Not saved: {reason}',
  'ticket.sources.unsaved': 'Unsaved changes',
  'ticket.sources.fixFirst': 'Fix the marked fields before saving',
  'ticket.sources.discard.ask': 'Discard your unsaved changes?',
  'ticket.sources.discard.keep': 'Keep editing',
  'ticket.sources.discard.confirm': 'Discard',
  'ticket.new.title': 'New Ticket',
  'ticket.new.note': 'One piece of work, written down once. It outlives every session it takes.',
  'ticket.new.placeholder': 'What needs doing? Brief it the way you would a colleague.',
  'ticket.new.hint': 'Ctrl+Enter to add',
  'ticket.new.create': 'Add Ticket',
  /* The dialog's two groups. The brief is the Ticket; the other group is the
     answer a wrong default cannot recover from, so it is always visible. */
  'ticket.form.work': 'The work',
  'ticket.form.workHint': 'The brief is the Ticket — the title is only a label for it.',
  'ticket.form.briefHint': 'The first line becomes the title if you do not write one.',
  /* Attachments: files the session can read (a log, a dump, a spec). A copy is
     kept with the Ticket, so the original can move or rotate afterwards. */
  'ticket.attach.title': 'Attachments',
  'ticket.attach.hint': 'A copy is kept with the Ticket and put in the workspace at every Start. Drop files on the brief, too.',
  'ticket.attach.add': 'Add attachment',
  'ticket.attach.remove': 'Remove {name}',
  'ticket.attach.open': 'Open {name}',
  'ticket.attach.empty': 'No files attached',
  'ticket.attach.busy': 'Copying…',
  'ticket.attach.drop': 'Drop to attach',
  'ticket.attach.failed': 'Not attached: {list}',
  'ticket.attach.full': 'A Ticket carries at most {n} files',
  'ticket.attach.count': '{n} attached',
  'ticket.attach.pendingNote': 'Files are attached when the Ticket is added.',
  'ticket.form.where': 'Where it runs',
  'ticket.form.whereHint': 'Decides where the work runs and which model handles it.',
  'ticket.required': '(required)',
  'ticket.edit.title': 'Edit Ticket',
  'ticket.edit.save': 'Save',
  'ticket.edit.hint': 'A change to the brief does not reach a session that is already working.',
  'ticket.field.title': 'Title',
  'ticket.field.titlePlaceholder': 'Defaults to the first line of the brief',
  'ticket.field.brief': 'Brief',
  'ticket.workspaceMissing': 'workspace unavailable',
  // The worker's conversations (docs/design/ticket-notes.md 3.7). "N sessions"
  // counts the ones on the Ticket, not the ones that were taken off it.
  'ticket.runCount': '{n} sessions',
  'ticket.runCountOne': '1 session',
  'ticket.sessions.title': 'Sessions',
  'ticket.sessions.untitled': 'Session {n}',
  'ticket.sessions.joined': 'joined {when}',
  'ticket.sessions.present': 'On the Ticket',
  'ticket.sessions.removed.restart': 'Taken off by Start over',
  'ticket.sessions.removed.person': 'Removed',
  'ticket.sessions.removed.restore_failed': 'Taken off: could not be reopened',
  'ticket.sessions.removed.unreachable': 'Taken off: never answered',
  'ticket.sessions.removed.unknown': 'Taken off',
  'ticket.sessions.missing': 'Session no longer exists',
  'ticket.sessions.open': 'Open {name}',
  'ticket.sessions.openHint': 'Go to this conversation',
  'ticket.sessions.remove': 'Remove {name}',
  'ticket.sessions.removeConfirm': 'Remove? Click again',
  'ticket.sessions.removeHint': 'Take this conversation off the Ticket. It stays readable, but its reports stop counting.',
  'ticket.sessions.new': 'New session',
  'ticket.sessions.newHint': 'Open another conversation on this Ticket. The existing ones keep working.',
  'ticket.sessions.newWithBrief': 'Include the brief',
  'ticket.sessions.newWithBriefHint': 'Put the brief in the new session\u2019s input box',
  'ticket.sessions.sendBackTarget': 'Send to',
  'ticket.sessions.sendBackTargetHint': 'Which session gets this feedback',
  'ticket.sessions.latest': 'latest',
  'ticket.sessions.removedBanner':
    'This session is no longer on the Ticket. Continuing here will not move the Ticket, and it cannot see its notes.',
  // Ticket notes (docs/design/ticket-notes.md 4.5). Shared judgements and
  // decisions, one list per Ticket, visible to every session on it.
  'ticket.notes.title': 'Notes',
  'ticket.menu.notesShow': 'Notes',
  'ticket.menu.notesHide': 'Hide notes',
  'ticket.notes.toggleHint': 'Notes every session on this Ticket can read',
  'ticket.notes.hint':
    'Shared with every session on this Ticket. Write what should survive the conversation: a decision, a constraint, a finding.',
  'ticket.notes.empty': 'No notes yet',
  'ticket.notes.byPerson': 'You',
  'ticket.notes.byAgent': 'Agent',
  'ticket.notes.byAgentIn': 'Agent · {name}',
  'ticket.notes.openSource': 'Open the session that wrote this note: {name}',
  'ticket.notes.edited': 'edited',
  'ticket.notes.add': 'Add note',
  'ticket.notes.addLabel': 'New note',
  'ticket.notes.placeholder': 'A decision, a finding, something the next session should know',
  'ticket.notes.addHint': 'Ctrl+Enter to add',
  'ticket.notes.edit': 'Edit note',
  'ticket.notes.editLabel': 'Edit this note',
  'ticket.notes.save': 'Save',
  'ticket.notes.cancel': 'Cancel',
  'ticket.notes.delete': 'Delete note',
  'ticket.notes.deleteConfirm': 'Delete? Click again',
  'ticket.notes.chars': '{n} / {max}',
  'ticket.notes.total': '{n} / {max} in all',
  'ticket.notes.problem.empty': 'A note needs some text.',
  'ticket.notes.problem.tooLong': 'A note takes at most {n} characters.',
  'ticket.notes.problem.full': 'A Ticket takes at most {n} notes. Delete or merge one first.',
  'ticket.notes.problem.total': 'The notes together take at most {n} characters. Shorten or delete one first.',
  'ticket.notes.problem.refused': 'The note could not be saved.',
  'ticket.notes.runtimeOld': 'Runtime too old to see notes',
  'ticket.notes.runtimeOldHint':
    'This session\u2019s runtime predates Ticket notes: it cannot read them or write them. Notes still save on the Ticket.',
  'ticket.problem.newSession': 'Could not open another session. Check that the workspace is available.',
  'ticket.problem.lastSession': 'A Ticket keeps at least one session. Use Start over, or drop the Ticket.',
  'ticket.attach.reserved': '{name} is the name the full brief is staged under. Rename the file and attach it again.',
  'ticket.notConnected': 'Not connected',
  'ticket.notConnectedHint': 'No session is running this Ticket right now. Continue brings the original one back.',
  'ticket.asks': 'Asks',
  'ticket.cause.disconnected': 'Connection lost. Continue reconnects the session.',
  'ticket.cause.crashed': 'The session stopped unexpectedly.',
  'ticket.cause.unreachable': 'The session never started. Start over with a fresh one.',
  'ticket.cause.unreported': 'The agent stopped without reporting. Read its reply, then accept or send back.',
  'ticket.runtimeOld': 'Runtime too old',
  'ticket.runtimeOldHint': 'This session\u2019s runtime cannot report back. Move the Ticket by hand.',
  'ticket.btn.start': 'Start',
  'ticket.btn.startHint': 'Open a new session with the brief in its input box',
  'ticket.btn.runNow': 'Run now',
  'ticket.btn.runNowHint': 'Turn autopilot on and send the brief straight away',
  /* ---------------- dropping a card into another lane ----------------
   *
   * Dragging is the board's second way to say what the buttons say, so the words
   * are the buttons' words. `drop.*` names the *act a drop performs*, which is
   * what the lane head says while a card is over it — "Run now" is a button,
   * "Drop to run now" is a place.
   */
  'ticket.drop.verb.begin.start': 'Drop to start',
  'ticket.drop.verb.begin.run_now': 'Drop to run now',
  'ticket.drop.verb.accept': 'Drop to accept',
  'ticket.drop.verb.sendBack': 'Drop to send back',
  'ticket.drop.verb.reopen': 'Drop to reopen',
  'ticket.drop.overNone': 'Nothing happens here',
  'ticket.drop.announce.begin.start': '{title} moved to Running. The brief waits in its session.',
  'ticket.drop.announce.begin.run_now': '{title} moved to Running. It is working now.',
  'ticket.drop.announce.accept': '{title} moved to Done.',
  'ticket.drop.announce.sendBack': '{title} moved to Running. Say what should change.',
  'ticket.drop.announce.reopen': '{title} moved back to Open.',
  'ticket.drop.moving': 'Moving…',
  'ticket.drop.cancelled': 'The move was cancelled.',
  /* The drag's keyboard-equivalent: never the only way to do it. */
  'ticket.menu.move': 'Move to…',
  'ticket.menu.moveTo.running': 'Running',
  'ticket.menu.moveTo.open': 'Open',
  'ticket.menu.moveTo.done': 'Done',
  /* The way back to the dialog once "do this from now on" has suppressed it. */
  'ticket.menu.startOptions': 'Start options…',
  'ticket.menu.startOptionsHint': 'Choose between showing the brief first and running now \u2014 and change what is remembered',
  /* ---------------- the start dialog ----------------
   *
   * Dragging a card into Running says "this should start", which is not the same
   * claim as "send it right now": one answer parks the brief in the session's
   * input box, the other turns autopilot on and spends tokens unattended. So a
   * drop asks — unless the person ticked the box that says stop asking.
   */
  'ticket.start.title': 'Start {title}',
  'ticket.start.note': 'Both open a new session. They differ in what happens first.',
  'ticket.start.mode.start': 'Show me first',
  'ticket.start.mode.startHint': 'The brief waits in the new session\u2019s input box. Press Enter when you are ready.',
  'ticket.start.mode.run_now': 'Run now',
  'ticket.start.mode.run_nowHint': 'Turns autopilot on and sends the brief straight away.',
  'ticket.start.remember': 'Do this from now on without asking',
  'ticket.start.rememberHint': 'Change it later in this dialog: untick it to be asked again.',
  'ticket.start.confirm': 'Start',
  'ticket.start.cancel': 'Cancel',
  /* ---------------- what a running card is doing ----------------
   *
   * `running` is written when the session is opened, so a card can sit in that
   * lane with the brief still unsent. Derived from the session, never written to
   * the Ticket — the same rule the status dot follows.
   */
  'ticket.run.connecting': 'Connecting…',
  'ticket.run.connectingHint': 'The session was opened and has not answered yet.',
  'ticket.run.awaitingSend': 'Brief not sent',
  'ticket.run.awaitingSendHint': 'The brief is waiting in the session\u2019s input box. Open it and press Enter.',
  'ticket.run.agentBusy': 'Agent working',
  'ticket.run.agentBusyHint': 'The agent is working in this session again. Accept is available once its turn ends.',
  'ticket.btn.acceptBusyHint': 'The agent is still working. Accept once its turn ends.',
  'ticket.problem.agentBusy': 'The agent is still working in this Ticket\u2019s session. Accept once its turn ends.',
  'ticket.btn.sendBrief': 'Go send it',
  'ticket.btn.sendBriefHint': 'Open the session with its brief already in the box',
  'ticket.btn.open': 'Open session',
  'ticket.btn.openHint': 'Go to the session working on this',
  'ticket.btn.continue': 'Continue',
  'ticket.btn.continueHint': 'Reconnect the original session and carry on',
  'ticket.btn.restart': 'Start over',
  'ticket.btn.restartHint': 'Open a fresh session with the brief, and take every other session off this Ticket.',
  'ticket.btn.accept': 'Accept',
  'ticket.btn.acceptHint': 'Mark this Ticket done',
  'ticket.btn.sendBack': 'Send back',
  'ticket.btn.sendBackHint': 'Tell the session what to change',
  'ticket.btn.sendBackPlaceholder': 'What should change?',
  'ticket.btn.sendBackSend': 'Send',
  'ticket.btn.reopen': 'Reopen',
  'ticket.btn.reopenHint': 'Move this Ticket back to Open',
  'ticket.btn.drop': 'Drop',
  'ticket.btn.dropHint': 'Give this Ticket up',
  'ticket.btn.edit': 'Edit this Ticket',
  'ticket.btn.delete': 'Delete this Ticket',
  /* The card's housekeeping menu: one ⋯ rather than a row of icons. */
  'ticket.menu.title': 'Ticket actions',
  'ticket.menu.more': 'More actions',
  'ticket.menu.edit': 'Edit',
  'ticket.menu.delete': 'Delete',
  'ticket.btn.cannotStartHint': 'This Ticket cannot be started as it is: fix the workspace or shorten the brief.',
  'ticket.tooLong': 'Too long',
  'ticket.limit.brief': 'The brief is over {n} characters and the runtime would refuse it. Shorten it to start this Ticket.',
  'ticket.limit.title': 'The title is over {n} characters. Shorten it to start this Ticket.',
  'ticket.problem.start': 'Nothing was started. Check that the workspace is available.',
  'ticket.problem.open': 'The session could not be opened.',
  'ticket.problem.sendBack': 'Could not reach the original session or open a replacement.',
  'ticket.problem.refused': 'That is not possible in the Ticket\u2019s current state.',
  'board.subtitle': 'Every session open in this workspace, right now.',
  'board.openHint': 'See what every session is doing',
  'board.close': 'Close the board',
  'board.closeHint': 'Back to the conversation (Esc)',
  /* The boards' workspace filter (session board and Ticket board share it). */
  'board.wsFilter.label': 'Filter by workspace',
  'board.wsFilter.all': 'All workspaces',
  'board.wsFilter.none': 'No workspace yet',
  'board.col.needs': 'Needs you',
  'board.col.working': 'Working',
  'board.col.finished': 'Finished',
  'board.col.idle': 'Idle',
  'board.empty.title': 'No session open',
  'board.empty.hint': 'The board shows the sessions that are running in this workspace.',
  'board.noPreview': 'Nothing said yet',
  /* A live session whose file does not exist yet has no counts to show — the
     runtime has not written it down. Saying so beats a row of zeroes, which
     would read as "this conversation is empty" rather than "not saved yet". */
  'board.noCounts': 'not saved yet',
  /* The card-level call to action for a session waiting on a blocking request.
     The board is where a person watching several sessions learns that one of
     them needs them (the card has moved into Needs you); this line is what
     tells them the click on the card is also the way to answer it — the prompt
     itself surfaces only after the click, so without it the card would look
     like any other. */
  'board.card.asking': 'Waiting on your answer — click to reply',
  /* The card's compact flags, next to the id. Two of them, one per card:
     "asking" is the card that moved into Needs you, "new" is the conversation
     this end started fresh. One word each on purpose — a pill is a label, not
     a sentence, and the nudge line below an asking card carries the full call
     to action. */
  'board.card.askingTag': 'asking',
  'board.card.newTag': 'new',
  /* The empty column's honest placeholder. Dashed, centred, one line: "eight
     ended sessions" reads as a state, bare emptiness does not. */
  'board.col.empty': 'Nothing here right now',
  /* The Idle column's bulk close. **No count in the button's label**: the chip
     beside it already says how many, and a number in the sentence would need a
     plural rule this catalogue does not have ("Close all 1 idle sessions" — see
     `panel.config.modelCount`). The dialog's title carries the count with the
     `(s)` idiom instead. */
  'board.col.closeIdle': 'Close every session in Idle',
  'board.idleClose.title': 'Close {n} idle session(s)?',
  'board.idleClose.subtitle':
    'Their conversations are already saved and can be reopened. What is lost is what was never written down.',
  'board.idleClose.warn':
    'Unsaved drafts and pasted pictures in these sessions are discarded, and any shell still attached to one is ended.',
  'board.idleClose.confirm': 'Close all',

  /* The card context menu: three words and the one sentence the menu owes — the
     reconcile step closes the session before it acts, so the archive row's
     label says that cost instead of a disabled button pretending it away. */
  'board.menu.title': 'Session actions',
  'board.menu.delete': 'Delete…',
  'board.menu.deleteArm': 'Delete the file. Click again to confirm.',

  /* Which conversation a blocking request belongs to, and how many are behind
     it. Both exist because a prompt with several sessions open is otherwise
     anonymous — see `selectModalOrigin`. */
  'modal.from': 'from',
  'modal.queued': '{n} more waiting',

  /* ---------------- sidebar blocks ---------------- */
  /* The right rail's own head. It says what the rail is, because its five blocks
     below say what is *in it* and none of them names the rail itself. The word
     is the running runtime's, not the transcript's: everything below is a fact
     about the session in flight. */
  'rail.head': 'Session runtime',
  /* The right rail's toggle, at the trailing edge of the session bar (`SessionBar`
     draws both rail toggles). It names the rail the way the left one's does, so
     the two read as a pair: "this sidebar" is the one the shortcut beside it
     belongs to (`Ctrl+B` here, `Ctrl+L` there). */
  'rail.collapse': 'Hide this sidebar',
  'rail.show': 'Show the session runtime sidebar',
  'block.goal': 'Goal',
  'block.files': 'Presented files',
  'block.tasks': 'Tasks',
  'block.skills': 'Loaded skills',
  'block.jobs': 'Background jobs',
  'block.mcp': 'MCP',
  'block.ssh': 'SSH sessions',
  'block.collapse': 'Collapse',
  'block.expand': 'Expand',

  'empty.goal.title': 'No goal',
  'empty.goal.hint': 'A long-term goal shows its phase and round count here.',
  'empty.files.title': 'No files presented',
  'empty.files.hint': 'Files the model presents as a result appear here; click one to open it.',
  'empty.tasks.title': 'No tasks yet',
  'empty.tasks.hint': 'Steps the model breaks out appear here with their status.',
  'empty.skills.title': 'No skill loaded',
  'empty.skills.hint': 'Matched skills load automatically and show up here.',
  'empty.jobs.title': 'No background jobs',
  'empty.jobs.hint': 'Background commands and delegations show their uncollected results here.',
  'empty.mcp.title': 'Nothing attached',
  'empty.mcp.hint': 'Open /mcp to load an external tool server.',
  'empty.ssh.title': 'No SSH sessions',
  'empty.ssh.hint': 'Sessions opened by ssh_connect show their host here.',
  'ssh.live': 'connected',
  'ssh.ended': 'ended ({why})',
  'ssh.noCode': 'ended, no exit code',

  'goal.armed': 'armed',
  'goal.disarmed': 'disarmed',
  'goal.rounds': 'rounds {text}',
  'goal.limitReached': 'round limit reached',
  'goal.blocked': 'blocked: {reason}',
  'goal.pause': 'Pause',
  'goal.resume': 'Resume',
  'goal.clear': 'Clear',

  'jobs.uncollected': 'uncollected',
  'jobs.running': 'running',
  'jobs.done': 'done',
  'jobs.killed': 'killed',
  'jobs.exit': 'exit {n}',
  'jobs.seconds': '{n}s',

  'mcp.loaded': 'running',
  /** The panel's wording: it has room to spell out that configuration exists. */
  'mcp.unload': 'configured, not running',
  /** The rail's wording for the same state. The rail is 233px wide and this row
   *  also carries an action button, so the long form above does not fit — it
   *  measured 131px of a 233px row on its own, and the row already overflowed at
   *  the narrow-window width before anything was added. The short form is the
   *  runtime's own (`mcp.not_loaded`, "not loaded"), so it is the same fact in
   *  the same words, not a second vocabulary. */
  'mcp.notLoaded': 'not loaded',
  'mcp.failed': 'connection failed',
  'mcp.tools': '{n} tools',
  'mcp.load': 'Load',
  'mcp.unloadAction': 'Unload',
  /** The rail's button: the visible word is the action, and the accessible name
   *  has to say *which* server — a column of bare "Load"s reads as nothing at
   *  all to a screen reader. */
  'mcp.loadServer': 'Load {name}',
  'mcp.unloadServer': 'Unload {name}',
  /** While a load/unload is out. The button shows dots; this is its accessible
   *  name, because "…" announced on its own says nothing. */
  'mcp.pending': 'Waiting for the runtime — {name}',
  'mcp.where': 'launch',

  'tasks.progress': '{done} / {total}',
  'tasks.pending': 'pending',
  'tasks.inProgress': 'in progress',
  'tasks.done': 'done',

  /* ---------------- panels ---------------- */
  'panel.commands.title': 'Command palette',
  'panel.commands.placeholder': 'Type a command name or keyword (prefix filter)',
  'panel.commands.empty': 'No matching command',
  'panel.commands.argGroup': 'Run with this argument',
  'panel.commands.runWith': 'run with this argument',
  'panel.model.title': 'Model',
  'panel.model.current': 'current',
  'panel.model.vision': 'vision',
  /** The search box: it matches the model name, the display label and the route. */
  'panel.model.search': 'Search models or routes…',
  'panel.model.noMatch': 'No model matches',
  /* The shared column pair above every route group. */
  'panel.model.colModel': 'Model',
  'panel.model.colWindow': 'Context window',
  'panel.model.colEffort': 'Effort',
  /** A route group's own counter, at the head's right edge. */
  'panel.model.count': '{n} models',
  'panel.model.aliases': 'Legacy names',
  'panel.effort.title': 'Reasoning effort',
  'panel.effort.note':
    'The list is sent by the runtime per model — never hardcoded here.',
  /* ---------------- the effort probe ---------------- */
  'panel.effort.probe': 'Probe the endpoint',
  'panel.effort.probeHint':
    'Asks the endpoint which levels in this list it accepts. One real request per level, or a single one on a protocol that cannot carry a level.',
  'panel.effort.probeConfirmTitle': 'Probe the endpoint for effort levels?',
  'panel.effort.probeConfirmBody':
    'This sends up to {n} real requests to {model} with thinking on and a one-word answer, and each one costs tokens. A protocol that takes a named level gets one request per level; one that takes only a thinking budget gets a single request, because the level never reaches the wire there. The levels it does not refuse can then be written to the configuration file.',
  'panel.effort.probing': 'Probing the endpoint… these are real requests and take a moment.',
  'panel.effort.probeOverdue':
    'The endpoint never answered this probe — the runtime may have stopped or the connection dropped. Nothing was changed; probe again to retry.',
  'panel.effort.probeResult': 'Probe of {model} — {ok} accepted, {rejected} refused, {uncertain} unclear.',
  'panel.effort.probeReadFailed': 'The configuration file could not be read, so nothing was written.',
  'panel.effort.probeNote': 'Accepting the level means the endpoint did not refuse it; a gateway that accepts a level may still ignore it.',
  'panel.effort.probeWrite': 'Save the selected levels',
  'panel.effort.probeWriting': 'Saving…',
  'panel.effort.probeWriteHint':
    'Sets this model’s thinking levels in the configuration file to every accepted level plus the unclear ones you left checked. “Unclear” is not a refusal, so those start checked — uncheck one to keep it out. Re-reads the file first and writes only this model’s entry.',
  /** The checkbox on an unclear probe row: checked by default; it decides whether
   *  this level goes into the saved list. */
  'panel.effort.probeKeep': 'save',
  'panel.effort.probeKeepHint':
    '“Unclear” is not a refusal, so this level starts checked. Uncheck it to keep it out of the saved list.',
  'panel.effort.probeWritten':
    'Saved: the configuration now lists {levels} for this model. New sessions will offer exactly that list.',
  'panel.effort.probeNotFound':
    'The configuration file no longer lists this model, so nothing was written.',
  'panel.effort.probeWriteFailed': 'The configuration was not written: {problem}',
  'panel.effort.probeStale':
    'This result is for {probed}; the model on screen is {model}. Switch back or probe again before saving.',
  'panel.effort.probeAllRefused': 'The endpoint refused every level in the list.',
  'panel.effort.probeNoAnswer':
    'No level could be confirmed: the endpoint did not answer clearly for any of them, so there is nothing to save. Try again.',
  'panel.effort.probeOneAnswer':
    'This endpoint takes a thinking budget rather than a named level, so the probe could only ask “does it accept thinking at all” — the rows above are that one answer repeated, not six findings.',
  'panel.effort.probeExpired':
    'This probe is more than half an hour old, so it can no longer be saved — the endpoint may have changed since. Probe again to write the current list.',
  'panel.resume.title': 'Sessions',
  'panel.resume.empty': 'The runtime reported no sessions',
  'panel.resume.messages': '{n} messages',
  'panel.resume.steps': '{n} steps',
  /** The two views of the library. "Active" is what the rail shows; "Archived"
   *  is what it deliberately does not. */
  'panel.resume.tab.active': 'Active',
  'panel.resume.tab.archived': 'Archived',
  'panel.resume.search': 'Search sessions',
  /** Field-level search: the topic and the session id. */
  'panel.resume.searchHint': 'Matches the topic and the session id',
  'panel.resume.noMatch': 'No session matches',
  'panel.resume.archivedEmpty': 'No archived session',
  'panel.resume.archive': 'Archive',
  /** The row action's tooltip when a live child holds the id — archiving would
   *  edit a session file something else is still writing. */
  'panel.resume.archiveLive': 'Running — cannot archive',
  'panel.resume.unarchive': 'Unarchive',
  'panel.resume.archivedTag': 'archived',
  'panel.mcp.title': 'MCP servers',
  'panel.mcp.empty': 'No server configured',
  'panel.mcp.notes': 'This batch',
  'panel.skills.title': 'Skills',
  'panel.skills.empty': 'No skill available',
  'panel.skills.skipped': 'skipped',
  'panel.skills.loaded': 'loaded',
  /** The catalogue minus the loaded set: what could still be loaded. */
  'panel.skills.available': 'Available to load',
  /** The sentence behind the `?` on the "loaded" group: what the two lists
   *  mean, in one breath. */
  'panel.skills.hint':
    'Loaded skills are active in this session. Available ones load on demand when a task matches one of them.',
  'panel.skills.refresh': 'Re-read the skill directories',
  'panel.skills.problems': 'Problems',
  'panel.skills.shadowed': 'Shadowed',

  /* ---- workspace: files ---- */
  'panel.files.title': 'Files',
  'panel.files.root': 'workspace root',
  /** Picker mode (the plus menu's "workspace file"): the note that says what
   *  picking a row does, in place of the path note the browser shows. */
  /** The search box. From protocol 20 it searches the whole workspace by name;
   *  against an older runtime it filters the current directory only. */
  /* `panel.files.dir` ('directory') was never read: the panel marks a directory
     with a trailing `/` and an icon, which is the runtime's own `type` shown as
     itself rather than a word repeating it. */
  'panel.files.lines': '{n} lines',
  'panel.files.truncated':
    'Showing the first {chars} characters. The whole body is stored as {id}.',
  /** Focus mode with no view: the panel was opened for a file but no session is
   *  live, so there is no workspace to resolve the path against. */
  /* ---- workspace: terminals ---- */
  'panel.term.title': 'Terminals',
  /* Closing a tab: two different acts behind one button, and the label says
     which will happen. An ended shell is only forgotten — nothing is lost but
     the record — while a running one has to be **ended first**, because the
     runtime will not forget a terminal whose process is alive. */
  /* `panel.term.attach` ('Type into it') and `panel.term.detached` were here with
     no reference anywhere: the first described a state the pane does not draw,
     and the second duplicated the sentence that now lives at `note.term.detached`
     — where the store's own note actually reads it. A key nobody reads is a
     sentence somebody believes is on screen. */
  /* The status chips on the panel's list. `running` already exists above as a
     row badge; the chips are their own keys because a filter label is a
     sentence's subject ("Running · 2"), not the badge's verdict word. */
  /* The one-press removal of an ended terminal: forgetting a record destroys
     nothing but the record, so it needs no arm — the running shell's kill,
     which takes down a process tree, keeps the two-press rule above. */


  /* ---- context, goal rounds and pictures ----
   *
   * The same rule as every other note this window composes: these rows are this window's
   * own account of what the runtime reported, so the store keeps only the
   * facts (`FrontMessage`) and the sentence is built here. The fragment keys
   * exist because every figure is optional — a missing `items` or a missing
   * `#round` must drop out of the sentence rather than be printed as zero. */
  'note.context.degraded': 'Context degraded',
  'note.context.degradedDetail': 'Context degraded ({detail})',
  'note.context.compacted': 'History compacted',
  'note.context.compactedDetail': 'History compacted ({detail})',
  'note.context.items': '{n} items',
  'note.context.tokens': '{from} → {to} tok',
  'note.context.folded': '{n} folded',
  'note.goal.round': 'Goal round',
  'note.goal.roundDecision': 'Goal round {decision}',
  'note.goal.position': '#{n}',
  'note.goal.progress': '{n}/{max}',
  'note.image.attached': 'Attached {name}{size}',
  'note.image.size': ' ({width}×{height})',
  'note.image.skipped': '{path} was not attached: {reason}',
  'note.image.skippedNoReason': '{path} was not attached',
  'note.image.refused':
    'The model in use ({model}) cannot be shown pictures, so {n} named picture(s) were not attached: {names}',
  'note.image.refusedNoModel':
    'The model in use cannot be shown pictures, so {n} named picture(s) were not attached: {names}',
  'note.image.overLimit': '{n} more picture(s) did not fit (limit {limit} per message){detail}',
  'note.image.paths': ': {paths}',
  /* Reachable only if the runtime ever omits `rest`/`limit`. The honest
     sentence then states what happened and invents neither figure. */
  'note.image.overLimitUnknown': 'Some pictures did not fit in this message.',
  /** The wait for the handshake ran out before a task's first prompt could be
   *  sent. Not a runtime sentence: the runtime never saw the prompt. */
  'note.handshake.timeout':
    'The runtime did not answer within {seconds} seconds, so this prompt was not sent. Try again once the session is ready.',
  'note.ticket.attachmentsFailed':
    'The Ticket’s attachments ({names}) could not be put in this workspace, so the session started without them: {reason}',
  'note.handshake.timeoutTask':
    'The runtime did not answer within {seconds} seconds, so “{task}” was not started. Try again once the session is ready.',
  /* A user-configured hook (`~/.tudouni/hooks.json`). Two sentences rather than
     one because "refused" and "could not run" are different facts with different
     repairs, and the status is the runtime's own word so it is shown untranslated
     — the person will search the log for exactly that string. */
  'note.hook.denied': 'Hook {hook} refused {tool}: {reason}',
  'note.hook.deniedNoReason': 'Hook {hook} refused {tool}',
  'note.hook.failed': 'Hook {hook} could not check {tool} ({status}): {reason}',
  'note.hook.failedNoReason': 'Hook {hook} could not check {tool} ({status})',

  /* ---- the notice center capsule ----
   *
   * Only the capsule's own chrome is worded here. The rows inside it are
   * **not**: a runtime notice is displayed verbatim, and a front-end note is
   * worded from its own `note.*` key above — the capsule is a surface, not a
   * second source for any sentence. */
  'noticeCenter.label': 'Notices',
  'noticeCenter.aria': 'Notices: {n} total, {unread} unread',
  'panel.help.title': 'Help',
  'panel.help.commands': 'Commands',
  'panel.help.keys': 'Keybindings',
  'panel.subagents.title': 'Subagents & jobs',
  'panel.subagents.titleAgents': 'Subagents',
  'panel.subagents.empty': 'No subagent in flight',
  'panel.subagents.background': 'bg',
  'panel.subagents.done': 'Finished, waiting to be collected',
  'panel.subagents.uncollected': 'The answer is waiting for the parent to collect it (subagent_output).',
  'panel.subagents.stop': 'Stop this background subagent',
  'panel.timing.title': 'Turn time',
  'panel.timing.desc': 'Where this turn\'s wall time went',
  'panel.timing.empty': 'No turn has run yet',
  'panel.timing.run': 'turn total',
  'panel.timing.model': 'model',
  'panel.timing.tool': 'tools',
  'panel.timing.waited': 'approval wait',
  'panel.timing.human': 'answer wait',
  'panel.timing.backoff': 'retry backoff',
  'panel.timing.saved': 'parallel saved',
  'panel.timing.unattributed': 'other',
  'panel.audit.title': 'Audit & wiring',
  'panel.audit.path': 'Log path',
  'panel.audit.workspace': 'Workspace',
  'panel.audit.desktopVersion': 'Desktop version',
  'panel.audit.runtimeVersion': 'Runtime version',
  /** The remote half. The number beside it is the **host's**, read over SSH, so
   *  the label has to say whose it is: a reader comparing it against the desktop
   *  version above is comparing two machines, and a bare "Runtime version" would
   *  read as one. */
  'panel.audit.runtimeVersionRemote': 'Runtime version (on the host)',
  /** Asked and not answered — a host that could not run its own binary, or a
   *  connection that went away. Distinct from the window-level version, which is
   *  simply the wrong machine and must not be shown as a fallback. */
  'panel.audit.runtimeVersionUnknown': 'unknown (the host did not answer)',
  'panel.audit.protocol': 'Protocol',
  'panel.audit.dropped': 'Lines rejected by the decoder',
  'panel.audit.droppedNote':
    'Malformed or unknown: half a line, usage prose on stdout, a type this build does not know.',
  'panel.audit.late': 'Late messages dropped',
  'panel.audit.lateNote':
    'A turn-scoped message from another turn. Session-level records (pictures, compaction, goal rounds, delegations) are never counted here — their run_id does not name a turn.',
  'panel.audit.provider': 'Provider',
  'panel.audit.contextWindow': 'Context window',
  'panel.audit.permissions': 'Non-default permissions',
  'panel.audit.granted': 'Granted this session',
  'panel.audit.none': 'none',
  'panel.audit.agentsMd': 'AGENT.md / AGENTS.md',

  /* ---------------- settings ---------------- */
  'panel.settings.title': 'Settings',
  /* The `?` beside the title. A definition of the panel, not of a field — it is
     the sentence somebody wants before they start reading the rest. */
  'panel.settings.note':
    'Runtime start-up arguments, and preferences that apply to this window.',
  'panel.settings.launch': 'Runtime',
  'panel.settings.launchHint':
    'These are the arguments the running runtime was started with.',
  'panel.settings.running': 'Running',
  'panel.settings.ericai': 'EricAI',
  'panel.settings.ericaiDesc':
    "Keeps this session's token fresh: checked at start-up, refreshed before a stale one is used.",
  /* The long side-effect sentence, behind the `?` rather than in the row: the
     row says what the switch does, the icon says what it is allowed to do to
     the person's machine. */
  'panel.settings.ericaiDetail':
    'Turning this on lets the runtime rewrite providers.ericai.api_key in your configuration file and keep a refresh token under ~/.tudouni/. It takes effect on the session on screen after the restart, and it is remembered: every session started from then on — new ones, other workspaces, the next launch — comes up with the token managed. Sessions already running are unaffected.',
  'panel.settings.maxSteps': 'Step cap',
  'panel.settings.maxStepsDesc':
    "How many model calls one turn may take. Empty uses the runtime's own default.",
  'panel.settings.maxStepsDefault': 'runtime default',
  'panel.settings.maxStepsInvalid': 'A whole number above zero, or empty.',
  'panel.settings.calls': 'calls',
  'panel.settings.charsPerSecond': 'chars/s',
  'panel.settings.pending': 'Pending',
  'panel.settings.apply': 'Apply and restart',
  'panel.settings.discard': 'Discard changes',
  'panel.settings.restart': 'restart',
  'panel.settings.pendingHint': 'Restarts the runtime. Open streams reconnect.',
  'panel.settings.runningHint':
    'Read-only. What the runtime was actually started with.',
  'panel.settings.status': 'Status',
  'panel.settings.started': 'Started',
  'panel.settings.statusRunning': 'running',
  'panel.settings.statusStarting': 'starting',
  'panel.settings.statusFailed': 'failed',
  'panel.settings.statusStopped': 'stopped',
  'panel.settings.startedJustNow': 'just now',
  'panel.settings.startedMinutes': '{n} min ago',
  'panel.settings.startedHours': '{n} h ago',
  'panel.settings.startedDays': '{n} d ago',
  'panel.settings.startedUnknown': '—',
  'panel.settings.on': 'on',
  'panel.settings.off': 'off',
  'panel.settings.runningValue': 'running {value}',
  'panel.settings.blockedTurn': 'A turn is in flight — finish or stop it first.',
  'panel.settings.blockedModal': 'Answer the prompt first.',
  'panel.settings.blockedBooting': 'The runtime is still starting.',
  /* ---- the second group: this window's own behaviour ----
   *
   * No confirmation and no restart, because none of it reaches the runtime. The
   * heading says so plainly rather than leaving it to be inferred from the
   * absence of an Apply button. */
  'panel.settings.window': 'This window',
  'panel.settings.windowHint':
    'Saved for the whole application and shared by every session.',
  /** The interface language. The two options are named in **their own**
   *  language (autonyms): a catalogue that translates "English" into "英文"
   *  while it is still being read in English is a second source for the same
   *  word, and the one the fallback below would keep in English forever. */
  'panel.settings.language': 'Language',
  'panel.settings.languageDesc':
    'The words of the interface itself. Applies to every panel at once; what the runtime writes (notices, approvals, tool errors) stays in its own language.',
  'panel.settings.language.en': 'English',
  'panel.settings.language.zh': '中文（简体）',
  'panel.settings.textSize': 'Text size',
  'panel.settings.textSizeDesc':
    'How large the interface text is. Medium is the designed size; the other four move every size a little either way, terminals included.',
  'panel.settings.textSize.xsmall': 'Smaller',
  'panel.settings.textSize.small': 'Small',
  'panel.settings.textSize.medium': 'Medium',
  'panel.settings.textSize.large': 'Large',
  'panel.settings.textSize.xlarge': 'Larger',
  'panel.settings.notify': 'Session notifications',
  'panel.settings.notifyDesc':
    'A system notification when a session asks for an answer, fails, or finishes while you are looking at something else.',
  /** The pacing switch. It says what changes in reading terms ("as it is
   *  written") rather than naming the technique, because "smooth streaming" is
   *  not a fact about the reply — "written out while the model is still
   *  writing" is. */
  'panel.settings.suggestions': 'Suggest replies',
  'panel.settings.suggestionsDesc':
    'After an answer that offers a next step, show up to three one-click replies. Uses one small extra model request per turn, kept out of the conversation.',
  'panel.settings.promptCompletion': 'Prompt completion',
  'panel.settings.promptCompletionDesc':
    'Suggest completions from this workspace\u2019s prompt history as you type. Tab accepts one clause at a time; the grey text after the caret is a preview only.',
  'panel.settings.pacing': 'Reply pacing',
  'panel.settings.smoothing': 'Reveal replies as they are written',
  'panel.settings.smoothingDesc':
    'Text appears at a steady reading pace instead of in bursts as each packet lands. Off draws each burst the moment it arrives.',
  'panel.settings.smoothingReduced':
    'Your system asks for reduced motion, so replies are drawn immediately. This switch cannot override that.',
  /** The two ends of the pacing curve. They say the effect in reading terms,
   *  and they say **when** the change lands ("the next reply") — "takes
   *  effect at once" is what the group's hint promises, and this is the one
   *  row in the group that does not, so the sentence has to. */
  'panel.settings.paceBase': 'Reading speed',
  'panel.settings.paceBaseDesc':
    'How fast text appears while the model is still writing. Applies to the next reply.',
  'panel.settings.paceMax': 'Catch-up speed',
  'panel.settings.paceMaxDesc':
    'How fast the text closes the gap after a pause in delivery. Applies to the next reply.',
  'panel.settings.closing': 'Closing',
  'panel.settings.close': 'Closing the window',
  'panel.settings.closeDesc': 'What the X button does.',
  'panel.settings.appliesWhen': 'Applies when',
  'panel.settings.startupArgs': 'Start-up arguments',
  'panel.settings.windowPrefs': 'Window preferences',
  'panel.settings.instantly': 'instantly',
  'panel.close': 'Close',
  /* The second surface's way back to the first — the head's leading arrow on
     Configuration's editors and on the tasks history. One key, because it means
     one thing; the label names where it goes, not the gesture. */
  'panel.back': 'Back to the list',

  /* ---------------- the configuration files ----------------
   *
   * A panel of its own rather than a third group inside Settings, and the copy
   * is where that has to be legible: nothing here restarts anything, and nothing
   * here reaches a running session. What it edits is the file a session reads
   * *when it opens*, which is why the effect sentence is a statement about next
   * time rather than a badge about now. */
  'panel.config.title': 'Configuration',
  /* The `?` beside the title. A definition of the panel, not of a field — it is
     the sentence somebody wants before they start reading the rest. */
  'panel.config.about':
    'Provider routes, the web-search keys and the MCP servers a session is built from. Both files are read when a session opens.',
  'panel.config.unreadable': 'The configuration files could not be read.',
  /* The list rows' copy. "No key" and "default" are the two facts a route row
     carries beyond its name: the first is `Provider.Usable()`, the second is
     `Registry.DefaultProvider`'s rule (the first route with a key) said where the
     order is decided rather than only in the hint above the list. */
  'panel.config.defaultRoute': 'default',
  'panel.config.tlsOff': 'TLS not verified',
  'panel.config.noBaseUrl': 'no base URL',
  'panel.config.noInvocation': 'nothing configured yet',
  'panel.config.envCount': '{n} env var(s)',
  'panel.config.timeoutValue': '{n}s timeout',
  'panel.config.routeEmpty': 'No route yet',
  'panel.config.routeEmptyHint':
    'A route is one provider endpoint: a name, a base URL and an API key. The first route with a key is the one used by default.',
  'panel.config.mcpEmpty': 'No MCP server yet',
  'panel.config.mcpEmptyHint':
    'Add a command the runtime runs on this machine, or a URL it connects to when a session starts.',
  /* The rows' menus. Each sentence names its own noun, the way the tasks menu
     does ("Delete this task"): a row's overflow is read out of context by anyone
     using a screen reader, and "Remove" alone would leave them guessing what. */
  'panel.config.edit': 'Edit',
  'panel.config.duplicateRoute': 'Duplicate this route',
  'panel.config.duplicateServer': 'Duplicate this server',
  'panel.config.removeConfirm': 'Remove? Click again to confirm',
  'panel.config.moreRoute': 'More actions for this route',
  'panel.config.moreServer': 'More actions for this server',
  /* The editors. The note is the same on both because it is a fact about the
     dialog rather than about a route: what is on screen is a draft, and the file
     is written by the Save at the foot. */
  'panel.config.editRoute': 'Edit route',
  'panel.config.newRoute': 'New route',
  'panel.config.editServer': 'Edit server',
  'panel.config.newServer': 'New server',
  'panel.config.editorNote': 'Edits stay in this draft until you press Save.',
  /* The route editor's own page. Its head carries the route name, a DRAFT chip
     and the two verbs; its body is grouped by what the fields answer —
     connection, reasoning, request — rather than by which file section they
     belong to. The side column repeats what the list row will say, so the form
     and the row it produces cannot drift. */
  'panel.config.draft': 'DRAFT',
  'panel.config.routeNote': 'Route in config.json · edits stay in this draft until you save.',
  'panel.config.saveChanges': 'Save changes',
  'panel.config.revertToFile': 'Revert',
  'panel.config.sectionConnection': 'Connection',
  'panel.config.sectionReasoning': 'Reasoning',
  'panel.config.sectionRequest': 'Request',
  'panel.config.preview': 'Preview',
  'panel.config.previewHint': 'How this route appears in the routes list.',
  'panel.config.readOut': 'Read-out',
  'panel.config.notEditable': 'not editable',
  'panel.config.oneModel': '1 model',
  'panel.config.modelCountPlain': '{n} models',
  'panel.config.factCertificate': 'Certificate',
  'panel.config.certVerified': 'verified',
  'panel.config.certUnverified': 'not verified',
  'panel.config.allModels': 'All {n} models',
  'panel.config.noModelsYet': 'No models yet',
  'panel.config.deleteRoute': 'Delete route',
  'panel.config.inferStyle': 'infer',
  'panel.config.sectionIdentity': 'Identity',
  'panel.config.sectionEndpoint': 'Endpoint',
  'panel.config.sectionAdvanced': 'Advanced',
  'panel.config.sectionServer': 'Server',
  'panel.config.sideStatus': 'Availability',
  'panel.config.sideStatusHint':
    'A route with no key, or with no models, stays in the file but can’t be selected.',
  'panel.config.factSelectable': 'Selectable',
  'panel.config.factModels': 'Models',
  'panel.config.factDefault': 'Default route',
  'panel.config.routes': 'Routes',
  'panel.config.routesHint':
    'One entry per provider route. The key is the route name; the order is the order the /model list shows, and the first route with a key is the default.',
  'panel.config.web': 'Web search',
  'panel.config.webHint': 'The Tavily key the web_search tool uses. Empty leaves the tool unregistered.',
  'panel.config.webAbsent':
    'Leave them empty and web_search is not registered. fetch_web is unaffected — a missing key is not an error there.',
  'panel.config.tavilyKey': 'Tavily API key',
  'panel.config.webKeyHint': 'Empty leaves web_search unregistered. Eye reveals it for this session only.',
  'panel.config.tavilyBaseUrl': 'Tavily base URL',
  'panel.config.tavilyBaseUrlHint': 'Empty uses the runtime’s own default.',
  /* The web tab's side column. It says the same thing as `webAbsent` in one
     glance: the provider, whether the tool is registered, and the three facts
     the runtime derives from the two fields. */
  'panel.config.sectionSearch': 'Search',
  'panel.config.webProvider': 'Tavily',
  'panel.config.webConfigured': 'configured',
  'panel.config.webNotConfigured': 'not configured',
  'panel.config.webDefaultBase': 'runtime default',
  'panel.config.factWebSearch': 'web_search',
  'panel.config.registered': 'registered',
  'panel.config.notRegistered': 'not registered',
  'panel.config.factKey': 'API key',
  'panel.config.keySet': 'set',
  'panel.config.keyUnset': 'not set',
  'panel.config.factBaseUrl': 'Base URL',
  'panel.config.factFetchWeb': 'fetch_web',
  'panel.config.unaffected': 'unaffected',
  'panel.config.webReadoutHint': 'What the runtime registers when this file is read.',
  'panel.config.mcp': 'MCP servers',
  'panel.config.mcpHint':
    'Servers the runtime connects at start-up. A command runs locally; a URL is a remote server.',
  'panel.config.name': 'Name',
  'panel.config.nameHint': 'Key inside the provider file. Models are namespaced under it.',
  /** What the asterisk on a field means, said in words for the readers the
   *  asterisk itself does not reach: `sr-only` for a screen reader, and the same
   *  sentence as the mouse's tooltip. Which fields carry the marker is decided
   *  by `validateDraft`'s `blocking` list, not here — see `Field`. */
  'panel.config.required': 'Required',
  'panel.config.requiredHint': 'The save is refused while this is empty.',
  'panel.config.untitled': 'untitled',
  'panel.config.baseUrl': 'Base URL',
  'panel.config.baseUrlHint': 'Where requests are sent. ${env} is expanded before the call.',
  'panel.config.apiKey': 'API key',
  'panel.config.apiKeyHint': 'Kept in the local config file. Eye reveals it for this session only.',
  'panel.config.apiStyle': 'Protocol',
  'panel.config.apiStyleHint': 'Wire format. Keep infer unless this endpoint needs otherwise.',
  'panel.config.apiStyleAuto': 'infer from the URL',
  'panel.config.displayName': 'Display name',
  'panel.config.displayNameHint': 'Optional. Shown instead of the route name.',
  /* The switch is worded as **verify**, not as "skip verifying". The file stores
     the second (`verify: false`), and the field used to be labelled with it — a
     switch whose *on* state means "do not do the safe thing" is a control people
     misread exactly once each. The hint below still reads correctly against the
     new label, because it says what turning it off means. */
  'panel.config.verifyCert': 'Verify certificate',
  'panel.config.verifyHint':
    'Only turn this off for an endpoint whose certificate does not check out.',
  'panel.config.transportHint':
    'The runtime refuses a server that names both a command and a URL, so switching transports clears the other one.',
  'panel.config.headers': 'Extra headers',
  'panel.config.headersHint': 'One per line, name = value. Sent with every request to this route.',
  'panel.config.addHeader': 'Add header',
  'panel.config.headerName': 'Header name',
  'panel.config.headerValue': 'Header value',
  'panel.config.removeHeader': 'Remove this header',
  'panel.config.pairsHint': 'One per line, name = value.',
  'panel.config.effortLevels': 'Thinking levels',
  'panel.config.effortLevelsHint':
    'Levels this route accepts. Empty means the provider’s whole set.',
  'panel.config.models': 'Models',
  /** The count a folded route card still shows. `(s)` rather than a plural
   *  rule, matching `panel.config.blocked` — the catalogue is English-only and
   *  interpolation deliberately stops at `{name}`. */
  'panel.config.modelCount': '{n} model(s)',
  'panel.config.modelsHint':
    'A route with no models cannot be selected. Add one to make this route usable.',
  'panel.config.modelId': 'Model id',
  'panel.config.modelLabel': 'Label',
  'panel.config.modelLabelPlaceholder': 'Optional — shown in the model picker',
  'panel.config.contextWindow': 'Context window',
  'panel.config.contextWindowHint':
    'Empty reports usage as a raw count instead of a percentage.',
  'panel.config.contextWindowAbsent': 'not set',
  'panel.config.contextWindowTokens': 'tokens',
  'panel.config.contextMeta': '{n} ctx',
  'panel.config.reasoningEffort': 'Starts at',
  'panel.config.reasoningEffortHint':
    'The thinking level this model starts on. Empty means the default.',
  'panel.config.modelEffortLevels': 'Thinking levels',
  'panel.config.modelEffortLevelsHint': 'One per line. Overrides the route’s list for this model.',
  'panel.config.vision': 'Pictures',
  'panel.config.visionOn': 'This model accepts images',
  'panel.config.visionHint': 'Off unless the model takes them.',
  'panel.config.acceptsImages': 'Accepts images',
  'panel.config.acceptsImagesHint': 'Send image messages to this model. Off unless the model takes them.',
  'panel.config.visionMeta': 'vision',
  'panel.config.noVisionMeta': 'no vision',
  'panel.config.noKey': 'no key',
  'panel.config.mcpTransport': 'Transport',
  'panel.config.mcpStdio': 'Command',
  'panel.config.mcpRemote': 'URL',
  'panel.config.mcpCommand': 'Command',
  'panel.config.mcpArgs': 'Arguments',
  'panel.config.mcpArgsHint': 'One per line, verbatim — each line is one argument.',
  'panel.config.mcpUrl': 'URL',
  'panel.config.mcpHeaders': 'Headers',
  'panel.config.mcpEnv': 'Environment',
  'panel.config.mcpTimeout': 'Timeout',
  'panel.config.mcpTimeoutHint': 'Seconds. Empty means the runtime’s own default.',
  'panel.config.mcpAutoLoad': 'Session start',
  'panel.config.mcpAutoLoadOn': 'Mount this server when a session opens',
  'panel.config.mcpAutoLoadHint':
    'Off means it waits for /mcp. Mounting only starts the server — every tool it offers is still high risk and every call still needs your approval.',
  'panel.config.mcpHeadersHint':
    'One per line, name = value. Sent with every request to this server.',
  /* The server page's own head and side column: the same sentences the route
     page has, about the other collection. */
  'panel.config.serverNote': 'Server in mcp.json · edits stay in this draft until you save.',
  'panel.config.serverPreviewHint': 'How this server appears in the servers list.',
  'panel.config.serverReadoutHint': 'Read-only. What the runtime will do when a session opens.',
  'panel.config.factTransport': 'Transport',
  'panel.config.factAutoLoad': 'Session start',
  'panel.config.autoLoadOn': 'mounts at start',
  'panel.config.autoLoadOff': 'waits for /mcp',
  'panel.config.factTimeout': 'Timeout',
  'panel.config.timeoutDefault': 'runtime default',
  'panel.config.timeoutSeconds': '{n}s',
  'panel.config.factEnv': 'Environment',
  'panel.config.envNone': 'none',
  'panel.config.autoLoadMeta': 'starts with session',
  'panel.config.deleteServer': 'Delete server',
  'panel.config.addRoute': 'Add a route',
  'panel.config.addModel': 'Add a model',
  'panel.config.addServer': 'Add a server',
  'panel.config.removeRoute': 'Remove this route',
  'panel.config.removeModel': 'Remove this model',
  'panel.config.removeServer': 'Remove this server',
  'panel.config.moveUp': 'Move up',
  'panel.config.moveDown': 'Move down',
  'panel.config.showKeys': 'Show keys',
  'panel.config.hideKeys': 'Hide keys',
  'panel.config.save': 'Save',
  'panel.config.saving': 'Saving…',
  'panel.config.revert': 'Discard changes',
  'panel.config.saved': 'Saved',
  'panel.config.unsaved': 'Unsaved changes',
  'panel.config.readOnly': 'This file cannot be written — see above.',
  'panel.config.blocked': '{n} problem(s) have to be fixed first.',
  'panel.config.missing':
    'The file does not exist yet. Saving creates it with only what is on this screen.',
  'panel.config.reveal': 'Show the file in the file manager',
  /** The remote half of the reveal button. `revealItemInDir` opens **this**
   *  machine's file manager, so pointing it at a host's path is either a
   *  failure or — where that path also exists here — a different file with the
   *  same name. The button stays on screen, disabled, with this as its reason:
   *  a control that simply vanished from a panel that always had one reads as a
   *  bug rather than as a decision. */
  'panel.config.revealRemote':
    'This file is on {where} — open it there. The file manager here can only show this machine’s files.',
  'panel.config.effect':
    'Saved now, read the next time a session starts. A session that is already running keeps the configuration it opened with.',

  /* ---------------- in-stream blocks ---------------- */
  'inblock.status.title': 'Current status',
  'inblock.tools.title': 'Tools & permissions',
  'inblock.context.title': 'Context ledger',
  'inblock.compact.title': 'Compaction result',
  /** Shown in the `/compact` block from the click until the result arrives. */
  'inblock.compact.pending': 'Compacting the conversation… writing a summary with the model, this can take a while',
  'inblock.section': 'Group',
  'inblock.key': 'Key',
  'inblock.value': 'Value',
  'inblock.tokens': 'token',
  'inblock.noContext': 'no context management in this runtime',
  'inblock.noContextLayer': 'no context layer in this runtime',
  'inblock.degraded': '{n} items degraded',
  'inblock.note': 'Note',
  'inblock.used': 'Used',
  'inblock.window': 'Window',
  /* The breakdown drawn above the ledger table. The headline is a percentage of
     the window, and the rows are the request's own parts — the runtime sends the
     keys, this file owns the words. */
  'inblock.context.usedPct': '{percent} used',
  'inblock.context.breakdown': 'What this request is made of ({n} parts)',
  'inblock.part.system': 'System prompt',
  'inblock.part.messages': 'Messages',
  'inblock.part.toolResults': 'Tool results',
  'inblock.part.summary': 'Compaction summary',
  'inblock.part.note': 'Session note',
  'inblock.part.files': 'Files & text',
  'inblock.part.commands': 'Command output',
  'inblock.part.search': 'Search & web',
  'inblock.part.images': 'Images',
  'inblock.part.tools': 'Tool definitions',
  /* The estimator's error from one request's own estimate/measurement pair,
     and the per-call timeline drawn from `model_call` records. */
  'inblock.context.calibration': 'Last request: est. {estimated} · measured {measured} ({error})',
  'inblock.timeline.title': 'Requests in this window ({n})',
  'inblock.timeline.deltaHint': 'Estimated change against the previous request',
  'inblock.timeline.added': '+{n} parts',
  'inblock.timeline.estimated': 'est.',
  'inblock.timeline.measured': 'measured',
  'inblock.timeline.flag.compacted': 'Compacted before this request',
  'inblock.timeline.flag.degraded': 'Degraded before this request',
  'inblock.timeline.flag.model': 'Model switched',
  'inblock.timeline.flag.skill': 'Skill loaded or unloaded before this request',
  /* The context panel's expanded form (protocol 26). */
  'panel.ctxb.expand': 'Expand: statistics and request browser',
  'panel.ctxb.title': 'Context',
  'panel.ctxb.note': 'What the next request carries, row by row. Read-only.',
  'panel.ctxb.refresh': 'Refresh',
  'panel.ctxb.overview': 'Overview',
  'panel.ctxb.request': 'Request ({n} rows)',
  'panel.ctxb.sections': 'Sections',
  'panel.ctxb.tabRequest': 'Request',
  'panel.ctxb.tabNote': 'Session note',
  'panel.ctxb.filter': 'Filter by part',
  'panel.ctxb.all': 'All',
  'panel.ctxb.order': 'Order',
  'panel.ctxb.orderPayload': 'As sent',
  'panel.ctxb.orderSize': 'Largest first',
  'panel.ctxb.pinned': 'Pinned',
  'panel.ctxb.truncated': 'Showing the head only; the body is {chars} characters.',
  'panel.ctxb.noteDiff': 'Session note: last change',
  'panel.ctxb.noNote': 'No session note has been sent yet.',
  'panel.ctxb.noteUnchanged': 'The session note has not changed.',
  'panel.ctxb.oldRuntime': 'The request browser needs a runtime with protocol {n} or later.',
  'panel.ctxb.role.system': 'system',
  'panel.ctxb.role.user': 'user',
  'panel.ctxb.role.assistant': 'assistant',
  'panel.ctxb.role.tool': 'tool',
  'panel.ctxb.role.artifact': 'artifact',
  'panel.ctxb.role.tools': 'tool defs',
  'inblock.before': 'Before',
  'inblock.after': 'After',
  'inblock.folded': 'Folded',
  'inblock.totalFolded': 'Total folded',
  'inblock.summaryChars': 'Summary chars',
  'inblock.duration': 'Duration',
  'inblock.status': 'Status',
  'inblock.remembered': 'rule remembered',
  'inblock.notRemembered': 'asked every time',
  'inblock.denied': 'denied',
  'inblock.auto': 'auto',
  'inblock.ask': 'ask',

  /* ---------------- approval modal ---------------- */
  'perm.title': 'Waiting for your approval',
  'perm.subtitle': 'The runtime is blocked here until you decide.',
  'perm.tool': 'Tool',
  'perm.origin': 'Origin',
  'perm.risk': 'Risk',
  'perm.params': 'Arguments (full, never truncated)',
  'perm.safety': 'Safety',
  'perm.hintLabel': 'From the runtime',
  'perm.action.allow': 'Allow',
  'perm.action.deny': 'Deny',
  'perm.action.always': 'Always allow',
  'perm.action.allowAll': 'Allow all',
  'perm.denySameAsClose': 'Deny is the same as closing',
  'perm.escalate': 'High-risk call — read the arguments character by character.',
  'perm.callId': 'call',

  'risk.low': 'LOW',
  'risk.medium': 'MED',
  'risk.high': 'HIGH',

  /* ---------------- question modal ---------------- */
  'q.title': 'Waiting for your answer',
  'q.subtitle': 'The runtime is blocked here until you answer.',
  /** The page counter beside the title, when the batch has more than one
   *  question. It names the position and the total — the strip below is the
   *  navigation, the counter is the position. */
  'q.pageOf': 'Question {n} of {total}',
  'q.prev': 'Previous question',
  'q.next': 'Next question',
  'q.multi': 'multi-select',
  'q.single': 'single choice',
  'q.options': 'Options',
  'q.freeText': 'Free text',
  'q.freeTextPlaceholder': 'Type your answer…',
  /** The foot's skip, now that it skips the **whole batch**: the label has to
   *  say so, because "Skip" alone reads as "this one". */
  'q.skipAll': 'Skip all',
  /** The minimize in the question modal's foot. It only hides the prompt —
   *  the runtime keeps waiting on the same id — so the tooltip says what
   *  stays, not what goes away. */
  'q.minimize': 'Minimize',
  'q.minimizeHint':
    'Hide the prompt and read the reply above. The runtime keeps waiting — nothing is answered.',
  /* The restore pill's label, beside the status bar while a question is
     minimized. It names the act (bring the prompt back), not the state —
     the person can see the state; what they need is the button. */
  'q.minimized.restore': 'Question minimized — click to restore',
  'q.submit': 'Submit',
  /** The foot's hint while the batch has unanswered pages: submitting will
   *  send them back as skipped questions, and that is said rather than
   *  discovered after the fact. */
  'q.unansweredSkipped': '{n} unanswered — they will be sent back as skipped',
  /** The foot's hint once every page of the batch has an answer. */
  'q.allAnswered': 'All questions answered',
  'q.freeTextPriority': 'Free text wins over the selection',
  'q.noOptions': 'No preset options — answer in free text.',
  'q.pickAtLeastOne': 'Pick an option, type an answer, or use “Skip”.',

  /* ---------------- closing the window ----------------
   *
   * The prompt the title bar's X raises, now that the button means two things.
   * `{count}` is how many sessions are open, so the sentence can say what
   * "close" would actually end — with several running, that is the fact that
   * decides the answer. */
  'close.title': 'Minimize to tray or close?',
  'close.subtitle': 'Closing ends every session; minimizing to the tray keeps them running.',
  'close.minimize': 'Minimize to tray',
  'close.minimizeHint': 'Hide the window to the system tray. Every session keeps running.',
  'close.close': 'Close',
  'close.closeHint': 'Finish every session, then exit.',
  'close.remember': 'Remember this choice',
  'close.rememberHint': 'Change it later under Settings.',
  /** How many conversations "close" would end. Plural-blind like the rest of
   *  this table (`{n} items`), and the count is this front end's own (`order`). */
  'close.sessions': '{n} sessions open',
  /* The same three values the prompt offers, named for the settings row, which
     has room to spell out what "ask" means. */
  'close.policy.ask': 'Ask every time',
  'close.policy.minimize': 'Minimize to tray',
  'close.policy.close': 'Close',
  /* What the window will do next time, under the setting. A remembered choice is
     reported as a sentence rather than left to be inferred from which radio is
     filled: with three options the selection is a fact about the future, not
     just about the control. */
  'close.policy.summaryAsk': 'The X button asks, the same as now.',
  'close.policy.summaryMinimize': 'The X button hides the window to the system tray; sessions keep running.',
  'close.policy.summaryClose': 'The X button finishes every session and exits.',

  /* ---------------- system notifications ----------------
   *
   * The four transitions worth a toast. Each title is a sentence a person can
   * act on, and they are deliberately not "the session changed state": the
   * reason to interrupt somebody is that something wants them. */
  'notify.title.needsYou': 'Waiting for your answer',
  'notify.title.failed': 'Stopped with an error',
  'notify.title.finished': 'Finished',
  /* A Ticket moved into a state only the person can move. The body names the
     Ticket and what is being asked, so the title stays a short call to act. */
  'ticket.notify.needsYou': 'A Ticket needs you',
  'ticket.notify.review': 'A Ticket is ready for review',

  /* ---------------- composer ---------------- */
  'composer.placeholder': 'Say something…',
  'composer.blocked': 'Resolve the prompt above first',
  'composer.send': 'Send',
  /** The `+` at the left of the control row: it opens the plus menu — files,
   *  skills, commands. Named for what it offers rather than for the glyph,
   *  since a bare "+" says nothing about where it leads. */
  'composer.tools': 'Add files, skills and commands',
  /** The plus menu's entries (`PlusMenu.tsx`). */
  'plus.file': 'Add file',
  'plus.workspaceFile': 'Workspace file',
  'plus.browse': 'Browse…',
  'plus.skills': 'Skills',
  'plus.commands': 'Commands',
  'plus.saveTicket': 'Save draft as Ticket',
  'plus.ticketEmpty': 'Type something first - the draft is what becomes the Ticket',
  /** The workspace-file entry, disabled: there is no tree to walk yet. */
  'plus.noWorkspace': 'no workspace',
  /** The row of attached files beside the pasted pictures. Its accessible
   *  name, not a visible heading: the chips are self-explanatory. */
  'composer.files': 'Attached files',
  'composer.removeFile': 'Remove this file',
  /** The row of annotated passages. Accessible name only, like the files'. */
  'composer.annotations': 'Annotations',
  'composer.annotationNote': 'Note: ',
  'composer.removeAnnotation': 'Remove this annotation',
  /** A long paste folded into a chip: its label, and the dismiss button. */
  'composer.longPaste': 'Pasted text · {chars} chars',
  'composer.removeLongPaste': 'Remove this pasted text',
  /** How each chip reads in the transcript, where a row can only carry text. */
  'composer.label.image': '[image: {name}]',
  'composer.label.file': '[file: {name}]',
  'composer.label.note': '[note: {note}]',
  'composer.label.text': '[pasted text · {chars} chars]',
  'composer.hint.send': 'Enter sends · Shift+Enter newlines',
  /** The slash menu above the composer: its accessible name and its key line. */
  'composer.slash.label': 'Commands',
  'composer.slash.keys': '↑↓ select · Tab complete · Enter run · Esc close',
  /* The running turn's toolbar sentence: what is happening, then how to stop it.
     The stop button beside it says the same thing by shape; this is the readable
     half, and the reason the hint area is not blank while a turn runs. */
  'composer.hint.streaming': 'Streaming… Esc to stop',
  'composer.hint.modal': 'The runtime is blocked by a modal — answer it to continue',
  /** The completion the toolbar is offering. Tab inserts one clause (up to the
   *  next punctuation boundary); clicking the text inserts the whole segment.
   *  The label names the key and the full text, because the visible text is
   *  only the segment: a screen reader would otherwise read it as prose already
   *  in the box. */
  'composer.suggestAccept': 'Tab to insert next clause, click to complete "{text}"',
  'composer.dropHint': 'Drop a file to insert its path — pictures are attached by naming their path',
  /** A heads-up, not a refusal: the paths are in the sentence, but the file
   *  tools refuse them at SafePath, so the model would reach them through
   *  shell (which asks). */
  'composer.dropOutside':
    'inserted, but outside this workspace — the file tools cannot read it directly, the model would go through shell: {names}',
  'composer.dropNoWorkspace':
    'inserted, but no workspace is open, so nothing can be checked: {names}',
  /** A remote screen's only two outcomes are "uploaded" and this — there is no
   *  "outside the workspace" there, because a path on this machine is not
   *  outside the host's workspace, it is not in it at all (and the host's shell
   *  cannot see it either). `{reason}` is the bridge's own sentence, which
   *  already names what was wrong with the file. */
  'composer.attachRemoteFailed':
    'could not put {names} on the remote host — {reason}',
  /** The row of pasted pictures above the input. Its accessible name, not a
   *  visible heading: the chips are self-explanatory beside the box. */
  'composer.images': 'Pasted pictures',
  'composer.removeImage': 'Remove this picture',
  /** A chip drawn while the write is still in flight — the label in place of the
   *  file name, which the bridge has not chosen yet. */
  'composer.imageUploading': 'Uploading…',
  'composer.pasteNoWorkspace': 'no workspace yet, so there is nowhere to put the picture',
  'composer.pasteAtCapacity':
    'this message already carries {limit} pictures, which is the limit for one message',
  'composer.pasteTooLarge': 'that picture is {size}, over the {limit} ceiling for one picture',
  'composer.pasteNotAnImage':
    'the clipboard’s image data is not a PNG, JPEG or GIF — those are the three formats this program can measure',
  /** Not a refusal: the turn still runs, with the path in the sentence. Said
   *  because the alternative is a person attaching a screenshot, getting an
   *  answer about the words, and having to work out why. */
  'composer.pasteNoVision':
    'the model in use ({model}) cannot be shown pictures — this one is named in the sentence but will not be sent',
  'composer.pasteFailed': 'the picture could not be written: {reason}',
  /** Said when Enter arrives before the write does. The chip above the box is
   *  saying "Uploading…" at the same moment; this is the sentence for the send
   *  that was held back, not a refusal to send at all. */
  'composer.pastePending':
    'the picture is still being written — press send again once it stops saying “Uploading…”',
  /** The file twin of `composer.pastePending`: Enter arrived before the upload
   *  did, and the chip above the box is saying "Uploading…" at the same moment. */
  'composer.attachPending':
    'a file is still being uploaded — press send again once it stops saying “Uploading…”',
  /** `/quiet` given a word that is not one of its three states. */
  'composer.quietUnknown': '{reason}',

  /* ---------------- commands ---------------- */
  'cmd.new.desc': 'Start from a clean context',
  'cmd.resume.desc': 'List past sessions, newest first',
  'cmd.audit.desc': 'Where session and audit files land on disk',
  'cmd.exit.desc': 'Ask the runtime to shut down',
  'cmd.help.desc': 'The full version of this table',
  'cmd.skills.desc': 'Includes skipped skills and why',
  'cmd.autopilot.desc': 'Run without asking for approval',
  'cmd.quiet.desc': 'Quiet mode: cycles off → normal → simple (or /quiet normal|simple|off)',
  'cmd.status.desc': 'Insert a status snapshot into the stream',
  'cmd.tools.desc': 'List tools, risk level, remembered rules',
  'cmd.context.desc': 'Token usage and the compaction ledger',
  'cmd.compact.desc': 'Compact history; deletes nothing',
  'cmd.model.desc': 'Same-name models on different routes listed separately',
  'cmd.thinking.desc': 'Whether the model reasons before answering',
  'cmd.effort.desc': 'Options change with the current model',
  'cmd.mcp.desc': 'Three states, and load / unload a server',
  'cmd.goal.desc': 'Inspect and control the long-term goal',
  'cmd.files.desc': 'Open the workspace dock on the file explorer',
  'cmd.terminal.desc': 'Show the workspace dock terminals',

  /* ---------------- keys ---------------- */
  'key.send': 'Send',
  'key.newline': 'Newline in the input',
  'key.esc': 'Close modal / interrupt turn / deny',
  'key.move': 'Move in a list / scroll the stream',
  'key.thinking': 'Collapse or expand reasoning',
  'key.sidebar': 'Collapse or expand the sidebar',
  'key.leftbar': 'Collapse or expand the workspace sidebar',
  'key.palette': 'Open the command palette',
  'key.board': 'Show or hide the session board',
  'key.new': 'New session in the current workspace',
  'key.skills': 'Open the skills panel',
  'key.edit': 'Line start/end, delete word/line, word move',
  'key.pick': 'Confirm / close / numeric pick in a panel',
  'key.history': 'Browse input history',
  'key.quiet': 'Cycle quiet mode (off / normal / simple)',
  'key.find': 'Find in this conversation',

  /* ---------------- misc ---------------- */
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.back': 'Back',
  'common.confirm': 'Confirm',
  'common.none': 'none',
  'common.unknown': 'unknown',
  /* The two answers a fact line can carry (Configuration's availability card).
     Lower-case on purpose: they are values in a `label: value` row, not sentences. */
  'common.yes': 'yes',
  'common.no': 'no',
  'common.count': '{n} items',
  'common.working': 'working',
  'common.loading': 'loading…',
  /* `common.sidebarHidden` ("Sidebar hidden") and `common.show` ("Show") lived
     here and are gone with the rest of the row they belonged to: the summary row
     no longer announces the fold or offers to undo it. Both jobs are now done by
     the two toggles at the ends of the session bar, which are on screen in *both*
     states — see `CollapsedSummary`. */
  /** The status bar's rate chip. The average over the last successful call,
   *  the same figure the model row draws — the bar is where "how fast is this
   *  endpoint right now" gets read without hunting through the transcript. */
  'status.outputRate': 'avg {rate} tok/s',
  'common.jumpLatest': 'Jump to latest',
  'common.andMore': 'and {n} more',

  /* ---------------- stream ---------------- */
  /** The scroll region's accessible name. It is also the `aria-live` region, so
   *  new answers and notices are announced rather than silently appearing. */
  'stream.label': 'Session transcript',
  /** The selection's context menu (`StreamView.tsx`): right-click over selected
   *  text in the transcript. Two rows — the default menu's copy, and the one
   *  this build adds, which lands the selection in this conversation's draft. */
  'stream.menu.title': 'Selected text',
  'stream.menu.copy': 'Copy',
  'stream.menu.addToInput': 'Add to input',
  'stream.menu.addToTicket': 'Add to Ticket',
  'stream.menu.annotate': 'Add note',
  /** The in-place note box the menu's "Add note" opens under the selection. */
  'stream.annotate.title': 'Add note',
  'stream.annotate.placeholder': 'Write a note on this passage',
  'stream.annotate.hint': 'Enter confirms · Shift+Enter newlines',
  'stream.annotate.confirm': 'Add',
  'stream.annotate.cancel': 'Cancel',
  /** Quick replies under the last answer. The hint names the modifier-click,
   *  because "fill the input instead of sending" is invisible otherwise. */
  'stream.suggestions.label': 'Suggested replies',
  'stream.suggestions.send': 'Send “{reply}”',
  'stream.suggestions.hint': 'Click to send. Ctrl+click to put it in the input first.',
  /** Copy button on a fenced code block (`Markdown.tsx`). */
  'md.codeCopy': 'Copy code',
  'md.codeCopied': 'Copied',
  /** Copy button on a table (`Markdown.tsx`): copies it as tab-separated text. */
  'md.tableCopy': 'Copy table',
  'md.tableCopied': 'Copied',
  /** A picture the model named but this window will not draw: an unsupported
   *  scheme or media type (`MarkdownImage.tsx`). Shown as the picture's tooltip,
   *  so it has to read as the reason, not as a label. */
  'md.imageUnsupported': 'This is not a picture this window can draw',
  /** Same row, when the destination is a relative path but no workspace is known
   *  yet — the handshake has not landed, so the path has no root to resolve
   *  against. Transient, but it has to say something. */
  'md.imageNoWorkspace': 'This picture is relative to a workspace that is not open yet',
  /** The renderer accepted the address but decoding it failed, or the bridge
   *  returned bytes the WebView could not display. */
  'md.imageFailed': 'This picture could not be drawn',
  /** The transcript caps a picture at 60vh; this is the way past it, so the
   *  title has to say what pressing does rather than name the feature. */
  'md.imageOpen': 'Open at full size',
  'md.imageClose': 'Close the picture',
  /** The turn rail down the transcript's right edge (`TurnRail.tsx`). */
  'rail.label': 'Turn navigation',
  /** One mark's accessible name. It has to say what the press does **and** which
   *  turn, or a screen reader user hears "button" some hundreds of times. */
  'rail.jump': 'Jump to turn {n}',

  /* ---------------- find in the conversation (`Ctrl+F`) ---------------- */
  /** The bar's own name, and the search box's: one region, one label, and the
   *  box is the only control in it. */
  'find.label': 'Find in this conversation',
  'find.placeholder': 'Find…',
  /** How many hits, and which one the reader is on. `{n}` is 0 in one real case:
   *  the hit they were on was in a streamed body the final answer replaced, so
   *  there is a set of matches but none of them is current. */
  'find.count': '{n} of {total}',
  'find.none': 'no matches',
  'find.next': 'Next match',
  'find.prev': 'Previous match',
  'find.close': 'Close find',

  /* ---------------- workspace memory ----------------
   *
   * One panel, two columns: how recall behaves on the left, what the workspace
   * knows on the right. The labels are the runtime's vocabulary rather than new
   * words for the same things — `config.json`, the candidate queue and `mem_` ids
   * all appear in the files a person may open, and a screen that renamed them
   * would send somebody looking for a file that does not exist.
   */
  'lb.memory': 'Workspace memory',
  'lb.memoryHint': 'What this workspace has learned, and what is waiting to be reviewed',
  'panel.memory.title': 'Workspace memory',
  'panel.memory.note': 'Markdown is the record; the index is rebuilt from it.',
  'panel.memory.loading': 'Reading this workspace’s memory…',
  'panel.memory.noSession': 'No conversation is open, so there is no runtime to ask.',
  'panel.memory.failed': 'This workspace’s memory could not be read',
  'panel.memory.empty': 'Nothing recorded yet',
  'panel.memory.emptyHint': 'Approved memories land here and get indexed for recall.',
  /** The review queue. Its head has to say what "waiting" means — a proposal is
   *  inert by design, and a row that looked like a memory would make approving
   *  look like a formality. */
  'panel.memory.review': 'Waiting for review',
  'panel.memory.reviewEmpty': 'Nothing waiting',
  'panel.memory.recorded': 'On record',
  'panel.memory.behavior': 'Behavior',
  'panel.memory.tuning': 'Recall tuning',
  'panel.memory.enabled': 'Workspace memory',
  'panel.memory.enabledHint': 'Off stops recall and ignores proposals. Files stay on disk.',
  'panel.memory.autoInject': 'Inject recalled memories',
  'panel.memory.autoInjectHint': 'Off still lets you search memory by hand.',
  'panel.memory.turnStart': 'Look up when a turn starts',
  'panel.memory.turnStartHint': 'Matches your own words at the start of each turn.',
  'panel.memory.toolFailure': 'Look up when a tool fails',
  'panel.memory.toolFailureHint': 'Matches the error text — where a remembered fix helps most.',
  'panel.memory.maxRecall': 'Memories per recall',
  'panel.memory.maxResults': 'Results per search',
  'panel.memory.minScore': 'Relevance floor',
  'panel.memory.entryChars': 'Characters per memory',
  'panel.memory.noteChars': 'Characters per block',
  'panel.memory.decrease': 'Decrease {label}',
  'panel.memory.increase': 'Increase {label}',
  'panel.memory.save': 'Save changes',
  /** Where a saved config takes effect. **This session now, not "new sessions"**:
   *  saving replaces the config of the runtime this panel is talking to, and the
   *  next turn in this session already uses it. A session already open in another
   *  window is a different runtime with its own loaded copy, so it keeps the old
   *  numbers until it is reopened — which is the second half of the sentence. */
  'panel.memory.saveNote': 'Applies to this session now, and to sessions opened later.',
  'panel.memory.dirty': 'Unsaved changes',
  'panel.memory.reset': 'Reset to defaults',
  'panel.memory.approve': 'Approve',
  'panel.memory.discard': 'Discard',
  'panel.memory.proposed': 'proposed {when}',
  'panel.memory.read': 'Read',
  'panel.memory.updated': 'updated {when}',
  'panel.memory.chars': '{n} chars',
  'panel.memory.recalled': 'recalled {n}× · last {when}',
  'panel.memory.neverRecalled': 'never recalled',
  'panel.memory.idle': 'not recalled for {days} days',
  'panel.memory.idleHint':
    'Counted since {since}. A memory that is never recalled is either obsolete or has triggers nobody’s words match: consider rewriting its triggers or deprecating it.',
  'panel.memory.deprecate': 'Deprecate',
  'panel.memory.deprecateConfirm': 'Confirm',
  'panel.memory.deprecateCancel': 'Cancel',
  'panel.memory.deprecateReason': 'Why is it no longer true? (optional)',
  'panel.memory.rebuild': 'Rebuild index',
  'panel.memory.indexLine': '{n} memories indexed · built {when}',
  'panel.memory.rebuilt': 'rebuilt this session',
  'panel.memory.unreadable': 'Files that could not be read',
  'panel.memory.confidence.verified': 'verified',
  'panel.memory.confidence.observed': 'observed',
  'panel.memory.confidence.inferred': 'inferred',
  'panel.memory.confidenceHint':
    'Evidence, not content type: verified was reproduced, observed was seen once, inferred was deduced.',
  'panel.memory.op.create': 'adds a memory',
  'panel.memory.op.update': 'changes {id}',
  'panel.memory.op.deprecate': 'retires {id}',
  'panel.memory.noTriggers': 'no triggers',
  'panel.memory.problem': 'The last change did not take effect',

  /* ---------------- code intelligence ----------------
   *
   * Two facts are named separately throughout, because they are separate: `enabled` is
   * the person's permission and `indexed` is whether a database exists. Every sentence
   * below that could confuse them says which one it means. */
  'lb.codeintel': 'Code intelligence',
  'lb.codeintelHint': 'The workspace index: whether the model may use it, and whether it exists',
  'panel.codeintel.title': 'Code intelligence',
  'panel.codeintel.note': 'This workspace’s code index',
  'panel.codeintel.noSession': 'Open a session in this workspace to manage its code index.',
  'panel.codeintel.problem': 'The last request did not take effect',
  'panel.codeintel.state': 'The index',
  'panel.codeintel.permission': 'Permission',
  'panel.codeintel.on': 'on',
  'panel.codeintel.off': 'off',
  'panel.codeintel.enable': 'Let the model use this index',
  'panel.codeintel.enableHint':
    'Adds code_explore to the tool set from the next turn. Turning it off removes the tool and leaves the index on disk untouched.',
  'panel.codeintel.sync': 'Sync',
  'panel.codeintel.init': 'Initialize',
  'panel.codeintel.initAgain': 'Rebuild from scratch',
  'panel.codeintel.initConfirm': 'Press again to rebuild',
  'panel.codeintel.noParser':
    'This installation carries no index parser for this platform, so the index cannot be built or updated here.',
  'panel.codeintel.noCancel':
    'A build writes the index in place, so it cannot be cancelled — stopping it would leave a half-updated graph instead of the previous one.',
  'panel.codeintel.starting': 'starting',
  'panel.codeintel.coverage': 'Coverage',
  'panel.codeintel.deferred':
    '{n} file(s) produced no symbols at all ({languages}) — they are invisible to every query.',
  'panel.codeintel.heuristic':
    '{n} file(s) were read without a grammar ({languages}): names and locations are reliable, call edges are absent.',
  'panel.codeintel.lastRun': 'Last run',
  'panel.codeintel.lastNone': 'No build has run in this session.',
  'panel.codeintel.lastInit': 'Full rebuild',
  'panel.codeintel.lastSync': 'Sync',
  'panel.codeintel.lastOk': '{files} files · {nodes} nodes · {edges} edges',
  'panel.codeintel.files': 'files',
  'panel.codeintel.nodes': 'symbols',
  'panel.codeintel.edges': 'edges',
  'panel.codeintel.unresolved': 'unresolved',
  'panel.codeintel.built': 'built {when}',
  'panel.codeintel.fresh': 'up to date — {n} files checked',
  'panel.codeintel.stale':
    'behind the working tree: {count} file(s) ({changed} modified, {added} added, {removed} deleted). Answers may be stale until you sync.',
  'panel.codeintel.notIndexed': 'No index yet',
  'panel.codeintel.notIndexedHint':
    'Nothing has been indexed for this workspace. Initialize builds {path}; the first pass takes a moment on a large tree.',
  'panel.codeintel.situation.enabledIndexed': 'The model has code_explore, and it is reading this index.',
  'panel.codeintel.situation.enabledNoIndex':
    'Enabled, but there is no index to search yet — press Initialize, and the tool appears when the build finishes.',
  'panel.codeintel.situation.disabledIndexed':
    'An index exists and nothing is using it. Turn the switch on to give the model code_explore.',
  'panel.codeintel.situation.disabledNoIndex':
    'Off, and nothing has been indexed. Turning it on does not build anything by itself.',
  'panel.codeintel.reposTitle': 'Repositories',
  'panel.codeintel.reposHint':
    'Choose which repositories the index covers. The choice is locked once confirmed — Clear is the only way back.',
  'panel.codeintel.repoRoot': 'Entire workspace',
  'panel.codeintel.reposConfirm': 'Confirm and lock selection',
  'panel.codeintel.chooseReposFirst': 'Confirm the repository selection to initialize the index.',
  'panel.codeintel.reposLocked': 'Locked — Clear to change it',
  'panel.codeintel.newRepos':
    '{repos} appeared since the selection was locked and is not indexed. Clear to include it.',
  'panel.codeintel.clear': 'Clear index & selection',
  'panel.codeintel.clearConfirm': 'Press again to clear',

  'lb.usage': 'Usage',
  'lb.usageHint': 'Token spend across every workspace on this machine',
  'panel.usage.title': 'Usage statistics',
  'panel.usage.note': 'Every workspace on this machine, since the first turn',
  'panel.usage.noSession': 'Open a conversation to read the usage ledger.',
  'panel.usage.problem': 'Could not read the usage ledger',
  'panel.usage.empty': 'Nothing recorded yet. Tokens land here after your first finished turn.',
  'panel.usage.asOf': 'As of {when}',
  'panel.usage.activity': 'Token activity',
  'panel.usage.daily': 'Daily',
  'panel.usage.weekly': 'Weekly',
  'panel.usage.fact.total': 'Total tokens',
  'panel.usage.fact.peak': 'Peak day',
  'panel.usage.fact.peakSub': '{day}',
  'panel.usage.fact.longestTurn': 'Longest turn',
  'panel.usage.fact.streakCurrent': 'Current streak',
  'panel.usage.fact.streakLongest': 'Longest streak',
  'panel.usage.days': '{n} day(s)',
  'panel.usage.noData': '—',
  'panel.usage.cellTokens': '{tokens} tokens · {turns} turn(s)',
  'panel.usage.cellIdle': 'No tokens',
  'panel.usage.cellWeek': 'Week of {day}',
  'panel.usage.legendLess': 'less',
  'panel.usage.legendMore': 'more',
  'panel.usage.range7': 'Last 7 days',
  'panel.usage.range30': 'Last 30 days',
  'panel.usage.trend': 'Daily tokens by model',
  'panel.usage.share': 'Model share',
  'panel.usage.modelOther': 'Other models',
  'panel.usage.tokensUnit': 'tokens',

  /* ---------------- hooks ----------------
   *
   * Three facts about three different times are worded apart: what the *file* says,
   * what the *running session* loaded, and what a script *did*. Anything that could be
   * read as "this is running now" says which of the three it means. */
  'lb.hooks': 'Hooks',
  'lb.hooksHint': 'Scripts this machine runs at fixed points in a turn',
  'panel.hooks.title': 'Hooks',
  'panel.hooks.note': 'Scripts that run at fixed points in a turn',
  'panel.hooks.about': 'About hooks',
  'panel.hooks.noSession': 'Open a session to see which hooks it loaded and how their scripts have done.',
  'panel.hooks.needsRuntime': 'This session’s runtime is too old to manage hooks. Update the runtime and open a new session.',
  'panel.hooks.loading': 'Reading the hooks…',
  'panel.hooks.problem': 'The last change did not take effect',
  'panel.hooks.saved': 'Saved',
  'panel.hooks.add': 'Add hook',
  'panel.hooks.empty': 'No hooks yet',
  'panel.hooks.emptyHint': 'A hook runs your own command when something happens in a turn, and can allow, ask about or refuse a tool call.',
  'panel.hooks.fileBroken': '{path} cannot be used: {problem}',
  'panel.hooks.disabledBanner': 'This session was started with hooks switched off, so none of them are running.',
  'panel.hooks.defaults': 'File-wide defaults: timeout {timeout} ms, output {output} bytes.',
  'panel.hooks.effect': 'Hooks are read once when a session opens. A saved change applies to sessions opened after it.',
  /* The editor's two section labels and the rail's two, plus the rail's two row
     labels. They are the design's own wording (`design/workbench-light-v2/08`),
     which is why they are short enough to be uppercased at render. */
  'panel.hooks.section.when': 'When it runs',
  'panel.hooks.section.what': 'What it runs',
  'panel.hooks.rail.glance': 'At a glance',
  'panel.hooks.rail.recent': 'Recent',
  'panel.hooks.rail.runs': 'Runs',
  'panel.hooks.rail.last': 'Last',
  'panel.hooks.noCommand': 'no command yet',
  'panel.hooks.notFound': '“{program}” was not found on PATH, so this hook fails every time it is triggered.',
  'panel.hooks.order': 'Hooks of one event run in this order.',
  'panel.hooks.moveUp': 'Move up',
  'panel.hooks.moveDown': 'Move down',
  'panel.hooks.remove': 'Remove',
  'panel.hooks.removeConfirm': 'Press again to remove',

  'panel.hooks.state.active': 'Running',
  'panel.hooks.state.pending': 'Next session',
  'panel.hooks.state.off': 'Off',
  'panel.hooks.state.bypassed': 'Bypassed',
  'panel.hooks.state.unsaved': 'New',
  'panel.hooks.state.edited': 'Edited',
  'panel.hooks.stateHint.active': 'Loaded by this session and running.',
  'panel.hooks.stateHint.pending': 'Saved, but this session started without it. It runs in the next session.',
  'panel.hooks.stateHint.off': 'Switched off in the file.',
  'panel.hooks.stateHint.bypassed': 'In the file, but this session was started with hooks switched off.',
  'panel.hooks.stateHint.unsaved': 'Not saved yet.',
  'panel.hooks.stateHint.edited': 'Changed since it was last saved.',

  'panel.hooks.f.event': 'Event',
  'panel.hooks.f.name': 'Name',
  'panel.hooks.f.nameHint': 'Shown in the audit log. Unique within its event.',
  'panel.hooks.f.enabled': 'Enable {name}',
  'panel.hooks.f.matcher': 'Tool',
  'panel.hooks.f.matcherAny': 'any tool',
  'panel.hooks.f.matcherHint': 'Which tools this hook applies to: a name, or a pattern. Empty means every tool.',
  'panel.hooks.f.command': 'Command',
  'panel.hooks.f.commandHint': 'Run with the event’s JSON on stdin. Its stdout may answer with a JSON decision.',
  'panel.hooks.f.script': 'Pick a script',
  'panel.hooks.f.scriptPick': 'Pick a script from {dir}…',
  'panel.hooks.f.shell': 'Run through the shell',
  'panel.hooks.f.shellHint': 'Needed for pipes, redirects and variables. Without it the command is split into words and run directly.',
  'panel.hooks.f.timeout': 'Timeout (ms)',
  'panel.hooks.f.timeoutHint': 'Default {ms} ms for this event, at most {max}.',
  'panel.hooks.f.failClosed': 'When it fails',
  'panel.hooks.f.failClosedHint': 'What a timeout, crash or unreadable answer means for the call this hook guards.',
  'panel.hooks.f.fail.default': 'Event default ({value})',
  'panel.hooks.f.fail.closed': 'refuse the call',
  'panel.hooks.f.fail.open': 'let the call through',
  'panel.hooks.f.output': 'Output limit (bytes)',
  'panel.hooks.f.outputHint': 'Output past this is cut off. Default {n}.',
  'panel.hooks.f.status': 'Status message',
  'panel.hooks.f.statusHint': 'Shown while the hook runs. Optional.',

  'panel.hooks.event.session_start': 'Once, after the runtime is ready and before the first request.',
  'panel.hooks.event.user_prompt_submit': 'Before a message enters the conversation. Refusing it stops the turn.',
  'panel.hooks.event.pre_tool_use': 'After a tool call is parsed and before the permission check. May rewrite its arguments.',
  'panel.hooks.event.post_tool_use': 'After a batch of tool calls has settled, before the results are used.',
  'panel.hooks.event.permission_request': 'When a person is about to be asked for approval. May answer instead.',
  'panel.hooks.event.stop': 'When a turn ended normally. May ask for one more round.',
  'panel.hooks.event.session_end': 'When the session closes.',
  'panel.hooks.event.subagent_start': 'Before a delegated agent starts.',
  'panel.hooks.event.subagent_stop': 'When a delegated agent has finished.',
  'panel.hooks.event.pre_compact': 'Before the conversation is summarized.',

  'panel.hooks.run.success': 'Succeeded',
  'panel.hooks.run.refused': 'Refused',
  'panel.hooks.run.failed': 'Failed',
  'panel.hooks.run.crashed': 'Crashed',
  'panel.hooks.run.cancelled': 'Interrupted',
  'panel.hooks.run.none': 'Has not run in this session.',
  'panel.hooks.run.exit': 'exit {code}',
  'panel.hooks.run.noExit': 'no exit code',
  'panel.hooks.run.tool': 'on {tool}',
  'panel.hooks.run.counts': '{runs} run(s), {failures} failed',

  'panel.hooks.p.noName': 'Hook #{row} has no name.',
  'panel.hooks.p.noCommand': 'Hook {label} has no command.',
  'panel.hooks.p.duplicate': 'Hook {label} shares its name with another hook on {event}.',
  'panel.hooks.p.tooMany': 'At most {max} hooks are allowed on {event}.',

  'panel.hooks.ws.title': 'This repository’s hooks',
  'panel.hooks.ws.trusted': 'Trusted',
  'panel.hooks.ws.untrusted': 'Not trusted',
  'panel.hooks.ws.note': 'Read-only here. A repository’s own hooks run only after you approve this exact file.',
  'panel.hooks.ws.problem': 'This file cannot be used: {problem}',
  'panel.hooks.ws.trustHow': 'To approve it, run:',
  'panel.hooks.ws.why.noHooks': 'Not running: this session has hooks switched off.',
  'panel.hooks.ws.why.event': 'Not running: this event cannot be set from a repository.',
  'panel.hooks.ws.why.off': 'Not running: switched off in the file.',
  'panel.hooks.ws.why.untrusted': 'Not running: the file is not approved.',
  'panel.hooks.ws.why.afterStart': 'Not running yet: approved after this session started.',

  /* ---------------- workspace dock (the fourth column) ----------------
   *
   * Framework copy only: the three modules (Explorer, Git, Terminal) add their
   * own keys under `dock.explorer.*`, `dock.git.*` and `dock.term.*` when they
   * are built. */
  'dock.title': 'Workspace dock',
  'dock.toggle.open': 'Show the workspace dock',
  'dock.toggle.close': 'Hide the workspace dock',
  'dock.toggle.openWindow': 'Show the workspace window',
  'dock.toggle.closeWindow': 'Close the workspace window',
  'dock.popOut': 'Open in a separate window',
  'dock.dockIn': 'Dock back into the main window',
  'dock.window.title': 'Workspace',
  'dock.window.noWorkspace': 'No workspace',
  'dock.mode.label': 'Dock view',
  'dock.mode.explorer': 'Explorer',
  'dock.mode.git': 'Git',
  'dock.nav.label': 'Navigator',
  'dock.viewer.label': 'Viewer',
  'dock.back': 'Back to the list',
  'dock.splitter.width': 'Resize the workspace dock',
  'dock.splitter.nav': 'Resize the navigator',
  'dock.splitter.term': 'Resize the terminal area',
  'dock.term.title': 'Terminal',
  'dock.term.fold': 'Fold the terminal area',
  'dock.term.unfold': 'Show the terminal area',
  'dock.term.maximize': 'Maximize the terminal area',
  'dock.term.restore': 'Restore the terminal area',
  'dock.term.tabs': 'Terminals',
  'dock.term.new': 'New terminal',
  'dock.term.empty.title': 'No terminals',
  'dock.term.empty.hint': 'A terminal keeps running in this workspace until you close it.',
  'dock.term.tab.running': 'running',
  'dock.term.tab.exited': 'exited ({code})',
  'dock.term.tab.exitedNoCode': 'exited',
  'dock.term.tab.hostLost': 'ended with the host',
  'dock.term.tab.rename': 'Rename (double-click or F2)',
  'dock.term.tab.renameField': 'Terminal name',
  'dock.term.close': 'Close this terminal',
  'dock.term.closeRunning': 'End this terminal and close its tab',
  'dock.term.kill': 'End the process (keep the tab)',
  'dock.term.surface': 'Terminal {name}',
  'dock.term.confirm.closeTitle': 'Close this terminal?',
  'dock.term.confirm.closeBody': '"{name}" is still running. Closing it ends the shell and everything started from it. This cannot be undone.',
  'dock.term.confirm.closeAction': 'End and close',
  'dock.term.confirm.killTitle': 'End the process?',
  'dock.term.confirm.killBody': '"{name}" is still running. Its process tree is ended; the tab and its output stay until you close it.',
  'dock.term.confirm.killAction': 'End process',
  'dock.closeWorkspace.title': 'Remove this workspace?',
  'dock.closeWorkspace.body': '"{name}" has {n} running terminal(s). Removing it ends them and everything started from them. This cannot be undone.',
  'dock.closeWorkspace.action': 'End terminals and remove',
  'dock.term.error.create': 'Could not open a terminal: {message}',
  'dock.term.error.act': 'The terminal did not respond: {message}',
  'dock.term.note.gap': 'output before this point is no longer available',
  'dock.term.note.exited': 'process exited (code {code})',
  'dock.term.note.exitedNoCode': 'process exited',
  'dock.term.note.hostLost': 'the workspace host ended, and this terminal with it',
  'dock.empty.noWorkspace.title': 'No workspace',
  'dock.empty.noWorkspace.hint': 'Open a session to browse its files and changes and to use its terminals.',
  'dock.empty.notConnected.title': 'Not connected',
  'dock.empty.notConnected.hint': 'The workspace host has not answered. This fills in once it is connected.',
  'dock.empty.notConnected.retry': 'Reconnect',
  'dock.empty.unsupported.files': 'File browsing is not available here',
  'dock.empty.unsupported.git': 'Git is not available here',
  'dock.empty.unsupported.terminal': 'Terminals are not available here',
  'dock.empty.unsupported.hint': 'The workspace host reports that it cannot do this for this workspace.',
  'dock.placeholder.viewer.explorer': 'Select a file to preview it.',
  'dock.placeholder.viewer.git': 'Select a change to see its diff.',
  /* ---- Explorer (docs/design/workspace-dock.md 5) ---- */
  'dock.explorer.tree': 'Workspace files',
  'dock.explorer.pick.attach': 'Select a file to attach. Esc to cancel.',
  'dock.explorer.search.placeholder': 'Search file names',
  'dock.explorer.search.label': 'Search file names in this workspace',
  'dock.explorer.search.clear': 'Clear the search',
  'dock.explorer.search.searching': 'Searching…',
  'dock.explorer.search.count': '{n} matches',
  'dock.explorer.search.countMore': '{n} matches, more not shown',
  'dock.explorer.search.none': 'Nothing named "{q}"',
  'dock.explorer.search.error': 'Search failed: {message}',
  'dock.explorer.hidden.show': 'Show hidden files',
  'dock.explorer.hidden.hide': 'Hide hidden files',
  'dock.explorer.refresh': 'Refresh the file tree',
  'dock.explorer.loading': 'Loading…',
  'dock.explorer.empty': 'Empty folder',
  'dock.explorer.truncated': 'The list was cut off here: this folder has more entries than are shown.',
  'dock.explorer.error': 'Could not list this folder: {message}',
  'dock.explorer.retry': 'Retry',
  'dock.explorer.hasChanges': 'Contains changes',
  'dock.explorer.menu.label': 'File actions',
  'dock.explorer.menu.copyPath': 'Copy relative path',
  'dock.explorer.menu.insertPath': 'Insert path into the message',
  'dock.explorer.menu.attach': 'Attach as context file',
  'dock.explorer.menu.terminal': 'Open a terminal here',
  'dock.explorer.menu.diff': 'View Git diff',
  'dock.explorer.menu.open': 'Open with the system',
  'dock.explorer.menu.download': 'Download…',
  'dock.explorer.menu.addToTrack': 'Add to Track',
  'dock.explorer.track.none': 'No open Track in this workspace',
  'dock.explorer.track.toContext': 'As context (context/)',
  'dock.explorer.track.toContextHint': 'Copied into context/: text files are injected in full every turn and count against the budget',
  'dock.explorer.track.toFiles': 'As material (files/)',
  'dock.explorer.track.toFilesHint': 'Copied into files/: only listed each turn, read on demand',
  'dock.explorer.track.copying': 'Copying {name} to Track “{track}”…',
  'dock.explorer.track.copied': 'Copied to Track “{track}” as {path} ({n} file(s))',
  'dock.explorer.track.copiedSkipped': 'Copied to Track “{track}” as {path} ({n} file(s), {skipped} link(s) skipped)',
  'dock.explorer.track.failed': 'Could not add to the Track: {reason}',
  'dock.explorer.transfer.root': 'the workspace root',
  'dock.explorer.transfer.uploading': 'Uploading {n} file(s) to {dir}…',
  'dock.explorer.transfer.uploaded': 'Uploaded {n} file(s) to {dir}',
  'dock.explorer.transfer.uploadPartial': 'Uploaded {ok} of {total} file(s). {reason}',
  'dock.explorer.transfer.uploadFailed': 'Upload failed: {reason}',
  'dock.explorer.transfer.downloading': 'Downloading {name}…',
  'dock.explorer.transfer.downloaded': 'Saved to {path}',
  'dock.explorer.transfer.downloadFailed': 'Download failed: {reason}',
  'dock.explorer.transfer.reveal': 'Show in folder',
  'dock.explorer.transfer.dismiss': 'Dismiss',
  'dock.explorer.view.reload': 'Reload the file',
  'dock.explorer.view.loading': 'Loading…',
  'dock.explorer.view.failed': 'Could not read this file',
  'dock.explorer.view.imageAlt': 'Preview of {name}',
  'dock.explorer.view.size': 'Size',
  'dock.explorer.view.type': 'Type',
  'dock.explorer.view.modified': 'Modified',
  'dock.explorer.view.noText': 'No text preview',
  'dock.explorer.view.binary': 'This looks like a binary file.',
  'dock.explorer.view.nonUtf8': 'This file is not valid UTF-8 text.',
  'dock.explorer.view.mdMode': 'Markdown view',
  'dock.explorer.view.rendered': 'Rendered',
  'dock.explorer.view.source': 'Source',
  'dock.explorer.view.empty': 'Empty file',
  'dock.explorer.view.lines': '{n} lines',
  'dock.explorer.view.linesFirst': 'first {n} lines',
  'dock.explorer.view.codeLabel': 'Contents of {name}',
  'dock.explorer.view.close': 'Close the preview',
  'dock.explorer.tabs.label': 'Open files',
  'dock.explorer.tabs.preview': 'preview (double-click to keep open)',
  'dock.explorer.tabs.close': 'Close {name}',
  'dock.explorer.view.truncated': 'Showing the first {read} of {size}.',
  'dock.explorer.view.more': 'Load more',
  'dock.explorer.edit.start': 'Edit',
  'dock.explorer.edit.resume': 'Edit (unsaved changes kept)',
  'dock.explorer.edit.label': 'Editing {name}',
  'dock.explorer.edit.mode': 'Editing',
  'dock.explorer.edit.save': 'Save',
  'dock.explorer.edit.saving': 'Saving…',
  'dock.explorer.edit.saveHint': 'Save (Ctrl+S)',
  'dock.explorer.edit.done': 'Done',
  'dock.explorer.edit.discardConfirm': 'Discard changes?',
  'dock.explorer.edit.unsaved': 'Unsaved changes',
  'dock.explorer.edit.notText': 'Only UTF-8 text files can be edited.',
  'dock.explorer.edit.tooLarge': 'Files larger than {max} cannot be edited here.',
  'dock.explorer.edit.openFailed': 'Could not open the file for editing: {reason}',
  'dock.explorer.edit.saveFailed': 'Could not save: {reason}',
  'dock.explorer.edit.changed': 'This file changed on disk while you were editing it.',
  'dock.explorer.edit.conflict': 'Not saved: the file changed on disk since you opened it.',
  'dock.explorer.edit.deleted': 'This file was deleted from disk.',
  'dock.explorer.edit.reloadDisk': 'Load the disk version',
  'dock.explorer.edit.overwrite': 'Keep mine and overwrite',
  'dock.explorer.edit.recreate': 'Save as a new file',
  'dock.explorer.menu.newFile': 'New file…',
  'dock.explorer.menu.newFolder': 'New folder…',
  'dock.explorer.menu.rename': 'Rename…',
  'dock.explorer.menu.delete': 'Delete…',
  'dock.explorer.newFile': 'New file',
  'dock.explorer.newFolder': 'New folder',
  'dock.explorer.entry.createFileTitle': 'New file',
  'dock.explorer.entry.createDirTitle': 'New folder',
  'dock.explorer.entry.renameTitle': 'Rename',
  'dock.explorer.entry.deleteTitle': 'Delete',
  'dock.explorer.entry.inDir': 'In {dir}',
  'dock.explorer.entry.deleteFile': 'Delete {name}? This cannot be undone.',
  'dock.explorer.entry.deleteDir': 'Delete the folder {name} and everything in it? This cannot be undone.',
  'dock.explorer.entry.create': 'Create',
  'dock.explorer.entry.rename': 'Rename',
  'dock.explorer.entry.delete': 'Delete',
  'dock.explorer.entry.nameLabel': 'Name',
  'dock.explorer.entry.nameHint': 'Use / to create it inside new folders.',
  'dock.explorer.entry.empty': 'Enter a name.',
  'dock.explorer.entry.invalid': 'A name cannot contain \\ < > : " | ? *',
  'dock.explorer.entry.dots': 'A name cannot be empty, "." or ".." between slashes.',
  'dock.explorer.entry.exists': '{name} already exists.',
  'dock.explorer.entry.failed': 'Failed: {reason}',
  /* ---- Git (docs/design/workspace-dock.md 6) ---- */
  'dock.git.status.modified': 'Modified',
  'dock.git.status.added': 'Added',
  'dock.git.status.deleted': 'Deleted',
  'dock.git.status.renamed': 'Renamed',
  'dock.git.status.copied': 'Copied',
  'dock.git.status.typeChanged': 'Type changed',
  'dock.git.status.untracked': 'Untracked',
  'dock.git.status.conflict': 'Conflict',
  'dock.git.group.staged': 'Staged',
  'dock.git.group.unstaged': 'Unstaged',
  'dock.git.group.conflicts': 'Conflicts',
  /** The tracked/untracked filter on the change list: unstaged mixes a tracked
   *  worktree change with an untracked file, so one of the three stops can
   *  narrow the list. It never touches staged or conflicts. */
  'dock.git.filter.label': 'Filter changes',
  'dock.git.filter.all': 'All',
  'dock.git.filter.tracked': 'Tracked',
  'dock.git.filter.untracked': 'Untracked',
  'dock.git.filter.empty': 'No changes of this kind',
  'dock.git.source.worktree': 'Working tree against the index',
  'dock.git.source.index': 'Index against HEAD',
  'dock.git.source.untracked': 'Untracked file',
  'dock.git.list': 'Changed files',
  'dock.git.clean': 'No changes',
  'dock.git.refresh': 'Refresh Git status',
  'dock.git.loading': 'Reading Git status…',
  'dock.git.noGit.title': 'Git is not installed',
  'dock.git.noGit.hint': 'The workspace host could not find git on its PATH.',
  'dock.git.error.title': 'Could not read Git status',
  'dock.git.error.stale': 'Could not refresh Git status: {message}',
  'dock.git.notRepo.title': 'Not a Git repository',
  'dock.git.notRepo.hint':
    'This workspace is not inside a repository and holds none in its first three folder levels, so there are no changes to show.',
  'dock.git.repos.title': '{n} repositories',
  'dock.git.repos.error': 'Could not read this repository: {message}',
  'dock.git.detached': 'Detached HEAD',
  'dock.git.noBranch': 'No branch',
  'dock.git.detachedBadge': 'detached',
  'dock.git.unborn': 'no commits yet',
  'dock.git.upstream': 'Upstream: {name}',
  'dock.git.ahead': '{n} commits ahead of upstream',
  'dock.git.behind': '{n} commits behind upstream',
  'dock.git.operation': 'in progress: {name}',
  'dock.git.truncated': 'The list was cut off: more files changed than are shown.',
  /** Index-only actions on the change list (design 6.1): the working tree is
   *  never touched, so none of them asks for confirmation. */
  'dock.git.stage': 'Stage {name}',
  'dock.git.unstage': 'Unstage {name}',
  'dock.git.stageAll': 'Stage all',
  'dock.git.unstageAll': 'Unstage all',
  'dock.git.indexFailed': 'Could not update the index: {message}',
  'dock.git.diff.label': 'Diff of {name}',
  'dock.git.diff.layout': 'Diff layout',
  'dock.git.diff.unified': 'Unified',
  'dock.git.diff.split': 'Split',
  'dock.git.diff.refresh': 'Reload the diff',
  'dock.git.diff.openInExplorer': 'Open in Explorer',
  'dock.git.diff.close': 'Close the diff',
  'dock.git.diff.truncated': 'This diff is too large and was cut off.',
  'dock.git.diff.failed': 'Could not read this diff',
  'dock.git.diff.loading': 'Loading…',
  'dock.git.diff.binary': 'Binary file: no text diff',
  'dock.git.diff.renameOnly': 'Renamed without content changes',
  'dock.git.diff.empty': 'No differences to show',
  'dock.git.diff.noNewline': 'No newline at end of file',
  'key.dock': 'Show or hide the workspace dock',
  'key.dockExplorer': 'Workspace dock: Explorer',
  'key.dockGit': 'Workspace dock: Git',
  'key.dockTerminal': 'Workspace dock: show or fold the terminal area',
  ...enTrack,
} as const;

export type TKey = keyof typeof en;

import { zhPart1 } from './zh-part-1';
import { zhPart2 } from './zh-part-2';
import { zhPart3 } from './zh-part-3';
import { zhPart4 } from './zh-part-4';
import { zhPart5 } from './zh-part-5';
import { zhPart6 } from './zh-part-6';

/**
 * The Chinese catalogue. `Partial<Record<TKey, string>>` remains the contract:
 * a key may be missing (the fallback below supplies English), but a key that
 * is present must be a complete sentence for that key, never half of one.
 *
 * The five fragments hold the translation by region (the same split as the
 * `en` groups). At dev time they are checked to cover `en` exactly — see the
 * assertions below — so a new English key fails loudly instead of rendering
 * as English forever.
 */
export const zh: Partial<Record<TKey, string>> = {
  ...zhPart1,
  ...zhPart2,
  ...zhPart3,
  ...zhPart4,
  ...zhPart5,
  ...zhPart6,
};

// Always-run consistency check. It is < 1 ms (two 2000-key Sets) and guards
// the real failure mode: a new `en` key that was never translated, or a
// fragment that defines a key `en` doesn't have. `import.meta.env` is not
// available in the Node test runner, so a `DEV` guard here crashes all tests.
{
  const zhKeys = new Set(Object.keys(zh));
  const enKeys = new Set(Object.keys(en));
  {
    // Check fragments *before* the spread: Object.keys on the merged object
    // can never show a key that two fragments both defined.
    const all = [zhPart1, zhPart2, zhPart3, zhPart4, zhPart5, zhPart6].flatMap((p) => Object.keys(p));
    const dupes = all.filter((k, i) => all.indexOf(k) !== i);
    if (dupes.length > 0) {
      throw new Error(`i18n zh: duplicate key across fragments: ${dupes.join(', ')}`);
    }
  }
  const missing = [...enKeys].filter((k) => !zhKeys.has(k));
  if (missing.length > 0) {
    throw new Error(`i18n zh: ${missing.length} en key(s) have no Chinese entry: ${missing.slice(0, 5).join(', ')}…`);
  }
  const extra = [...zhKeys].filter((k) => !enKeys.has(k));
  if (extra.length > 0) {
    throw new Error(`i18n zh: ${extra.length} key(s) not in en: ${extra.slice(0, 5).join(', ')}…`);
  }
}

export type Translate = (key: TKey, params?: Record<string, string | number>) => string;

/** Minimal interpolation: `{name}` only. No plurals, no genders — predictable
 *  and enough. */
export function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

export function makeT(lang: Lang = 'en'): Translate {
  // The lookup is one-way: the active catalogue first, then `en`. A key the
  // active language has not filled in shows the English sentence — never a
  // blank, never `⟪key⟫` — so the empty `zh` stub is safe on day one.
  const source = lang === 'zh' ? zh : en;
  return (key, params) => interpolate(source[key] ?? en[key] ?? key, params);
}

/** Today's line from the rotating list — the same maxim the TUI's welcome shows.
 *
 *  The day is the Unix day, not the local one, because that is what
 *  `mottoOfDay` in `internal/frontends/tui/panels.go` divides by: counting local
 *  midnights would leave the two front ends on different lines for part of every
 *  day. The modulus and the `+ 1` mirror that function too. */
export function mottoOfDay(t: Translate): string {
  const day = Math.floor(Date.now() / 86_400_000);
  return t(`motto.${(day % 15) + 1}` as TKey);
}
