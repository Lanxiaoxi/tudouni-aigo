/**
 * Text size: five steps around the designed sizes.
 *
 * The type scale in `tokens.css` is every size multiplied by `--text-scale`, and
 * this module is the only thing that moves it: it sets `data-text-size` on the
 * root element, and the stylesheet maps each step to a scale. Medium is the
 * sizes exactly as designed, so it is expressed as *no attribute* rather than a
 * rule that restates 1 — a build without this module renders as Medium.
 */

export type TextSize = 'xsmall' | 'small' | 'medium' | 'large' | 'xlarge';

/** What the settings row offers, smallest first. */
export const TEXT_SIZES: readonly TextSize[] = ['xsmall', 'small', 'medium', 'large', 'xlarge'];

export const DEFAULT_TEXT_SIZE: TextSize = 'medium';

/**
 * Read a stored step, refusing anything that is not one of the five. The record
 * outlives every build, so an unknown value (a hand edit, a step a later build
 * dropped) lands on the designed size rather than on an arbitrary one.
 */
export function readTextSize(raw: unknown): TextSize {
  return TEXT_SIZES.includes(raw as TextSize) ? (raw as TextSize) : DEFAULT_TEXT_SIZE;
}

/** Put the step on the document. Synchronous: computed styles follow at once. */
export function applyTextSize(size: TextSize, root: HTMLElement = document.documentElement): void {
  if (size === DEFAULT_TEXT_SIZE) delete root.dataset.textSize;
  else root.dataset.textSize = size;
}
