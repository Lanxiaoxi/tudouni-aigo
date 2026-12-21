/**
 * Test runner.
 *
 * The sources use the `@/` alias, which plain `node --test` cannot resolve, so
 * the tests are bundled with esbuild first (the alias is remapped to a relative
 * path) and then run. No extra dependency beyond esbuild, which Vite already
 * brings in.
 */

import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, '.test-build');

/**
 * Every suite, named **once**.
 *
 * There used to be two lists 鈥?the esbuild entry points, and the files handed to
 * `node --test` 鈥?and only the first was kept up to date. `workspace.test.ts` was
 * therefore bundled and never executed, which is the worst possible failure for a
 * test: the suite reported a green total that silently excluded it, and the
 * assertions were never run at all. Deriving both from one list is what makes
 * that impossible rather than merely unlikely.
 */
const SUITES = [
  'projection.test.ts',
  // The notice center: the unread ledger behind the capsule badge, the store
  // action that moves it, and the fact that the transcript floor no longer
  // draws notes — three rules that are only honest together, and each
  // invisible when wrong on its own.
  'notice-center.test.tsx',
  // The usage heatmap's date math: the 365-day window, the seven-row columns,
  // the quartile ramp and the week buckets. All pure, which is why a midnight
  // or a leap day can be asserted instead of stared at.
  'usage-heatmap.test.ts',
  // The per-model charts' math: the trend's zero-filled window, the
  // largest-single-point scale, the fold past six models, and the donut's
  // shares. Pure like the heatmap's, for the same reason.
  'usage-charts.test.ts',
  // The heatmap's cell geometry, where it is declared: a custom property
  // declared on the grids does not reach the month-label row between them,
  // which is what bunched the month labels at the card's left edge. The
  // stylesheet is read as text, the way stream-layout does.
  'usage-panel-css.test.ts',
  // The factory seam: `createAppStore()` is what makes a second, independent
  // store possible in a test. Two stores, two states — a singleton cannot say
  // that about itself.
  'store-factory.test.ts',
  // The user data's new home: `~/.tudouni/desktop.json`. The rules that decide
  // whether a person's task templates survive an upgrade — the file wins over
  // the legacy localStorage record, the migration is one-way and loss-ordered
  // (the legacy copy leaves the record only after the write landed), a broken
  // file is not an empty one, and a store change before the file read lands
  // must not deliver the empty shelf over the person's data.
  'desktop-data.test.ts',
  // The text-size setting: every font size in the stylesheets goes through the
  // one scale, the two non-default steps sit either side of 1, and an unknown
  // stored value is Medium. A raw `font-size: Npx` is invisible until someone
  // switches the setting and finds one label that did not move.
  'text-size.test.ts',
  // The poll loop that keeps a running job's or delegation's `seconds` moving.
  // It used to check the throttle floor where the snapshot lands — a check that
  // can never pass, because the answer lands a few dozen milliseconds after the
  // send — so the loop died after one iteration and a quiet session's rows sat
  // frozen for the work's whole life. The clock is mocked here, because the
  // property being asserted (a landing books, a timer sends, the cadence is the
  // floor, a static situation stops, a change restarts) has no meaning without
  // one.
  'polling.test.ts',
  'contract.test.ts',
  'paste.test.ts',
  // The composer's string ↔ document translation: the draft keeps placeholder
  // tokens, the editor draws them as chips, and the caret has to land in the
  // same place on both sides.
  'composer-doc.test.ts',
  // The composer's slash completion: when the menu is up, and when a sent
  // draft is run as a command instead of reaching the model as prose.
  'slash-menu.test.ts',
  // The row `/compact` draws while the summary is being written: replaced by
  // the reply, removed by a refusal.
  'compact-pending.test.ts',
  // The paste gesture's two lives: the chip drawn before the bridge answers, and
  // the path it becomes. The failure modes are all silent — a chip that never
  // ships, a send that carries a placeholder, a removed chip coming back — so
  // the state in the middle is what these hold still.
  'paste-pending.test.ts',
  // The composer's prompt history: what a workspace is offered back, and which
  // one. The matcher, the sidecar's parser and the rule that strips an
  // attachment path before a sentence is remembered are all pure, which is what
  // lets a Chinese prefix, a stale record and a picture-only message be asserted
  // instead of typed into a window.
  'prompt-history.test.ts',
  'workspace.test.ts',
  // The attach race: a child's opening handshake can be on the wire before the
  // store has built the handle for it, and the layers that hold it only mean
  // something if the bucket is installed before anything is subscribed. It is
  // the "I opened a new session and it never came up" report.
  'attach-race.test.ts',
  // The stylesheet rule that keeps a long conversation's stream flat. It reads
  // `app.css` as text, because the declaration has no behaviour to observe in
  // Node and what is being protected is its presence 鈥?see the file for why a
  // performance fix is worth a test at all.
  'stream-layout.test.ts',
  // What the conversation column shows, and in what order. A priority order
  // written as a chain of ternaries is exactly the kind of thing that reads as
  // ordinary code while being wrong 鈥?this one hid an attached terminal behind
  // the first screen, which took the composer away with it.
  'conversation-view.test.ts',
  // The first-run guide: which launch opens it and on which step, how the new
  // route enters `providers` without dropping any other, and when "say hi"
  // counts as answered.
  'onboarding.test.ts',
  // The welcome motto, which exists twice on purpose (the desktop's catalogue
  // and the runtime's) and therefore has to be compared: a line edited in only
  // one of the two still renders, and the two front ends quietly stop agreeing.
  // The day arithmetic is pinned there too, since a local-midnight or zero-based
  // rotation shows a different maxim on one side for part of every day.
  'motto.test.ts',
  // The left rail's two groups, and what makes its actions inert. This is the
  // "I press New session and nothing happens" report: a session with no file yet
  // was in no list at all, and a panel made the rail unclickable while it still
  // looked available. Both are pure functions, so both are assertable here.
  'rail-groups.test.ts',
  // The two rails' dragged widths: the drag geometry (outward must widen, and
  // the left rail is the right rail's mirror image rather than the same
  // expression), the clamp the store applies, and the stylesheet wiring that
  // carries a dragged value. The sign is the one thing here that is invisible
  // when wrong 鈥?it shipped backwards on the right rail once 鈥?so both
  // directions are asserted rather than checked by eye in a window.
  'rail-drag.test.ts',
  // The turn rail down the transcript's right edge: which marks exist, what they
  // are called, and where each turn begins and ends. Its two rules 鈥?a live turn's
  // prompt sits *above* its head, and a restored transcript has no heads at all 鈥?
  // are both invisible in a rendered string, which is why they are asserted here
  // rather than by looking at the window.
  'turn-rail.test.ts',
  // The stream's step blocks: one panel per model call, prose and thinking kept
  // outside. The partition's rules ride on the wire's own ordering (a step's
  // tool events follow its `model_call` record; a retry is a backoff row, not
  // new work), so a partition that assumed otherwise would look correct on a
  // session that never exercises the case 鈥?which is why the pure function is
  // asserted here, over events shaped like the real audit stream.
  'stream-blocks.test.ts',
  // The context ledger's breakdown: the headline, the stacked bar and the rows.
  // The arithmetic (the parts add up to `estimated_tokens`) is asserted in Go,
  // where the measurement lives; what is asserted here is what the reader sees
  // 鈥?that every percentage divides by the same window, that the bar's track is
  // the window rather than what was sent, and that a runtime sending no parts
  // still draws the ledger it always did.
  'context-breakdown.test.tsx',
  // The per-request timeline under it: a point per successful `model_call`,
  // flags carried to the request a compaction or degradation changed, and the
  // delta against the previous request. Pure folds, plus one static render.
  'context-timeline.test.tsx',
  // The expanded context panel's pure half: the row list's two orders and part
  // filter, the part totals, and the session note's line diff (an exact LCS,
  // with a size cap so a pathological note cannot build a huge table).
  'context-browser.test.tsx',
  // Folding a turn away. Which rows a turn owns (from its head to the next one,
  // and the prompt above it is *not* one of them), what the folded head says its
  // body is doing, and the fact that a finished turn's duration has to be kept on
  // its own head. All three are rules that a screenshot cannot check: a section
  // that swallowed the next turn's rows, or a head stuck on "thinking" while text
  // streams, looks like a working fold.
  'turn-fold.test.ts',
  // The output rate: the average over one call (completion tokens divided by
  // its duration), and the rule that no measurement is never zero 鈥?a
  // tool-only call reports no completion tokens, and printing `0.0 tok/s`
  // would claim a measurement the ledger does not have. The figure is
  // computed in one place and drawn in three (the model row, the step card's
  // head, the status bar), so the shared half is asserted here.
  'output-rate.test.ts',
  // Whether the start-up arguments the settings panel owns actually reach the
  // child. `--ericai` is the one that matters most: the runtime decides at open
  // whether it manages the session's token, so a flag that never arrives is a
  // session that 401s forever once its token expires 鈥?while the panel says it is
  // in force. This is the "the desktop never refreshes my EricAI token" report.
  'ericai-launch.test.ts',
  // When a session is worth a system notification, and what the window's X button
  // does. Both are rules rather than behaviours: a notification that should not
  // have been sent looks identical on screen to one that should have, and a close
  // policy that forgot a choice simply asks again 鈥?so neither failure is visible
  // in a rendered string, and both have to be asserted here.
  'notify.test.ts',
  // The config panel's two invisible rules: the order of `providers` decides the
  // default route, so a save that re-orders them silently moves every request to
  // another account; and a section that did not change must not be sent, or
  // opening the panel to fix a key would create `mcp.json`. Neither is visible
  // in a rendered string 鈥?the screen looks identical either way.
  'user-config.test.ts',
  // Which config fields wear the required marker, against which ones actually
  // refuse the save. The two are the same list by construction and two lists in
  // two files by accident, which is the drift this pins: a field with the wrong
  // marker still works and still refuses correctly, and only its label is a lie.
  'config-required.test.ts',
  // The workspace-learning task prompt: the scope arithmetic the
  // configuration form previews and the template it splices into the
  // learning session's first message. Both are pure, and both sit on the
  // claim the form shows the person before anything starts.
  'learn.test.ts',
  // Opening a saved remote workspace: a blank binary path means "install it
  // first, then connect", and a failed install must report the install's own
  // reason 鈥?搂8.4's "an install failure must not look like a connection
  // failure", wired into `enterRemoteWorkspace`.
  'remote-workspace.test.ts',
  // Which config-sync question is worth asking (§9.4/§9.5), and which is not.
  // The prompt looks identical whether it was necessary or not, so the report
  // "I rewrote the server five minutes ago and it is asking again" cannot be
  // settled by looking at the dialog — it is settled by these rules: a missing
  // local file is not a change, each side is compared against the value it was
  // last *seen* at (so an answer cannot re-ask the same pair of fingerprints),
  // and two absent files are not a question with two disabled buttons.
  'config-sync.test.ts',
  // "New session" while the conversation on screen is remote: the remote
  // workspace's directory is not a local one, so the button must dial another
  // remote child rather than hand the remote path to the local spawn 鈥?which
  // is what refused it with "the workspace 鈥?is not a directory".
  'remote-new-session.test.ts',
  // Reconnecting a dropped remote session into the same conversation, and the
  // pure rules behind the workspace row's context menu.
  'remote-reconnect.test.ts',
  // Applying the start-up arguments (`--ericai` / `--max-steps`) while a remote
  // session is on screen. The settings panel's "Apply" was the last entry point
  // still handing the remote workspace's path to the **local** spawn — refused
  // on Windows ("the workspace … is not a directory"), and silently a *local*
  // session on a client where that path exists, with the rail and the top bar
  // still reading as the remote workspace.
  'remote-apply-launch.test.ts',
  // Session search on a remote screen. The guard used to test the workspace for
  // `''`, and a remote workspace's path is never empty — so the scan ran against
  // this machine: a false "No session matches" on Windows/macOS, and another
  // project's conversations on a client where the path does exist. The rule is
  // pinned as a property of the bucket (`remoteWorkspaceId`), because the path
  // string cannot tell the two apart.
  'remote-session-search.test.ts',
  // Which **machine** a saved session id belongs to. `openSession` decided
  // remote-vs-local from the screen and then passed the id through, so a
  // notification clicked (or a task run opened) while another conversation was
  // on display sent the id — and, for the notification, the remote path — to the
  // local spawn: a refusal, or a local child "resuming" an id it cannot have,
  // which the runtime reads as a new conversation with that name.
  'remote-session-home.test.ts',
  // Refining a task on a remote screen. The panel used to grey Refine out for
  // every remote workspace, on the theory that the run transcripts were "not on
  // this machine" — true, but beside the point: the refine *child* lives on that
  // host too and reads its own `.tudouni/sessions/`. What was actually broken
  // was the open path, which always called the local spawn with a remote
  // workspace path.
  'remote-refine.test.ts',
  // Which machine the config panel edits. The panel is the last place the two
  // machines' files were indistinguishable: both are `~/.tudouni/config.json`,
  // so a remote screen used to show this machine's routes and write this
  // machine's file while the host's runtime kept reading its own. The store
  // answers "whose file is this" here, because it is the layer that holds the
  // credentials — and the baseline it records afterwards is what stops the next
  // open reporting the person's own edit as somebody else's change.
  'remote-config-target.test.ts',
  // Dropping a file onto a remote session. The path the OS hands over is on
  // **this** machine, so inserting it produced a sentence the far runtime could
  // not resolve — and the notice explaining it ("the model would go through
  // shell") was false, because the far shell cannot see this machine either.
  // The file is uploaded into the workspace instead and the sentence carries the
  // relative path, which is what a pasted picture already did.
  'remote-attach.test.ts',
  // A recorded `remoteBinary` that no longer runs: a host that was reinstalled,
  // or had `~/.tudouni` cleaned, keeps resolving its symlink to a version name,
  // so the install path said "already installed" and the dial failed for ever.
  // The repair is "clear the path and install once" on the front end plus a
  // `test -x` probe on the Rust side — either half alone leaves the row stuck.
  'remote-binary-repair.test.ts',
  // Which place the next launch offers. The start-up reopens a *local*
  // directory by itself, and a remote workspace's directory is on another host —
  // so "last used" needed a second field that holds an entry id rather than a
  // path. The first screen offers it; it does not dial, because a connection on
  // every launch costs a round trip, may fail before the network is up, and can
  // raise the config-sync question before anybody asked for anything.
  'remote-last-workspace.test.ts',
  // Which build is answering this conversation. Audit read the **window**'s
  // runtime version, which comes from the binary next to this application — the
  // wrong build on a remote screen, shown beside a `protocol` that came from the
  // host. `init` carries no product version, so the host is asked once, on
  // demand, and the answer is kept on the bucket.
  'remote-runtime-version.test.ts',
  // The saved hosts. `removeSshHost` was implemented with a whole refusal rule
  // and called by nothing; `configPolicy` could only ever be written, never
  // shown or changed back. Both now have a surface, and these assert the rules
  // it stands on: a referenced host is not removable, a host with no stored
  // policy reads as `ask`, and re-adding a saved workspace updates its name
  // rather than silently keeping the one from the first visit.
  'remote-hosts.test.ts',
  // The connecting toast: what it names (the workspace being opened, not the
  // focus) and when it is gone (the handshake landing, or a failure that has
  // its own surface). The selector is pure, so the two halves 鈥?the pre-bucket
  // `openingRemote` mark and the post-bucket `connection.phase` 鈥?are both
  // asserted against store states rather than looked at in a window.
  'connecting-toast.test.ts',
  // Task templates: the pure rules (what makes one runnable, how a workspace
  // ref resolves) and the Run path (which open path each ref takes, and the
  // design's "no fake success" rule 鈥?a link only when a new bucket landed,
  // history surviving a deleted template, ids back-filled from `init`).
  'task.test.ts',
  // Task refine: the scope over a task's own runs (settled only, newest
  // first, the failed-only variant keeping one ok reference), the gate that
  // keeps remote tasks and other workspaces out, and the prompt's reader —
  // the marked candidate blocks read back, and the question's answer read
  // back to candidate numbers. All pure: no window, no child.
  'refine.test.ts',
  // The markdown answer's language bar. The tag is not an attribute anywhere in
  // the tree `react-markdown` builds 鈥?it is a class on the inner `<code>` 鈥?so
  // the reading is a claim about a third-party renderer's output. It is asserted
  // against the **real** renderer, because the day that output changes the bar
  // silently loses its label and every fence renders untagged. The stylesheet
  // half is read as text, like `stream-layout.test.ts` does: a rule that went
  // back to a hard-coded colour has no behaviour to observe in Node.
  'markdown-fence.test.tsx',
  // The copy button on a table: the TSV that reaches the clipboard (a tab or
  // newline left inside a cell shifts every cell after it), the markup the real
  // renderer wraps a table in, and the rules that keep the button outside the
  // scrolling `<table>`.
  'markdown-table.test.tsx',
  // File paths in an answer become clickable links. The rule the first release
  // missed: models quote paths in backticks far more often than they write them
  // bare, so the visitor only saw `text` nodes and the feature was a no-op in
  // real conversations. Inline code spans are scanned now, with the code-chip
  // look kept on the link's label; fenced blocks and authored links stay plain.
  'markdown-filepath.test.tsx',
  // A GFM autolink in Chinese prose. `，` `）` `。` are not whitespace, so the
  // autolink-literal swallows the sentence after the bare URL into one `<a>`,
  // and the link styling follows the whole tail. Pinned: the link ends at the
  // first non-ASCII character, the tail is plain text, and authored links,
  // `workspace-file:` links and already-whitespace-bounded urls stay untouched.
  'markdown-autolink.test.tsx',
  // Pictures in an answer. A model that generates one hands back a **path**, and
  // a WebView cannot load a path as an `<img>` — so this suite pins the mapping
  // that turns one into pixels, the destinations that are refused instead (a
  // `file:` URL is an absolute path on this machine), and that a refusal stays
  // visible as the path rather than going blank.
  'markdown-image.test.tsx',
  // A declared deliverable under quiet mode. The card vanished there while the
  // model's prose said "已经放到下面了", so the person was sent looking for a card
  // the renderer had decided was detail. Both halves are pinned: that a card is
  // drawn, and that it is drawn even when the rollup line is collapsed.
  'quiet-deliverables.test.tsx',
  // The right rail's **Presented files** block. The transcript's card and this
  // row are two faces of one declaration, and the row's whole face is the open.
  // Pinned: one row per file, the accessible name is the act (not a bare file
  // name), the note falls back to the file kind, and a remote file advertises
  // the download its first press performs.
  'presented-files.test.tsx',
  // The plus menu's second page. The menu is a `max-height: 320px` flex column
  // and the skills page used to be a bare `<div>`: as a flex item it sized itself
  // to its content, so the list never overflowed, never scrolled, and the rows
  // past the fold were unreachable — no scrollbar was the visible half of it.
  // Both halves are read as text (the rule, and the markup that applies it),
  // because a shrink container has no behaviour to observe in Node.
  'plus-menu-scroll.test.ts',
  // Find in the conversation: where a match lands (a `Range` offset that is one
  // out puts the mark on the wrong word, and a match allowed to span a paragraph
  // break draws one mark across two paragraphs), case folding that keeps its
  // offsets, and the two links that fail invisibly 鈥?a searchable row that
  // carries no `data-entry` is counted and never drawn, and a highlight registry
  // name the stylesheet does not style paints nothing at all.
  'find.test.tsx',
  // The one shortcut whose miss is invisible: a reload. The screen comes back
  // looking normal, and the transcript, draft and history that were there are
  // gone — while the child keeps running unseen. The rule is a pure predicate
  // precisely so the modifier combinations (including WebView2's hard reload,
  // `Ctrl+Shift+R`) can be asserted rather than trusted.
  'global-keys.test.ts',
  // The words this window puts on the runtime's records: context pressure,
  // compaction, goal rounds and pictures. The store keeps facts only, and the
  // sentences are asserted here — including the one a formatter gets wrong for
  // free, printing a missing figure as zero.
  'front-message.test.ts',
  // The user's own hook scripts, on screen. This is the half of the feature that
  // has to be visible: without a row, a hook refusal reaches the model and the
  // transcript shows only an ordinary tool that returned some text — which reads
  // exactly like a policy refusal. Four rules: a refusal and a failure each get a
  // row (a plain `ok` does not), the failure keeps the runtime's status verbatim,
  // and the record is session-level so it is not dropped as "late".
  'hook-result.test.ts',
  // When the launch splash may be retired, and the two ends of it that have no
  // type between them. Both wrong rules produce a plausible-looking launch — an
  // empty greeting with "starting" behind it, or a booting shell where the icon
  // was — so the rule is a pure function and the document and the Rust module
  // are read as text.
  'splash.test.ts',
  // The pacing curve behind streamed text, and the cursor it drives. Both are
  // pure arithmetic on purpose: every constant in the curve is a feel
  // judgement, so a wrong one shows up as "the reply types too fast" weeks
  // later and is never traced back. The properties that make the feel are
  // asserted instead of the numbers �?it accelerates with backlog, it makes
  // progress every frame, a stall cannot lurch, and the cursor never lands
  // inside a surrogate pair.
  'stream-reveal.test.ts',
  // The one frame loop every paced row shares. What is asserted is the reason
  // it exists: one clock per document, every simulate before any write, and the
  // loop stops when nothing is owed �?a per-row `requestAnimationFrame` would
  // pass none of these and looks identical in a window.
  'frame-clock.test.ts',
  // The hook's half of the same feature: the three ways pacing lets go. All
  // three are decided during render �?a search opening, or a switch flipping,
  // settles the text before any frame can run �?which is why one synchronous
  // render can assert them with no testing library.
  'revealed-text.test.tsx',
  // A window that exists but has never been presented still has to make
  // progress. `requestAnimationFrame` is accepted for it and never called back
  // while `document.hidden` reads `false`, so the lines that make the main
  // window ready waited for a frame that never came — the "second launch shows
  // a breathing icon over no window" report. The host now puts a 32 ms task
  // behind the frame, and this drives it with a frame source that never fires.
  'hidden-window-flush.test.ts',
  // The effort probe's write-back rules — the half of the feature that edits a
  // **file**. Every claim here is invisible in a window: a save that silently
  // dropped the "unclear" levels (deleting configuration nobody asked to
  // remove), a result still offered as a match after the route changed under
  // one model id, a sentence saying "refused every level" about a run that
  // never got an answer, and a probe that spins for ever because the runtime
  // that owed the reply died. The functions are pure, which is what lets the
  // rate-limit and two-routes cases be constructed instead of staged.
  'effort-probe.test.ts',
  // The hooks panel's form as data: dirty tracking, event-scoped moves, when a
  // refused save keeps the typing, and which result may sit beside which command.
  'hooks-draft.test.ts',
  // Quick replies: which run they belong to, when they are dropped, and that a
  // click goes through the ordinary send path rather than a second one.
  'suggested-replies.test.ts',
  // The shared dropdown: which label the closed control shows, the picker with
  // no value, and the Esc / stylesheet wiring that only a window would show.
  'select.test.tsx',
  // The drawn checkbox / radio: that the stylesheet is wired, that every input
  // in a component sits in a row it draws, and that the pieces a screenshot
  // would be needed to notice (the radio's shape under the focus ring, a raw
  // colour, a leftover `accent-color`) are held by assertion instead.
  'check-style.test.ts',
  // The session bar's two board doors, and the structural reason one of them
  // used to exist only before the handshake: the row was spelled out twice, one
  // `return` per "has a session" state, so a control added to one was simply
  // absent from the other. A static render cannot reach that second branch
  // (zustand answers a server render from the initial state), so what is pinned
  // is the source's shape — one shell, one place per control, and the pair
  // distinguishable (`.sb-board` shared, `.sb-ticket` only on the ticket door).
  'session-bar-doors.test.ts',
  // Tickets (docs/design/ticket.md §4, §6): the state machine's table and its
  // seven invariants, the entity helpers and the guard; and the file/slice half
  // — read-only on a newer schema, ordered writes, idempotent reconcile, and no
  // mutation before the file has been read. Every failure is silent in a window.
  'ticket-machine.test.ts',
  // Behaviour the Worker redesign (schema 2) must keep: written against `apply`
  // plus a small helper layer, so the model change touches the helpers only.
  'ticket-baseline.test.ts',
  'ticket-worker.test.ts',
  'ticket-store.test.ts',
  // Ticket notes, the desktop half (docs/design/ticket-notes.md §4, §7): the person's
  // `note` command and the agent's `noted` fact (ceilings, who may touch whose
  // note, idempotence by op id), ui(ticket_note) and the mixed reconcile, and the
  // bind on the wire: snake_case, notes only from protocol 22, and a re-bind to
  // every live present session whenever the canonical list changes.
  'ticket-notes.test.ts',
  // The ticket inbox (docs/design/ticket.md §6.7): front matter, the idempotence
  // key, and the guard accepting what a drop writes. The drain half — that a
  // drop lands as OPEN, that a redelivered thread yields one Ticket, and that a
  // file a person still has to fix is left in place.
  'ticket-inbox.test.ts',
  'ticket-inbox-drain.test.ts',
  // Ticket Sources, the pure half (docs/design/ticket-sources.md §3, §4): a
  // read-edit-write that keeps the fields the panel does not know, a file that
  // cannot be read refusing to become an empty one, the validation rules the
  // form shows before Rust's own, and the one table that has to give every kind
  // its parameters and default templates. All silent when wrong in a window.
  'ticket-sources.test.ts',
  // The Ticket board (docs/design/ticket.md §6.4, §7): the two boards are exclusive and
  // the ticket one is a column occupant; the card is a pure reading of the
  // record; and a Ticket's session actions put ticket_bind / set_model /
  // set_autopilot / the first message on the wire in the contract order, to the
  // right machine.
  'ticket-board.test.ts',
  // The boards' workspace filter: one option per place (machine + path), a
  // Ticket filed where it ran, and a stale choice falling back to "all".
  'workspace-filter.test.ts',
  // The Ticket side of a session's life (docs/design/ticket.md §5.1, §5.3, §6.3,
  // §6.5, §7.3): init reconciles reports idempotently and unbinds a stale
  // binding only after that; a report or init that beats the file is held, not
  // lost; an unrequested exit and the person's reply move the status; and the
  // notifier speaks once per entry into needs_you / review, never to someone
  // already reading that session.
  'ticket-runtime.test.ts',
  // The Workspace Host channel (docs/design/workspace-dock.md §8, docs/spec/
  // workspace-host-protocol.md). The protocol test compares the TS tables with
  // the spec and the Go package — a name that exists on one side only is a
  // panel that silently stops updating. The client test drives the real client
  // through a fake transport: req correlation, timeouts, base64, unknown input
  // ignored, and what a host that went away does to a connection.
  'workspace-host-protocol.test.ts',
  'workspace-host-client.test.ts',
  // The Workspace Dock's space budget (docs/design/workspace-dock.md 2.2): the
  // conversation never drops under 560px, the dock under 320px becomes an
  // overlay, and the preference survives a window that is too small for it.
  // Asserted at the sizes that matter because it is only visible at them.
  'dock-budget.test.ts',
  // The dock opens outward: the window grows past its right edge and shrinks
  // back, sliding left at a screen edge and staying put when maximized.
  'dock-window-growth.test.ts',
  // Where the dock sits in the window's frame. It used to be the fourth item in
  // the rails' row, so the top bar and the status bar spanned the whole window
  // and ran underneath it — the help/palette pair disappeared behind the dock's
  // head. The fix is structural, so what is pinned is the tree's shape, the
  // containing block a floating dock is measured against, and the fact that the
  // three bar heights are one token each rather than a number in two places.
  'dock-frame.test.ts',
  // The splitter's drag and arrow-key signs, for the three edges it serves.
  'dock-splitter.test.ts',
  // Workspace identity, the per-workspace UI state (never on a session), the
  // shortcut matching and routing, and the capability gate.
  'dock-state.test.ts',
  // The Explorer's file-choosing state and the deliverable-card path conversion.
  'dock-pick.test.ts',
  // The detached dock window (dock-detached-window.md): one storage writer,
  // the slice's routing in each window, the context's section revisions and
  // commands, and how X / dock-in / a vanished window leave the prefs.
  'dock-detach.test.ts',
  // Terminal recovery (docs/design/workspace-dock.md 7.4-7.6): the byte-offset
  // dedupe and gap rules, and the manager's bookkeeping against a fake host and
  // a fake emulator — a tab switch disposes nothing, a reconnect attaches from
  // lastSeq and never creates, an exit keeps its tab. xterm is never imported.
  'terminal-host.test.ts',
  // The Explorer and Git modules' rules (docs/design/workspace-dock.md 4.5, 5, 6):
  // what a workspace_event invalidates (affected dirs, git stale, reset, revision
  // gap, workspace isolation), staged+unstaged grouping, the unified-diff parser,
  // the preview's range/"load more" arithmetic and the tree's keys. All pure.
  'dock-explorer-git.test.ts',
  // An OS drop on the Explorer's tree: a folder row is the target, a file row
  // targets its folder, blank space is the root.
  'explorer-drop.test.ts',
  // The Explorer's editor and new/rename/delete: editable previews, line
  // endings kept on save, names typed into the tree, drafts that follow a
  // rename and are dropped by a delete. All pure.
  'explorer-edit.test.ts',
  // The Explorer's per-type icons: material-icon-theme's lookup order, and
  // that every id in the generated tables ships as an SVG.
  'file-icons.test.ts',
  // Track (docs/design/track.md, track-contract.md), desktop half: the rail's
  // grouping order, the default-Track rule (a paused focus is not inherited), a
  // ui(track) filed by workspace so every session of it sees it, `bound` landing
  // in its own bucket, the old-runtime downgrade, `--track` only on a new session,
  // the limits mirrored from internal/track/limits.go, and the path boundary that
  // keeps file edits inside context/ and files/. All silent when wrong in a window.
  'track.test.ts',
];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: SUITES.map((name) => resolve(here, name)),
  outdir: outDir,
  // `.mjs`, because package.json declares `"type": "module"` and the sources are
  // ESM 鈥?esbuild would otherwise emit `.js` and the runner's paths would miss.
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: 'inline',
  // Everything else is bundled: the test drives the real modules, not stubs.
  external: ['node:*'],
  alias: {
    '@': resolve(root, 'src'),
  },
  define: {
    // Injected by Vite in the real build; the store reads it once at module load.
    __DESKTOP_VERSION__: JSON.stringify('0.1.0'),
  },
  logLevel: 'warning',
});

const result = spawnSync(
  process.execPath,
  [
    '--test',
    // `--test-force-exit`, because a suite that renders a component pulls in
    // modules that touch the Tauri bridge, and those leave a handle open — the
    // assertions have all run by then, and without this the process sits on an
    // idle timer instead of reporting.
    '--test-force-exit',
    ...SUITES.map((name) => resolve(outDir, name.replace(/\.tsx?$/, '.mjs'))),
  ],
  {
    stdio: 'inherit',
    cwd: root,
  },
);

process.exit(result.status ?? 1);
