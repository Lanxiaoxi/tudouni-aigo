import { useEffect, useState } from 'react';
import { Minus, PanelRightClose, Square, X } from 'lucide-react';
import { useT } from '@/i18n/useT';
import { Logo } from '@/components/ui/Logo';
import { Tip } from '@/components/ui/kit';
import { useActiveWorkspaceKey } from '@/state/workspaceDock/selectors';
import { dockWindowOps } from '@/state/workspaceDock/windowRole';

/**
 * The detached dock window's self-drawn title bar (D6): the same `.titlebar`
 * and `.wincontrols` as the main window, plus "dock back in" (D8).
 *
 * X does **not** call the window's own `close()`: it runs the dock's close flow
 * (hand the terminals back, tell the main window), which ends with the main
 * window destroying this one (dock-detached-window.md §4.3).
 */
async function currentWindow() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return null;
  try {
    const mod = await import('@tauri-apps/api/window');
    return mod.getCurrentWindow();
  } catch {
    return null;
  }
}

/** The last segment of a root, for the title (either separator). */
function baseName(root: string): string {
  const trimmed = root.replace(/[\\/]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return at >= 0 ? trimmed.slice(at + 1) || trimmed : trimmed;
}

export function DockTitleBar() {
  const t = useT();
  const workspace = useActiveWorkspaceKey();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const win = await currentWindow();
      if (win === null || cancelled) return;
      setMaximized(await win.isMaximized());
      unlisten = await win.onResized(async () => setMaximized(await win.isMaximized()));
      if (cancelled) unlisten();
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const name = workspace ? baseName(workspace.root) : t('dock.window.noWorkspace');

  useEffect(() => {
    document.title = `${name} · ${t('dock.window.title')}`;
  }, [name, t]);

  return (
    <div className="titlebar" data-tauri-drag-region>
      <Logo size={14} dragRegion />
      <span className="tb-title" data-tauri-drag-region>
        {t('dock.window.title')}
      </span>
      <span className="tb-subtitle" data-tauri-drag-region title={workspace?.root}>
        {name}
      </span>

      <div className="wincontrols">
        <Tip label={t('dock.dockIn')}>
          <button
            type="button"
            className="wc"
            aria-label={t('dock.dockIn')}
            onClick={() => dockWindowOps().dockIn()}
          >
            <PanelRightClose size={13} />
          </button>
        </Tip>
        <button
          type="button"
          className="wc"
          aria-label={t('titlebar.minimize')}
          onClick={() => void currentWindow().then((w) => w?.minimize())}
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          className="wc"
          aria-label={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
          onClick={() => void currentWindow().then((w) => w?.toggleMaximize())}
        >
          <Square size={11} />
        </button>
        <button
          type="button"
          className="wc wc-close"
          aria-label={t('titlebar.close')}
          onClick={() => dockWindowOps().close()}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
