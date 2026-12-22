import { useEffect, useState, type ReactNode } from 'react';
import { CommandPalette } from './CommandPalette.tsx';
import { AgentStatusBar } from './AgentStatus.tsx';
import { PanelShell } from '../panel/shell/PanelShell.tsx';

// The shell of the app is the Panel navigation (web/src/panel/shell): a 248 px
// sidebar from 1024 px, a floating bar of four destinations below it, keys 1 to
// 4. This file keeps what is not navigation: the command palette (Ctrl+K) and the
// agent status bar, and hands the rest to the shell.
//
// Mounting a screen is not a reason to go to the portal: the agent tick decides
// what is stale and the sync state in the shell is the explicit gesture.
export function Layout({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false);

  // The shortcut listens on the window, not in a component: it opens wherever
  // you are. Ctrl+K for Linux and Windows, the same gesture as Cmd+K.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <PanelShell onSearch={() => setPaletteOpen(true)}>
      <AgentStatusBar />
      {children}
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </PanelShell>
  );
}
