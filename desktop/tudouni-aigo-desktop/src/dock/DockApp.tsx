import { useEffect } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

import { useApp } from '@/state/store';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { WorkspaceDock } from '@/components/dock/WorkspaceDock';
import { useDockCapabilities } from '@/components/dock/useDockCapabilities';
import { useWindowWidth } from '@/components/dock/useDockMeasure';
import { terminalHosts } from '@/components/dock/terminal/hostManager';
import { clearExplorerHover, explorerDropAt } from '@/components/dock/explorer/explorerDrop';
import { dockColumns, type DockLayout } from '@/state/workspaceDock/budget';
import { matchDockShortcut } from '@/state/workspaceDock/shortcuts';
import { isReloadKey } from '@/hooks/useGlobalKeys';
import { applySystemTheme, watchSystemTheme } from '@/theme';
import { applyTextSize } from '@/textSize';
import { isHosted } from '@/runtime/tauri';
import { DockTitleBar } from './DockTitleBar';

/** The whole window is the dock: one column, as wide as the window. */
function windowLayout(width: number): DockLayout {
  return {
    placement: 'docked',
    width,
    minWidth: width,
    maxWidth: width,
    dropRightRail: false,
    narrowLeftRail: false,
    columns: dockColumns(width),
  };
}

/**
 * The detached dock window's keys: reloads are swallowed (a reload would lose
 * the terminals' views; the context and the ring buffer would bring them back,
 * but there is no reason to pay that), and the four Dock shortcuts work as in
 * the main window — including inside a terminal.
 */
function useDockWindowKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isReloadKey(e)) {
        e.preventDefault();
        return;
      }
      const dockKey = matchDockShortcut(e);
      if (dockKey === null) return;
      e.preventDefault();
      // Also inside a terminal: every other key stays the terminal's.
      useApp.getState().runDockShortcut(dockKey);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * OS files dropped onto the file tree. There is no composer in this window, so
 * a drop anywhere else does nothing (§9).
 */
function useDockWindowFileDrop(): void {
  useEffect(() => {
    if (!isHosted()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const mod = await import('@tauri-apps/api/webview');
        const off = await mod.getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === 'leave') {
            clearExplorerHover();
            return;
          }
          const onTree = explorerDropAt(payload.position);
          if (payload.type === 'enter' || payload.type === 'over') {
            if (onTree !== null) onTree.handler.hover(onTree.target);
            else clearExplorerHover();
            return;
          }
          clearExplorerHover();
          const paths = payload.paths ?? [];
          if (onTree !== null && paths.length > 0) onTree.handler.drop(onTree.target, paths);
        });
        if (disposed) off();
        else unlisten = off;
      } catch {
        /* Not hosted: nothing to drop. */
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

export function DockApp() {
  useDockWindowKeys();
  useDockWindowFileDrop();

  useEffect(() => {
    applySystemTheme();
    return watchSystemTheme();
  }, []);

  const textSize = useApp((s) => s.textSize);
  useEffect(() => {
    applyTextSize(textSize);
    terminalHosts.refreshAppearance();
  }, [textSize]);

  const width = useWindowWidth();
  const capabilities = useDockCapabilities();

  return (
    <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={240}>
      <ErrorBoundary>
        <div className="dock-window">
          <DockTitleBar />
          <WorkspaceDock layout={windowLayout(width)} capabilities={capabilities} detached />
        </div>
      </ErrorBoundary>
    </TooltipPrimitive.Provider>
  );
}
