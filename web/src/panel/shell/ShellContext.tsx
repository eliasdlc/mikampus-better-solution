import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';

// A screen that draws its own PageHeader owns the top row on the phone (title on
// the left, sync state and Ajustes on the right). A screen that has not been
// redone yet has no header, so the shell draws a slim top bar for it. The page
// header tells the shell it is there; the shell hides its own bar. Layout
// effects, so the bar never paints for one frame and disappears.

type ShellState = {
  headerClaimed: boolean;
  claimHeader: () => () => void;
  /** Opens the command palette (the phone controls and the sidebar both call it). */
  openSearch: () => void;
};

const Context = createContext<ShellState>({ headerClaimed: false, claimHeader: () => () => {}, openSearch: () => {} });

export function ShellProvider({ children, onSearch }: { children: ReactNode; onSearch: () => void }) {
  const [claims, setClaims] = useState(0);
  // Stable identity: PageHeader's effect depends on it, and a new function on
  // every claim would claim, re-render and unclaim forever.
  const claimHeader = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const value = useMemo<ShellState>(
    () => ({ headerClaimed: claims > 0, claimHeader, openSearch: onSearch }),
    [claims, claimHeader, onSearch]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useShell(): ShellState {
  return useContext(Context);
}

/** Called by PageHeader: while it is mounted the shell hides its own phone bar. */
export function useClaimHeader(): void {
  const { claimHeader } = useShell();
  useLayoutEffect(() => claimHeader(), [claimHeader]);
}
