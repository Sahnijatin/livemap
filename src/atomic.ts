import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Atomic file replacement. Uses only node: built-ins because the hook bundle inlines it (through runtime.ts).
 */

/**
 * Writes `content` to a new temp file next to `target` (mode `mode`, fsynced), then renames it over `target`.
 * The temp file is removed when any step fails. The directory must exist.
 */
export function replaceFile(target: string, content: string | Buffer, mode: number): void {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', mode);
    try {
      fs.writeSync(fd, typeof content === 'string' ? Buffer.from(content) : content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(tmp, mode); // the umask may have narrowed it
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* never created */ }
    throw e;
  }
}

/**
 * Replaces `file` atomically: writes a temp file next to the real target (symlinks are kept),
 * copies the original mode and renames it over the target. A new file gets `newMode`.
 */
export function atomicWrite(file: string, content: string | Buffer, newMode = 0o644): void {
  let target = file;
  let mode = newMode;
  try {
    target = fs.realpathSync.native(file);
    mode = fs.statSync(target).mode & 0o7777;
  } catch { /* new file (or dangling link): write at `file` */ }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  replaceFile(target, content, mode);
}
