import type { FileModel } from '../shared/types.js';
import type { UsedByDelta, UsedByEntry } from '../shared/protocol.js';
import { cmp } from './paths.js';

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const usedByStats = { scans: 0 };

const IDENT = /^[\w$]+$/;

/** Identifier tokens (maximal [\w$] runs) per file for its latest text; see buildUsedBy. */
export type TokenCache = Map<string, { text: string; tokens: Set<string> }>;

function tokensOf(path: string, text: string, cache: TokenCache): Set<string> {
  const hit = cache.get(path);
  if (hit && hit.text === text) return hit.tokens;
  usedByStats.scans++;
  const tokens = new Set(text.match(/[\w$]+/g) ?? []);
  cache.set(path, { text, tokens });
  return tokens;
}

/**
 * Approximate "used by" index: for each exported top-level symbol S of file F, the files that
 * import F and mention S as a whole word. Only symbols with at least one user are listed.
 *
 * Matching a plain identifier against an importer's token set is the same test as the whole-word
 * regex. The index is rebuilt every second during edits while almost every importer's text is
 * unchanged, so pass the same `cache` each time; entries for files no longer in `files` are dropped.
 */
export function buildUsedBy(files: FileModel[], contents: (p: string) => string | null, cache: TokenCache = new Map(), prune = true): UsedByEntry[] {
  const importers = new Map<string, string[]>();
  for (const f of files) {
    for (const target of f.imports.local) {
      const list = importers.get(target);
      if (list) list.push(f.path); else importers.set(target, [f.path]);
    }
  }
  const textCache = new Map<string, string | null>();
  const text = (p: string): string | null => {
    if (!textCache.has(p)) textCache.set(p, contents(p));
    return textCache.get(p)!;
  };
  // Each importer's token set once per build, not once per exported name it is checked against.
  const tokenSets = new Map<string, Set<string> | null>();
  const tokens = (p: string): Set<string> | null => {
    let set = tokenSets.get(p);
    if (set === undefined) {
      const t = text(p);
      set = t === null ? null : tokensOf(p, t, cache);
      tokenSets.set(p, set);
    }
    return set;
  };
  const out: UsedByEntry[] = [];
  for (const f of files) {
    const users = importers.get(f.path);
    if (!users) continue;
    const names = new Set(f.symbols.filter(s => s.exported && s.name).map(s => s.name));
    for (const name of names) {
      let uses: (path: string) => boolean;
      if (IDENT.test(name)) {
        uses = p => tokens(p)?.has(name) ?? false;
      } else {
        // \b-equivalent boundary that also treats `$` as part of an identifier.
        const re = new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`);
        uses = p => { const t = text(p); return t !== null && re.test(t); };
      }
      const usedIn = users.filter(uses);
      if (usedIn.length) out.push({ file: f.path, symbol: name, usedIn: [...new Set(usedIn)].sort(cmp) });
    }
  }
  if (prune) {
    const listed = new Set(files.map(f => f.path));
    for (const p of cache.keys()) if (!listed.has(p)) cache.delete(p);
  }
  return out.sort((a, b) => cmp(a.file, b.file) || cmp(a.symbol, b.symbol));
}


/**
 * The used-by index kept up to date per change (#54). An exporter's entries depend only on its own exported
 * names, on which files import it, and on those importers' texts, so after a change only the changed files
 * and every file they import (before or after) are recomputed. `delta` lists exactly those exporters, which
 * is what the server sends instead of the whole index.
 */
export class UsedByIndex {
  private readonly cache: TokenCache = new Map();
  /** Entries per exporter, each list sorted by symbol. */
  private byFile = new Map<string, UsedByEntry[]>();
  /** Local imports per file, as last indexed. */
  private importsOf = new Map<string, string[]>();
  /** Importers per imported file. */
  private importers = new Map<string, Set<string>>();

  /** Rebuilds everything from `files`. */
  reset(files: FileModel[], contents: (p: string) => string | null): void {
    this.byFile.clear();
    this.importsOf.clear();
    this.importers.clear();
    for (const f of files) this.link(f.path, f.imports.local);
    for (const e of buildUsedBy(files, contents, this.cache)) {
      const list = this.byFile.get(e.file);
      if (list) list.push(e); else this.byFile.set(e.file, [e]);
    }
  }

  /**
   * Brings the index up to date after `changed` paths (edited, created, deleted, or with new imports) and
   * returns what changed. `get` and `contents` read the current model.
   */
  update(changed: Iterable<string>, get: (p: string) => FileModel | undefined, contents: (p: string) => string | null): UsedByDelta {
    const redo = new Set<string>();
    for (const p of changed) {
      redo.add(p);
      for (const t of this.importsOf.get(p) ?? []) redo.add(t);
      const f = get(p);
      this.unlink(p);
      if (f) {
        this.link(p, f.imports.local);
        for (const t of f.imports.local) redo.add(t);
      } else {
        this.cache.delete(p);
      }
    }
    const usedBy: UsedByEntry[] = [];
    for (const p of redo) {
      const f = get(p);
      const users = this.importers.get(p);
      // Only p and its importers: the cache keeps every other file's tokens (no pruning on a partial build).
      const part = f && users ? [f, ...[...users].flatMap(u => { const m = get(u); return m && m.path !== p ? [m] : []; })] : [];
      const entries = part.length ? buildUsedBy(part, contents, this.cache, false).filter(e => e.file === p) : [];
      if (entries.length) this.byFile.set(p, entries); else this.byFile.delete(p);
      usedBy.push(...entries);
    }
    return { files: [...redo].sort(cmp), usedBy };
  }

  /**
   * Rebuilds everything and returns the exporters whose entries differ from what the index held: a safety net
   * that repairs any change an update missed, without sending what is already right.
   */
  resync(files: FileModel[], contents: (p: string) => string | null): UsedByDelta {
    const before = this.byFile;
    this.byFile = new Map();
    this.reset(files, contents);
    const differ = new Set<string>();
    for (const [p, list] of before) if (JSON.stringify(list) !== JSON.stringify(this.byFile.get(p))) differ.add(p);
    for (const p of this.byFile.keys()) if (!before.has(p)) differ.add(p);
    const files_ = [...differ].sort(cmp);
    return { files: files_, usedBy: files_.flatMap(p => this.byFile.get(p) ?? []) };
  }

  /** The whole index, sorted like buildUsedBy's. */
  all(): UsedByEntry[] {
    return [...this.byFile.keys()].sort(cmp).flatMap(f => this.byFile.get(f)!);
  }

  private link(p: string, targets: string[]): void {
    this.importsOf.set(p, targets);
    for (const t of targets) {
      const set = this.importers.get(t);
      if (set) set.add(p); else this.importers.set(t, new Set([p]));
    }
  }

  private unlink(p: string): void {
    for (const t of this.importsOf.get(p) ?? []) this.importers.get(t)?.delete(p);
    this.importsOf.delete(p);
  }
}
