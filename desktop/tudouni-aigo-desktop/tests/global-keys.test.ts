/**
 * The one global key whose failure is quiet and permanent: a reload.
 *
 * Every other shortcut this window swallows opens or closes something, and a
 * missed one is noticed immediately. A refresh is the opposite — the screen
 * comes back looking normal, and what was lost (the transcript on screen, the
 * draft, the input history) is gone without a word. The child that was running
 * is not killed either; it keeps working unseen.
 *
 * So the modifier combinations are asserted rather than trusted: the handler
 * used to skip the whole rule when Shift was held, which left WebView2's
 * **hard** reload (`Ctrl+Shift+R`) as an undocumented escape hatch.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBoardKey, isReloadKey } from '@/hooks/useGlobalKeys';

function key(name: string, mods: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}) {
  return {
    key: name,
    ctrlKey: mods.ctrl === true,
    metaKey: mods.meta === true,
    shiftKey: mods.shift === true,
  };
}

function altKey(
  name: string,
  mods: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean; code?: string } = {},
) {
  return {
    ...key(name, mods),
    code: mods.code,
    altKey: mods.alt !== false,
  };
}

test('F5 is swallowed with and without modifiers', () => {
  assert.equal(isReloadKey(key('F5')), true);
  assert.equal(isReloadKey(key('F5', { shift: true })), true);
  assert.equal(isReloadKey(key('F5', { ctrl: true, shift: true })), true);
});

test('Ctrl/Cmd+R and Ctrl/Cmd+P are swallowed, and Shift is not an exception', () => {
  for (const name of ['r', 'R', 'p', 'P']) {
    assert.equal(isReloadKey(key(name, { ctrl: true })), true, `Ctrl+${name}`);
    assert.equal(isReloadKey(key(name, { meta: true })), true, `Cmd+${name}`);
    // The regression this suite exists for: WebView2's refresh-without-cache.
    assert.equal(
      isReloadKey(key(name, { ctrl: true, shift: true })),
      true,
      `Ctrl+Shift+${name}`,
    );
    assert.equal(
      isReloadKey(key(name, { meta: true, shift: true })),
      true,
      `Cmd+Shift+${name}`,
    );
  }
});

test('the same letters without a modifier stay ordinary typing', () => {
  for (const name of ['r', 'R', 'p', 'P', 'f', 'F']) {
    assert.equal(isReloadKey(key(name)), false, name);
    assert.equal(isReloadKey(key(name, { shift: true })), false, `Shift+${name}`);
    const letter = name.toLowerCase();
    assert.equal(
      isReloadKey(key(name, { ctrl: true })),
      letter === 'r' || letter === 'p',
      `Ctrl+${name}`,
    );
  }
});

test('Ctrl+F is not a reload key any more: it is the transcript find', () => {
  assert.equal(isReloadKey(key('f', { ctrl: true })), false);
  assert.equal(isReloadKey(key('F', { ctrl: true, shift: true })), false);
});

test('Ctrl+N is not a reload key: it is the new-session shortcut', () => {
  assert.equal(isReloadKey(key('n', { ctrl: true })), false);
  assert.equal(isReloadKey(key('n', { meta: true })), false);
  // Shift must not route it to a different claim either.
  assert.equal(isReloadKey(key('n', { ctrl: true, shift: true })), false);
});

/* ---- Alt+`: the session board's key ---- */

test('Alt+` is the board key, by key or by physical code', () => {
  assert.equal(isBoardKey(altKey('`')), true);
  // A layout that needs a dead key for the backtick reports `Dead`, but the
  // physical key is still Backquote.
  assert.equal(isBoardKey(altKey('Dead', { code: 'Backquote' })), true);
});

test('the board key needs Alt, and nothing else held', () => {
  assert.equal(isBoardKey(altKey('`', { alt: false })), false, 'a bare backtick is typing');
  // AltGr arrives as Ctrl+Alt on Windows: that is a layout typing a character.
  assert.equal(isBoardKey(altKey('`', { ctrl: true })), false, 'Ctrl+Alt is AltGr');
  assert.equal(isBoardKey(altKey('`', { meta: true })), false);
  // Alt+Shift is the OS input-language switch.
  assert.equal(isBoardKey(altKey('`', { shift: true })), false);
});

test('the board key does not claim other Alt combinations or the Dock terminal key', () => {
  assert.equal(isBoardKey(altKey('Tab')), false);
  assert.equal(isBoardKey(altKey('1')), false);
  // Ctrl+` is the Dock terminal's, and must stay the Dock's.
  assert.equal(isBoardKey(altKey('`', { alt: false, ctrl: true })), false);
});

