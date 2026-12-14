// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useStore } from '../store';
import { emptyDomain, file } from '../fixtures';

vi.mock('../api', () => ({ addFlag: vi.fn(), removeFlag: vi.fn(), setPaused: vi.fn(), fetchFile: vi.fn(() => new Promise(() => {})) }));

/**
 * The file view's module, mocked in fresh(): each import of it counts a load, and the next `fail` loads reject (as an
 * offline chunk does). While `gate` is set a load waits for it.
 */
const view = { loads: 0, fail: 0, gate: null as Promise<void> | null };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

/** A fresh Inspector module and store, so the file view has not loaded yet. */
async function fresh() {
  vi.resetModules();
  // Mocked again each time: a resolved mock is cached, like a loaded module.
  vi.doMock('./FileDetail', async (importOriginal: () => Promise<typeof import('./FileDetail')>) => {
    view.loads++;
    if (view.fail > 0) {
      view.fail--;
      throw new Error('offline');
    }
    if (view.gate) await view.gate;
    return importOriginal();
  });
  const mod = await import('./Inspector');
  const { useStore: store } = await import('../store');
  store.getState().apply({
    type: 'hello', root: '/p/shop', name: 'shop', files: [file('src/a.ts'), file('src/b.ts')], changes: [], usedBy: [], domain: emptyDomain(), indexing: false,
    events: [], sessions: [], control: { paused: false, flags: [] },
  });
  return { ...mod, store };
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  useStore.getState().reset();
  view.loads = 0;
  view.fail = 0;
  view.gate = null;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('the file view fails to load', () => {
  it('shows a message with Retry, retries on the next selection of any file (the same one too), and recovers', async () => {
    const { Inspector, loadDetail, store } = await fresh();
    view.fail = 2;

    await act(async () => { root.render(<Inspector />); });
    await flush();
    expect(view.loads).toBe(1);
    act(() => store.getState().select('src/a.ts'));
    await flush();
    // The mount load failed; this selection tried again and failed too.
    expect(view.loads).toBe(2);
    const alert = () => host.querySelector('.ins-scroll:not(.leave) [role=alert]');
    expect(alert()?.textContent).toContain('Could not load the file view.');

    // Selecting the same file again retries (and succeeds).
    act(() => store.getState().select('src/a.ts'));
    await act(async () => { await loadDetail(); });
    await flush();
    expect(view.loads).toBe(3);
    expect(alert()).toBeNull();
    expect(host.querySelector('.ins-scroll:not(.leave) h3')?.textContent).toBe('a.ts');
  });

  it('a file selected while the view is still loading renders when it arrives', async () => {
    const { Inspector, loadDetail, store } = await fresh();
    let arrive!: () => void;
    view.gate = new Promise(r => { arrive = r; });
    await act(async () => { root.render(<Inspector />); });
    act(() => store.getState().select('src/a.ts'));
    await flush();
    expect(host.querySelector('.ins-scroll:not(.leave) h3')).toBeNull();
    await act(async () => { arrive(); await loadDetail(); });
    await flush();
    expect(host.querySelector('.ins-scroll:not(.leave) h3')?.textContent).toBe('a.ts');
  });

  it('the Retry button tries again', async () => {
    const { Inspector, loadDetail, store } = await fresh();
    view.fail = 2;
    await act(async () => { root.render(<Inspector />); });
    act(() => store.getState().select('src/a.ts'));
    await flush();
    const retry = host.querySelector<HTMLButtonElement>('.ins-scroll:not(.leave) [role=alert] button')!;
    expect(retry.textContent).toBe('Retry');
    expect(host.querySelectorAll('[role=alert]')).toHaveLength(1);
    act(() => retry.click());
    // While the reload is pending: a loading state, no alert.
    expect(host.querySelectorAll('[role=alert]')).toHaveLength(0);
    expect(host.querySelector('.ins-scroll:not(.leave) [aria-busy=true]')).not.toBeNull();
    await act(async () => { await loadDetail(); });
    await flush();
    expect(view.loads).toBe(3);
    expect(host.querySelector('.ins-scroll:not(.leave) h3')?.textContent).toBe('a.ts');
  });
});
