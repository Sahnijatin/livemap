import { describe, expect, it } from 'vitest';
import { UsedByIndex, buildUsedBy } from '../../src/engine/usedby.js';
import { applyUsedByDelta } from '../../src/shared/state.js';
import type { CodeSymbol, FileModel } from '../../src/shared/types.js';

/** A tiny deterministic PRNG, so a failing sequence can be replayed from its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const NAMES = ['alpha', 'beta', 'gamma', 'delta', 'eps', '$q', 'zeta'];
const sym = (name: string, exported: boolean): CodeSymbol => ({ name, qname: name, kind: 'function', signature: name, line: 1, endLine: 1, exported, hash: '', children: [] });

function file(path: string, exportsOf: string[], imports: string[]): FileModel {
  return {
    path, lang: 'typescript', size: 1, lines: 1, symbols: exportsOf.map(n => sym(n, true)).concat(sym('local', false)),
    imports: { local: [...imports].sort(), external: [] }, routes: [], entities: [], env: [], flags: {},
  };
}

describe('UsedByIndex', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`matches a full rebuild after every step of a random edit sequence (seed ${seed})`, () => {
      const rand = rng(seed);
      const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
      const some = <T,>(xs: T[], max: number): T[] => [...new Set(Array.from({ length: Math.floor(rand() * (max + 1)) }, () => pick(xs)))];
      const files = new Map<string, { model: FileModel; text: string }>();
      const paths = Array.from({ length: 14 }, (_, i) => `src/f${i}.ts`);
      const randomFile = (p: string) => {
        const others = paths.filter(q => q !== p);
        return { model: file(p, some(NAMES, 3), some(others, 3)), text: some(NAMES, 4).join(' + ') };
      };
      for (const p of paths.slice(0, 10)) files.set(p, randomFile(p));
      const get = (p: string) => files.get(p)?.model;
      const contents = (p: string) => files.get(p)?.text ?? null;
      const all = () => [...files.values()].map(f => f.model).sort((a, b) => (a.path < b.path ? -1 : 1));

      const index = new UsedByIndex();
      index.reset(all(), contents);
      let client = buildUsedBy(all(), contents);
      expect(index.all()).toEqual(client);

      for (let step = 0; step < 60; step++) {
        const changed = new Set<string>();
        for (let k = 0, n = 1 + Math.floor(rand() * 3); k < n; k++) {
          const p = pick(paths);
          const roll = rand();
          if (roll < 0.15) files.delete(p);
          else if (roll < 0.45 && files.has(p)) files.set(p, { ...files.get(p)!, text: some(NAMES, 4).join(' ') });
          else files.set(p, randomFile(p));
          changed.add(p);
        }
        const delta = index.update(changed, get, contents);
        const expected = buildUsedBy(all(), contents);
        expect(index.all(), `step ${step}`).toEqual(expected);
        // A client holding the previous index reaches the same one from the delta alone.
        client = applyUsedByDelta(client, delta);
        expect(client, `client at step ${step}`).toEqual(expected);
      }
    });
  }

  it('recomputes only the changed file and what it imports', () => {
    const files = new Map<string, { model: FileModel; text: string }>([
      ['a.ts', { model: file('a.ts', ['alpha'], []), text: 'export function alpha' }],
      ['b.ts', { model: file('b.ts', [], ['a.ts']), text: 'alpha()' }],
      ['c.ts', { model: file('c.ts', ['gamma'], []), text: 'export gamma' }],
      ['d.ts', { model: file('d.ts', [], ['c.ts']), text: 'gamma()' }],
    ]);
    const index = new UsedByIndex();
    index.reset([...files.values()].map(f => f.model), p => files.get(p)?.text ?? null);
    files.set('b.ts', { ...files.get('b.ts')!, text: 'nothing' });
    const delta = index.update(['b.ts'], p => files.get(p)?.model, p => files.get(p)?.text ?? null);
    expect(delta).toEqual({ files: ['a.ts', 'b.ts'], usedBy: [] });
    expect(index.all()).toEqual([{ file: 'c.ts', symbol: 'gamma', usedIn: ['d.ts'] }]);
  });

  it('resync repairs a change the index missed and sends only what differs', () => {
    const files = new Map<string, { model: FileModel; text: string }>([
      ['a.ts', { model: file('a.ts', ['alpha'], []), text: 'export function alpha' }],
      ['b.ts', { model: file('b.ts', [], ['a.ts']), text: 'alpha()' }],
      ['c.ts', { model: file('c.ts', ['gamma'], []), text: 'export gamma' }],
      ['d.ts', { model: file('d.ts', [], ['c.ts']), text: 'gamma()' }],
    ]);
    const all = () => [...files.values()].map(f => f.model);
    const contents = (p: string) => files.get(p)?.text ?? null;
    const index = new UsedByIndex();
    index.reset(all(), contents);
    let client = index.all();
    expect(index.resync(all(), contents)).toEqual({ files: [], usedBy: [] });
    // b.ts stops using alpha and nobody tells the index.
    files.set('b.ts', { ...files.get('b.ts')!, text: 'nothing' });
    const delta = index.resync(all(), contents);
    expect(delta).toEqual({ files: ['a.ts'], usedBy: [] });
    client = applyUsedByDelta(client, delta);
    expect(client).toEqual(buildUsedBy(all(), contents));
    expect(index.all()).toEqual(client);
  });
});
