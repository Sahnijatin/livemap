/**
 * A pool of workers for the initial scan of a large project (#54). Reading a file (five file system calls)
 * and parsing it with tree-sitter are most of a scan's main-thread time, and both depend only on the path,
 * so they run on spare cores while the main thread runs the analyzers and import resolution. Any worker
 * failure falls back to reading and parsing on the main thread, so a result never depends on the pool.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { CodeSymbol } from '../../shared/types.js';
import { readForModel, type ReadResult } from '../files.js';
import { langOf } from '../languages.js';
import { fileSymbols } from './index.js';
import type { FileJob, FileReply } from './worker.js';

export type SymbolResult = { symbols: CodeSymbol[]; ok: boolean };
/** A read file and, for text, its symbols. */
export interface FileRead { r: ReadResult; symbols?: SymbolResult }

/** Fewer files than this parse faster on the main thread than it takes to start workers. */
export const POOL_MIN_FILES = 400;
const WORKER_FILE = 'symbols-worker.js';

/** The built worker next to this module (dist/), or null in a source checkout, where tests run from src/. */
export function workerFile(dir = path.dirname(fileURLToPath(import.meta.url))): string | null {
  const file = path.join(dir, WORKER_FILE);
  return fs.existsSync(file) ? file : null;
}

/**
 * Workers for a scan of `files` files: one per spare core, at most 4 (more add memory, one parser and grammar
 * set each, for little gain). `LIVEMAP_WORKERS` overrides the count; 0 turns the pool off. Null means parse inline.
 */
export function poolSize(files: number, env: NodeJS.ProcessEnv = process.env, cores = os.availableParallelism?.() ?? os.cpus().length): number {
  const forced = env.LIVEMAP_WORKERS;
  if (forced !== undefined && forced !== '') {
    const n = Number(forced);
    return Number.isInteger(n) && n >= 0 ? Math.min(n, 16) : 0;
  }
  if (files < POOL_MIN_FILES) return 0;
  return Math.max(0, Math.min(cores - 1, 4));
}

interface Pending { job: FileJob; resolve: (r: FileRead) => void }

export class SymbolPool {
  private readonly workers: { w: Worker; busy: number }[] = [];
  private readonly pending = new Map<number, Pending & { worker: Worker }>();
  private nextId = 1;
  private broken = false;

  constructor(size: number, file: string) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(file);
      w.unref(); // a pool left open never keeps the process alive
      const slot = { w, busy: 0 };
      w.on('message', (m: FileReply) => {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        slot.busy--;
        if ('error' in m) this.inline(p);
        else p.resolve(m.symbols ? { r: m.r, symbols: m.symbols } : { r: m.r });
      });
      const fail = () => this.breakPool();
      w.on('error', fail);
      w.on('exit', fail); // any exit before close, even code 0, would strand its jobs
      this.workers.push(slot);
    }
  }

  /** Reads `rel` under `root` as readForModel does and parses it when it is text. */
  read(root: string, rel: string, realRoot?: string): Promise<FileRead> {
    return new Promise(resolve => {
      const job: FileJob = { id: this.nextId++, root, rel, ...(realRoot ? { realRoot } : {}) };
      if (this.broken || !this.workers.length) { this.inline({ job, resolve }); return; }
      const slot = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
      slot.busy++;
      this.pending.set(job.id, { job, resolve, worker: slot.w });
      slot.w.postMessage(job);
    });
  }

  /** Every job still out goes back to the main thread; the pool takes no more. */
  private breakPool(): void {
    if (this.broken) return;
    this.broken = true;
    const left = [...this.pending.values()];
    this.pending.clear();
    for (const p of left) this.inline(p);
    for (const { w } of this.workers) void w.terminate();
  }

  /** The worker's job on the main thread. */
  private inline({ job, resolve }: Pending): void {
    void (async (): Promise<FileRead> => {
      const r = await readForModel(job.root, job.rel, job.realRoot);
      if (r?.kind !== 'text') return { r };
      const symbols = await fileSymbols(langOf(job.rel), r.text, job.rel).catch(() => ({ symbols: [], ok: false }));
      return { r, symbols };
    })().then(resolve, () => resolve({ r: null }));
  }

  async close(): Promise<void> {
    this.broken = true;
    const left = [...this.pending.values()];
    this.pending.clear();
    for (const p of left) this.inline(p);
    await Promise.all(this.workers.map(({ w }) => w.terminate()));
  }
}

/** A pool for a scan of `files` files, or null to parse inline (small project, no built worker, or turned off). */
export function openSymbolPool(files: number, file: string | null = workerFile()): SymbolPool | null {
  const size = poolSize(files);
  if (!size || !file) return null;
  try {
    return new SymbolPool(size, file);
  } catch {
    return null;
  }
}
