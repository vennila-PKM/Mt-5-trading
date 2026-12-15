import { TradeSubmitter, type TradeOutcome } from '@mt5/trading-core';

import { GatewayError, gatewayError, type GatewayClient } from './client';
import type { TradeResult } from './types';

const LOOKUP_TIMEOUT_MS = 5_000;

/** One for the whole app, so an order without an answer is remembered when its screen closes. */
const submitter = new TradeSubmitter();

/**
 * Sends an order or a close at most once, also when its answer gets lost; see `TradeSubmitter`.
 * @param key what the order is, including the account.
 */
export function submitTrade(client: GatewayClient, key: string, send: (requestId: string) => Promise<TradeResult>): Promise<TradeResult> {
  return submitter.submit(key, {
    send,
    async lookUp(id): Promise<TradeOutcome<TradeResult>> {
      const { state, result, error } = await client.tradeRequest(id, LOOKUP_TIMEOUT_MS);
      if (state === 'done' && result) return { state, result };
      if (state === 'refused' && error) return { state, error: gatewayError(error.status, error) };
      return { state: state === 'unknown' ? 'unknown' : 'open' };
    },
    isOpenQuestion: (err) => err instanceof GatewayError && (err.status === 0 || err.status >= 500),
  });
}
