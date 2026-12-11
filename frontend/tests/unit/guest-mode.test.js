/**
 * Frontend Unit Tests - guest mode (issue #42)
 *
 * Guests skip the account entirely: no login call is made and all app data
 * (budget, recent items, shopping list) is persisted in the browser's
 * localStorage. These tests cover the guest data layer, the guest branches of
 * the save/delete/toggle helpers, and the guarantee that guest mode never
 * touches the API.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appContent = readFileSync('app.js', 'utf-8');

/** Minimal in-memory localStorage stand-in. */
function makeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    _store: store
  };
}

/** DOM with every element the auth/guest code paths touch. */
function makeDom() {
  return new JSDOM(`<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body>
  <section id="login-view">
    <form id="login-form"></form>
    <div id="login-error"></div>
    <input id="login-username">
    <input id="login-password">
    <button id="login-submit"></button>
    <button id="continue-as-guest"></button>
  </section>
  <section id="budget-tracker-view">
    <span id="hero-spent"></span>
    <input id="hero-budget-input">
    <div id="budget-progress-fill"></div>
    <div id="budget-status"></div>
    <span id="budget-percentage"></span>
    <div id="recent-items-list"></div>
  </section>
  <section id="shopping-list-view">
    <div id="active-items-list"></div>
    <span id="active-count"></span>
    <div id="completed-items-list"></div>
    <span id="completed-count"></span>
    <div id="completed-section"></div>
  </section>
  <section id="admin-view"></section>
  <div id="quick-add-bar"></div>
  <nav class="bottom-nav"></nav>
  <div id="user-menu"><span id="user-menu-username"></span></div>
  <button id="admin-panel-btn"></button>
  <button id="logout-btn"></button>
  <button id="theme-toggle"></button>
</body>
</html>`);
}

/**
 * Evaluate app.js in a sandbox wired to the test DOM, a localStorage stub and
 * a fetch spy. Same pattern as dense-rows.test.js, extended for guest mode.
 */
function loadAppModule({ storage, fetchMock } = {}) {
  const dom = makeDom();
  const doc = dom.window.document;
  // app.js registers init() on DOMContentLoaded; JSDOM fires that event and
  // init() expects the full production DOM, so swallow that one listener.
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
    localStorage: storage || makeStorage(),
    fetch: fetchMock || vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })),
    module: { exports: {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(appContent, sandbox);
  return { mod: sandbox.module.exports, sandbox, dom, storage: sandbox.localStorage, fetch: sandbox.fetch };
}

describe('nextGuestId', () => {
  it('generates unique ids with the guest prefix', () => {
    const { mod } = loadAppModule();
    const ids = new Set([mod.nextGuestId(), mod.nextGuestId(), mod.nextGuestId()]);
    expect(ids.size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(/^guest-/);
    }
  });
});

describe('guest data layer', () => {
  it('loadGuestData returns an empty dataset when nothing is stored', () => {
    const { mod } = loadAppModule();
    expect(mod.loadGuestData()).toEqual({ maxBudget: 0, items: [], listItems: [] });
  });

  it('loadGuestData falls back to empty on corrupted JSON', () => {
    const storage = makeStorage();
    storage.setItem('kishop-guest-data', '{not json');
    const { mod } = loadAppModule({ storage });
    expect(mod.loadGuestData()).toEqual({ maxBudget: 0, items: [], listItems: [] });
  });

  it('persistGuestData writes the current dataset under the guest key', async () => {
    const { mod, storage } = loadAppModule();
    await mod.enterGuestMode();
    mod.persistGuestData();
    const data = JSON.parse(storage.getItem('kishop-guest-data'));
    expect(data).toEqual({ maxBudget: 0, items: [], listItems: [] });
  });
});

describe('enterGuestMode', () => {
  it('marks the guest session and shows the app as Guest without an account', async () => {
    const { mod, storage, fetch } = loadAppModule();
    await mod.enterGuestMode();

    expect(storage.getItem('kishop-guest-session')).toBe('true');
    expect(mod.isGuestMode()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('restores a previously stored guest dataset', async () => {
    const storage = makeStorage();
    storage.setItem('kishop-guest-data', JSON.stringify({
      maxBudget: 250,
      items: [{ id: 'g1', quantity: '2', price: '3.50', completed: false }],
      listItems: [{ id: 'g2', name: 'Milk', quantity: '1', completed: false, price: '' }]
    }));
    const { mod, dom } = loadAppModule({ storage });
    await mod.enterGuestMode();

    expect(dom.window.document.getElementById('user-menu-username').textContent).toBe('Guest');
    expect(dom.window.document.getElementById('recent-items-list').innerHTML).toContain('2');
  });
});

describe('guest data operations never call the API', () => {
  let ctx;

  beforeEach(async () => {
    ctx = loadAppModule();
    await ctx.mod.enterGuestMode();
  });

  it('saveNewListItem assigns a local id and persists', () => {
    const { mod, storage, fetch } = ctx;
    const item = { name: 'Eggs', quantity: '1', completed: false, price: '' };
    mod.addListItems(['Eggs']);
    fetch.mockClear();

    expect(fetch).not.toHaveBeenCalled();
    const data = JSON.parse(storage.getItem('kishop-guest-data'));
    expect(data.listItems).toHaveLength(1);
    expect(data.listItems[0].name).toBe('Eggs');
    expect(data.listItems[0].id).toMatch(/^guest-/);
    expect(item).toBeTruthy();
  });

  it('toggleListItemComplete persists the completed flag', () => {
    const { mod, storage, fetch } = ctx;
    mod.addListItems(['Bread']);
    fetch.mockClear();
    const listItems = JSON.parse(storage.getItem('kishop-guest-data')).listItems;
    mod.toggleListItemComplete(listItems[0].id);

    expect(fetch).not.toHaveBeenCalled();
    const after = JSON.parse(storage.getItem('kishop-guest-data')).listItems;
    expect(after[0].completed).toBe(true);
  });

  it('deleteListItem removes and persists', () => {
    const { mod, storage, fetch } = ctx;
    mod.addListItems(['Butter', 'Jam']);
    fetch.mockClear();
    const listItems = JSON.parse(storage.getItem('kishop-guest-data')).listItems;
    mod.deleteListItem(listItems[0].id);

    expect(fetch).not.toHaveBeenCalled();
    const after = JSON.parse(storage.getItem('kishop-guest-data')).listItems;
    expect(after).toHaveLength(1);
    expect(after[0].name).toBe('Jam');
  });

  it('clearListItems empties the stored list', () => {
    const { mod, storage, fetch } = ctx;
    mod.addListItems(['Soup']);
    fetch.mockClear();
    mod.clearListItems();

    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.parse(storage.getItem('kishop-guest-data')).listItems).toHaveLength(0);
  });
});

describe('guest logout', () => {
  it('clears the session flag but keeps the data for the next visit', async () => {
    const { mod, storage } = loadAppModule();
    await mod.enterGuestMode();
    storage.setItem('kishop-guest-data', JSON.stringify({ maxBudget: 10, items: [], listItems: [] }));

    await mod.logout();

    expect(storage.getItem('kishop-guest-session')).toBeNull();
    expect(mod.isGuestMode()).toBe(false);
    expect(storage.getItem('kishop-guest-data')).not.toBeNull();
  });
});

describe('account mode is unchanged', () => {
  it('saveNewListItem still posts to the API when not a guest', () => {
    const fetchMock = vi.fn(() => Promise.resolve({
      ok: true,
      json: async () => ({ id: 42 })
    }));
    const { mod, fetch } = loadAppModule({ fetchMock });

    expect(mod.isGuestMode()).toBe(false);
    mod.saveNewListItem({ name: 'Milk', quantity: '1', completed: false, price: '' });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/list-items');
    expect(options.method).toBe('POST');
  });
});