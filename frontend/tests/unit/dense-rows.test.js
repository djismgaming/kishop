/**
 * Frontend Unit Tests - dense-rows shopping list layout (issue #33, Option A)
 *
 * Covers the interaction logic that the phone layout depends on:
 * swipe-gesture decisions, expanded-row state tracking across full-list
 * re-renders, the undo bookkeeping behind the delete snackbar, and the row
 * markup that createListItemElement builds for both layouts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appContent = readFileSync('app.js', 'utf-8');

/**
 * Evaluate app.js in a sandbox that mimics the browser (document + console)
 * and return the functions it exports for tests. Same pattern as
 * multi-line-entry.test.js.
 */
function loadAppModule() {
  const sandbox = {
    document: globalThis.document,
    console,
    setTimeout,
    clearTimeout,
    module: { exports: {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(appContent, sandbox);
  return sandbox.module.exports;
}

/**
 * Fake timer set: setTimeout never fires on its own, tests fire timers
 * explicitly and can assert which ones were cleared.
 */
function createFakeTimers() {
  const timers = new Map();
  const cleared = [];
  let nextId = 1;
  return {
    timers,
    cleared,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => {
      cleared.push(id);
      timers.delete(id);
    },
    fire(id) {
      const entry = timers.get(id);
      timers.delete(id);
      if (entry) entry.fn();
    },
    fireAll() {
      for (const id of [...timers.keys()]) this.fire(id);
    },
    delays() {
      return [...timers.values()].map(t => t.ms);
    },
  };
}

/**
 * Load app.js with the dense-rows layout active (matchMedia says we are at
 * phone width) so attachRowGestures attaches its listeners, with controllable
 * timers and an optional fetch stub.
 */
function loadDenseAppModule({ timers, fetch: fetchStub } = {}) {
  const sandbox = {
    document: globalThis.document,
    console,
    setTimeout: timers ? timers.setTimeout : setTimeout,
    clearTimeout: timers ? timers.clearTimeout : clearTimeout,
    module: { exports: {} },
    window: {
      matchMedia: (query) => ({ matches: query.includes('max-width: 600px') }),
    },
  };
  if (fetchStub) sandbox.fetch = fetchStub;
  vm.createContext(sandbox);
  vm.runInContext(appContent, sandbox);
  return sandbox.module.exports;
}

/** Dispatch a pointer event; fall back to MouseEvent where jsdom lacks it. */
function firePointer(type, target, { x = 0, y = 0, pointerId = 1 } = {}) {
  const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0 };
  let ev;
  if (typeof PointerEvent === 'function') {
    ev = new PointerEvent(type, { ...init, pointerId });
  } else {
    ev = new MouseEvent(type, init);
    ev.pointerId = pointerId;
  }
  target.dispatchEvent(ev);
  return ev;
}

/** Minimal DOM for the list render paths (counts, containers, section). */
function installListDom() {
  document.body.innerHTML =
    '<span id="active-count"></span><span id="completed-count"></span>' +
    '<div id="active-items-list"></div>' +
    '<div id="completed-section" class="hidden"><div id="completed-items-list"></div></div>';
}

describe('swipeAction', () => {
  let swipeAction;

  beforeEach(() => {
    swipeAction = loadAppModule().swipeAction;
  });

  it('deletes on a long enough leftward swipe', () => {
    expect(swipeAction(-100, 0, 390)).toBe('delete');
  });

  it('uses 25% of the row width when it is smaller than the px threshold', () => {
    // 390px row: min(72, 97.5) = 72 -> -80 deletes
    expect(swipeAction(-80, 0, 390)).toBe('delete');
    // narrow row: min(72, 200*0.25=50) = 50 -> -60 deletes, -40 does not
    expect(swipeAction(-60, 0, 200)).toBe('delete');
    expect(swipeAction(-40, 0, 200)).toBe('cancel');
  });

  it('cancels a short leftward swipe', () => {
    expect(swipeAction(-30, 0, 390)).toBe('cancel');
  });

  it('cancels a rightward swipe', () => {
    expect(swipeAction(50, 0, 390)).toBe('cancel');
  });

  it('treats a mostly-vertical drag as a scroll, not a delete', () => {
    expect(swipeAction(-120, 150, 390)).toBe('scroll');
  });

  it('treats a diagonal drag by its dominant axis', () => {
    expect(swipeAction(-120, 20, 390)).toBe('delete');
  });

  it('handles a missing row width without throwing', () => {
    expect(swipeAction(-100, 0, 0)).toBe('delete');
    expect(swipeAction(-30, 0, undefined)).toBe('cancel');
  });
});

describe('expanded-state tracking', () => {
  let mod;
  let item;

  beforeEach(() => {
    mod = loadAppModule();
    mod.clearListItemExpandedState();
    item = { id: 1, name: 'Milk', quantity: '1', completed: false };
  });

  it('starts collapsed', () => {
    expect(mod.isListItemExpanded(item)).toBe(false);
  });

  it('tracks expansion per item object', () => {
    const other = { id: 2, name: 'Eggs', quantity: '1' };
    mod.setListItemExpanded(item, true);
    expect(mod.isListItemExpanded(item)).toBe(true);
    expect(mod.isListItemExpanded(other)).toBe(false);
  });

  it('survives state that is keyed by object identity, not by array position', () => {
    // Simulates a re-sort/splice: the same object moves, a new one appears.
    mod.setListItemExpanded(item, true);
    const list = [item, { id: 2, name: 'Eggs' }];
    list.sort((a, b) => (b.id || 0) - (a.id || 0));
    list.splice(0, 1);
    list.push({ id: 3, name: 'Bread' });
    expect(mod.isListItemExpanded(item)).toBe(true);
    expect(list.includes(item)).toBe(true);
  });

  it('collapses again', () => {
    mod.setListItemExpanded(item, true);
    expect(mod.setListItemExpanded(item, false)).toBe(false);
    expect(mod.isListItemExpanded(item)).toBe(false);
  });

  it('clears all expanded state', () => {
    const other = { id: 2, name: 'Eggs' };
    mod.setListItemExpanded(item, true);
    mod.setListItemExpanded(other, true);
    mod.clearListItemExpandedState();
    expect(mod.isListItemExpanded(item)).toBe(false);
    expect(mod.isListItemExpanded(other)).toBe(false);
  });
});

describe('undo bookkeeping', () => {
  let mod;

  beforeEach(() => {
    mod = loadAppModule();
    mod.clearPendingUndo();
  });

  it('has no pending undo initially', () => {
    expect(mod.takePendingUndo()).toBe(null);
  });

  it('stores and consumes a single undo entry', () => {
    let calls = 0;
    mod.setPendingUndo(() => calls++, undefined);
    const entry = mod.takePendingUndo();
    expect(entry).not.toBe(null);
    entry.onUndo();
    expect(calls).toBe(1);
    expect(mod.takePendingUndo()).toBe(null);
  });

  it('replaces a previous pending undo (only the latest delete is undoable)', () => {
    let first = 0;
    let second = 0;
    mod.setPendingUndo(() => first++, undefined);
    mod.setPendingUndo(() => second++, undefined);
    const entry = mod.takePendingUndo();
    entry.onUndo();
    expect(first).toBe(0);
    expect(second).toBe(1);
  });

  it('clears the pending entry', () => {
    mod.setPendingUndo(() => {}, undefined);
    mod.clearPendingUndo();
    expect(mod.takePendingUndo()).toBe(null);
  });

  it('exposes the snackbar timeout as a positive number of ms', () => {
    expect(mod.UNDO_TIMEOUT_MS).toBeGreaterThan(0);
    expect(mod.LONG_PRESS_MS).toBeGreaterThan(0);
  });
});

describe('createListItemElement (dense-rows markup)', () => {
  let mod;
  let item;

  beforeEach(() => {
    mod = loadAppModule();
    mod.clearListItemExpandedState();
    item = { id: 7, name: 'Chicken thighs family pack', quantity: '3', completed: false };
  });

  it('builds a summary button with the name, qty badge and edit glyph', () => {
    const el = mod.createListItemElement(item, 0);
    const summary = el.querySelector('.list-item-row__summary');
    expect(summary).not.toBe(null);
    expect(summary.tagName).toBe('BUTTON');
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.list-item-row__name').textContent).toBe('Chicken thighs family pack');
    expect(el.querySelector('.list-item-row__qty').textContent).toBe('×3');
    expect(el.querySelector('.list-item-row__edit')).not.toBe(null);
  });

  it('escapes the item name in the summary', () => {
    item.name = '<img src=x onerror=alert(1)>';
    const el = mod.createListItemElement(item, 0);
    expect(el.querySelector('.list-item-row__name').querySelector('img')).toBe(null);
    expect(el.querySelector('.list-item-row__name').textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('keeps the edit panel (name input, qty stepper, delete) in the row', () => {
    const el = mod.createListItemElement(item, 0);
    expect(el.querySelector('.list-item-card__name-input')).not.toBe(null);
    expect(el.querySelectorAll('.list-item-card__qty-btn').length).toBe(2);
    expect(el.querySelector('.list-item-card__delete')).not.toBe(null);
    expect(el.querySelector('.list-item-card__checkbox')).not.toBe(null);
  });

  it('renders expanded when the item is marked expanded (state survives re-render)', () => {
    mod.setListItemExpanded(item, true);
    const el = mod.createListItemElement(item, 0);
    expect(el.classList.contains('list-item-card--expanded')).toBe(true);
    expect(el.querySelector('.list-item-row__summary').getAttribute('aria-expanded')).toBe('true');
  });

  it('re-rendering the same item object keeps its expanded state', () => {
    mod.setListItemExpanded(item, true);
    const first = mod.createListItemElement(item, 0);
    expect(first.classList.contains('list-item-card--expanded')).toBe(true);
    // A full-list re-render builds a brand-new element for the same object.
    const second = mod.createListItemElement(item, 0);
    expect(second.classList.contains('list-item-card--expanded')).toBe(true);
    expect(second).not.toBe(first);
  });
});

describe('row gesture surface exclusions (PR #41, bug 1)', () => {
  let mod, fakeTimers, fetchCalls, item, el, row;

  beforeEach(() => {
    installListDom();
    fakeTimers = createFakeTimers();
    fetchCalls = [];
    const fetchStub = (url, opts) => {
      fetchCalls.push({ url, opts });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    };
    mod = loadDenseAppModule({ timers: fakeTimers, fetch: fetchStub });
    item = { id: 42, name: 'Milk', quantity: '2', completed: false };
    mod.appData.listItems.push(item);
    el = mod.createListItemElement(item, 0);
    document.getElementById('active-items-list').appendChild(el);
    row = el.querySelector('.list-item-row');
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('pointerdown on the name input does not start a gesture', () => {
    firePointer('pointerdown', el.querySelector('.list-item-card__name-input'), { x: 60, y: 20 });
    expect(fakeTimers.delays()).not.toContain(mod.LONG_PRESS_MS);
  });

  it('pointerdown on the qty stepper buttons does not start a gesture', () => {
    for (const btn of el.querySelectorAll('.list-item-card__qty-btn')) {
      firePointer('pointerdown', btn, { x: 200, y: 20 });
    }
    expect(fakeTimers.delays()).not.toContain(mod.LONG_PRESS_MS);
  });

  it('pointerdown on the panel delete button does not start a gesture', () => {
    firePointer('pointerdown', el.querySelector('.list-item-card__delete'), { x: 300, y: 20 });
    expect(fakeTimers.delays()).not.toContain(mod.LONG_PRESS_MS);
  });

  it('pointerdown on the checkbox still does not start a gesture', () => {
    firePointer('pointerdown', el.querySelector('.list-item-card__checkbox'), { x: 10, y: 20 });
    expect(fakeTimers.delays()).not.toContain(mod.LONG_PRESS_MS);
  });

  it('long-pressing the name input does not delete the item (reviewer scenario a)', () => {
    firePointer('pointerdown', el.querySelector('.list-item-card__name-input'), { x: 60, y: 20 });
    fakeTimers.fireAll(); // would fire the long-press timer if one were armed
    expect(mod.appData.listItems).toContain(item);
    const snackbar = document.getElementById('undo-snackbar');
    expect(snackbar === null || snackbar.classList.contains('hidden')).toBe(true);
  });

  it('a horizontal drag over the qty stepper does not swipe-delete (reviewer scenario b)', () => {
    const stepper = el.querySelector('.list-item-card__qty-btn[data-action="increase"]');
    firePointer('pointerdown', stepper, { x: 200, y: 20 });
    // Drag well past the delete threshold leftwards, then release.
    firePointer('pointermove', stepper, { x: 80, y: 20 });
    firePointer('pointerup', stepper, { x: 80, y: 20 });
    fakeTimers.fireAll();
    expect(row.style.transform).toBe('');
    expect(el.classList.contains('list-item-card--swiping')).toBe(false);
    expect(mod.appData.listItems).toContain(item);
  });

  it('pointerdown on the summary arms the long-press delete timer', () => {
    firePointer('pointerdown', el.querySelector('.list-item-row__summary'), { x: 100, y: 20 });
    expect(fakeTimers.delays()).toContain(mod.LONG_PRESS_MS);
  });

  it('pointerdown on the row surface (outside panel controls) arms the timer', () => {
    firePointer('pointerdown', row, { x: 150, y: 28 });
    expect(fakeTimers.delays()).toContain(mod.LONG_PRESS_MS);
  });

  it('a completed long-press on the summary deletes the item with an undo snackbar', () => {
    firePointer('pointerdown', el.querySelector('.list-item-row__summary'), { x: 100, y: 20 });
    fakeTimers.fireAll();
    expect(mod.appData.listItems).not.toContain(item);
    const snackbar = document.getElementById('undo-snackbar');
    expect(snackbar).not.toBe(null);
    expect(snackbar.classList.contains('hidden')).toBe(false);
    expect(snackbar.querySelector('.undo-snackbar__message').textContent).toBe('Deleted "Milk"');
    expect(fetchCalls.some(c => c.opts && c.opts.method === 'DELETE')).toBe(true);
  });
});

describe('row click guard is scoped to pointer-driven clicks (PR #41, minor)', () => {
  let mod, fakeTimers, item, el, summary;

  beforeEach(() => {
    installListDom();
    fakeTimers = createFakeTimers();
    mod = loadDenseAppModule({ timers: fakeTimers, fetch: () => Promise.resolve({ ok: true }) });
    item = { id: 43, name: 'Eggs', quantity: '1', completed: false };
    mod.appData.listItems.push(item);
    el = mod.createListItemElement(item, 0);
    document.getElementById('active-items-list').appendChild(el);
    summary = el.querySelector('.list-item-row__summary');
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  /** End a short (cancel) swipe on the row surface to arm the click guard. */
  function endCancelSwipe() {
    const row = el.querySelector('.list-item-row');
    firePointer('pointerdown', row, { x: 150, y: 28 });
    firePointer('pointermove', row, { x: 130, y: 28 }); // commits to horizontal
    firePointer('pointerup', row, { x: 130, y: 28 });   // -20px < threshold: cancel
    expect(mod.appData.listItems).toContain(item); // the swipe deleted nothing
  }

  it('a pointer-driven click (detail >= 1) right after a gesture is swallowed', () => {
    endCancelSwipe();
    summary.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(summary.getAttribute('aria-expanded')).toBe('false');
  });

  it('a keyboard-driven click (detail 0) is not swallowed by the guard', () => {
    endCancelSwipe();
    summary.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(el.classList.contains('list-item-card--expanded')).toBe(true);
  });
});

describe('undo snackbar timer is cleared on undo (PR #41, bug 2)', () => {
  let mod, fakeTimers;

  beforeEach(() => {
    document.body.innerHTML = '';
    fakeTimers = createFakeTimers();
    mod = loadDenseAppModule({ timers: fakeTimers });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('takePendingUndo clears the stored auto-hide timer', () => {
    mod.setPendingUndo(() => {}, 42);
    mod.takePendingUndo();
    expect(fakeTimers.cleared).toContain(42);
  });

  it('undo click clears the first delete\'s timer so it cannot truncate a later snackbar', () => {
    let firstUndo = 0;
    // delete -> undo
    mod.showUndoSnackbar('Deleted "A"', () => firstUndo++);
    const firstTimer = [...fakeTimers.timers.keys()][0];
    document.querySelector('#undo-snackbar .undo-snackbar__action').click();
    expect(firstUndo).toBe(1);
    expect(fakeTimers.timers.has(firstTimer)).toBe(false); // timer disarmed
    expect(fakeTimers.cleared).toContain(firstTimer);

    // delete again -> the second snackbar owns only its own timer
    mod.showUndoSnackbar('Deleted "B"', () => {});
    const secondTimer = [...fakeTimers.timers.keys()].pop();
    expect(secondTimer).not.toBe(firstTimer);
    expect(document.getElementById('undo-snackbar').classList.contains('hidden')).toBe(false);

    // The first delete's timer is gone, so only the second snackbar's own
    // expiry (full 5s window) can hide it.
    fakeTimers.fire(secondTimer);
    expect(document.getElementById('undo-snackbar').classList.contains('hidden')).toBe(true);
    expect(mod.takePendingUndo()).toBe(null);
  });
});

describe('captureShoppingListFocus / restoreShoppingListFocus', () => {
  let mod, item;

  beforeEach(() => {
    installListDom();
    mod = loadAppModule();
    mod.clearListItemExpandedState();
    item = { id: 5, name: 'Milk', quantity: '1', completed: false };
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  function renderItem(subject) {
    const el = mod.createListItemElement(subject, 0);
    document.getElementById('active-items-list').appendChild(el);
    return el;
  }

  function rerender(subject) {
    document.getElementById('active-items-list').innerHTML = '';
    return renderItem(subject);
  }

  it('restores focus to the name input after a full re-render, cursor at end', () => {
    let el = renderItem(item);
    const input = el.querySelector('.list-item-card__name-input');
    input.focus();
    input.setSelectionRange(1, 1); // not at the end on purpose
    mod.captureShoppingListFocus();

    el = rerender(item);
    mod.restoreShoppingListFocus();

    const restored = document.activeElement;
    expect(restored).toBe(el.querySelector('.list-item-card__name-input'));
    expect(restored.selectionStart).toBe(item.name.length);
    expect(restored.selectionEnd).toBe(item.name.length);
  });

  it('restores focus to a qty button after a full re-render', () => {
    let el = renderItem(item);
    el.querySelector('.list-item-card__qty-btn[data-action="increase"]').focus();
    mod.captureShoppingListFocus();

    el = rerender(item);
    mod.restoreShoppingListFocus();

    expect(document.activeElement).toBe(
      el.querySelector('.list-item-card__qty-btn[data-action="increase"]')
    );
  });

  it('restores focus to the checkbox after a full re-render', () => {
    let el = renderItem(item);
    el.querySelector('.list-item-card__checkbox').focus();
    mod.captureShoppingListFocus();

    el = rerender(item);
    mod.restoreShoppingListFocus();

    expect(document.activeElement).toBe(el.querySelector('.list-item-card__checkbox'));
  });

  it('restores focus to the row summary after a full re-render', () => {
    let el = renderItem(item);
    el.querySelector('.list-item-row__summary').focus();
    mod.captureShoppingListFocus();

    el = rerender(item);
    mod.restoreShoppingListFocus();

    expect(document.activeElement).toBe(el.querySelector('.list-item-row__summary'));
  });

  it('capture is a no-op when focus is outside the shopping list', () => {
    renderItem(item);
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    outside.focus();
    mod.captureShoppingListFocus();

    rerender(item);
    mod.restoreShoppingListFocus();

    expect(document.activeElement).toBe(outside);
  });

  it('capture is a no-op (and does not throw) when the focused element has no item', () => {
    renderItem(item);
    const plain = document.createElement('div');
    document.body.appendChild(plain);
    plain.tabIndex = 0;
    plain.focus();
    expect(() => mod.captureShoppingListFocus()).not.toThrow();

    rerender(item);
    expect(() => mod.restoreShoppingListFocus()).not.toThrow();
  });

  it('restore is a no-op when the captured item is gone from the list', () => {
    let el = renderItem(item);
    el.querySelector('.list-item-card__name-input').focus();
    mod.captureShoppingListFocus();

    // Re-render without the captured item (e.g. it was deleted elsewhere).
    const other = { id: 6, name: 'Bread', quantity: '1' };
    rerender(other);
    expect(() => mod.restoreShoppingListFocus()).not.toThrow();
    expect(document.activeElement).not.toBe(
      document.querySelector('.list-item-card__name-input')
    );
  });

  it('capture and restore are independent calls: restore consumes the pending focus', () => {
    let el = renderItem(item);
    el.querySelector('.list-item-card__name-input').focus();
    mod.captureShoppingListFocus();

    el = rerender(item);
    mod.restoreShoppingListFocus();
    // A second restore with no capture in between must not re-steal focus.
    document.body.focus?.();
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    mod.restoreShoppingListFocus();
    expect(document.activeElement).toBe(other);
  });
});
