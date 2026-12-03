import { useEffect, useMemo, useRef, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import {
  AlertTriangle,
  Bell,
  Camera,
  CircleAlert,
  Info,
  Layers,
  Minus,
} from 'lucide-react';
import { useApp } from '@/state/store';
import { activeRuntime } from '@/state/appView';
import { selectNoticeCenter, type NoticeCenterView } from '@/state/selectors/session';
import { frontMessageText } from '@/components/stream/frontMessageText';
import { peekDuration, peekTone, shouldPeek, type PeekCursor } from '@/components/noticePeek';
import { useT } from '@/i18n/useT';
import type { Translate } from '@/i18n';
import type { Entry, NoteEntry, NoteTone } from '@/state/entries';

/**
 * The notice center: every note entry the session holds, gathered into one
 * floating capsule instead of scattered across the transcript floor.
 *
 * The notes stay in `entries` — the eight creation sites are untouched — and
 * the capsule is only a second **reader** of them. What changed is who draws
 * them: nothing does, inline. The capsule is the one surface, which is also
 * what makes the unread ledger honest — a note inside a folded turn or under
 * the board view used to be effectively invisible; now it is a badge.
 *
 * The store half is this function and nothing more; the capsule itself is
 * `NoticeCapsule` below, which takes the read model as a prop. The split is
 * what makes the render assertable: a zustand hook answers a server render
 * from the store's *initial* state, so a component that reads the store can
 * only be exercised in a window, while one that takes its view as a prop can
 * be rendered statically (the `notice-center` suite does).
 */
export function NoticeCenter() {
  // Two subscriptions, not one selector object: `entries` and `notesReadCount`
  // are stable references the store replaces only when they change, so the
  // capsule does not re-render on every store write. The read model is derived
  // in `useMemo` off exactly those two.
  const entries = useApp((s) => activeRuntime(s)?.entries ?? NO_ENTRIES);
  const readCount = useApp((s) => activeRuntime(s)?.notesReadCount ?? 0);
  const view = useMemo(() => selectNoticeCenter(entries, readCount), [entries, readCount]);
  // The peek has to tell "a note arrived" from "another session's notes were
  // swapped in", and the key is the only thing that says which session it is.
  const sessionKey = useApp((s) => s.activeKey);

  return <NoticeCapsule view={view} sessionKey={sessionKey} />;
}

const NO_ENTRIES: Entry[] = [];

/** The sentence a note says, by the two-source rule: a message this window
 *  composed is worded from i18n, a runtime notice is displayed verbatim. */
export function noteText(t: Translate, entry: NoteEntry): string {
  return entry.message ? frontMessageText(t, entry.message) : entry.text;
}

export function NoticeCapsule({
  view,
  sessionKey = null,
}: {
  view: NoticeCenterView;
  sessionKey?: string | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // The peek: when a note arrives, the capsule unrolls by itself like an
  // opened one, shows the newest line, and rolls back up. It is a glance, not
  // a read: the unread badge is untouched, so a peek that was missed loses
  // nothing, and only opening the popover clears the count.
  //
  // `peek` is the last note a peek showed and **outlives** it. The roll-up is
  // a transition on the text's width, so the text has to stay in the DOM until
  // that transition ends. Clearing it with the flag would blank the capsule
  // while it is still closing. `seq` re-keys the bell so a second note while
  // the first is showing swings it again.
  const [peek, setPeek] = useState<{ note: NoteEntry; seq: number } | null>(null);
  const [peeking, setPeeking] = useState(false);
  const [hovered, setHovered] = useState(false);
  const cursorRef = useRef<PeekCursor | null>(null);

  useEffect(() => {
    const next: PeekCursor = { key: sessionKey, count: view.notes.length };
    const latest = view.notes[view.notes.length - 1];
    if (latest && shouldPeek(cursorRef.current, next, view.unread, open)) {
      setPeek((prev) => ({ note: latest, seq: (prev?.seq ?? 0) + 1 }));
      setPeeking(true);
    } else if (cursorRef.current !== null && cursorRef.current.key !== next.key) {
      // Another session came on screen: a line about the previous one must not
      // keep rolling under it.
      setPeeking(false);
      setPeek(null);
    }
    cursorRef.current = next;
    // Keyed on what *arrives*; `unread` and `open` are read as they were in
    // the render that brought the note, which is exactly the moment asked about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, view.notes.length]);

  // The peek ends by itself, and not while the pointer is on the capsule: a
  // line that rolls up under the cursor cannot be clicked. Leaving restarts
  // the full time, so the person gets to read after the pointer is gone too.
  useEffect(() => {
    if (!peeking || hovered || peek === null) return;
    const id = setTimeout(() => setPeeking(false), peekDuration(peek.note.tone));
    return () => clearTimeout(id);
  }, [peeking, hovered, peek]);

  // Opening shows the whole list, and a session load can move the ledger to
  // "all read" under a peek that was already up — in both cases the peek is
  // about something the person has now seen, or is no longer news.
  useEffect(() => {
    if (open || view.unread === 0) setPeeking(false);
    // Dropped on open, not on roll-up: once the list has been seen the retained
    // line has no reason to come back, and a close that began from an open
    // popover must roll up under the plain label, not under an old note.
    if (open) setPeek(null);
  }, [open, view.unread]);

  const showPeek = peeking && !open && peek !== null;
  const tone = showPeek ? peekTone(peek.note.tone) : null;
  // The label keeps the retained line while the capsule rolls back up, and is
  // the plain name in every other state (including open, which may begin a
  // frame before the effect above has cleared the peek).
  const labelText = !open && peek !== null ? noteText(t, peek.note) : t('noticeCenter.label');

  // Opening reads everything, and so does anything that arrives while it is
  // open — the list is on screen, so "unread" would be a lie about notes the
  // person is looking at.
  useEffect(() => {
    if (open) useApp.getState().markNotesRead();
  }, [open, view.notes.length]);

  // Newest sits at the bottom (arrival order, like the transcript); an open
  // lands on what just happened rather than on the session's first diagnostic.
  //
  // The scroll is deferred a frame, not run in the effect body: Radix's
  // Portal commits the list a tick after `open` flips, so reading the ref
  // synchronously usually catches it still `null` and silently no-ops — which
  // is exactly why the panel used to reopen at the top every time.
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const list = listRef.current;
      if (list) list.scrollTop = list.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [open, view.notes.length]);

  // The guard lives here rather than in the caller: a capsule with nothing to
  // show is not a smaller capsule, it is no capsule, and the mount site should
  // not have to know the condition.
  if (view.notes.length === 0) return null;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <div className="nc-dock">
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            className="nc-capsule"
            data-peek={showPeek ? 'true' : undefined}
            data-peek-tone={tone ?? undefined}
            aria-label={t('noticeCenter.aria', { n: view.notes.length, unread: view.unread })}
            // Pointer only, not focus: Radix hands focus back to the trigger
            // when the popover closes, so a focus-held pause would keep the
            // next peek open for ever.
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
          >
            {/* Re-keyed per peek so a second note swings the bell again. */}
            <Bell key={showPeek ? peek.seq : 'bell'} size={13} aria-hidden />
            <span className="nc-label">{labelText}</span>
            {view.unread > 0 ? (
              <span className={view.hasWarnUnread ? 'nc-badge is-warn' : 'nc-badge'}>
                {view.unread}
              </span>
            ) : null}
          </button>
        </PopoverPrimitive.Trigger>
        {/* The peek is a line that comes and goes in a few seconds; the button's
            own name is fixed (`aria-label`), so a screen reader hears it from
            here instead. */}
        <span className="sr-only" role="status" aria-live="polite">
          {showPeek ? labelText : ''}
        </span>
      </div>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className="nc-popover"
          side="top"
          align="end"
          sideOffset={10}
          aria-label={t('noticeCenter.label')}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="nc-head">
            {t('noticeCenter.label')}
            <span className="nc-total">{view.notes.length}</span>
          </div>
          <div className="nc-list" ref={listRef}>
            {view.notes.map((note) => (
              <NoticeRow key={note.id} entry={note} />
            ))}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/**
 * One note in the popover — the row the transcript floor used to draw, moved
 * here whole. The two-source rule came with it: a runtime notice is the
 * runtime's own sentence and is displayed verbatim; a sentence this window
 * composed arrives as a code and is worded from i18n.
 */
const NOTE_TONE_CLASS: Record<NoteTone, string> = {
  degraded: ' is-degraded',
  compacted: ' is-compacted',
  image: ' is-image',
  warn: ' is-warn',
  error: ' is-error',
  info: '',
};

export function NoticeRow({ entry }: { entry: NoteEntry }) {
  const t = useT();
  const text = noteText(t, entry);
  const icon =
    entry.tone === 'degraded' ? (
      <Layers size={11} />
    ) : entry.tone === 'compacted' ? (
      <Minus size={11} />
    ) : entry.tone === 'image' ? (
      <Camera size={11} />
    ) : entry.tone === 'error' ? (
      <CircleAlert size={11} />
    ) : entry.tone === 'warn' ? (
      <AlertTriangle size={11} />
    ) : (
      <Info size={11} />
    );

  return (
    <div className={`nc-row${NOTE_TONE_CLASS[entry.tone] ?? ''}`} data-code={entry.code}>
      {icon}
      <span className="nc-text">{text}</span>
    </div>
  );
}
