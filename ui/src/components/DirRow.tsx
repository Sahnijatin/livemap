import { memo } from 'react';
import clsx from 'clsx';
import { LAYERS, type Layer } from '../layers';
import { dirKey, type Activity } from '../treeModel';
import { MidName } from './FileRow';
import { Chevron } from './icons';

/** A closed folder's activity dot label; its title reads "A file in this folder is <label>". */
const ACTIVITY: Record<Activity, string> = { now: 'being written', edited: 'edited', new: 'new' };

/** Test hook: called on every DirRow render, with the folder's path. */
export const dirRenderProbe: { fn: ((dir: string) => void) | null } = { fn: null };

export interface DirRowProps {
  /** The folder's full path. */
  dir: string;
  /** What the row shows: the folder's name, or a compact chain of single-folder folders (`src/app/(admin)`). */
  label: string;
  /** Tree depth, 1 at the top level. */
  level: number;
  /** The nav key of the folder holding it; null at the top level. */
  up: string | null;
  layer: Layer;
  /** Every file below it. */
  count: number;
  /** Open as shown (a folding folder shows as closed). */
  open: boolean;
  /** A closed folder's activity dot; undefined when open or quiet. */
  activity: Activity | undefined;
  /** A closed, quiet folder holds the selected file. */
  holdsSelected: boolean;
  /** The roving-focus row. */
  tabbable: boolean;
  onToggle(dir: string): void;
  /** The stable ref callback that records the row with this nav key. */
  refFor(key: string): (el: HTMLElement | null) => void;
}

/** A folder row in the file tree. Memoized like FileRow: a live badge, focus or agent move elsewhere skips it. */
export const DirRow = memo(function DirRow(props: DirRowProps) {
  const { dir, label, level, up, layer, count, open, activity: act, holdsSelected, tabbable } = props;
  dirRenderProbe.fn?.(dir);
  const k = dirKey(dir);
  return (
    <button
      type="button"
      className={clsx('dir', open && 'open')}
      style={{ ['--c' as string]: LAYERS[layer].color, ['--d' as string]: level - 1 }}
      role="treeitem"
      aria-level={level}
      aria-expanded={open}
      aria-selected={false}
      ref={props.refFor(k)}
      data-nav={k}
      data-dir={dir}
      data-up={up ?? undefined}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => props.onToggle(dir)}
      title={`${dir} · ${count.toLocaleString()} ${count === 1 ? 'file' : 'files'}`}
    >
      <Chevron className="dchev" /><i /><MidName name={label} kind="dir" />
      {act && <em className={clsx('dlive', act, act === 'now' && 'pulse')} role="img" aria-label={ACTIVITY[act]} title={`A file in this folder is ${ACTIVITY[act]}`} />}
      {!act && holdsSelected && <em className="dlive" role="img" aria-label="contains the selected file" title="The selected file is in this folder" />}
      <b>{count.toLocaleString()}</b>
    </button>
  );
});
