/**
 * @vitest-environment jsdom
 *
 * Controller menu navigation: spatial focus moves, slider stepping, pressing
 * the focused control, closing dialogs and switching tabs. jsdom has no
 * layout, so each control is given a box explicitly.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../src/game/InputManager';
import { activate, closeTopDialog, cycleTab, navigate, stepRange } from '../src/ui/gamepadNav';

function box(element: Element, left: number, top: number, width = 100, height = 40): void {
  const rect = {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => rect, configurable: true });
  Object.defineProperty(element, 'getClientRects', { value: () => [rect], configurable: true });
}

/** Gives every element a box; positioned controls get theirs afterwards. */
function layoutAll(): void {
  for (const element of document.body.querySelectorAll('*')) box(element, 0, 0, 1000, 1000);
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('spatial navigation', () => {
  function menu(): Record<string, HTMLButtonElement> {
    document.body.innerHTML = `
      <div class="screen">
        <button id="play" class="button button--primary">Play</button>
        <button id="settings">Settings</button>
        <button id="credits">Credits</button>
        <button id="install">Install</button>
      </div>`;
    layoutAll();
    const get = (id: string): HTMLButtonElement => document.getElementById(id) as HTMLButtonElement;
    //   [ play (full width)      ]
    //   [ settings ] [ credits ]
    //   [ install  (full width)  ]
    box(get('play'), 0, 0, 400, 50);
    box(get('settings'), 0, 70, 190, 50);
    box(get('credits'), 210, 70, 190, 50);
    box(get('install'), 0, 140, 400, 50);
    return { play: get('play'), settings: get('settings'), credits: get('credits'), install: get('install') };
  }

  it('focuses the primary action when nothing is focused', () => {
    const b = menu();
    expect(navigate('down')).toBe(true);
    expect(document.activeElement).toBe(b.play);
  });

  it('moves to the nearest control in each direction', () => {
    const b = menu();
    b.play.focus();
    navigate('down');
    expect([b.settings, b.credits]).toContain(document.activeElement);
    b.settings.focus();
    navigate('right');
    expect(document.activeElement).toBe(b.credits);
    navigate('left');
    expect(document.activeElement).toBe(b.settings);
    navigate('down');
    expect(document.activeElement).toBe(b.install);
    b.credits.focus();
    navigate('up');
    expect(document.activeElement).toBe(b.play);
  });

  it('stays put at an edge', () => {
    const b = menu();
    b.play.focus();
    expect(navigate('up')).toBe(false);
    expect(document.activeElement).toBe(b.play);
  });

  it('skips disabled and hidden controls', () => {
    const b = menu();
    b.settings.disabled = true;
    Object.defineProperty(b.credits, 'getClientRects', { value: () => [], configurable: true });
    b.play.focus();
    navigate('down');
    expect(document.activeElement).toBe(b.install);
  });

  it('stays inside the topmost dialog', () => {
    document.body.innerHTML = `
      <button id="behind">Behind</button>
      <div role="dialog" aria-modal="true">
        <button id="a" class="button--primary">A</button>
        <button id="b">B</button>
      </div>`;
    layoutAll();
    box(document.getElementById('behind')!, 0, 200);
    box(document.getElementById('a')!, 0, 0);
    box(document.getElementById('b')!, 0, 60);
    document.getElementById('a')!.focus();
    navigate('down');
    expect(document.activeElement?.id).toBe('b');
    expect(navigate('down')).toBe(false);
  });
});

describe('sliders', () => {
  function slider(value: string, step = '0.05', min = '0', max = '1'): HTMLInputElement {
    document.body.innerHTML = `<input type="range" min="${min}" max="${max}" step="${step}" value="${value}">`;
    layoutAll();
    return document.querySelector('input')!;
  }

  it('steps by one step and fires input and change', () => {
    const input = slider('0.5');
    const onInput = vi.fn();
    const onChange = vi.fn();
    input.addEventListener('input', onInput);
    input.addEventListener('change', onChange);
    input.focus();
    expect(navigate('right')).toBe(true);
    expect(input.value).toBe('0.55');
    navigate('left');
    navigate('left');
    expect(input.value).toBe('0.45');
    expect(onInput).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('clamps to the range and reports no change at the ends', () => {
    const input = slider('1');
    expect(stepRange(input, 1)).toBe(false);
    expect(input.value).toBe('1');
    const low = slider('0');
    expect(stepRange(low, -1)).toBe(false);
  });

  it('keeps values on the step grid without float drift', () => {
    const input = slider('0.1');
    stepRange(input, 1);
    stepRange(input, 1);
    expect(input.value).toBe('0.2');
    const fov = slider('75', '1', '60', '100');
    stepRange(fov, 1);
    expect(fov.value).toBe('76');
  });

  it('is not pressed by select', () => {
    const input = slider('0.5');
    const click = vi.fn();
    input.addEventListener('click', click);
    input.focus();
    expect(activate()).toBe(false);
    expect(click).not.toHaveBeenCalled();
  });
});

describe('select, back and tabs', () => {
  it('clicks the focused control', () => {
    document.body.innerHTML = '<button id="go">Go</button>';
    layoutAll();
    const button = document.getElementById('go')!;
    const click = vi.fn();
    button.addEventListener('click', click);
    button.focus();
    expect(activate()).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('does not click a control that is not accepting clicks yet', () => {
    document.body.innerHTML =
      '<div style="pointer-events: none"><button id="go">Go</button></div>';
    layoutAll();
    const button = document.getElementById('go')!;
    const click = vi.fn();
    button.addEventListener('click', click);
    button.focus();
    expect(activate()).toBe(false);
    expect(click).not.toHaveBeenCalled();
  });

  it('closes the topmost dialog through its own close button', () => {
    document.body.innerHTML = `
      <div role="dialog" aria-modal="true" id="outer">
        <button class="modal__close" id="outer-close">x</button>
        <div role="dialog" aria-modal="true" id="inner">
          <button class="modal__close" id="inner-close">x</button>
        </div>
      </div>`;
    layoutAll();
    const outer = vi.fn();
    const inner = vi.fn();
    document.getElementById('outer-close')!.addEventListener('click', outer);
    document.getElementById('inner-close')!.addEventListener('click', inner);
    expect(closeTopDialog()).toBe(true);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('reports nothing to close without a dialog', () => {
    document.body.innerHTML = '<button>Play</button>';
    layoutAll();
    expect(closeTopDialog()).toBe(false);
  });

  it('cycles tabs both ways, wrapping, and focuses the new tab', () => {
    document.body.innerHTML = `
      <div role="dialog" aria-modal="true">
        <div role="tablist">
          <button role="tab" id="t1" aria-selected="true">1</button>
          <button role="tab" id="t2" aria-selected="false">2</button>
          <button role="tab" id="t3" aria-selected="false">3</button>
        </div>
      </div>`;
    layoutAll();
    const tabs = ['t1', 't2', 't3'].map((id) => document.getElementById(id)!);
    const select = (index: number): void =>
      tabs.forEach((tab, i) => tab.setAttribute('aria-selected', String(i === index)));
    tabs.forEach((tab, i) => tab.addEventListener('click', () => select(i)));

    cycleTab(1);
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs[1]);
    cycleTab(-1);
    cycleTab(-1);
    expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
    cycleTab(1);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('input manager gamepad axis', () => {
  it('adds controller steering to the analog axes, clamped, and clears it', () => {
    const manager = new InputManager({
      onPauseToggle: () => undefined,
      onBlur: () => undefined,
      isPlaying: () => true,
    });
    manager.attach();
    manager.setGamepadAxis(0.5, -0.25);
    expect(manager.input.axisX).toBe(0.5);
    expect(manager.input.axisY).toBe(-0.25);
    manager.setAxis(0.8, 0);
    expect(manager.input.axisX).toBe(1);
    manager.setAxis(0, 0);
    manager.setGamepadAxis(Number.NaN, 3);
    expect(manager.input.axisX).toBe(0);
    expect(manager.input.axisY).toBe(1);
    manager.clear();
    expect(manager.input.axisX).toBe(0);
    expect(manager.input.axisY).toBe(0);
    // After a clear the next poll re-applies the same stick position.
    manager.setGamepadAxis(0.3, 0.3);
    expect(manager.input.axisX).toBeCloseTo(0.3);
    manager.dispose();
  });
});
