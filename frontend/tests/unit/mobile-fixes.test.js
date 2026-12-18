/**
 * Frontend Unit Tests - mobile usability fixes
 *
 * Covers the behavior/markup side of the mobile audit fixes:
 * - row expansion no longer steals focus into the name input
 * - completed items keep an enabled delete action and expose a Done button
 * - checkbox wrapper is a real <label> (44px hit area toggles natively)
 * - Recent Items "Clear all" copy/count is explicit when items are hidden
 * - reset-password modal traps focus, closes on Escape, restores focus, and
 *   deliberately ignores backdrop clicks
 * - the viewport meta and key responsive CSS rules stay in place
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appContent = readFileSync('app.js', 'utf-8');
const htmlContent = readFileSync('index.html', 'utf-8');
const cssContent = readFileSync('styles.css', 'utf-8');

function loadApp(html, { fetchMock } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`);
  dom.window.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.scrollBy = vi.fn();
  dom.window.scrollTo = vi.fn();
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
    },
  });
  const sandbox = {
    document: documentProxy,
    window: dom.window,
    console,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: fetchMock || vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })),
    module: { exports: {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(appContent, sandbox);
  return { mod: sandbox.module.exports, dom, doc };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('viewport meta and responsive CSS guards', () => {
  it('allows pinch-zoom (no maximum-scale / user-scalable=no)', () => {
    const meta = htmlContent.match(/<meta name="viewport" content="([^"]+)"/);
    expect(meta).not.toBe(null);
    expect(meta[1]).toContain('width=device-width');
    expect(meta[1]).not.toMatch(/maximum-scale|user-scalable\s*=\s*no/);
  });

  it('keeps bottom safe-area padding on the app container', () => {
    expect(cssContent).toMatch(/body\.shopping-list-view \.app-container\s*\{[^}]*env\(safe-area-inset-bottom/s);
  });

  it('uses at least 16px for Quick Add and admin fields', () => {
    expect(cssContent).toMatch(/\.quick-add-bar__input\s*\{[^}]*font-size:\s*1rem/s);
    expect(cssContent).toMatch(/\.admin-add-user__input\s*\{[^}]*font-size:\s*1rem/s);
  });

  it('gives the rapid-entry quantity input a real min width and single-column fallback', () => {
    expect(cssContent).toMatch(/\.rapid-entry__qty-input\s*\{[^}]*min-width:\s*2\.5rem/s);
    expect(cssContent).toMatch(/@media \(max-width: 380px\)\s*\{\s*\.rapid-entry\s*\{[^}]*grid-template-columns:\s*1fr/s);
  });

  it('keeps 44px hit targets for chips, Clear All, modal buttons and checkbox wrapper', () => {
    expect(cssContent).toMatch(/\.filter-chip\s*\{[^}]*min-height:\s*44px/s);
    expect(cssContent).toMatch(/\.link-button\s*\{[^}]*min-height:\s*44px/s);
    expect(cssContent).toMatch(/\.modal__btn\s*\{[^}]*min-height:\s*44px/s);
    expect(cssContent).toMatch(/\.col-check\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/s);
  });

  it('keeps completed rows readable (0.75 opacity, no grayscale)', () => {
    expect(cssContent).toMatch(/\.list-item-card--completed\s*\{[^}]*opacity:\s*0\.75/s);
    expect(cssContent).not.toMatch(/\.list-item-card--completed\s*\{[^}]*grayscale/s);
  });
});

describe('completed item row markup and expansion', () => {
  const html = '<span id="active-count"></span><span id="completed-count"></span>' +
    '<div id="active-items-list"></div><div id="completed-section"><div id="completed-items-list"></div></div>';

  it('keeps Delete enabled for completed items and adds a visible Done button', () => {
    const { mod } = loadApp(html);
    const item = { id: 9, name: 'Milk', quantity: '2', completed: true };
    const el = mod.createListItemElement(item, 0);
    expect(el.classList.contains('list-item-card--completed')).toBe(true);
    const del = el.querySelector('.list-item-card__delete');
    expect(del).not.toBe(null);
    expect(del.disabled).toBe(false);
    expect(del.hasAttribute('disabled')).toBe(false);
    expect(el.querySelector('.list-item-card__done')).not.toBe(null);
  });

  it('wraps the checkbox in a label so the full 44px wrapper toggles it', () => {
    const { mod } = loadApp(html);
    const el = mod.createListItemElement({ id: 10, name: 'Eggs', quantity: '1', completed: false }, 0);
    const checkbox = el.querySelector('.list-item-card__checkbox');
    const label = checkbox.closest('label');
    expect(label).not.toBe(null);
    expect(label.classList.contains('col-check')).toBe(true);
  });

  it('expanding a row does not focus the name input', () => {
    const { mod, doc } = loadApp(html);
    const item = { id: 11, name: 'Bread', quantity: '1', completed: false };
    const el = mod.createListItemElement(item, 0);
    doc.getElementById('active-items-list').appendChild(el);
    const summary = el.querySelector('.list-item-row__summary');
    summary.focus();
    summary.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(el.classList.contains('list-item-card--expanded')).toBe(true);
    expect(doc.activeElement).not.toBe(el.querySelector('.list-item-card__name-input'));
  });

  it('Done collapses the panel and returns focus to the row summary', () => {
    const { mod, doc } = loadApp(html);
    const item = { id: 12, name: 'Tea', quantity: '1', completed: false };
    const el = mod.createListItemElement(item, 0);
    doc.getElementById('active-items-list').appendChild(el);
    const summary = el.querySelector('.list-item-row__summary');
    summary.click();
    expect(el.classList.contains('list-item-card--expanded')).toBe(true);
    el.querySelector('.list-item-card__done').click();
    expect(el.classList.contains('list-item-card--expanded')).toBe(false);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(doc.activeElement).toBe(summary);
  });
});

describe('Recent Items clear copy and hidden-item notice', () => {
  const html = '<button id="clear-recent-btn">Clear All</button>' +
    '<p id="recent-items-summary" class="hidden"></p>' +
    '<div id="recent-items-list"></div>';

  it('labels Clear All with the real item count and explains the 5-item preview', () => {
    const { mod, doc } = loadApp(html);
    mod.appData.items = Array.from({ length: 7 }, (_, i) => ({
      name: `Item ${i}`, quantity: '1', price: '1.00', completed: false,
    }));
    mod.renderRecentItems();
    expect(doc.getElementById('clear-recent-btn').textContent).toBe('Clear all 7 items');
    const summary = doc.getElementById('recent-items-summary');
    expect(summary.classList.contains('hidden')).toBe(false);
    expect(summary.textContent).toBe('Showing the 5 most recent of 7 items');
    expect(doc.getElementById('recent-items-list').children.length).toBe(5);
  });

  it('uses the singular for one item and hides the summary for <= 5 items', () => {
    const { mod, doc } = loadApp(html);
    mod.appData.items = [{ name: 'A', quantity: '1', price: '1.00', completed: false }];
    mod.renderRecentItems();
    expect(doc.getElementById('clear-recent-btn').textContent).toBe('Clear all 1 item');
    expect(doc.getElementById('recent-items-summary').classList.contains('hidden')).toBe(true);
  });

  it('renders recent cards with a grouped subtotal and recent-card class', () => {
    const { mod, doc } = loadApp(html);
    mod.appData.items = [{ name: 'A', quantity: '2', price: '3.50', completed: false }];
    mod.renderRecentItems();
    const card = doc.querySelector('#recent-items-list .list-item-card--recent');
    expect(card).not.toBe(null);
    expect(card.querySelector('.list-item-card__subtotal .list-item-card__subtotal-label')).not.toBe(null);
    expect(card.querySelector('.list-item-card__separator')).not.toBe(null);
  });
});

describe('Reset Password modal focus handling', () => {
  const html = `
    <button id="opener">Reset</button>
    <div id="reset-password-overlay" class="modal-overlay hidden">
      <div class="modal">
        <p id="reset-password-username"></p>
        <form id="reset-password-form">
          <input id="reset-password-input" />
          <div id="reset-password-error" class="hidden"></div>
          <button type="button" id="reset-password-cancel">Cancel</button>
          <button type="submit" id="reset-password-save">Save</button>
        </form>
      </div>
    </div>
    <button id="outside">Outside</button>
  `;

  function openDialog(mod, doc) {
    const opener = doc.getElementById('opener');
    opener.focus();
    mod.openResetPasswordDialog({ id: 3, username: 'maya' });
    return opener;
  }

  function keydown(mod, overrides = {}) {
    const event = { key: 'Tab', shiftKey: false, preventDefault: vi.fn(), ...overrides };
    mod.handleResetPasswordKeydown(event);
    return event;
  }

  it('focuses the password input on open', () => {
    const { mod, doc } = loadApp(html);
    openDialog(mod, doc);
    expect(doc.getElementById('reset-password-overlay').classList.contains('hidden')).toBe(false);
    expect(doc.activeElement).toBe(doc.getElementById('reset-password-input'));
  });

  it('traps Tab and Shift+Tab inside the dialog', () => {
    const { mod, doc } = loadApp(html);
    openDialog(mod, doc);
    const input = doc.getElementById('reset-password-input');
    const cancel = doc.getElementById('reset-password-cancel');
    const save = doc.getElementById('reset-password-save');

    // Tab from last wraps to first.
    save.focus();
    const tabEvent = keydown(mod);
    expect(tabEvent.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(input);

    // Shift+Tab from first wraps to last.
    input.focus();
    const shiftEvent = keydown(mod, { shiftKey: true });
    expect(shiftEvent.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(save);

    // Focus that somehow escaped the dialog is pulled back to the first control.
    doc.getElementById('outside').focus();
    keydown(mod);
    expect(doc.activeElement).toBe(input);
    expect(cancel).not.toBe(null);
  });

  it('closes on Escape and restores focus to the opener', () => {
    const { mod, doc } = loadApp(html);
    const opener = openDialog(mod, doc);
    const event = keydown(mod, { key: 'Escape' });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(doc.getElementById('reset-password-overlay').classList.contains('hidden')).toBe(true);
    expect(doc.activeElement).toBe(opener);
  });

  it('does not wire a backdrop click handler that would discard typed input', () => {
    // A backdrop click must keep the dialog open; the only close paths are
    // Cancel, Save, and Escape.
    expect(appContent).not.toMatch(/reset-password-overlay['"]\)\.addEventListener\(['"]click/);
  });
});
