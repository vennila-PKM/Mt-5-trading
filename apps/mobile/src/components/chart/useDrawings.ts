import { useCallback, useEffect, useState } from 'react';
import { MAX_DRAWINGS, type Drawing } from '@mt5/trading-core';

import { loadDrawings, saveDrawings } from '@/gateway/storage';

export interface DrawingsStore {
  list: Drawing[];
  /** Replaces the list; `save: false` while a drawing is still being dragged. */
  change(edit: (list: Drawing[]) => Drawing[], save?: boolean): void;
}

const NONE: Drawing[] = [];

/** The trader's drawings on one symbol, on every timeframe, kept on the phone. */
export function useDrawings(symbol: string | undefined): DrawingsStore {
  const [state, setState] = useState<{ symbol: string; list: Drawing[] } | null>(null);

  useEffect(() => {
    if (!symbol) return;
    let active = true;
    loadDrawings(symbol)
      .catch(() => NONE)
      .then((list) => active && setState({ symbol, list }));
    return () => {
      active = false;
    };
  }, [symbol]);

  const loaded = state && state.symbol === symbol ? state : null;

  const change = useCallback(
    (edit: (list: Drawing[]) => Drawing[], save = true) => {
      if (!loaded) return; // not read yet: saving now would lose what is stored
      const list = edit(loaded.list).slice(-MAX_DRAWINGS);
      setState({ symbol: loaded.symbol, list });
      if (save) saveDrawings(loaded.symbol, list).catch(() => undefined);
    },
    [loaded],
  );

  return { list: loaded?.list ?? NONE, change };
}
