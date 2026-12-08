import { useEffect } from 'react';
import {
  activeRuntime,
  railBlocked,
  selectBoardAvailable,
  selectModalVisible,
  selectPhase,
  selectSavedSessionsOf,
  useApp,
} from '@/state/store';
import { focusIsInDockTerminal, matchDockShortcut } from '@/state/workspaceDock/shortcuts';

/**
 * Does this key make the WebView reload the document?
 *
 * A pure predicate rather than a condition buried in the handler, because the
 * answer depends only on which modifier is held and "did we miss one" is the
 * kind of bug that is invisible in a screenshot. `Ctrl+P` is in the list for
 * the same reason as the reloads: the window has no print dialog, so the only
 * thing the browser would do with it is open one over the application.
 *
 * Shift is deliberately **not** consulted: `Ctrl+Shift+R` is WebView2's
 * refresh-without-cache, and a hard reload loses exactly as much as a soft one.
 */
export function isReloadKey(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  /** Present so a caller (and a test) can pass a whole `KeyboardEvent`, and
   *  **never read**: Shift must not be able to reach the reload. */
  shiftKey: boolean;
}): boolean {
  const mod = e.ctrlKey || e.metaKey;
  return e.key === 'F5' || (mod && ['r', 'p'].includes(e.key.toLowerCase()));
}

/**
 * Is this key press `Alt+\``, the session board's shortcut?
 *
 * A pure predicate for the same reason as `isReloadKey`: the answer depends only
 * on which modifiers are held, and the ones that must *not* match are the
 * interesting half.
 *
 *   - **Ctrl disqualifies, which is what keeps AltGr typing.** On Windows AltGr
 *     arrives as Ctrl+Alt, and a European layout types characters with it; the
 *     Dock's shortcuts refuse `altKey` for the mirror-image reason.
 *   - **Shift disqualifies.** Alt+Shift is Windows' input-language switch, and
 *     Alt+Shift+\` types `~` on a US layout: neither is a request for the board.
 *   - **`code` as well as `key`**, because a layout that needs a dead key for the
 *     backtick reports `key: 'Dead'` while the physical key is still Backquote.
 */
export function isBoardKey(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  return e.key === '`' || e.code === 'Backquote';
}

/** The class the transcript's scroll region carries. Named here so the guard
 *  below and the region itself cannot disagree about what "the transcript" is. */
export const TRANSCRIPT_CLASS = 'stream-scroll';

/**
 * Is there a transcript on screen to search?
 *
 * The find bar is drawn **by the transcript** — `StreamView` renders it, and its
 * scan walks the rows that component owns — so this is the condition, measured
 * directly rather than inferred from "a session is open". The column also shows
 * the session board and the first screen, both states with a session and
 * neither with conversation text on screen; `Ctrl+F` there would set a flag
 * that draws nothing now and produces a bar out of nowhere later, which is the
 * "a key that appears to do nothing" failure this file keeps being about.
 *
 * A DOM read inside an event handler: by the time a key arrives the tree that
 * decides it is already committed.
 */
function transcriptIsOnScreen(): boolean {
  if (typeof document === 'undefined') return false;
  return document.querySelector(`.${TRANSCRIPT_CLASS}`) !== null;
}

/**
 * Global keys (the capability list).
 *
 * Division of labour: a modal's own keys belong to the modal, a panel's keys to
 * the panel, and this handles only the global layer and the fall-through case.
 */
export function useGlobalKeys(): void {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Someone closer to the event already handled it. The composer does this
      // for Esc-while-running: without the check, one press sent `interrupt`
      // twice — once from the textarea's own handler and once from here, since
      // the event bubbles to `window`.
      if (e.defaultPrevented) return;

      const s = useApp.getState();
      const mod = e.ctrlKey || e.metaKey;

      /* ---- Reload keys: suppressed, and they must be suppressed *first* ----
       *
       * A reload of the WebView re-runs the boot sequence and starts a **new
       * session**; the `--session` flag is not carried over and the zustand
       * store is gone with the document. One stray reload therefore loses the
       * transcript on screen, the draft in the composer and the input history,
       * while the child that was there keeps running unseen (`spawn` does not
       * touch another child — see `launch.rs`).
       *
       * This used to say the native layer did it. It did not: there is no menu,
       * no `initialization_script` and no key interception in `src-tauri`, so
       * nothing was intercepting anything. The mechanism below is the same one
       * `Ctrl+S` already relies on. A developer who wants a reload can use the
       * devtools' own button, which is not a key the app can swallow.
       *
       * **It comes before the Dock terminal guard below, and that order is the
       * whole point.** `F5` and `Ctrl+R` both encode to bytes a shell could
       * take, so a guard that returned first would reopen the exact hole this
       * block exists to close. A reload key has no meaning to a shell, so there
       * is nothing to concede.
       *
       * `Ctrl+F` used to be in this list, on the grounds that it is a WebView
       * key. It is not a reload key and it never destroyed anything — a webview
       * with no menu has no find-in-page to open, so the key did nothing at all.
       * It is now the transcript's own find (`case 'f'` below), which is why it
       * is deliberately **not** in this list: the Dock terminal guard has to
       * be allowed to see it.
       *
       * **Shift is not an exception.** The list used to be guarded by
       * `!e.shiftKey`, which let `Ctrl+Shift+R` through — WebView2's *hard*
       * reload (the same family as `Ctrl+F5`). A reload costs exactly what a
       * plain one costs, so a modifier must not be able to reach it. */
      if (isReloadKey(e)) {
        e.preventDefault();
        return;
      }

      /* ---- A Workspace Dock terminal owns the keyboard, except for the Dock's own keys ----
       *
       * The same rule as the guard above, with one difference the design asks
       * for (§2.3): the Dock's four shortcuts stay live while a Dock terminal
       * has focus — a person who is typing at a shell must still be able to fold
       * the terminal area or close the Dock — and **everything else is left to
       * the terminal**, `Ctrl+K`, `Esc` and `Ctrl+B` included. The surface says
       * so by carrying `data-terminal-focus`; focus, not "does the key encode",
       * is the test, for the reason written above.
       *
       * A blocking prompt still wins: the Dock keys do not run behind it. */
      const dockKey = matchDockShortcut(e);
      if (typeof document !== 'undefined' && focusIsInDockTerminal(document.activeElement)) {
        if (dockKey !== null && !selectModalVisible(s)) {
          e.preventDefault();
          s.runDockShortcut(dockKey);
        }
        return;
      }

      /* ---- Esc: modal > panel > board > interrupt the turn ---- */
      if (e.key === 'Escape') {
        // A modal handles its own Esc (it resolves to deny / skip). Asked of
        // **visibility**, not of `modal`: a request the session board is
        // holding unrendered has drawn nothing to press Esc at, and letting it
        // answer here would strand the board — its own way out would be eaten
        // by a prompt that is not on screen.
        if (selectModalVisible(s)) return;
        if (s.panel !== null) {
          e.preventDefault();
          useApp.getState().closePanel();
          return;
        }
        // **The board, after the panel and before the interrupt.** After the
        // panel so a panel stacked over the board closes first — that is the
        // visible top of the stack, and closing the board under it would be a
        // keypress whose result is off screen. Before the interrupt because a
        // turn that happens to be running must not eat the key: with the board
        // up, Esc's one job is "leave the board", and a running session behind
        // it is not what the person is looking at. It may not come before a
        // **visible** modal: that Esc is the modal's, and a board that stole it
        // would make a fail-closed approval unanswerable from the keyboard.
        // One rung for both boards: `board` holds at most one of them, so
        // "leave the board" needs no order between them.
        if (s.board !== null) {
          e.preventDefault();
          s.setBoard(null);
          return;
        }
        // The find bar, before the interrupt and after everything that stacks
        // over it. While it is up it is the closest thing to the keyboard, so
        // `Esc` in a conversation that happens to be running must mean "close the
        // search" — interrupting a turn is not what a reader who is searching the
        // transcript is asking for, and it is not undoable.
        //
        // The bar's own input handles `Esc` itself and cancels the event, so this
        // is the case where the focus is somewhere else: the transcript below it,
        // a rail, the status bar.
        if (s.findOpen) {
          e.preventDefault();
          s.closeFind();
          return;
        }
        // Esc interrupts **the session on screen** and nothing else. With
        // several running, "stop" has to mean the one being watched — stopping
        // a background conversation would be an act the person cannot see.
        if (selectPhase(s, s.activeKey) === 'running') {
          e.preventDefault();
          s.interrupt();
        }
        return;
      }

      /* ---- A blocking modal really blocks ----
       *
       * Only Esc was checked above, so Ctrl+K/B/S/T/` and Ctrl+1..9 all ran
       * straight through a fail-closed approval prompt: a person could open the
       * command palette *behind* the prompt, answer it, and watch a panel appear
       * that they had no memory of asking for. "Blocking" has to mean blocked.
       *
       * Asked of **visibility**, like the Esc chain above: while the session
       * board is up, its prompt is held unrendered (`selectModalVisible`) and
       * the board is explicitly *not* a modal — §3.4 keeps the rail live under
       * it, so these keys stay live too. The held request itself is untouched
       * by all of them: nothing here answers anything. */
      if (selectModalVisible(s)) return;

      /* ---- Alt+`: show or hide the session board ----
       *
       * The same act as the session bar's board button and the rail's foot
       * (`toggleBoard('sessions')`), and **gated by the same two questions**, so
       * the key and the button cannot disagree about when there is something to
       * press: `railBlocked` (a panel or a drawn prompt owns the screen — the
       * button is `disabled` there too) and `selectBoardAvailable` (the
       * workspace has a child to answer for the board). With the board already
       * up the second question is skipped, exactly as the button skips it: that
       * press is the way back.
       *
       * Swallowed even when it does nothing, and `repeat` is ignored: holding
       * the keys would otherwise flip the board open and shut at the OS's key
       * repeat rate. It sits after the modal check above, so a blocking prompt
       * still blocks it, and after the Dock terminal guard, so a shell that has
       * focus keeps `Alt+\`` for itself like every other non-Dock key. */
      if (isBoardKey(e)) {
        e.preventDefault();
        if (e.repeat || railBlocked(s)) return;
        if (s.board !== 'sessions' && !selectBoardAvailable(s)) return;
        s.toggleBoard('sessions');
        return;
      }

      /* ---- Workspace Dock: Ctrl+Shift+D / E / G and Ctrl+` ----
       *
       * Before the Ctrl-letter block below, whose `!e.shiftKey` guard would
       * otherwise never let the three shifted ones through, and which has no
       * case for the backtick. None of the four collides with an existing
       * binding (see `workspaceDock/shortcuts.ts`). `Ctrl+B` is deliberately
       * unchanged: it folds the right rail, not the Dock. */
      if (dockKey !== null) {
        e.preventDefault();
        s.runDockShortcut(dockKey);
        return;
      }

      /* ---- Ctrl/Cmd combinations ---- */
      if (mod && !e.shiftKey) {
        switch (e.key.toLowerCase()) {
          case 'k': {
            e.preventDefault();
            useApp.setState({ panel: s.panel === 'commands' ? null : 'commands' });
            return;
          }
          case 'b': {
            e.preventDefault();
            // **Inert, and visibly so.** With the board up the right rail is
            // derived away (`showSidebar && !hiddenByCss && !boardOpen`), so
            // toggling `sidebarVisible` would change the person's stored
            // preference with **no visible effect at all** — and the rail would
            // then come back in the opposite state from the one they left it in
            // when the board closed. That is the "a key that appears to do
            // nothing" failure `railBlocked` exists to make impossible, so the
            // key is swallowed here and the rail's own control is drawn
            // `disabled` as well; both say the same thing rather than one of
            // them silently doing nothing.
            if (s.board !== null) return;
            s.toggleSidebar();
            return;
          }
          case 'l': {
            // The left rail is its own switch: it answers "where am I working
            // and in which conversation", which is not the question Ctrl+B
            // folds. `Ctrl+L` is free — nothing else claims it.
            e.preventDefault();
            s.toggleLeftbar();
            return;
          }
          case 's': {
            e.preventDefault();
            useApp.setState({ panel: s.panel === 'skills' ? null : 'skills' });
            if (s.panel !== 'skills') s.requestSkills();
            return;
          }
          case 't': {
            // Fold or unfold reasoning: applies to the last reasoning block in
            // the stream.
            e.preventDefault();
            const last = [...(activeRuntime(s)?.entries ?? [])]
              .reverse()
              .find((x) => x.kind === 'reason');
            if (last) s.toggleReasoning(last.id);
            return;
          }
          case 'f': {
            // The transcript's own find. Claimed here rather than in the stream
            // so that it works from anywhere in the window — including while the
            // bar is already up, where it re-focuses the box instead of toggling
            // it away (a second `Ctrl+F` that closed the search would read as the
            // key having failed).
            //
            // Reached only when no blocking modal is up: the visibility check
            // above is what keeps a fail-closed approval unanswerable-by-accident,
            // and searching a transcript is not an answer to it.
            //
            // The transcript has to be the thing on screen — the session bar's
            // own search button asks the same question (`showsTranscript`) and is
            // not drawn when this is false, so the key and the button agree about
            // when there is something to search.
            e.preventDefault();
            if (!transcriptIsOnScreen()) return;
            s.openFind();
            return;
          }
          case '\\': {
            e.preventDefault();
            s.toggleQuiet();
            return;
          }
          case 'n': {
            // A new session of the active workspace. Same act as `/new`: with
            // one process per conversation this **opens** a child rather than
            // switching the running one, so a turn in progress keeps running
            // unseen. `n` is free — nothing else claims it.
            e.preventDefault();
            void s.openSession(null);
            return;
          }
          default:
            break;
        }

        /* ---- Ctrl+1..9: focus a session (a panel gets first refusal) ----

           Focusing rather than switching: with one process per conversation,
           what this changes is which transcript is drawn. It sends nothing, so
           it cannot disturb a turn that is running — in this session or in any
           other.

           **The list is the workspace's, not the focused child's.** Reading it
           per child made the numbering depend on which row was already selected
           — Ctrl+2 named a different conversation before and after a click,
           because the child that had the newest copy of the files answered
           differently. See `SavedSessions`. */
        if (/^[1-9]$/.test(e.key) && s.panel === null) {
          // `active`, not `items`: `Ctrl+1..9` numbers the conversations the rail
          // shows, and an archived session is not one of them. Reading `items`
          // would make the numbering depend on whether the library happened to be
          // open, since that is what flips the connection to the unfiltered list.
          //
          // `Of`, so the number agrees with the rows the rail drew: the same path
          // on another host is a different list, and numbering the local
          // `/srv/app` off a remote list would open the wrong conversation.
          const item = selectSavedSessionsOf(s, s.activeKey).active[Number(e.key) - 1];
          if (item) {
            e.preventDefault();
            void s.openSession(item.id);
          }
        }
        return;
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
