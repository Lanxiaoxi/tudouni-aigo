import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrackStatus } from '@/protocol/types';

/** A card in flight. `over` is the lane under the pointer, if any. */
export interface TrackDragState {
  trackId: string;
  status: TrackStatus;
  title: string;
  pointerId: number;
  x: number;
  y: number;
  width: number;
  over: TrackStatus | null;
}

/** How far the pointer must travel before a press becomes a drag; below it the
 *  press is still a click, so a card can be opened without lifting it. */
const DRAG_THRESHOLD = 5;
/** Distance from the scroller's edge that starts auto-scroll, and its speed. */
const EDGE_PX = 48;
const EDGE_SPEED = 14;
/** A drag ends with a pointerup that some browsers also turn into a click on
 *  the card; clicks this soon after a drag are the drag's own. */
const CLICK_GUARD_MS = 120;

/**
 * The Tracks board's drag gesture.
 *
 * Pointer events rather than HTML5 drag-and-drop for the same reason as the
 * Ticket board: inside the WebView a `dragstart` shares the OS file-drop
 * channel and reports no usable coordinates. The gesture decides nothing: it
 * reports which lane a card was released over and the caller runs the same
 * Track lifecycle actions the card's menu runs.
 */
export function useTrackDrag(onDrop: (trackId: string, to: TrackStatus) => void, enabled: boolean) {
  const [drag, setDrag] = useState<TrackDragState | null>(null);
  const dragRef = useRef<TrackDragState | null>(null);
  dragRef.current = drag;
  /** A press that has not travelled far enough yet. A ref, so a plain click
   *  leaves no React state behind. */
  const pending = useRef<Omit<TrackDragState, 'over'> | null>(null);
  const lastDragEnd = useRef(0);
  /** The scroller holding the lanes; lanes are the `[data-lane]` inside it. */
  const lanesRef = useRef<HTMLDivElement>(null);

  const laneAt = useCallback((x: number, y: number): TrackStatus | null => {
    const root = lanesRef.current;
    if (root === null) return null;
    for (const lane of root.querySelectorAll<HTMLElement>('[data-lane]')) {
      const box = lane.getBoundingClientRect();
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        return lane.dataset.lane as TrackStatus;
      }
    }
    return null;
  }, []);

  const autoScroll = useCallback((x: number, y: number) => {
    const root = lanesRef.current;
    if (root === null) return;
    const box = root.getBoundingClientRect();
    if (y < box.top || y > box.bottom || x < box.left || x > box.right) return;
    if (x - box.left < EDGE_PX) root.scrollLeft -= EDGE_SPEED;
    else if (box.right - x < EDGE_PX) root.scrollLeft += EDGE_SPEED;
    if (y - box.top < EDGE_PX) root.scrollTop -= EDGE_SPEED;
    else if (box.bottom - y < EDGE_PX) root.scrollTop += EDGE_SPEED;
  }, []);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>, card: { id: string; status: TrackStatus; title: string }) => {
      if (event.button !== 0 || pending.current !== null || !enabled) return;
      pending.current = {
        trackId: card.id,
        status: card.status,
        title: card.title,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        width: event.currentTarget.getBoundingClientRect().width,
      };
    },
    [enabled],
  );

  /** True right after a drag ended: the card's own click must not open it. */
  const justDragged = useCallback(() => performance.now() - lastDragEnd.current < CLICK_GUARD_MS, []);

  useEffect(() => {
    function move(event: PointerEvent): void {
      const start = pending.current;
      if (start !== null && start.pointerId === event.pointerId) {
        const far =
          Math.abs(event.clientX - start.x) >= DRAG_THRESHOLD || Math.abs(event.clientY - start.y) >= DRAG_THRESHOLD;
        if (!far) return;
        pending.current = null;
        // The press may have started selecting the card's text; a half-selected
        // title dragged across the board says the wrong thing.
        window.getSelection()?.removeAllRanges();
        setDrag({ ...start, x: event.clientX, y: event.clientY, over: laneAt(event.clientX, event.clientY) });
        return;
      }
      const inFlight = dragRef.current;
      if (inFlight === null || inFlight.pointerId !== event.pointerId) return;
      const over = laneAt(event.clientX, event.clientY);
      setDrag({ ...inFlight, x: event.clientX, y: event.clientY, over });
      autoScroll(event.clientX, event.clientY);
    }

    function up(event: PointerEvent): void {
      if (pending.current !== null && pending.current.pointerId === event.pointerId) {
        pending.current = null;
        return;
      }
      // Decided from the ref before any state is written: running the drop
      // inside a state updater would fire it twice under StrictMode.
      const current = dragRef.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      lastDragEnd.current = performance.now();
      setDrag(null);
      const lane = laneAt(event.clientX, event.clientY);
      if (lane !== null && lane !== current.status) onDrop(current.trackId, lane);
    }

    function cancel(event: PointerEvent): void {
      if (pending.current?.pointerId === event.pointerId) pending.current = null;
      const current = dragRef.current;
      if (current !== null && current.pointerId === event.pointerId) {
        lastDragEnd.current = performance.now();
        setDrag(null);
      }
    }

    function key(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      if (pending.current === null && dragRef.current === null) return;
      // Capture and stop it: the window's Esc closes the board, and a card in
      // flight is the nearer thing to cancel.
      event.preventDefault();
      event.stopPropagation();
      pending.current = null;
      if (dragRef.current !== null) lastDragEnd.current = performance.now();
      setDrag(null);
    }

    // `pointerup` outside the window never arrives; losing focus is the signal
    // that always precedes it.
    function blur(): void {
      pending.current = null;
      if (dragRef.current !== null) setDrag(null);
    }

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', blur);
    };
  }, [autoScroll, laneAt, onDrop]);

  return { drag, lanesRef, onPointerDown, justDragged };
}
