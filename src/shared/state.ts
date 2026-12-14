import type { DomainIndex } from './domain.js';
import type { ServerMessage, UsedByDelta, UsedByEntry } from './protocol.js';
import type { AgentEvent, AgentSession, ChangeSummary, FileModel } from './types.js';
import { emptySummaries, type FileSummary } from './summaries.js';

/** Caps mirrored from the UI store (`ui/src/store.ts`); keep the two in step. */
export const MAX_CHANGES = 2000;
export const MAX_EVENTS = 2000;

/** The project data a client holds: a `hello` message without its type and its recording fields (`history`, `seq`). */
export type ProjectState = Omit<Extract<ServerMessage, { type: 'hello' }>, 'type' | 'history' | 'seq'>;

function emptyDomain(): DomainIndex {
  return { routes: [], tables: [], dataRefs: [], stack: [], deps: [], scripts: [], env: [], counts: { routes: 0, pages: 0, screens: 0, tables: 0, deps: 0, env: 0 } };
}

export function emptyState(root: string, name: string): ProjectState {
  return { root, name, files: [], changes: [], usedBy: [], domain: emptyDomain(), indexing: false, events: [], sessions: [], control: { paused: false, flags: [] }, summaries: emptySummaries() };
}

/** Files after removing then upserting; an existing path keeps its position, a new one is appended. */
/**
 * Files after removing and upserting: replaced files keep their place, new ones go last. One pass with
 * maps of only the (few) changed paths, since it runs per change, and in the history store too.
 */
function upsertFiles(files: FileModel[], upserts: FileModel[], removed: string[]): FileModel[] {
  const gone = new Set(removed);
  const up = new Map(upserts.map(f => [f.path, f]));
  const out: FileModel[] = [];
  for (const f of files) {
    if (gone.has(f.path)) continue;
    const u = up.get(f.path);
    if (u) up.delete(f.path);
    out.push(u ?? f);
  }
  for (const f of up.values()) out.push(f);
  return out;
}

function appendCapped<T>(list: T[], item: T, max: number): T[] {
  return list.length >= max ? [...list.slice(list.length - max + 1), item] : [...list, item];
}

function appendAllCapped<T>(list: T[], items: T[], max: number): T[] {
  const all = list.concat(items);
  return all.length > max ? all.slice(all.length - max) : all;
}

/** Applies one server message. Pure: unchanged slices keep their references. Mirrors the UI store's `apply` for data. */
export function applyMessage(state: ProjectState, msg: ServerMessage): ProjectState {
  switch (msg.type) {
    case 'hello': {
      // Replaces everything. Tolerates a hello without agent fields or a domain, like the UI store.
      const { type: _type, history: _history, seq: _seq, source: _source, ...rest } = msg;
      return {
        ...rest,
        changes: msg.changes.slice(-MAX_CHANGES),
        events: (msg.events ?? []).slice(-MAX_EVENTS),
        sessions: dedupeSessions(msg.sessions ?? []),
        domain: msg.domain ?? emptyDomain(),
        control: msg.control ?? { paused: false, flags: [] },
        summaries: msg.summaries ?? emptySummaries(),
      };
    }
    case 'files':
      return { ...state, files: upsertFiles(state.files, msg.files, msg.removed) };
    case 'change':
      return { ...state, changes: appendCapped<ChangeSummary>(state.changes, msg.change, MAX_CHANGES), files: upsertFiles(state.files, msg.files, msg.removed) };
    case 'usedBy':
      return { ...state, usedBy: msg.usedBy };
    case 'usedByDelta':
      return { ...state, usedBy: applyUsedByDelta(state.usedBy, msg) };
    case 'domain':
      return { ...state, domain: msg.domain };
    case 'indexing':
    case 'history':
    case 'source':
      return state;
    case 'summary':
      return patchChange(state, msg.changeId, { summary: msg.summary });
    case 'fileSummary': {
      const prev = state.summaries ?? emptySummaries();
      return { ...state, summaries: { ...prev, files: withFileSummary(prev.files, msg) } };
    }
    case 'summaryStatus':
      return { ...state, summaries: { ...(state.summaries ?? emptySummaries()), status: msg.status } };
    case 'agentEvent':
      return { ...state, events: appendCapped<AgentEvent>(state.events, msg.event, MAX_EVENTS) };
    case 'agentEvents':
      return { ...state, events: appendAllCapped<AgentEvent>(state.events, msg.events, MAX_EVENTS) };
    case 'session': {
      const i = state.sessions.findIndex(s => s.id === msg.session.id);
      if (i < 0) return { ...state, sessions: [...state.sessions, msg.session] };
      const sessions = state.sessions.slice();
      sessions[i] = msg.session;
      return { ...state, sessions };
    }
    case 'control':
      return { ...state, control: msg.control };
    case 'attribution':
      return patchChange(state, msg.changeId, { attribution: msg.attribution });
    default: {
      // Replay may meet record types a newer build wrote; they leave the state alone.
      const _unknown: never = msg;
      return state;
    }
  }
}

/**
 * File summaries after a `fileSummary` message: set, or removed when its hash is empty (a clear). Mirrored by the UI
 * store. Keyed by path with no prototype, so a file named `constructor` or `__proto__` is an ordinary key.
 */
export function withFileSummary(files: Record<string, FileSummary>, msg: { path: string; hash: string; summary: string }): Record<string, FileSummary> {
  const out: Record<string, FileSummary> = Object.assign(Object.create(null), files);
  if (msg.hash) out[msg.path] = { hash: msg.hash, summary: msg.summary };
  else delete out[msg.path];
  return out;
}

/** The changes with `patch` merged into the newest one with `id`; null when none has that id. Shared with the UI store. */
export function patchChanges(prev: ChangeSummary[], id: number, patch: Partial<ChangeSummary>): ChangeSummary[] | null {
  for (let i = prev.length - 1; i >= 0; i--) {
    if (prev[i].id !== id) continue;
    const changes = prev.slice();
    changes[i] = { ...prev[i], ...patch };
    return changes;
  }
  return null;
}

/** The change with `id` (newest first) merged with `patch`; the state itself when no change has that id. */
function patchChange(state: ProjectState, id: number, patch: Partial<ChangeSummary>): ProjectState {
  const changes = patchChanges(state.changes, id, patch);
  return changes ? { ...state, changes } : state;
}

/** A hello's sessions keyed by id, last one winning, as the UI store's record does. */
function dedupeSessions(sessions: AgentSession[]): AgentSession[] {
  return [...new Map(sessions.map(s => [s.id, s])).values()];
}

const byPath = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `usedBy` with the entries of the delta's files replaced by its entries, ordered by file, then symbol. */
export function applyUsedByDelta(usedBy: UsedByEntry[], delta: UsedByDelta): UsedByEntry[] {
  if (!delta.files.length) return usedBy;
  const redone = new Set(delta.files);
  const kept = usedBy.filter(e => !redone.has(e.file));
  return [...kept, ...delta.usedBy].sort((a, b) => byPath(a.file, b.file) || byPath(a.symbol, b.symbol));
}
