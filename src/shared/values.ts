/** Small guards for parsing untrusted JSON (hook payloads, transcripts, config files). Imports nothing. */

export type Obj = Record<string, unknown>;

/** A plain object: not null and not an array. */
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** `v` when it is a non-empty string, else undefined. */
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** The most characters of tool output an agent event keeps. */
export const MAX_OUTPUT = 4000;

/** `v` when it is a plain object, else an empty one, so fields can be read without a check. */
export const rec = (v: unknown): Obj => (isObj(v) ? v : {});
