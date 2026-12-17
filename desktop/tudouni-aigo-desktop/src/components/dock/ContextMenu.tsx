import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** A short muted note at the row's end (e.g. "Default"). */
  detail?: string;
  /** Ignored when `children` is set: such an item only opens its submenu. */
  onSelect: () => void;
  disabled?: boolean;
  /**
   * Keep the menu open after this item is chosen. For a two-step action (the
   * owner re-renders the same item, same `id`, as its confirmation) so the
   * second click lands on the same button and focus is not lost.
   */
  keepOpen?: boolean;
  /** Native tooltip; mostly to say why an item is disabled. */
  title?: string;
  /** Draw the item in the destructive colour (an armed delete). */
  danger?: boolean;
  /** Draw a divider above this item, to set a destructive group apart. */
  separatorBefore?: boolean;
  /** A submenu, opened by hover, click or ArrowRight. May nest. */
  children?: readonly MenuItem[];
}

export interface ContextMenuProps {
  /** Where it opens (viewport coordinates); clamped to stay on screen. */
  x: number;
  y: number;
  label: string;
  items: readonly MenuItem[];
  onClose: () => void;
}

/** Where a submenu hangs: the parent item's box, so it can sit beside it. */
interface Anchor {
  left: number;
  right: number;
  top: number;
}

/**
 * A small keyboard-operable menu for the Dock's rows.
 *
 * Portalled to `body` so the dock's `overflow: hidden` and its stacking context
 * cannot clip or bury it. Focus moves into the menu when it opens and returns to
 * where it was when it closes, so a keyboard user lands back on their row.
 *
 * Submenus are sibling panels inside the same scrim, not children of the parent
 * panel's DOM: each panel walks only its own buttons with the arrow keys, and a
 * submenu is never clipped by the panel it came from.
 */
export function ContextMenu({ x, y, label, items, onClose }: ContextMenuProps) {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const close = () => onClose();
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      if (before !== null && document.contains(before)) before.focus();
    };
    // Mount-only: `onClose` is read through the closure of the first render, and
    // the owner closes by unmounting this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    <div
      className="dock-menu-scrim"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <MenuPanel at={{ kind: 'point', x, y }} label={label} items={items} onClose={onClose} autoFocus />
    </div>,
    document.body,
  );
}

interface MenuPanelProps {
  at: { kind: 'point'; x: number; y: number } | { kind: 'beside'; anchor: Anchor };
  label: string;
  items: readonly MenuItem[];
  /** Close the whole menu. */
  onClose: () => void;
  /** Close only this submenu, back to the parent item (ArrowLeft / Escape). */
  onBack?: () => void;
  autoFocus: boolean;
}

function MenuPanel({ at, label, items, onClose, onBack, autoFocus }: MenuPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() =>
    at.kind === 'point' ? { left: at.x, top: at.y } : { left: at.anchor.right, top: at.anchor.top },
  );
  const [open, setOpen] = useState<{ id: string; anchor: Anchor; focus: boolean } | null>(null);
  const atKey = at.kind === 'point' ? `${at.x},${at.y}` : `${at.anchor.left},${at.anchor.right},${at.anchor.top}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const box = el.getBoundingClientRect();
    const fitTop = (top: number) => Math.max(4, Math.min(top, window.innerHeight - box.height - 4));
    if (at.kind === 'point') {
      setPos({ left: Math.max(4, Math.min(at.x, window.innerWidth - box.width - 4)), top: fitTop(at.y) });
    } else {
      // Right of the parent item, or flipped to its left when that runs off screen.
      const right = at.anchor.right - 2;
      const left = right + box.width + 4 > window.innerWidth ? at.anchor.left - box.width + 2 : right;
      setPos({ left: Math.max(4, left), top: fitTop(at.anchor.top - 4) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atKey, items.length]);

  useEffect(() => {
    if (autoFocus) ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openSub(item: MenuItem, button: HTMLButtonElement, focus: boolean) {
    const box = button.getBoundingClientRect();
    setOpen({ id: item.id, anchor: { left: box.left, right: box.right, top: box.top }, focus });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      e.preventDefault();
      e.stopPropagation();
      buttons[(i + buttons.length) % buttons.length]?.focus();
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (onBack) onBack();
      else onClose();
    } else if (e.key === 'ArrowLeft' && onBack) {
      e.preventDefault();
      e.stopPropagation();
      onBack();
    } else if (e.key === 'ArrowRight') {
      const button = buttons[at];
      const item = items.find((i) => i.id === button?.dataset.menuId);
      if (button && item?.children && item.children.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        openSub(item, button, true);
      }
    } else if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(buttons.length - 1);
    else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  }

  const sub = open === null ? undefined : items.find((i) => i.id === open.id);

  return (
    <>
      <div
        ref={ref}
        className="dock-menu"
        role="menu"
        aria-label={label}
        style={{ left: pos.left, top: pos.top }}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
      >
        {items.map((item) => {
          const hasSub = item.children !== undefined && item.children.length > 0;
          return (
            // A fragment per item so the divider and its button share one key.
            // The divider is not a button, so the arrow-key walk (which queries
            // buttons only) skips it without any extra bookkeeping.
            <Fragment key={item.id}>
              {item.separatorBefore === true ? <div role="separator" className="dock-menu-sep" /> : null}
              <button
                type="button"
                role="menuitem"
                data-menu-id={item.id}
                aria-haspopup={hasSub ? 'menu' : undefined}
                aria-expanded={hasSub ? open?.id === item.id : undefined}
                className={`dock-menu-item${item.danger === true ? ' is-danger' : ''}${open?.id === item.id ? ' is-open' : ''}`}
                title={item.title}
                disabled={item.disabled}
                onMouseEnter={(e) => {
                  if (hasSub) openSub(item, e.currentTarget, false);
                  else if (open !== null) setOpen(null);
                }}
                onClick={(e) => {
                  if (hasSub) {
                    openSub(item, e.currentTarget, true);
                    return;
                  }
                  if (item.keepOpen !== true) onClose();
                  item.onSelect();
                }}
              >
                {item.icon}
                <span className="dock-menu-label">{item.label}</span>
                {item.detail !== undefined && item.detail !== '' ? (
                  <span className="dock-menu-item-detail">{item.detail}</span>
                ) : null}
                {hasSub ? <ChevronRight size={12} className="dock-menu-caret" aria-hidden="true" /> : null}
              </button>
            </Fragment>
          );
        })}
      </div>
      {open !== null && sub?.children ? (
        <MenuPanel
          key={open.id}
          at={{ kind: 'beside', anchor: open.anchor }}
          label={sub.label}
          items={sub.children}
          onClose={onClose}
          onBack={() => {
            const id = open.id;
            setOpen(null);
            ref.current?.querySelector<HTMLButtonElement>(`:scope > button[data-menu-id="${CSS.escape(id)}"]`)?.focus();
          }}
          autoFocus={open.focus}
        />
      ) : null}
    </>
  );
}
