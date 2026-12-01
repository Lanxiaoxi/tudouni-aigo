/**
 * Text size: three steps around the designed sizes.
 *
 * What is asserted is what a screenshot cannot show: that every font size in
 * the stylesheets goes through `--text-scale` (a single raw `font-size: 11px`
 * silently stays put when the setting changes), that the stylesheet maps the
 * two non-default steps to a scale on either side of 1, and that a stored value
 * the build does not know lands on Medium.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyTextSize, readTextSize, TEXT_SIZES } from '@/textSize';
import { emptyDesktopData } from '@/state/desktopData';

const here = dirname(fileURLToPath(import.meta.url));
const stylesDir = resolve(here, '..', 'src', 'styles');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('every font-size in the stylesheets follows the scale', () => {
  const stray: string[] = [];
  for (const file of walk(stylesDir).filter((f) => f.endsWith('.css'))) {
    stripComments(readFileSync(file, 'utf8'))
      .split('\n')
      .forEach((line) => {
        const m = /font-size:\s*([^;]+)/.exec(line);
        if (!m) return;
        const value = m[1].trim();
        // A token, a relative size, or an inherited one follows the scale already.
        if (/^var\(--text-/.test(value) || /^[\d.]+em$/.test(value) || value === 'inherit') return;
        if (/var\(--text-scale\)/.test(value)) return;
        stray.push(`${file.replace(stylesDir, 'styles')}: ${line.trim()}`);
      });
  }
  assert.deepEqual(stray, [], `font sizes that ignore the text-size setting:\n${stray.join('\n')}`);
});

test('the type-scale tokens are multiples of --text-scale', () => {
  const tokens = stripComments(readFileSync(resolve(stylesDir, 'tokens.css'), 'utf8'));
  for (const name of ['display', 'h1', 'h2', 'body', 'compact', 'caption', 'code']) {
    assert.match(tokens, new RegExp(`--text-${name}:\\s*calc\\([\\d.]+px \\* var\\(--text-scale\\)\\)`), name);
  }
  assert.match(tokens, /--text-scale:\s*1;/, 'Medium is scale 1: the sizes as designed');
});

test('the steps rise in order around 1, and none strays far', () => {
  const tokens = stripComments(readFileSync(resolve(stylesDir, 'tokens.css'), 'utf8'));
  const scaleOf = (step: string): number => {
    const m = new RegExp(`\\[data-text-size='${step}'\\]\\s*\\{\\s*--text-scale:\\s*([\\d.]+);`).exec(tokens);
    assert.ok(m, `${step} has a rule`);
    return Number(m[1]);
  };
  const [xs, s, l, xl] = [scaleOf('xsmall'), scaleOf('small'), scaleOf('large'), scaleOf('xlarge')];
  assert.ok(xs < s && s < 1 && 1 < l && l < xl, `order ${xs} ${s} 1 ${l} ${xl}`);
  assert.ok(xs >= 0.8 && xl <= 1.2, `range ${xs}..${xl}`);
});

test('an unknown stored value reads as Medium', () => {
  for (const ok of TEXT_SIZES) assert.equal(readTextSize(ok), ok);
  for (const bad of [undefined, null, '', 'huge', 13, true, {}]) assert.equal(readTextSize(bad), 'medium');
  assert.deepEqual([...TEXT_SIZES], ['xsmall', 'small', 'medium', 'large', 'xlarge']);
});

test('a record without the field gets Medium', () => {
  assert.equal(emptyDesktopData().textSize, 'medium');
});

test('applying a step sets the attribute, and Medium removes it', () => {
  const root = { dataset: {} as Record<string, string | undefined> } as unknown as HTMLElement;
  applyTextSize('large', root);
  assert.equal(root.dataset.textSize, 'large');
  applyTextSize('small', root);
  assert.equal(root.dataset.textSize, 'small');
  applyTextSize('medium', root);
  assert.equal('textSize' in root.dataset, false);
});
