import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ProjectModel } from '../src/engine/project';
import { UsedByIndex } from '../src/engine/usedby';

const COUNT = 5000;
const MAX_SCAN_MS = 15_000;
const MAX_RSS_MB = 500;
/** One edit's used-by update on 5,000 files (#54): local work and a small message, never the whole index. */
const MAX_USED_BY_UPDATE_MS = 2;
const MAX_USED_BY_DELTA_BYTES = 10_000;
const builtWorker = fileURLToPath(new URL('../dist/symbols-worker.js', import.meta.url));

let dir: string;
let model: ProjectModel;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livemap-perf-'));
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/gen-big.mjs', import.meta.url)), dir, String(COUNT)], { stdio: 'ignore' });
});
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

async function timedScan(m: ProjectModel): Promise<{ ms: number; mb: number }> {
  // Peak RSS is sampled (bytes on every platform) instead of resourceUsage().maxRSS, whose unit
  // has differed across platforms/libuv versions and which also covers memory used before the scan.
  let peak = process.memoryUsage().rss;
  const sample = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 25);
  try {
    const t0 = performance.now();
    await m.scan();
    return { ms: performance.now() - t0, mb: Math.max(peak, process.memoryUsage().rss) / (1024 * 1024) };
  } finally {
    clearInterval(sample);
  }
}

test('scan of 5,000 files finishes in under 15 s and stays under 500 MB RSS', async () => {
  model = new ProjectModel(dir, { workerFile: null });
  const { ms, mb } = await timedScan(model);
  console.log(`PERF scan ${COUNT} files: ${Math.round(ms)} ms, peak RSS ${mb.toFixed(0)} MB`);
  expect(model.all().length).toBe(COUNT);
  expect(ms).toBeLessThan(MAX_SCAN_MS);
  expect(mb).toBeLessThan(MAX_RSS_MB);
});

test.skipIf(!fs.existsSync(builtWorker))('a scan on worker threads builds the same model, under the same budgets', async () => {
  const pooled = new ProjectModel(dir, { workerFile: builtWorker });
  const { ms, mb } = await timedScan(pooled);
  console.log(`PERF scan ${COUNT} files on workers: ${Math.round(ms)} ms, peak RSS ${mb.toFixed(0)} MB`);
  expect(pooled.all()).toEqual(model.all());
  expect(ms).toBeLessThan(MAX_SCAN_MS);
  expect(mb).toBeLessThan(MAX_RSS_MB);
});

test('one edit updates the used-by index in under 2 ms (median) and sends under 10 kB', () => {
  const index = new UsedByIndex();
  index.reset(model.all(), p => model.content(p));
  const files = model.all();
  const times: number[] = [];
  let bytes = 0;
  for (let i = 0; i < 51; i++) {
    const p = files[(i * 97) % files.length].path;
    const t0 = performance.now();
    const delta = index.update([p], q => model.get(q), q => model.content(q));
    times.push(performance.now() - t0);
    bytes = Math.max(bytes, JSON.stringify({ type: 'usedByDelta', ...delta }).length);
  }
  const median = times.sort((a, b) => a - b)[25];
  console.log(`PERF used-by update on ${COUNT} files: median ${median.toFixed(2)} ms, worst ${times[50].toFixed(2)} ms, largest delta ${bytes} bytes`);
  expect(median).toBeLessThan(MAX_USED_BY_UPDATE_MS);
  expect(bytes).toBeLessThan(MAX_USED_BY_DELTA_BYTES);
});
