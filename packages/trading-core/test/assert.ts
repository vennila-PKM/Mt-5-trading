import assert from 'node:assert/strict';

export const eq = (actual: unknown, expected: unknown): void => assert.deepStrictEqual(actual, expected);

export const throws = (fn: () => unknown): void => assert.throws(fn);

/** Float comparison to 2 decimal places, the same default precision as Jest's toBeCloseTo. */
export const closeTo = (actual: number, expected: number, digits = 2): void => {
  const tolerance = 10 ** -digits / 2;
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${actual} to be close to ${expected}`);
};
