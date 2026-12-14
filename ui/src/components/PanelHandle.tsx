import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useStore } from '../store';
import { PANELS, drawn, drawnOf, setCollapsed, type Drawn } from '../panels';
import { LIMITS, type Panel, type PanelLayout } from '../panelLayout';

/**
 * The drag handle on a docked panel's inner edge (1080 px and wider): drag or arrow keys resize (Shift: 64 px), Home
 * and End go to the minimum and to the widest the box allows, Enter collapses, a double-click restores the default.
 * A handle change that moves a panel ends the widened state (see WidenButton); an input that moves nothing keeps it.
 * What the user sees is what is stored: the panel's drawn width, and it becomes the panel the other gives way to.
 * A drag leaves the store alone while it runs: each move writes the widths onto `.app` (--left-w and --right-w) and
 * the handles' values directly, and the layout is stored and saved once, when it ends. A lost pointer capture or a
 * window blur ends it too.
 */
export function PanelHandle({ panel }: { panel: Panel }) {
  const { fit, reach } = useStore(drawn);
  const now = fit[panel];
  const [min] = LIMITS[panel];
  const max = reach[panel];
  // The inspector's handle is on its left edge: moving it left widens the panel.
  const dir = panel === 'files' ? 1 : -1;
  /** A drag: where it started, the layout it started from, and the layout it draws now (not stored until it ends). */
  const g = useRef<{ x: number; d: number; from: PanelLayout; draft: PanelLayout } | null>(null);

  /** The layout with this panel at `w`, from `layout` as drawn now. */
  const sized = (layout: PanelLayout, w: number | null): PanelLayout => {
    const s = useStore.getState();
    // A handle change that moves a panel ends the widened state, without a restore: a widened inspector on screen
    // keeps the width it is drawn at; hidden, or shown by a peek (at its normal width), it keeps its own. The box is
    // remembered: in a smaller one the inspector gives way first (fitLayout).
    const { wide, ...l } = layout;
    const { l: shown, fit } = drawnOf({ ...s, layout });
    const base = wide && shown.wide && !shown.collapsed.inspector ? { ...l.w, inspector: fit.inspector } : l.w;
    return { ...l, w: { ...base, [panel]: w }, last: panel, at: s.dock.width };
  };
  const set = (w: number | null) => useStore.getState().setLayout(sized(useStore.getState().layout, w));
  /** The width to draw the panel at for `d` (within reach), or null when that is the width drawn now. */
  const target = (v: Drawn, d: number): number | null => {
    const t = Math.max(min, Math.min(v.reach[panel], Math.round(d)));
    return t === v.fit[panel] ? null : t;
  };
  /** Keys: draws the panel at `d` and stores it; nothing happens (or is saved) when that is the width drawn now. */
  const draw = (d: number) => {
    // The drawn width now, not at this render: several keys can arrive before React renders.
    const t = target(drawn(useStore.getState()), d);
    if (t !== null) set(t);
  };
  const end = () => {
    const d = g.current;
    if (!d) return;
    g.current = null;
    const s = useStore.getState();
    // Stored (and saved) once. A layout changed since the last move (a panel shown or hidden) wins over the draft.
    if (d.draft !== d.from && s.layout === d.from) s.setLayout(d.draft);
    s.setDock({ dragging: false });
  };
  useEffect(() => {
    window.addEventListener('blur', end);
    return () => window.removeEventListener('blur', end);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = (e.shiftKey ? 64 : 16) * dir;
    // The drawn width now, not at this render (see draw).
    const { fit: f, reach: r } = drawn(useStore.getState());
    if (e.key === 'ArrowRight') draw(f[panel] + step);
    else if (e.key === 'ArrowLeft') draw(f[panel] - step);
    else if (e.key === 'Home') draw(min);
    else if (e.key === 'End') draw(r[panel]);
    else if (e.key === 'Enter') setCollapsed(panel, true);
    else return;
    e.preventDefault();
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const from = useStore.getState().layout;
    g.current = { x: e.clientX, d: now, from, draft: from };
    useStore.getState().setDock({ dragging: true });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = g.current;
    if (!d) return;
    const s = useStore.getState();
    // The layout changed under the drag (a panel shown or hidden, which Dock drew): go on from it.
    if (s.layout !== d.from) d.from = d.draft = s.layout;
    const t = target(drawnOf({ ...s, layout: d.draft }), d.d + dir * (e.clientX - d.x));
    if (t === null) return;
    d.draft = sized(d.draft, t);
    paintDraft(drawnOf({ ...s, layout: d.draft }));
  };

  return (
    <div
      className={`rz rz-${panel}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${PANELS[panel].name}`}
      aria-controls={PANELS[panel].id}
      aria-valuenow={now}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-handle={panel}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      // Back to the default width when a width is stored (which also ends the widened state); nothing otherwise.
      onDoubleClick={() => { if (useStore.getState().layout.w[panel] !== null) set(null); }}
    />
  );
}

/** A drag's widths, written where the store would put them: `.app`'s column widths and each handle's value and maximum. */
function paintDraft({ fit, reach }: Drawn): void {
  const app = document.querySelector<HTMLElement>('.app');
  app?.style.setProperty('--left-w', `${fit.files}px`);
  app?.style.setProperty('--right-w', `${fit.inspector}px`);
  for (const p of ['files', 'inspector'] as const) {
    const h = document.querySelector<HTMLElement>(`[data-handle="${p}"]`);
    h?.setAttribute('aria-valuenow', String(fit[p]));
    h?.setAttribute('aria-valuemax', String(reach[p]));
  }
}
