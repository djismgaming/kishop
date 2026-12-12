/**
 * Frontend Unit Tests - rapid-entry quantity stepper (issue #34)
 *
 * The Budget screen's rapid-entry form now shows the quantity as a stepper
 * ( − )  1  ( + ) instead of a bare input: the +/- buttons are the primary
 * path, typing still works, and the value is always a real integer >= 1
 * (a 0-qty item would silently vanish from the budget math). These tests
 * cover the default of 1, the button behavior (including the inert minus at
 * the floor), clamping of typed values, and the reset after a rapid add.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appContent = readFileSync('app.js', 'utf-8');
const htmlContent = readFileSync('index.html', 'utf-8');

/** DOM with everything setupEventListeners() and the add flow touch. */
function makeDom() {
  return new JSDOM(`<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body>
  <button id="theme-toggle"></button>
  <section id="budget-tracker-view">
    <span id="hero-spent"></span>
    <input id="hero-budget-input">
    <div id="budget-progress-fill"></div>
    <div id="budget-status"></div>
    <span id="budget-percentage"></span>
    <section class="rapid-entry">
      <div class="rapid-entry__field">
        <label class="rapid-entry__label" for="rapid-price">Price ($)</label>
        <input type="number" id="rapid-price" class="rapid-entry__input" placeholder="0.00" step="0.01" inputmode="decimal">
      </div>
      <div class="rapid-entry__field">
        <label class="rapid-entry__label" for="rapid-quantity">Quantity</label>
        <div class="rapid-entry__qty-controls">
          <button type="button" class="rapid-entry__qty-btn" id="rapid-qty-decrease" aria-label="Decrease quantity">
            <span class="material-symbols-outlined" aria-hidden="true">remove</span>
          </button>
          <input type="number" id="rapid-quantity" class="rapid-entry__qty-input" value="1" step="1" inputmode="numeric">
          <button type="button" class="rapid-entry__qty-btn" id="rapid-qty-increase" aria-label="Increase quantity">
            <span class="material-symbols-outlined" aria-hidden="true">add</span>
          </button>
        </div>
      </div>
      <button class="rapid-entry__submit" id="rapid-add-btn">Add Item to List</button>
    </section>
    <div id="recent-items-list" class="shopping-list"></div>
  </section>
</body>
</html>`);
}

/**
 * Evaluate app.js in a sandbox wired to the test DOM. init() is registered
 * on DOMContentLoaded but not fired (same trick as guest-mode.test.js);
 * tests call the exported setupEventListeners() to wire the handlers.
 */
function loadAppModule() {
  const dom = makeDom();
  const doc = dom.window.document;
  const documentProxy = new Proxy(doc, {
    get(target, prop) {
      if (prop === 'addEventListener') {
        return (type, listener) => {
          if (type !== 'DOMContentLoaded') target.addEventListener(type, listener);
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  const sandbox = {
    document: documentProxy,
    window: dom.window,
    console,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} },
    fetch: vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ id: 'srv-1' }) })),
    module: { exports: {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(appContent, sandbox);
  const mod = sandbox.module.exports;
  mod.setupEventListeners();
  return { mod, dom, doc: dom.window.document };
}

function dispatch(el, type, init) {
  el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, init));
}

describe('Rapid-entry quantity stepper markup (issue #34)', () => {
  it('replaces the bare quantity input with a stepper defaulting to a real 1', () => {
    expect(htmlContent).toMatch(
      /id="rapid-qty-decrease"[^>]*aria-label="Decrease quantity"/
    );
    expect(htmlContent).toMatch(
      /id="rapid-qty-increase"[^>]*aria-label="Increase quantity"/
    );
    expect(htmlContent).toMatch(/id="rapid-quantity"[^>]*value="1"/);
    // The old placeholder-only input is gone.
    expect(htmlContent).not.toMatch(/id="rapid-quantity"[^>]*placeholder="1"/);
  });

  it('keeps the value typed: a numeric input with step 1 sits between the buttons', () => {
    expect(htmlContent).toMatch(
      /class="rapid-entry__qty-btn" id="rapid-qty-decrease"[\s\S]*?<input type="number" id="rapid-quantity" class="rapid-entry__qty-input"[\s\S]*?id="rapid-qty-increase"/
    );
    expect(htmlContent).toMatch(/id="rapid-quantity"[^>]*step="1"[^>]*inputmode="numeric"/);
  });
});

describe('Rapid-entry stepper behavior', () => {
  let setup;

  beforeEach(() => {
    setup = loadAppModule();
  });

  it('shows 1 by default with the minus button dimmed', () => {
    const { doc } = setup;
    expect(doc.getElementById('rapid-quantity').value).toBe('1');
    expect(doc.getElementById('rapid-qty-decrease').getAttribute('aria-disabled')).toBe('true');
    expect(doc.getElementById('rapid-qty-increase').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('+ increments the quantity immediately', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');
    const increase = doc.getElementById('rapid-qty-increase');

    increase.click();
    expect(input.value).toBe('2');
    increase.click();
    expect(input.value).toBe('3');
  });

  it('− decrements the quantity and un-dims the minus button above 1', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');
    const decrease = doc.getElementById('rapid-qty-decrease');
    const increase = doc.getElementById('rapid-qty-increase');

    increase.click(); // 2
    increase.click(); // 3
    expect(decrease.getAttribute('aria-disabled')).toBe('false');

    decrease.click();
    expect(input.value).toBe('2');
    decrease.click();
    expect(input.value).toBe('1');
    expect(decrease.getAttribute('aria-disabled')).toBe('true');
  });

  it('− is inert at 1: clicking it never reaches 0', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');
    const decrease = doc.getElementById('rapid-qty-decrease');

    decrease.click();
    decrease.click();
    decrease.click();
    expect(input.value).toBe('1');
    expect(decrease.getAttribute('aria-disabled')).toBe('true');
  });

  it('clamps a typed 0 or empty value back to 1 on blur', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');

    input.value = '0';
    dispatch(input, 'blur');
    expect(input.value).toBe('1');

    input.value = '';
    dispatch(input, 'blur');
    expect(input.value).toBe('1');
  });

  it('rounds a typed non-integer to the nearest integer >= 1 on blur', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');

    input.value = '2.6';
    dispatch(input, 'blur');
    expect(input.value).toBe('3');

    input.value = '2.4';
    dispatch(input, 'blur');
    expect(input.value).toBe('2');

    input.value = '-4';
    dispatch(input, 'blur');
    expect(input.value).toBe('1');
  });

  it('clamps on Enter as well as blur', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');

    input.value = '0';
    input.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(input.value).toBe('1');
  });

  it('re-enables the minus button as soon as typing raises the value above 1', () => {
    const { doc } = setup;
    const input = doc.getElementById('rapid-quantity');
    const decrease = doc.getElementById('rapid-qty-decrease');

    input.value = '5';
    dispatch(input, 'input');
    expect(decrease.getAttribute('aria-disabled')).toBe('false');

    input.value = '1';
    dispatch(input, 'input');
    expect(decrease.getAttribute('aria-disabled')).toBe('true');
  });

  it('after adding with a price, quantity resets to 1 and price clears', () => {
    const { mod, doc } = setup;
    const price = doc.getElementById('rapid-price');
    const input = doc.getElementById('rapid-quantity');
    const increase = doc.getElementById('rapid-qty-increase');
    const addBtn = doc.getElementById('rapid-add-btn');

    increase.click(); // quantity 2
    price.value = '4.50';
    addBtn.click();

    expect(mod.appData.items).toHaveLength(1);
    expect(mod.appData.items[0]).toMatchObject({ quantity: '2', price: '4.50' });
    expect(input.value).toBe('1');
    expect(price.value).toBe('');
    expect(doc.getElementById('rapid-qty-decrease').getAttribute('aria-disabled')).toBe('true');
  });

  it('a rapid add without a price is ignored and the field keeps its value', () => {
    const { mod, doc } = setup;
    const input = doc.getElementById('rapid-quantity');
    const addBtn = doc.getElementById('rapid-add-btn');

    input.value = '3';
    addBtn.click();
    expect(mod.appData.items).toHaveLength(0);
    expect(input.value).toBe('3');
  });
});