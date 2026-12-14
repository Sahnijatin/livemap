/**
 * File reading and symbol extraction off the main thread (#54): one file per message, read exactly as the
 * main thread reads it (readForModel) and, for text, parsed with fileSymbols. Built to dist/symbols-worker.js
 * next to cli.js, so the parser finds dist/grammars as it does in the main thread.
 */
import { parentPort } from 'node:worker_threads';
import type { CodeSymbol } from '../../shared/types.js';
import { readForModel, type ReadResult } from '../files.js';
import { langOf } from '../languages.js';
import { fileSymbols } from './index.js';

export interface FileJob { id: number; root: string; rel: string; realRoot?: string }
export type FileReply =
  | { id: number; r: ReadResult; symbols?: { symbols: CodeSymbol[]; ok: boolean } }
  | { id: number; error: string };

async function run(job: FileJob): Promise<FileReply> {
  const r = await readForModel(job.root, job.rel, job.realRoot);
  if (r?.kind !== 'text') return { id: job.id, r };
  return { id: job.id, r, symbols: await fileSymbols(langOf(job.rel), r.text, job.rel) };
}

parentPort?.on('message', (job: FileJob) => {
  run(job).then(
    reply => parentPort!.postMessage(reply),
    e => parentPort!.postMessage({ id: job.id, error: (e as Error)?.message ?? String(e) } satisfies FileReply),
  );
});
