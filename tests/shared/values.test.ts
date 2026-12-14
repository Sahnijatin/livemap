import { describe, it, expect } from 'vitest';
import { isObj, rec, str } from '../../src/shared/values.js';

describe('shared value guards', () => {
  it('isObj accepts plain objects only', () => {
    expect(isObj({})).toBe(true);
    expect(isObj({ a: 1 })).toBe(true);
    for (const v of [null, undefined, [], 'x', 1, true]) expect(isObj(v)).toBe(false);
  });

  it('str keeps non-empty strings only', () => {
    expect(str('a')).toBe('a');
    expect(str(' ')).toBe(' ');
    for (const v of ['', null, undefined, 1, {}, []]) expect(str(v)).toBeUndefined();
  });

  it('rec turns anything that is not a plain object into an empty one', () => {
    const o = { a: 1 };
    expect(rec(o)).toBe(o);
    for (const v of [null, undefined, [1], 'x', 2]) expect(rec(v)).toEqual({});
  });
});
