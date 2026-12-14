import { once } from 'node:events';
import zlib from 'node:zlib';

/** Serializing runs at most about this long before it lets the event loop take a turn. */
const SLICE_MS = 8;
/** Objects and arrays this deep are serialized piece by piece; deeper values (a file, a change) in one call. */
const DEPTH = 3;

const isContainer = (v: unknown): v is object =>
  v !== null && typeof v === 'object' && typeof (v as { toJSON?: unknown }).toJSON !== 'function';
/** What JSON.stringify leaves out of an object and writes as null in an array. */
const noJson = (v: unknown): boolean => v === undefined || typeof v === 'function' || typeof v === 'symbol';

/**
 * The text of `JSON.stringify(value)` in slices: each slice is the text written in about `sliceMs` of work.
 * Containers down to `DEPTH` are walked here and everything below them goes through `JSON.stringify`, so the
 * slices joined are the same text. A caller that yields to the event loop between slices never blocks it long.
 */
export function* jsonSlices(value: unknown, sliceMs = SLICE_MS): Generator<string> {
  let parts: string[] = [];
  let since = performance.now();
  function* take(): Generator<string> {
    if (performance.now() - since < sliceMs) return;
    const text = parts.join('');
    parts = [];
    yield text;
    since = performance.now();
  }
  function* walk(v: unknown, depth: number): Generator<string> {
    if (depth >= DEPTH || !isContainer(v)) {
      parts.push(JSON.stringify(v));
      yield* take();
      return;
    }
    if (Array.isArray(v)) {
      parts.push('[');
      for (let i = 0; i < v.length; i++) {
        if (i) parts.push(',');
        const x: unknown = v[i];
        if (noJson(x)) parts.push('null');
        else yield* walk(x, depth + 1);
      }
      parts.push(']');
      return;
    }
    parts.push('{');
    let first = true;
    for (const [k, x] of Object.entries(v)) {
      if (noJson(x)) continue;
      parts.push(`${first ? '' : ','}${JSON.stringify(k)}:`);
      first = false;
      yield* walk(x, depth + 1);
    }
    parts.push('}');
  }
  yield* walk(value, 0);
  if (parts.length) yield parts.join('');
}

/**
 * `value` as gzip JSON without blocking the event loop for long (a snapshot of a large project): the text is
 * built a slice at a time (`jsonSlices`), with a turn of the event loop between slices, and compressed as it
 * comes, off the main thread.
 */
export async function gzipJson(value: unknown, sliceMs = SLICE_MS): Promise<Buffer> {
  const z = zlib.createGzip();
  const out: Buffer[] = [];
  z.on('data', (c: Buffer) => out.push(c));
  const ended = once(z, 'end');
  ended.catch(() => undefined);
  for (const text of jsonSlices(value, sliceMs)) {
    if (!z.write(text)) await once(z, 'drain');
    await new Promise<void>(r => setImmediate(r));
  }
  z.end();
  await ended;
  return Buffer.concat(out);
}
