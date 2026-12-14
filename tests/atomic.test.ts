import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite, replaceFile } from '../src/atomic.js';

let dir: string;
beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lm-atomic-'))); });
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const modeOf = (f: string) => fs.statSync(f).mode & 0o777;

describe('replaceFile', () => {
  it('replaces the target with the given mode and leaves no temp file', () => {
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, 'old', { mode: 0o644 });
    replaceFile(file, 'new', 0o600);
    expect(fs.readFileSync(file, 'utf8')).toBe('new');
    if (process.platform !== 'win32') expect(modeOf(file)).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });

  it('keeps the original and removes the temp file when the rename fails', () => {
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, 'old');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('EACCES'); });
    expect(() => replaceFile(file, 'new', 0o600)).toThrow('EACCES');
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });
});

describe('atomicWrite', () => {
  it('creates missing directories and gives a new file the default mode', () => {
    const file = path.join(dir, 'x', 'y', 'b.json');
    atomicWrite(file, '{}\n', 0o640);
    expect(fs.readFileSync(file, 'utf8')).toBe('{}\n');
    if (process.platform !== 'win32') expect(modeOf(file)).toBe(0o640);
  });

  it.skipIf(process.platform === 'win32')('keeps the mode of an existing file and writes through a symlink', () => {
    const target = path.join(dir, 'real.json');
    fs.writeFileSync(target, 'old');
    fs.chmodSync(target, 0o600);
    const link = path.join(dir, 'link.json');
    fs.symlinkSync(target, link);
    atomicWrite(link, 'new');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('new');
    expect(modeOf(target)).toBe(0o600);
    expect(fs.readdirSync(dir).sort()).toEqual(['link.json', 'real.json']);
  });
});
