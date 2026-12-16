import { useCallback, useEffect, useRef, useState } from 'react';
import { applyTick, barsToRefresh, hasHoles, mergeBars, mergeNewest, type ChartBar, type TimeframeId } from '@mt5/trading-core';

import { errorMessage, GatewayError } from '@/gateway/client';
import { useGateway } from '@/gateway/GatewayProvider';

const FIRST_PAGE = 300;
const PAGE = 500;
const MAX_BARS = 5000;
/** At most one "fetch the newest bars" request per this many ms, whatever the tick rate. */
const REFRESH_GAP_MS = 2000;
/** Most bars fetched to catch up after a pause. */
const MAX_REFRESH = 1000;
/**
 * The terminal answers at once from the history it has on disk, and downloads what is missing after
 * that. So when the first answer has holes, ask again this much later, until they are gone.
 */
const RECHECK_MS = [2000, 5000, 15_000];

/**
 * Bars of one symbol and timeframe, kept live from the tick stream. A component that changes either
 * must remount (give it a key), so bars of one are never shown as those of another.
 */
export function useBars(symbol: string, timeframe: TimeframeId): { bars: ChartBar[] | null; error: string | null; retry(): void; loadOlder(): void } {
  const { client, quotes, addStreamSymbol } = useGateway();
  const [bars, setBars] = useState<ChartBar[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const barsRef = useRef<ChartBar[]>([]);
  const busy = useRef({ older: false, newest: false, exhausted: false, lastRefresh: 0 });

  const show = useCallback((next: ChartBar[]) => {
    barsRef.current = next;
    setBars(next);
  }, []);

  useEffect(() => addStreamSymbol(symbol), [symbol, addStreamSymbol]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const recheck = (attempt: number) => {
      if (attempt >= RECHECK_MS.length || !hasHoles(barsRef.current, timeframe)) return;
      timer = setTimeout(() => {
        client
          .rates(symbol, timeframe, FIRST_PAGE)
          .then((list) => active && show(mergeBars(barsRef.current, list)))
          .catch(() => undefined)
          .finally(() => active && recheck(attempt + 1));
      }, RECHECK_MS[attempt]);
    };
    client
      .rates(symbol, timeframe, FIRST_PAGE)
      .then((list) => {
        if (!active) return;
        show(list);
        recheck(0);
      })
      .catch((err) => active && setError(errorMessage(err)));
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, symbol, timeframe, show, attempt]);

  // Each tick moves the newest bar; a tick past it fetches the bars the server has opened since.
  useEffect(
    () =>
      quotes.subscribe(symbol, () => {
        const q = quotes.get(symbol);
        if (!q || barsRef.current.length === 0) return;
        const result = applyTick(barsRef.current, q.bid, q.time, timeframe);
        if (result.changed) show(result.bars);
        const state = busy.current;
        if (result.needsRefresh && client && !state.newest && Date.now() - state.lastRefresh > REFRESH_GAP_MS) {
          state.newest = true;
          state.lastRefresh = Date.now();
          client
            .rates(symbol, timeframe, barsToRefresh(barsRef.current.at(-1)!.time, q.time, timeframe, MAX_REFRESH))
            .then((newest) => {
              const had = barsRef.current;
              const next = mergeNewest(had, newest);
              if (next[0]?.time !== had[0]?.time) state.exhausted = false; // older bars were dropped: they can be loaded again
              show(next);
            })
            .catch(() => undefined)
            .finally(() => {
              state.newest = false;
            });
        }
      }),
    [quotes, symbol, timeframe, client, show],
  );

  const loadOlder = useCallback(() => {
    const state = busy.current;
    const have = barsRef.current.length;
    if (!client || state.older || state.exhausted || have === 0) return;
    if (have >= MAX_BARS) {
      state.exhausted = true;
      return;
    }
    state.older = true;
    const oldest = barsRef.current[0]!.time;
    client
      .rates(symbol, timeframe, PAGE, have)
      .then((older) => {
        // Catching up may have dropped old bars meanwhile; these would then leave a hole.
        if (barsRef.current[0]?.time !== oldest) return;
        const merged = mergeBars(older, barsRef.current);
        if (merged.length === have) state.exhausted = true;
        show(merged);
      })
      .catch((err) => {
        // MT5 has no older bars: stop asking. After a connection problem, scrolling back asks again.
        if (err instanceof GatewayError && err.body?.error === 'terminal' && (err.body.code ?? 0) > -10000) state.exhausted = true;
      })
      .finally(() => {
        state.older = false;
      });
  }, [client, symbol, timeframe, show]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return { bars, error, retry, loadOlder };
}
