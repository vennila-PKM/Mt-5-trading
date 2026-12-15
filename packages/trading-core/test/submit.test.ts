import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from './assert.ts';
import { MAY_HAVE_GONE_THROUGH, NOT_RECEIVED, REUSE_MS, TradeSubmitter, UnconfirmedTradeError, type TradeOutcome } from '../src/index.ts';

const LOST = new Error('no answer');

/** A clock that only moves when something waits, and a gateway that places each id at most once. */
function setup() {
  let time = 1_000_000;
  const env = { now: () => time, sleep: async (ms: number) => void (time += ms) };
  const ids: string[] = [];
  const placed = new Set<string>();
  const sender = (send: (id: string) => Promise<string>, lookUp: (id: string) => Promise<TradeOutcome<string>> = async () => null) => ({
    send: (id: string) => (ids.push(id), send(id)),
    lookUp,
    isOpenQuestion: (e: unknown) => e === LOST,
  });
  const reaches = async (id: string) => (placed.add(id), 'filled');
  const answerLost = async (id: string): Promise<string> => {
    placed.add(id);
    throw LOST;
  };
  const neverArrives = async (): Promise<string> => {
    throw LOST;
  };
  return { submitter: new TradeSubmitter(env), sender, ids, placed, reaches, answerLost, neverArrives, pass: (ms: number) => (time += ms) };
}

const unconfirmed = (message: string) => (e: unknown) => e instanceof UnconfirmedTradeError && e.message === message;

describe('TradeSubmitter', () => {
  it('gives separate orders separate ids', async () => {
    const t = setup();
    eq(await t.submitter.submit('buy', t.sender(t.reaches)), 'filled');
    await t.submitter.submit('buy', t.sender(t.reaches));
    eq(new Set(t.ids).size, 2);
    assert.ok(t.ids.every((id) => /^[A-Za-z0-9_-]{8,64}$/.test(id)), t.ids.join());
  });

  it('reports the fill when only the answer was lost', async () => {
    const t = setup();
    const lookUp = async (id: string): Promise<TradeOutcome<string>> => (t.placed.has(id) ? { state: 'done', result: 'found' } : { state: 'unknown' });
    eq(await t.submitter.submit('buy', t.sender(t.answerLost, lookUp)), 'found');
  });

  it('sends the same order under the same id after an open question', async () => {
    const t = setup();
    await assert.rejects(t.submitter.submit('buy', t.sender(t.answerLost)), unconfirmed(MAY_HAVE_GONE_THROUGH));
    await t.submitter.submit('buy', t.sender(t.reaches));
    eq(t.placed.size, 1);
    // Settled now: the next one is a new order.
    await t.submitter.submit('buy', t.sender(t.reaches));
    eq(t.placed.size, 2);
  });

  it('does not mix up different orders, or reuse an old id', async () => {
    const t = setup();
    await assert.rejects(t.submitter.submit('buy 0.1', t.sender(t.answerLost)));
    await t.submitter.submit('buy 0.2', t.sender(t.reaches));
    t.pass(REUSE_MS);
    await t.submitter.submit('buy 0.1', t.sender(t.reaches));
    eq(new Set(t.ids).size, 3);
  });

  it('says so when the order never arrived, after asking twice', async () => {
    const t = setup();
    let asked = 0;
    const lookUp = async (): Promise<TradeOutcome<string>> => (asked++, { state: 'unknown' });
    await assert.rejects(t.submitter.submit('buy', t.sender(t.neverArrives, lookUp)), unconfirmed(NOT_RECEIVED));
    eq(asked, 2);
  });

  it('keeps asking while the order is still open or the gateway is out of reach', async () => {
    const t = setup();
    const answers: TradeOutcome<string>[] = [null, { state: 'open' }, { state: 'unknown' }, { state: 'open' }, { state: 'done', result: 'late' }];
    eq(await t.submitter.submit('buy', t.sender(t.answerLost, async () => answers.shift()!)), 'late');
  });

  it('passes on a refusal, found directly or by asking, and then starts afresh', async () => {
    const t = setup();
    const refusal = new Error('no money');
    await assert.rejects(t.submitter.submit('buy', t.sender(async () => Promise.reject(refusal))), refusal);
    await assert.rejects(t.submitter.submit('buy', t.sender(t.answerLost, async () => ({ state: 'refused', error: refusal }))), refusal);
    await t.submitter.submit('buy', t.sender(t.reaches));
    eq(new Set(t.ids).size, 3);
  });

  it('copes with a lookup that fails', async () => {
    const t = setup();
    await assert.rejects(t.submitter.submit('buy', t.sender(t.answerLost, () => Promise.reject(new Error('offline')))), unconfirmed(MAY_HAVE_GONE_THROUGH));
  });
});
