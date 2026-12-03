/**
 * VOIDRUSH — menu navigation with a game controller.
 *
 * Controller presses are turned into the same things a mouse or keyboard
 * does: focus moves between the buttons on the topmost screen, and "select"
 * clicks the focused button, so every screen keeps a single code path and no
 * game logic is duplicated here.
 *
 *   direction  → spatial focus move (nearest control that way)
 *   left/right on a slider → step its value
 *   select     → click the focused control
 *   back       → the topmost dialog's close button, if it has one
 *   tab ±1     → previous / next tab in a tab list
 */

import type { NavDirection } from '../input/GamepadInput';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Boxes may touch or overlap this much and still count as side by side. */
const EDGE_TOLERANCE = 4;

/** Close buttons of the dialogs, in the order they are tried. */
const CLOSE_SELECTOR = '.modal__close, .calibrate__close';

function isVisible(element: Element): boolean {
  if (element.getClientRects().length === 0) return false;
  if (element.closest('[inert], [aria-hidden="true"]')) return false;
  return getComputedStyle(element).visibility !== 'hidden';
}

/** True when a click would not reach the element (e.g. buttons not armed yet). */
function blocksPointer(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (getComputedStyle(node).pointerEvents === 'none') return true;
  }
  return false;
}

/** The topmost open dialog, or the whole page when none is open. */
export function activeScope(doc: Document = document): Element {
  const dialogs = doc.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (let i = dialogs.length - 1; i >= 0; i -= 1) {
    const dialog = dialogs[i]!;
    if (isVisible(dialog)) return dialog;
  }
  return doc.body;
}

/** Every control a controller can reach on the current screen, in DOM order. */
export function focusables(scope: Element): HTMLElement[] {
  const result: HTMLElement[] = [];
  for (const element of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (isVisible(element)) result.push(element);
  }
  return result;
}

function focusElement(element: HTMLElement): void {
  element.focus();
  // Inside a scrolling panel, bring the control fully into view.
  if (typeof element.scrollIntoView === 'function') {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

/** Where focus starts when nothing on the screen has it: the primary action. */
function preferred(items: readonly HTMLElement[]): HTMLElement {
  return items.find((item) => item.classList.contains('button--primary')) ?? items[0]!;
}

/** The focused control, if it is one the controller can reach right now. */
function current(scope: Element, items: readonly HTMLElement[]): HTMLElement | null {
  const active = scope.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement) || !scope.contains(active)) return null;
  return items.includes(active) ? active : null;
}

function isRange(element: Element): element is HTMLInputElement {
  return element instanceof HTMLInputElement && element.type === 'range';
}

/**
 * Steps a slider by one `step` and fires the events React listens for, so the
 * setting changes exactly as if it had been dragged.
 */
export function stepRange(input: HTMLInputElement, sign: 1 | -1): boolean {
  const min = input.min === '' ? 0 : Number(input.min);
  const max = input.max === '' ? 100 : Number(input.max);
  const rawStep = Number(input.step);
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
  const value = Number(input.value);
  if (![min, max, value].every(Number.isFinite)) return false;

  // Snap to the step grid, avoiding float drift such as 0.30000000000000004.
  const snapped = Math.round((value + sign * step - min) / step) * step + min;
  const next = Number(Math.min(max, Math.max(min, snapped)).toFixed(6));
  if (next === value) return false;

  // React tracks the last value it saw through the property setter; going
  // through the prototype's setter makes it notice the change.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, String(next));
  else input.value = String(next);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * Moves focus to the nearest control in `direction`. With nothing focused it
 * focuses the screen's primary action. Returns true when anything changed.
 */
export function navigate(direction: NavDirection, doc: Document = document): boolean {
  const scope = activeScope(doc);
  const items = focusables(scope);
  if (items.length === 0) return false;

  const from = current(scope, items);
  if (!from) {
    focusElement(preferred(items));
    return true;
  }

  if (isRange(from) && (direction === 'left' || direction === 'right')) {
    return stepRange(from, direction === 'right' ? 1 : -1);
  }

  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  const vertical = direction === 'up' || direction === 'down';

  // Candidates are ranked by tier first, then by distance:
  //   0  wholly past the focused control's edge, and in line with it
  //   1  wholly past the edge, but off to one side
  //   2  only its centre is past (overlapping boxes), a last resort
  let best: HTMLElement | null = null;
  let bestTier = Number.POSITIVE_INFINITY;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const item of items) {
    if (item === from) continue;
    const b = item.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    const dx = bx - ax;
    const dy = by - ay;

    let along: number;
    let beyondEdge: boolean;
    let gap: number;
    let offset: number;
    switch (direction) {
      case 'down':
        along = dy;
        beyondEdge = b.top >= a.bottom - EDGE_TOLERANCE;
        break;
      case 'up':
        along = -dy;
        beyondEdge = b.bottom <= a.top + EDGE_TOLERANCE;
        break;
      case 'right':
        along = dx;
        beyondEdge = b.left >= a.right - EDGE_TOLERANCE;
        break;
      case 'left':
        along = -dx;
        beyondEdge = b.right <= a.left + EDGE_TOLERANCE;
        break;
    }
    if (vertical) {
      // Space between the two boxes across the move; 0 when they overlap.
      gap = Math.max(0, b.left - a.right, a.left - b.right);
      offset = Math.abs(dx);
    } else {
      gap = Math.max(0, b.top - a.bottom, a.top - b.bottom);
      offset = Math.abs(dy);
    }
    // Only controls that actually lie in that direction.
    if (along <= 1) continue;
    const tier = !beyondEdge ? 2 : gap === 0 ? 0 : 1;
    const score = along + gap * 2 + offset * 0.25;
    if (tier < bestTier || (tier === bestTier && score < bestScore)) {
      bestTier = tier;
      bestScore = score;
      best = item;
    }
  }

  if (!best) return false;
  focusElement(best);
  return true;
}

/** Presses the focused control. With nothing focused, focuses the primary one. */
export function activate(doc: Document = document): boolean {
  const scope = activeScope(doc);
  const items = focusables(scope);
  if (items.length === 0) return false;
  const target = current(scope, items);
  if (!target) {
    focusElement(preferred(items));
    return true;
  }
  // Sliders are adjusted with left and right; there is nothing to press.
  if (isRange(target)) return false;
  if (blocksPointer(target)) return false;
  target.click();
  return true;
}

/**
 * Closes the topmost dialog through its own close button, so the screen runs
 * its usual close logic. Returns false when there is nothing to close.
 */
export function closeTopDialog(doc: Document = document): boolean {
  const scope = activeScope(doc);
  if (scope === doc.body) return false;
  for (const button of scope.querySelectorAll<HTMLButtonElement>(CLOSE_SELECTOR)) {
    // Only this dialog's own close button, not one in a dialog nested inside.
    if (button.closest('[role="dialog"]') !== scope) continue;
    if (button.disabled || !isVisible(button) || blocksPointer(button)) continue;
    button.click();
    return true;
  }
  return false;
}

/** Selects the previous (-1) or next (+1) tab of the screen's tab list. */
export function cycleTab(delta: 1 | -1, doc: Document = document): boolean {
  const scope = activeScope(doc);
  const list = scope.querySelector('[role="tablist"]');
  if (!list) return false;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].filter(isVisible);
  if (tabs.length < 2) return false;
  const selected = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
  const next = tabs[(Math.max(selected, 0) + delta + tabs.length) % tabs.length]!;
  next.click();
  focusElement(next);
  return true;
}
