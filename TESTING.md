# KiShop Testing Documentation

This document describes the testing strategy for the KiShop application.

## Overview

KiShop uses a comprehensive testing approach with:
- **Backend**: Jest + Supertest for API and database tests
- **Frontend**: Vitest + JSDOM for JavaScript logic tests

## Running Tests

### Backend Tests

```bash
cd backend
npm test
```

### Frontend Tests

```bash
npm run test:run
```

### All Tests

Run both backend and frontend tests:

```bash
# Backend
cd backend && npm test

# Frontend
npm run test:run
```

## Test Coverage

### Backend (61 tests)

| Category | Tests | Description |
|----------|-------|-------------|
| Database Unit | 33 | CRUD operations, calculations |
| API Integration | 28 | Auth, user management, budget, items, list items (22 API routes) |

### Frontend (120 tests, 6 files)

| File | Tests | Description |
|------|-------|-------------|
| `app.test.js` | 24 | Currency formatting, totals/tax, budget validation, percentages, positions, field validation, view persistence |
| `dense-rows.test.js` | 43 | Swipe decisions, expanded-state tracking, undo bookkeeping, dense-row markup, gesture exclusions, focus capture/restore |
| `guest-mode.test.js` | 12 | Guest IDs, guest data layer, entering/leaving guest mode, no-API guarantee |
| `mobile-fixes.test.js` | 17 | Viewport/responsive CSS guards, completed-row markup, Recent Items copy, Reset Password modal focus |
| `multi-line-entry.test.js` | 12 | Multi-line parsing, quick-add wiring |
| `rapid-entry-qty-stepper.test.js` | 12 | Rapid-entry quantity stepper markup and behavior (issue #34) |

## Test Files

```
kishop/
├── backend/
│   ├── tests/
│   │   ├── unit/
│   │   │   ├── database.test.js
│   │   │   └── database-test-utils.js
│   │   └── integration/
│   │       └── server.test.js
│   └── package.json
├── frontend/
│   └── tests/
│       └── unit/
│           ├── app.test.js
│           ├── dense-rows.test.js
│           ├── guest-mode.test.js
│           ├── mobile-fixes.test.js
│           ├── multi-line-entry.test.js
│           └── rapid-entry-qty-stepper.test.js
├── tests/
│   └── setup.js
├── package.json
└── vitest.config.js
```

## Manual Checks

### Dense-rows shopping list (issue #33, Option A)

The phone layout (≤ 600px) renders each item as a single ~56px row: checkbox,
name with ellipsis, `×N` qty badge, faint edit glyph, 1px separators, no card
chrome. Desktop (≥ 600px) keeps the original card layout — verify both.

Run the app locally (see `README.md` / `docker compose up`), then check at a
**390×844 viewport** (DevTools device mode, iPhone 12/13/14):

- [ ] **Density:** ~7 active items are visible without scrolling (was ~3.5 with
      the old 133px cards). Seed at least 8 items.
- [ ] **Row anatomy:** each row shows checkbox, name (long names ellipsize,
      e.g. "Chicken thighs family pack"), `×N` badge, faint edit glyph; rows
      are separated by 1px lines with no card borders/shadows.
- [ ] **Tap-to-expand:** tapping a row (or the edit glyph) expands an inline
      panel with the name input (focused, cursor at end), qty stepper, and
      delete button. Tapping the row again collapses it. `Escape` in the name
      input collapses and returns focus to the row.
- [ ] **Editing survives re-render:** type part of a name in the expanded
      panel, then trigger a mutation elsewhere (e.g. qty + on another item,
      or complete an item). The panel stays open, the draft text is intact,
      and focus/cursor are preserved.
- [ ] **Qty + delete in panel:** stepper buttons and delete work; deleting
      from the panel shows the undo snackbar.
- [ ] **Swipe-left delete:** swiping a row left past ~72px reveals the red
      delete layer and deletes on release, with an **Undo** snackbar (~5s).
      Tapping Undo restores the item. A short swipe or a vertical drag snaps
      back / scrolls without deleting.
- [ ] **Long-press delete:** holding a row ~500ms deletes it with the same
      undo snackbar. Long-press while scrolling does not trigger.
- [ ] **Checkbox stays one-tap:** tapping the checkbox completes/un-completes
      without expanding the panel; completed rows move to the Completed
      section, dimmed with a line-through name.
- [ ] **Keyboard / a11y fallbacks:** rows are reachable with Tab (the summary
      is a real button with `aria-expanded`); Enter/Space toggles the panel;
      all panel controls (name input, −/+, delete) are keyboard reachable;
      focus outlines are visible. No gesture is required to delete.
- [ ] **Touch targets:** every interactive control is ≥ 32px visually with a
      ≥ 44px effective hit area (checkbox column, qty buttons, delete button,
      full-row summary).
- [ ] **Dark theme + high contrast:** rows read correctly in dark mode; in
      `prefers-contrast: high` the separators remain visible (no doubled
      borders).
- [ ] **Desktop unchanged:** at ≥ 600px (e.g. 1280px) the list still renders
      the original cards with inline qty/delete and no summary rows.

## CI/CD Integration

Tests can be integrated into CI/CD pipelines. See `.github/workflows/test.yml` for configuration (if implemented).

## Adding New Tests

### Backend

1. **Unit Tests**: Add to `backend/tests/unit/database.test.js`
2. **Integration Tests**: Add to `backend/tests/integration/server.test.js`

### Frontend

1. Add test file to `frontend/tests/unit/`
2. Import JSDOM setup from `tests/setup.js`
3. Use `describe()` and `it()` blocks

## Best Practices

1. **Isolation**: Each test should be independent
2. **Naming**: Use descriptive test names (`it('should...')`)
3. **Mock External Dependencies**: Mock API calls and storage
4. **Cleanup**: Reset state between tests
5. **Coverage**: Aim for ≥70% overall coverage
