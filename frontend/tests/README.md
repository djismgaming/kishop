# Frontend Testing Guide

This directory contains tests for the KiShop frontend JavaScript.

## Test Structure

```
frontend/tests/
└── unit/
    ├── app.test.js                    # Core logic: totals, budget, positions, validation
    ├── dense-rows.test.js             # Dense shopping-list rows: swipes, expand state, undo
    ├── guest-mode.test.js             # Guest mode: localStorage data layer, no API calls
    ├── mobile-fixes.test.js           # Viewport/responsive guards, row markup, modal focus
    ├── multi-line-entry.test.js       # Quick-add multi-line parsing and wiring
    └── rapid-entry-qty-stepper.test.js # Rapid-entry quantity stepper (issue #34)
```

## Running Tests

```bash
# Run all frontend tests
npm run test:run

# Run tests in watch mode
npm test

# Run tests with coverage
npm run test:coverage
```

## Test Coverage

### `app.test.js` (24 tests)

- **Currency formatting**: `formatCurrency` output
- **Tax Calculations**: Verify 11.5% tax rate application
- **Subtotal Calculation**: Quantity × Price
- **Grand Total**: Subtotal + Tax
- **Budget Validation**: Positive numbers only, zero handling
- **Budget Percentage**: Warning (75%) and danger (100%) thresholds
- **Position Management**: Sequential positioning, reordering
- **Item Field Validation**: Quantity/price parsing, name sanitization
- **View Persistence**: Active view saved/restored

### Feature suites

- **`dense-rows.test.js` (43)** — swipe action decisions, expanded-state tracking, undo bookkeeping, dense-row markup, gesture surface exclusions (PR #41), focus capture/restore
- **`guest-mode.test.js` (12)** — guest ID generation, guest data layer, entering/leaving guest mode, guarantee that guest operations never call the API, account mode unchanged
- **`mobile-fixes.test.js` (17)** — viewport meta and responsive CSS guards, completed-item row markup and expansion, Recent Items copy, Reset Password modal focus handling
- **`multi-line-entry.test.js` (12)** — `parseMultiLineItems` line parsing, quick-add multi-line wiring
- **`rapid-entry-qty-stepper.test.js` (12)** — rapid-entry quantity stepper markup and behavior (issue #34)

## Adding Tests

1. Add test file to `frontend/tests/unit/`
2. Follow existing pattern with `describe()` and `it()` blocks
3. Use JSDOM for DOM manipulation tests
4. Mock `fetch` and `localStorage` for API/storage tests

## Configuration

See `vitest.config.js` for test runner configuration.
