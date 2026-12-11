/**
 * Frontend Unit Tests - dense-rows shopping list layout (issue #33, Option A)
 *
 * Covers the interaction logic that the phone layout depends on:
 * swipe-gesture decisions, expanded-row state tracking across full-list
 * re-renders, the undo bookkeeping behind the delete snackbar, and the row
 * markup that createListItemElement builds for both layouts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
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
