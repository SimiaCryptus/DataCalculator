export const LAYOUT_STORAGE_KEY = 'datacalculator.layout.v1';
export const DEFAULT_SPLIT_RATIO = 5 / 12;
export const MIN_PANE_WIDTH = 260;
export const SPLITTER_WIDTH = 12;
export const COLLAPSED_RAIL_WIDTH = 44;

export type PaneId = 'editor' | 'output';

export interface LayoutState {
  version: 1;
  ratio: number;
  collapsed: PaneId | null;
  maximized: PaneId | null;
}

export interface LayoutOptions {
  layout: HTMLElement;
  editorPane: HTMLElement;
  outputPane: HTMLElement;
  splitter: HTMLElement;
  editorCollapseBtn: HTMLButtonElement;
  editorMaximizeBtn: HTMLButtonElement;
  outputCollapseBtn: HTMLButtonElement;
  outputMaximizeBtn: HTMLButtonElement;
  resetButton?: HTMLButtonElement;
  onReset?: () => void;
  mobileQuery?: string;
}

export interface LayoutController {
  getState(): LayoutState;
  reset(): void;
  toggleCollapse(pane: PaneId): void;
  toggleMaximize(pane: PaneId): void;
  destroy(): void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}

function isPaneId(v: unknown): v is PaneId {
  return v === 'editor' || v === 'output';
}

function defaultState(): LayoutState {
  return {
    version: 1,
    ratio: DEFAULT_SPLIT_RATIO,
    collapsed: null,
    maximized: null,
  };
}

export function computeClampedEditorWidth(availWidth: number, ratio: number): number {
  if (availWidth <= 0) return 0;
  const minPane = Math.min(MIN_PANE_WIDTH, Math.floor(availWidth / 2));
  const maxPane = Math.max(minPane, availWidth - minPane);
  return Math.round(clamp(ratio * availWidth, minPane, maxPane));
}

export function loadLayoutState(): LayoutState {
  const def = defaultState();
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return def;
    const r = parsed as Record<string, unknown>;
    const ratio =
      typeof r.ratio === 'number' && Number.isFinite(r.ratio) && r.ratio > 0 && r.ratio < 1
        ? r.ratio
        : DEFAULT_SPLIT_RATIO;
    const maximized = isPaneId(r.maximized) ? r.maximized : null;
    const collapsed = maximized === null && isPaneId(r.collapsed) ? r.collapsed : null;
    return { version: 1, ratio, collapsed, maximized };
  } catch {
    return def;
  }
}

export function saveLayoutState(state: LayoutState): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

export function initLayout(opts: LayoutOptions): LayoutController {
  const {
    layout,
    editorPane,
    outputPane,
    splitter,
    editorCollapseBtn,
    editorMaximizeBtn,
    outputCollapseBtn,
    outputMaximizeBtn,
    resetButton,
    onReset,
  } = opts;

  const mq =
    typeof window.matchMedia === 'function' ? window.matchMedia(opts.mobileQuery ?? '(max-width: 980px)') : null;
  let stacked = mq ? mq.matches : false;
  let state: LayoutState = loadLayoutState();
  let shownEditorPx = 0;
  let shownAvailPx = 0;
  let resizeRaf = 0;

  function measureAvailWidth(): number {
    const style = window.getComputedStyle(layout);
    const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const contentW = Math.max(0, layout.clientWidth - padX);
    return Math.max(0, contentW - SPLITTER_WIDTH);
  }

  function syncButtons(): void {
    const editorCollapsed = !stacked && state.collapsed === 'editor';
    const outputCollapsed = !stacked && state.collapsed === 'output';
    const editorMax = !stacked && state.maximized === 'editor';
    const outputMax = !stacked && state.maximized === 'output';

    editorCollapseBtn.setAttribute('aria-expanded', String(!editorCollapsed));
    editorCollapseBtn.setAttribute('aria-label', `${editorCollapsed ? 'Expand' : 'Collapse'} Workbook pane`);
    editorCollapseBtn.title = `${editorCollapsed ? 'Expand' : 'Collapse'} Workbook pane`;
    editorCollapseBtn.textContent = editorCollapsed ? '▸' : '◂';

    outputCollapseBtn.setAttribute('aria-expanded', String(!outputCollapsed));
    outputCollapseBtn.setAttribute('aria-label', `${outputCollapsed ? 'Expand' : 'Collapse'} Output pane`);
    outputCollapseBtn.title = `${outputCollapsed ? 'Expand' : 'Collapse'} Output pane`;
    outputCollapseBtn.textContent = outputCollapsed ? '◂' : '▸';

    editorMaximizeBtn.setAttribute('aria-pressed', String(editorMax));
    editorMaximizeBtn.setAttribute('aria-label', `${editorMax ? 'Restore' : 'Maximize'} Workbook pane`);
    editorMaximizeBtn.title = `${editorMax ? 'Restore' : 'Maximize'} Workbook pane`;
    editorMaximizeBtn.textContent = editorMax ? '⤡' : '⤢';

    outputMaximizeBtn.setAttribute('aria-pressed', String(outputMax));
    outputMaximizeBtn.setAttribute('aria-label', `${outputMax ? 'Restore' : 'Maximize'} Output pane`);
    outputMaximizeBtn.title = `${outputMax ? 'Restore' : 'Maximize'} Output pane`;
    outputMaximizeBtn.textContent = outputMax ? '⤡' : '⤢';
  }

  function applyLayout(): void {
    document.body.classList.toggle('is-stacked', stacked);
    layout.classList.toggle('is-stacked', stacked);

    const editorCollapsed = !stacked && state.collapsed === 'editor';
    const outputCollapsed = !stacked && state.collapsed === 'output';
    const editorMax = !stacked && state.maximized === 'editor';
    const outputMax = !stacked && state.maximized === 'output';

    editorPane.classList.toggle('is-collapsed', editorCollapsed);
    outputPane.classList.toggle('is-collapsed', outputCollapsed);
    editorPane.classList.toggle('is-maximized', editorMax);
    outputPane.classList.toggle('is-maximized', outputMax);
    editorPane.classList.toggle('is-hidden-by-maximize', outputMax);
    outputPane.classList.toggle('is-hidden-by-maximize', editorMax);

    syncButtons();

    if (stacked) {
      splitter.hidden = true;
      layout.style.gridTemplateColumns = '';
      shownEditorPx = 0;
      shownAvailPx = 0;
      return;
    }

    if (editorMax || outputMax) {
      splitter.hidden = true;
      layout.style.gridTemplateColumns = 'minmax(0, 1fr)';
      return;
    }

    if (editorCollapsed) {
      splitter.hidden = true;
      layout.style.gridTemplateColumns = `${COLLAPSED_RAIL_WIDTH}px minmax(0, 1fr)`;
      return;
    }

    if (outputCollapsed) {
      splitter.hidden = true;
      layout.style.gridTemplateColumns = `minmax(0, 1fr) ${COLLAPSED_RAIL_WIDTH}px`;
      return;
    }

    splitter.hidden = false;
    const avail = measureAvailWidth();
    if (avail > 0) {
      const editorPx = computeClampedEditorWidth(avail, state.ratio);
      shownEditorPx = editorPx;
      shownAvailPx = avail;
      layout.style.gridTemplateColumns = `${editorPx}px ${SPLITTER_WIDTH}px minmax(0, 1fr)`;
      const minPct = Math.round((Math.min(MIN_PANE_WIDTH, avail / 2) / avail) * 100);
      const maxPct = Math.max(minPct, 100 - minPct);
      const nowPct = Math.round((editorPx / avail) * 100);
      splitter.setAttribute('aria-valuemin', String(minPct));
      splitter.setAttribute('aria-valuemax', String(maxPct));
      splitter.setAttribute('aria-valuenow', String(nowPct));
    } else {
      const clampedRatio = clamp(state.ratio, 0.2, 0.8);
      const leftFr = Math.round(clampedRatio * 1000) / 10;
      const rightFr = Math.round((100 - leftFr) * 10) / 10;
      layout.style.gridTemplateColumns = `minmax(${MIN_PANE_WIDTH}px, ${leftFr}fr) ${SPLITTER_WIDTH}px minmax(${MIN_PANE_WIDTH}px, ${rightFr}fr)`;
      splitter.setAttribute('aria-valuemin', '20');
      splitter.setAttribute('aria-valuemax', '80');
      splitter.setAttribute('aria-valuenow', String(Math.round(leftFr)));
    }
  }

  function commit(): void {
    applyLayout();
    saveLayoutState(state);
  }

  function toggleCollapse(pane: PaneId): void {
    if (stacked) return;
    state.maximized = null;
    state.collapsed = state.collapsed === pane ? null : pane;
    commit();
  }

  function toggleMaximize(pane: PaneId): void {
    if (stacked) return;
    state.collapsed = null;
    state.maximized = state.maximized === pane ? null : pane;
    commit();
  }

  function reset(): void {
    state = defaultState();
    commit();
    onReset?.();
  }

  // ---- pointer resizing

  const onSplitterPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || stacked || state.collapsed !== null || state.maximized !== null) return;
    e.preventDefault();
    if (typeof splitter.setPointerCapture === 'function') {
      try {
        splitter.setPointerCapture(e.pointerId);
      } catch {
        /* ignore synthetic pointer events in tests */
      }
    }
    const avail = shownAvailPx > 0 ? shownAvailPx : measureAvailWidth();
    const startEditorPx = shownEditorPx > 0 ? shownEditorPx : editorPane.getBoundingClientRect().width;
    const startX = e.clientX;
    splitter.classList.add('is-active');
    document.body.classList.add('is-resizing');

    const onMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      if (avail > 0) {
        const nextPx = computeClampedEditorWidth(avail, (startEditorPx + dx) / avail);
        state.ratio = nextPx / avail;
      } else {
        state.ratio = clamp(state.ratio + dx / 1000, 0.2, 0.8);
      }
      applyLayout();
    };

    const onEnd = (): void => {
      splitter.removeEventListener('pointermove', onMove);
      splitter.removeEventListener('pointerup', onEnd);
      splitter.removeEventListener('pointercancel', onEnd);
      splitter.classList.remove('is-active');
      document.body.classList.remove('is-resizing');
      saveLayoutState(state);
    };

    splitter.addEventListener('pointermove', onMove);
    splitter.addEventListener('pointerup', onEnd);
    splitter.addEventListener('pointercancel', onEnd);
  };

  const onSplitterDblClick = (): void => {
    if (stacked) return;
    state.ratio = DEFAULT_SPLIT_RATIO;
    commit();
  };

  const onSplitterKeyDown = (e: KeyboardEvent): void => {
    if (stacked || state.collapsed !== null || state.maximized !== null) return;
    const step = e.shiftKey ? 64 : 16;
    const avail = shownAvailPx > 0 ? shownAvailPx : measureAvailWidth();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const delta = e.key === 'ArrowLeft' ? -step : step;
      if (avail > 0) {
        const basePx = shownEditorPx > 0 ? shownEditorPx : computeClampedEditorWidth(avail, state.ratio);
        const nextPx = computeClampedEditorWidth(avail, (basePx + delta) / avail);
        state.ratio = nextPx / avail;
      } else {
        state.ratio = clamp(state.ratio + delta / 1000, 0.2, 0.8);
      }
      commit();
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (avail > 0) {
        state.ratio = computeClampedEditorWidth(avail, 0) / avail;
      } else {
        state.ratio = 0.2;
      }
      commit();
    } else if (e.key === 'End') {
      e.preventDefault();
      if (avail > 0) {
        state.ratio = computeClampedEditorWidth(avail, 1) / avail;
      } else {
        state.ratio = 0.8;
      }
      commit();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      state.ratio = DEFAULT_SPLIT_RATIO;
      commit();
    }
  };

  const onEditorCollapse = (): void => {
    toggleCollapse('editor');
  };
  const onOutputCollapse = (): void => {
    toggleCollapse('output');
  };
  const onEditorMaximize = (): void => {
    toggleMaximize('editor');
  };
  const onOutputMaximize = (): void => {
    toggleMaximize('output');
  };
  const onResetClick = (): void => {
    reset();
  };

  const onDocumentKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || stacked || state.maximized === null) return;
    if (document.querySelector('dialog[open]') !== null) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement ||
      active instanceof HTMLSelectElement
    ) {
      return;
    }
    e.preventDefault();
    state.maximized = null;
    commit();
  };

  const onWindowResize = (): void => {
    if (resizeRaf !== 0) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      applyLayout();
    });
  };

  const onMediaChange = (e: MediaQueryListEvent): void => {
    stacked = e.matches;
    applyLayout();
  };

  splitter.addEventListener('pointerdown', onSplitterPointerDown);
  splitter.addEventListener('dblclick', onSplitterDblClick);
  splitter.addEventListener('keydown', onSplitterKeyDown);
  editorCollapseBtn.addEventListener('click', onEditorCollapse);
  outputCollapseBtn.addEventListener('click', onOutputCollapse);
  editorMaximizeBtn.addEventListener('click', onEditorMaximize);
  outputMaximizeBtn.addEventListener('click', onOutputMaximize);
  resetButton?.addEventListener('click', onResetClick);
  document.addEventListener('keydown', onDocumentKeyDown);
  window.addEventListener('resize', onWindowResize);
  mq?.addEventListener('change', onMediaChange);

  applyLayout();

  return {
    getState: () => ({ ...state }),
    reset,
    toggleCollapse,
    toggleMaximize,
    destroy: () => {
      if (resizeRaf !== 0) {
        window.cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
      }
      splitter.removeEventListener('pointerdown', onSplitterPointerDown);
      splitter.removeEventListener('dblclick', onSplitterDblClick);
      splitter.removeEventListener('keydown', onSplitterKeyDown);
      editorCollapseBtn.removeEventListener('click', onEditorCollapse);
      outputCollapseBtn.removeEventListener('click', onOutputCollapse);
      editorMaximizeBtn.removeEventListener('click', onEditorMaximize);
      outputMaximizeBtn.removeEventListener('click', onOutputMaximize);
      resetButton?.removeEventListener('click', onResetClick);
      document.removeEventListener('keydown', onDocumentKeyDown);
      window.removeEventListener('resize', onWindowResize);
      mq?.removeEventListener('change', onMediaChange);
    },
  };
}
