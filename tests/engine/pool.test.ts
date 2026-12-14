import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOnce } from '../build.js';
import { ProjectModel } from '../../src/engine/project.js';
import { readForModel } from '../../src/engine/files.js';
import { fileSymbols } from '../../src/engine/symbols/index.js';
import { POOL_MIN_FILES, SymbolPool, openSymbolPool, poolSize, workerFile } from '../../src/engine/symbols/pool.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const built = path.join(repo, 'dist', 'symbols-worker.js');
let dir: string;

/** A project with every kind of read result: code in several languages, a component, markdown, a secret, binary and an oversized file. */
function writeProject(root: string, extra = 0): void {
  const put = (rel: string, data: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), data);
  };
  put('src/a.ts', "import { b } from './b';\nexport function a(x: number): number { return b(x) + 1; }\nexport class K { m() { return 1; } }\n");
  put('src/b.ts', 'export const b = (x: number) => x * 2;\n');
  put('src/C.vue', '<script setup lang="ts">\nconst n = 1;\nfunction go() {}\n</script>\n<template><div/></template>\n');
  put('app.py', 'def f(x):\n    return x\n\nclass P:\n    def g(self):\n        pass\n');
  put('main.go', 'package main\n\nfunc Main() {}\n');
  put('README.md', '# Title\n\n## Part\n');
  put('.env', 'API_KEY=secret\nOTHER=1\n');
  put('logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
  put('big.ts', `export const big = "${'x'.repeat(2_100_000)}";\n`);
  put('broken.ts', 'export function (((( {\n');
  for (let i = 0; i < extra; i++) put(`gen/f${i}.ts`, `import { b } from '../src/b';\nexport function f${i}(y: number) { return b(y) + ${i}; }\n`);
}

beforeAll(buildOnce, 180_000);
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livemap-pool-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); delete process.env.LIVEMAP_WORKERS; });

describe('pool size', () => {
  it('uses spare cores for large scans only, at most 4, and LIVEMAP_WORKERS overrides it', () => {
    expect(poolSize(POOL_MIN_FILES - 1, {}, 8)).toBe(0);
    expect(poolSize(POOL_MIN_FILES, {}, 8)).toBe(4);
    expect(poolSize(10_000, {}, 3)).toBe(2);
    expect(poolSize(10_000, {}, 1)).toBe(0);
    expect(poolSize(10, { LIVEMAP_WORKERS: '2' }, 1)).toBe(2);
    expect(poolSize(10_000, { LIVEMAP_WORKERS: '0' }, 8)).toBe(0);
    expect(poolSize(10_000, { LIVEMAP_WORKERS: 'lots' }, 8)).toBe(0);
  });

  it('finds the built worker next to the bundle, and none in a source checkout', () => {
    expect(workerFile(path.join(repo, 'dist'))).toBe(built);
    expect(workerFile(path.join(repo, 'src', 'engine', 'symbols'))).toBeNull();
    expect(openSymbolPool(10_000, null)).toBeNull();
  });
});

describe('symbol pool', () => {
  it('reads and parses each kind of file exactly as the main thread does', async () => {
    writeProject(dir);
    const pool = new SymbolPool(2, built);
    try {
      const rels = ['src/a.ts', 'src/b.ts', 'src/C.vue', 'app.py', 'main.go', 'README.md', '.env', 'logo.png', 'big.ts', 'broken.ts', 'missing.ts'];
      const got = await Promise.all(rels.map(rel => pool.read(dir, rel)));
      for (const [i, rel] of rels.entries()) {
        const r = await readForModel(dir, rel);
        expect(got[i].r, rel).toEqual(r);
        if (r?.kind === 'text') expect(got[i].symbols, rel).toEqual(await fileSymbols((await import('../../src/engine/languages.js')).langOf(rel), r.text, rel));
        else expect(got[i].symbols, rel).toBeUndefined();
      }
      expect(got[0].symbols?.symbols.map(s => s.name)).toEqual(['a', 'K']);
    } finally {
      await pool.close();
    }
  });

  it('falls back to the main thread when its workers fail, so no file is lost', async () => {
    writeProject(dir);
    const bad = path.join(dir, 'bad-worker.mjs');
    fs.writeFileSync(bad, 'throw new Error("worker boom");\n');
    const pool = new SymbolPool(2, bad);
    try {
      const rels = ['src/a.ts', 'app.py', 'logo.png'];
      const got = await Promise.all(rels.map(rel => pool.read(dir, rel)));
      expect(got.map(g => g.r?.kind)).toEqual(['text', 'text', 'binary']);
      expect(got[0].symbols?.symbols.map(s => s.name)).toEqual(['a', 'K']);
      // After the failure every later file goes to the main thread too.
      expect((await pool.read(dir, 'src/b.ts')).symbols?.symbols.map(s => s.name)).toEqual(['b']);
    } finally {
      await pool.close();
    }
  });

  it('falls back when a worker exits cleanly with jobs still out, instead of hanging', async () => {
    writeProject(dir);
    const quits = path.join(dir, 'quits-worker.mjs');
    fs.writeFileSync(quits, 'import { parentPort } from "node:worker_threads";\nparentPort.once("message", () => process.exit(0));\n');
    const pool = new SymbolPool(1, quits);
    try {
      const got = await Promise.all(['src/a.ts', 'src/b.ts'].map(rel => pool.read(dir, rel)));
      expect(got.map(g => g.symbols?.symbols.map(s => s.name))).toEqual([['a', 'K'], ['b']]);
    } finally {
      await pool.close();
    }
  });
});

describe('scan with workers', () => {
  it('builds the same model as a scan on the main thread', async () => {
    writeProject(dir, 60);
    const inline = new ProjectModel(dir, { workerFile: null });
    await inline.scan();
    process.env.LIVEMAP_WORKERS = '3';
    const pooled = new ProjectModel(dir, { workerFile: built });
    const progress: number[] = [];
    const reads = vi.spyOn(SymbolPool.prototype, 'read');
    await pooled.scan(done => progress.push(done));
    expect(reads.mock.calls.length).toBeGreaterThan(60); // the scan did go through the workers
    reads.mockRestore();
    expect(pooled.all()).toEqual(inline.all());
    expect(pooled.all().length).toBeGreaterThan(60);
    expect(progress).toEqual(progress.map((_, i) => i + 1)); // still in order, one step per file
    for (const f of inline.all()) expect(pooled.content(f.path)).toBe(inline.content(f.path));
    // Live edits after the scan parse on the main thread, as before.
    fs.writeFileSync(path.join(dir, 'src/b.ts'), 'export const b = (x: number) => x * 3;\nexport function c() {}\n');
    const res = await pooled.update('src/b.ts', 'change');
    expect(res?.after?.symbols.map(s => s.name)).toEqual(['b', 'c']);
  });

  it('a scan that fails part way leaves no parsed symbols behind for later updates', async () => {
    writeProject(dir, 60);
    process.env.LIVEMAP_WORKERS = '2';
    const model = new ProjectModel(dir, { workerFile: built });
    await expect(model.scan(() => { throw new Error('stop'); })).rejects.toThrow('stop');
    await new Promise(r => setTimeout(r, 300)); // reads still out when it failed land now
    fs.writeFileSync(path.join(dir, 'gen/f1.ts'), 'export function fresh() {}\n');
    const res = await model.update('gen/f1.ts', 'change');
    expect(res?.after?.symbols.map(s => s.name)).toEqual(['fresh']);
  });
});
