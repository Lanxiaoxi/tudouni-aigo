import type { TKey } from '@/i18n';

/** The status word's catalogue key. `missing` is a Track the runtime can no
 *  longer find; `broken` is one whose `track.json` could not be read. */
export function trackStatusKey(status: 'active' | 'paused' | 'archived' | 'missing' | 'broken'): TKey {
  return `track.status.${status}` as TKey;
}

/** The status mark: filled for active, ringed for paused, hollow for the rest.
 *  Colour never carries it alone — the class also changes the shape. */
export function TrackStatusDot({ status }: { status: 'active' | 'paused' | 'archived' | 'missing' | 'broken' }) {
  return <span className={`trk-dot is-${status}`} aria-hidden />;
}
