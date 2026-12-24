// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COLLAPSED_RAIL_WIDTH,
  computeClampedEditorWidth,
  DEFAULT_SPLIT_RATIO,
  initLayout,
  LAYOUT_STORAGE_KEY,
  loadLayoutState,
  MIN_PANE_WIDTH,
  SPLITTER_WIDTH,
} from '../harness/layout';

function createFixture(layoutWidth = 1212) {
  document.body.innerHTML = `
    <button id="reset-layout" type="button">Reset layout</button>
    <main class="layout" id="workspace">
      <section class="pane editor-pane" id="editor-pane">
        <header class="pane-head">
          <div class="pane-tools">
            <button type="button" id="editor-collapse" aria-expanded="true"></button>
            <button type="button" id="editor-maximize" aria-pressed="false"></button>
          </div>
        </header>
        <div class="pane-body" id="editor-pane-body"><textarea id="editor-ta"></textarea></div>
      </section>
      <div class="splitter" id="pane-splitter" role="separator" aria-orientation="vertical" tabindex="0"></div>
      <section class="pane output-pane" id="output-pane">
        <header class="pane-head">
          <div class="pane-tools">
            <button type="button" id="output-collapse" aria-expanded="true"></button>
            <button type="button" id="output-maximize" aria-pressed="false"></button>
          </div>
        </header>
        <div class="pane-body" id="output-pane-body"><div id="output-sentinel">keep me</div></div>
      </section>
    </main>
  `;

  const layout = document.getElementById('workspace')!;
  const editorPane = document.getElementById('editor-pane')!;
  const outputPane = document.getElementById('output-pane')!;
  const splitter = document.getElementById('pane-splitter')!;
  const editorCollapseBtn = document.getElementById('editor-collapse') as HTMLButtonElement;
  const editorMaximizeBtn = document.getElementById('editor-maximize') as HTMLButtonElement;
  const outputCollapseBtn = document.getElementById('output-collapse') as HTMLButtonElement;
  const outputMaximizeBtn = document.getElementById('output-maximize') as HTMLButtonElement;
  const resetButton = document.getElementById('reset-layout') as HTMLButtonElement;

  Object.defineProperty(layout, 'clientWidth', { configurable: true, value: layoutWidth });

  return {
    layout,
    editorPane,
    outputPane,
    splitter,
    editorCollapseBtn,
    editorMaximizeBtn,
    outputCollapseBtn,
    outputMaximizeBtn,
    resetButton,
  };
}

describe('DataCalculator workspace layout controller', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clamps editor width proportionally to minimum pane widths', () => {
    expect(computeClampedEditorWidth(1200, DEFAULT_SPLIT_RATIO)).toBe(500);
    expect(computeClampedEditorWidth(1200, 0.05)).toBe(MIN_PANE_WIDTH);
    expect(computeClampedEditorWidth(1200, 0.95)).toBe(1200 - MIN_PANE_WIDTH);
    // Narrow viewport below 2 * MIN_PANE_WIDTH splits evenly at half
    expect(computeClampedEditorWidth(400, 0.1)).toBe(200);
  });

  it('deserializes malformed or out-of-range localStorage defensively', () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, '{not json');
    expect(loadLayoutState()).toEqual({
      version: 1,
      ratio: DEFAULT_SPLIT_RATIO,
      collapsed: null,
      maximized: null,
    });

    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ version: 1, ratio: 5, collapsed: 'invalid', maximized: 'output' }),
    );
    expect(loadLayoutState()).toEqual({
      version: 1,
      ratio: DEFAULT_SPLIT_RATIO,
      collapsed: null,
      maximized: 'output',
    });
  });

  it('applies default 5:7 split and supports keyboard resizing + double-click reset', () => {
    const f = createFixture(1200 + SPLITTER_WIDTH);
    const ctrl = initLayout(f);

    expect(f.layout.style.gridTemplateColumns).toBe(`500px ${SPLITTER_WIDTH}px minmax(0, 1fr)`);
    expect(f.splitter.getAttribute('aria-valuenow')).toBe('42');

    // ArrowRight grows editor by 16px
    f.splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(f.layout.style.gridTemplateColumns).toBe(`516px ${SPLITTER_WIDTH}px minmax(0, 1fr)`);

    // Shift+ArrowLeft shrinks editor by 64px (516 - 64 = 452)
    f.splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    expect(f.layout.style.gridTemplateColumns).toBe(`452px ${SPLITTER_WIDTH}px minmax(0, 1fr)`);

    // Double-click resets back to default 5:7 ratio
    f.splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(f.layout.style.gridTemplateColumns).toBe(`500px ${SPLITTER_WIDTH}px minmax(0, 1fr)`);

    ctrl.destroy();
  });

  it('collapses, maximizes, preserves DOM nodes, restores via Escape, and resets layout', () => {
    const onReset = vi.fn();
    const f = createFixture(1200 + SPLITTER_WIDTH);
    const sentinel = document.getElementById('output-sentinel')!;
    const ctrl = initLayout({ ...f, onReset });

    // Collapse output pane
    f.outputCollapseBtn.click();
    expect(f.outputPane.classList.contains('is-collapsed')).toBe(true);
    expect(f.outputCollapseBtn.getAttribute('aria-expanded')).toBe('false');
    expect(f.splitter.hidden).toBe(true);
    expect(f.layout.style.gridTemplateColumns).toBe(`minmax(0, 1fr) ${COLLAPSED_RAIL_WIDTH}px`);
    expect(document.body.contains(sentinel)).toBe(true);

    // Maximize editor pane
    f.editorMaximizeBtn.click();
    expect(f.editorPane.classList.contains('is-maximized')).toBe(true);
    expect(f.outputPane.classList.contains('is-hidden-by-maximize')).toBe(true);
    expect(f.editorMaximizeBtn.getAttribute('aria-pressed')).toBe('true');
    expect(f.layout.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(document.body.contains(sentinel)).toBe(true);

    // Escape restores maximize when focus is not in an input/textarea
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ctrl.getState().maximized).toBeNull();
    expect(f.splitter.hidden).toBe(false);

    // Persisted state survives re-init
    f.editorCollapseBtn.click();
    ctrl.destroy();
    const ctrl2 = initLayout({ ...f, onReset });
    expect(ctrl2.getState().collapsed).toBe('editor');

    // Reset layout restores default state
    f.resetButton.click();
    expect(ctrl2.getState()).toEqual({
      version: 1,
      ratio: DEFAULT_SPLIT_RATIO,
      collapsed: null,
      maximized: null,
    });
    expect(onReset).toHaveBeenCalledTimes(1);
    ctrl2.destroy();
  });
});
