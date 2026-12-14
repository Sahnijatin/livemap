import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { gzipJson, jsonSlices } from '../../src/history/json.js';

/** A project-state-like value with `n` files, each with some symbols. */
function bigState(n: number) {
  return {
    root: '/p', name: 'p', indexing: false,
    files: Array.from({ length: n }, (_, i) => ({
      path: `src/dir${i % 50}/file${i}.ts`, lang: 'typescript', size: 1000 + i, lines: 40,
      symbols: Array.from({ length: 12 }, (_, k) => ({ name: `sym${k}_${i}`, kind: 'function', line: k * 3, exported: k % 2 === 0 })),
      imports: { local: [`src/dir${(i + 1) % 50}/file${i + 1}.ts`], external: ['react'] }, routes: [], entities: [], env: [], flags: {},
    })),
    domain: { routes: [{ method: 'GET', path: '/a' }], tables: [], counts: { routes: 1 } },
    summaries: { status: { state: 'off' }, files: Object.assign(Object.create(null) as object, { constructor: { hash: 'h', summary: 's' } }) },
  };
}

describe('jsonSlices', () => {
  it('joins to the same text as JSON.stringify, also for what JSON leaves out or writes as null', () => {
    const odd = {
      a: undefined, b: () => 1, c: Symbol('x'), d: null, e: [undefined, () => 1, Symbol('y'), 1, 'two', null, [], {}],
      f: { g: { h: { i: { j: [1, { k: undefined, l: 'm' }] } } } }, n: new Date(0), o: 'q" \n', p: -0, r: NaN, s: Infinity,
      t: Object.assign(Object.create(null) as object, { __proto__: 1, x: 2 }),
    };
    for (const v of [odd, bigState(30), [], {}, 'text', 3, null, [[[[1]]]]]) {
      expect([...jsonSlices(v)].join('')).toBe(JSON.stringify(v));
      // Every leaf in a slice of its own.
      expect([...jsonSlices(v, 0)].join('')).toBe(JSON.stringify(v));
    }
  });

  it('cuts a large value into many slices', () => {
    expect([...jsonSlices(bigState(200), 0)].length).toBeGreaterThan(200);
  });
});

describe('gzipJson (#17)', () => {
  it('round-trips through gunzip', async () => {
    const v = bigState(500);
    const gz = await gzipJson(v);
    expect(JSON.parse(zlib.gunzipSync(gz).toString('utf8'))).toEqual(JSON.parse(JSON.stringify(v)));
  });

  it('does not block the event loop for long while serializing a large state', async () => {
    const v = bigState(40_000);
    const t0 = performance.now();
    const whole = JSON.stringify(v);
    const sync = performance.now() - t0;
    expect(whole.length).toBeGreaterThan(30_000_000);
    // A ticker on the event loop: the longest it waits is the longest the serializer held it.
    let worst = 0;
    let last = performance.now();
    let on = true;
    const tick = () => {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
      if (on) setImmediate(tick);
    };
    setImmediate(tick);
    const gz = await gzipJson(v);
    on = false;
    console.log(`[gzipJson] JSON.stringify ${sync.toFixed(0)} ms, longest event loop wait ${worst.toFixed(0)} ms`);
    expect(gz.length).toBeGreaterThan(0);
    // Held for the whole serialization before; now for a slice at a time. Relative, so a loaded machine slows both.
    expect(worst).toBeLessThan(sync / 3);
  }, 60_000);
});
