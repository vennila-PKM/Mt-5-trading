/**
 * Sends an order (or a close) so that a lost answer cannot turn into a second one.
 *
 * Each order gets an id, which the gateway sends to the trade server only once. When the answer does
 * not arrive, the gateway is asked what became of that id. If that stays open too, the trader is told
 * so, and the same order sent again within REUSE_MS goes out under the same id.
 *
 * No I/O here: sending, asking, the clock and waiting are passed in.
 */

export const REUSE_MS = 10 * 60_000;
export const LOOKUP_FOR_MS = 12_000;
export const LOOKUP_GAP_MS = 1_500;

/** The order may or may not have been executed. */
export class UnconfirmedTradeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnconfirmedTradeError';
  }
}

export const MAY_HAVE_GONE_THROUGH =
  'No confirmation from the gateway: this may have gone through. Check your positions and history first. If it is not there, you can try again; the same order is not sent twice.';
export const NOT_RECEIVED = 'The connection failed before this reached the gateway, so it was not sent. You can try again.';

/**
 * What the gateway says about an id. `unknown`: it never saw it and MT5 has no such order.
 * `open`: still running, or MT5 gave no answer. `null`: the gateway could not be asked.
 */
export type TradeOutcome<T> = { state: 'done'; result: T } | { state: 'refused'; error: Error } | { state: 'unknown' } | { state: 'open' } | null;

export interface TradeSender<T> {
  send(requestId: string): Promise<T>;
  lookUp(requestId: string): Promise<TradeOutcome<T>>;
  /** True for an error that does not say what became of the order, such as no answer at all. */
  isOpenQuestion(error: unknown): boolean;
}

interface Environment {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realEnvironment: Environment = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function newId(now: number): string {
  const random = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${now.toString(36)}-${random()}${random()}`;
}

export class TradeSubmitter {
  /** Orders without a known outcome, by what they were for. */
  private readonly unconfirmed = new Map<string, { id: string; since: number }>();
  private readonly env: Environment;

  constructor(env: Environment = realEnvironment) {
    this.env = env;
  }

  /** @param key everything that makes it this order: account, symbol, type, volume, prices. */
  async submit<T>(key: string, sender: TradeSender<T>): Promise<T> {
    const open = this.unconfirmed.get(key);
    const id = open && this.env.now() - open.since < REUSE_MS ? open.id : newId(this.env.now());
    try {
      const result = await sender.send(id);
      this.unconfirmed.delete(key);
      return result;
    } catch (error) {
      if (!sender.isOpenQuestion(error)) {
        this.unconfirmed.delete(key);
        throw error;
      }
    }
    this.unconfirmed.set(key, { id, since: this.env.now() });
    const outcome = await this.findOut(id, sender);
    this.unconfirmed.delete(key);
    if (outcome.state === 'refused') throw outcome.error;
    return outcome.result;
  }

  private async findOut<T>(id: string, sender: TradeSender<T>) {
    const until = this.env.now() + LOOKUP_FOR_MS;
    let unseen = 0;
    while (this.env.now() < until) {
      const outcome = await sender.lookUp(id).catch(() => null);
      if (outcome?.state === 'done' || outcome?.state === 'refused') return outcome;
      // Asked twice, in case the order was only just behind the first question.
      unseen = outcome?.state === 'unknown' ? unseen + 1 : 0;
      if (unseen >= 2) throw new UnconfirmedTradeError(NOT_RECEIVED);
      await this.env.sleep(LOOKUP_GAP_MS);
    }
    throw new UnconfirmedTradeError(MAY_HAVE_GONE_THROUGH);
  }
}
