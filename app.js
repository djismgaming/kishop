/* ==========================================================================
   THE FLUID LEDGER - Application JavaScript
   ========================================================================== */

const TAX_RATE = 0.115;
const API_BASE = '/api';

/**
 * Sanitize string for safe HTML output by escaping special characters
 * @param {string} str - User input to sanitize
 * @returns {string} - Sanitized string safe for use in HTML attributes
 */
function escapeHTML(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Application State
let appData = {
  maxBudget: 0,
  items: [],
  listItems: [],
  currentView: 'budget-tracker',
  currentSort: 'recent',
  itemsPendingUpdates: new Map(),
  listItemsPendingUpdates: new Map(),
  budgetLoaded: false,
  budgetLoadingError: null
};

let budgetDebounceTimer = null;

// Authentication state
let currentUser = null;

// Guest mode state (issue #42): guests skip the account entirely and keep
// their data in the browser's localStorage instead of the API.
const GUEST_SESSION_KEY = 'kishop-guest-session';
const GUEST_DATA_KEY = 'kishop-guest-data';
let guestMode = false;
let guestIdCounter = 0;

function isGuestMode() {
  return guestMode;
}

/** Generate a stable local id for guest-owned records. */
function nextGuestId() {
  guestIdCounter += 1;
  return `guest-${Date.now().toString(36)}-${guestIdCounter}`;
}

/** Read the guest dataset from localStorage (or an empty one). */
function loadGuestData() {
  try {
    const raw = localStorage.getItem(GUEST_DATA_KEY);
    if (!raw) return { maxBudget: 0, items: [], listItems: [] };
    const data = JSON.parse(raw);
    return {
      maxBudget: data.maxBudget || 0,
      items: Array.isArray(data.items) ? data.items : [],
      listItems: Array.isArray(data.listItems) ? data.listItems : []
    };
  } catch (e) {
    console.error('Error reading guest data:', e);
    return { maxBudget: 0, items: [], listItems: [] };
  }
}

/** Persist the current in-memory data as the guest dataset. */
function persistGuestData() {
  if (!guestMode) return;
  try {
    localStorage.setItem(GUEST_DATA_KEY, JSON.stringify({
      maxBudget: appData.maxBudget,
      items: appData.items,
      listItems: appData.listItems
    }));
  } catch (e) {
    console.error('Error saving guest data:', e);
  }
}

/** Enter guest mode: no account, data lives in localStorage. */
async function enterGuestMode() {
  guestMode = true;
  try {
    localStorage.setItem(GUEST_SESSION_KEY, 'true');
  } catch (e) {
    console.error('Error marking guest session:', e);
  }

  const guestData = loadGuestData();
  appData.maxBudget = guestData.maxBudget;
  appData.items = guestData.items;
  appData.listItems = guestData.listItems;
  appData.budgetLoaded = true;
  appData.budgetLoadingError = null;

  showAppView({ username: 'Guest', role: 'user', guest: true });

  const heroBudgetInput = document.getElementById('hero-budget-input');
  if (heroBudgetInput && appData.maxBudget) {
    heroBudgetInput.value = parseFloat(appData.maxBudget).toFixed(2);
  }

  updateBudgetHero();
  renderRecentItems();
  renderActiveItems();
  renderCompletedItems();
}

/** Leave guest mode (data stays in localStorage for the next visit). */
function exitGuestMode() {
  guestMode = false;
  try {
    localStorage.removeItem(GUEST_SESSION_KEY);
  } catch (e) {
    console.error('Error clearing guest session:', e);
  }
  currentUser = null;
  showLoginView();
}


/**
 * Handle a fetch response that came back 401 by forcing a re-login
 */
function handleUnauthorized() {
  currentUser = null;
  showLoginView();
}

// ==========================================================================
// API Functions
// ==========================================================================

async function loadBudget() {
  if (guestMode) {
    appData.maxBudget = loadGuestData().maxBudget;
    appData.budgetLoaded = true;
    appData.budgetLoadingError = null;
    return true;
  }
  try {
    const response = await fetch(`${API_BASE}/budget`);
    if (response.ok) {
      const data = await response.json();
      appData.maxBudget = data.maxBudget;
      appData.budgetLoaded = true;
      appData.budgetLoadedViaAPI = true;
      return true;
    } else {
      console.error('Failed to load budget: HTTP', response.status);
      appData.budgetLoadingError = 'Failed to load budget';
      appData.budgetLoadedViaAPI = false;
      return false;
    }
  } catch (e) {
    console.error('Error loading budget:', e);
    appData.budgetLoadingError = 'Network error';
    appData.budgetLoadedViaAPI = false;
    return false;
  }
}

async function loadItems() {
  if (guestMode) {
    appData.items = loadGuestData().items;
    return;
  }
  try {
    const response = await fetch(`${API_BASE}/items`);
    if (response.ok) {
      const data = await response.json();
      appData.items = data.items;
    }
  } catch (e) {
    console.error('Error loading items:', e);
  }
}

async function loadListItems() {
  if (guestMode) {
    appData.listItems = loadGuestData().listItems;
    return;
  }
  try {
    const response = await fetch(`${API_BASE}/list-items`);
    if (response.ok) {
      const data = await response.json();
      appData.listItems = data.items;
    }
  } catch (e) {
    console.error('Error loading list items:', e);
  }
}

async function loadData(skipBudgetLoad = false) {
  if (skipBudgetLoad) {
    await Promise.all([loadItems(), loadListItems()]);
  } else {
    await Promise.all([loadBudget(), loadItems(), loadListItems()]);
  }
}

function saveBudget(value) {
  const parsed = parseFloat(value);
  if (value === '' || isNaN(parsed)) {
    appData.maxBudget = 0;
  } else {
    appData.maxBudget = value;
  }

  updateBudgetHero();

  if (guestMode) {
    persistGuestData();
    return;
  }

  fetch(`${API_BASE}/budget`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ maxBudget: value })
  })
    .then(async response => {
      if (!response.ok) {
        const errorText = response.headers.get('content-type')?.includes('application/json')
          ? (await response.json()).error || response.statusText
          : await response.text();
        console.error(`Error saving budget (${response.status}):`, errorText);
      }
    })
    .catch(e => console.error('Error saving budget:', e));
}

function saveItem(index, field, value) {
  appData.items[index][field] = value;
  updateBudgetHero();

  const item = appData.items[index];
  if (guestMode) {
    if (!item.id) item.id = nextGuestId();
    persistGuestData();
    return;
  }
  if (item.id) {
    fetch(`${API_BASE}/items/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item)
    })
      .then(async response => {
        if (!response.ok) {
          const errorText = response.headers.get('content-type')?.includes('application/json')
            ? (await response.json()).error || response.statusText
            : await response.text();
          console.error(`Error saving item (${response.status}):`, errorText);
        }
      })
      .catch(e => console.error('Error saving item:', e));
  }
}

function deleteItem(id) {
  if (guestMode) {
    appData.items = appData.items.filter(item => item.id !== id);
    persistGuestData();
    return;
  }
  fetch(`${API_BASE}/items/${id}`, {
    method: 'DELETE'
  }).catch(e => console.error('Error deleting item:', e));
}

function saveNewListItem(item) {
  const itemKey = item;

  if (guestMode) {
    if (!itemKey.id) itemKey.id = nextGuestId();
    itemKey.saving = false;
    persistGuestData();
    renderActiveItems();
    renderCompletedItems();
    return;
  }

  itemKey.saving = true;
  renderActiveItems();

  fetch(`${API_BASE}/list-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item)
  }).then(async response => {
    if (response.ok) {
      const data = await response.json();
      itemKey.id = data.id;
      itemKey.saving = false;
      renderActiveItems();
      renderCompletedItems();
    }
  }).catch(e => {
    itemKey.saving = false;
    renderActiveItems();
    console.error('Error adding list item:', e);
  });
}

function saveListItem(index, field, value) {
  appData.listItems[index][field] = value;
  const item = appData.listItems[index];
  if (guestMode) {
    if (!item.id) item.id = nextGuestId();
    persistGuestData();
    return;
  }
  if (item.id) {
    fetch(`${API_BASE}/list-items/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item)
    }).catch(e => console.error('Error saving list item:', e));
  }
}

function deleteListItem(id) {
  if (guestMode) {
    appData.listItems = appData.listItems.filter(item => item.id !== id);
    persistGuestData();
    return;
  }
  fetch(`${API_BASE}/list-items/${id}`, {
    method: 'DELETE'
  }).catch(e => console.error('Error deleting list item:', e));
}

function clearListItems() {
  if (guestMode) {
    appData.listItems = [];
    persistGuestData();
    return;
  }
  fetch(`${API_BASE}/list-items`, {
    method: 'DELETE'
  }).catch(e => console.error('Error clearing list items:', e));
}

function clearItems() {
  if (guestMode) {
    appData.items = [];
    persistGuestData();
    return;
  }
  fetch(`${API_BASE}/items`, {
    method: 'DELETE'
  }).catch(e => console.error('Error clearing items:', e));
}

function toggleListItemComplete(id) {
  const index = appData.listItems.findIndex(item => item.id === id);
  if (index === -1) return;

  const item = appData.listItems[index];
  item.completed = !item.completed;

  renderActiveItems();
  renderCompletedItems();

  if (guestMode) {
    persistGuestData();
    return;
  }

  if (item.id) {
    fetch(`${API_BASE}/list-items/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: item.completed })
    }).catch(e => console.error('Error updating complete:', e));
  }
}

// ==========================================================================
// Authentication & User Management
// ==========================================================================

async function login(username, password) {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Login failed');
  }
  return data.user;
}

async function logout() {
  if (guestMode) {
    exitGuestMode();
    return;
  }
  try {
    await fetch(`${API_BASE}/auth/logout`, { method: 'POST' });
  } catch (e) {
    console.error('Error logging out:', e);
  }
  currentUser = null;
  showLoginView();
}

function showLoginView() {
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('budget-tracker-view').classList.add('hidden');
  document.getElementById('shopping-list-view').classList.add('hidden');
  document.getElementById('admin-view').classList.add('hidden');
  document.getElementById('quick-add-bar').classList.add('hidden');
  document.body.classList.remove('shopping-list-view');
  document.querySelector('.bottom-nav').style.display = 'none';
  document.getElementById('user-menu').style.display = 'none';

  const errorEl = document.getElementById('login-error');
  errorEl.classList.add('hidden');
  const form = document.getElementById('login-form');
  form.reset();
  document.getElementById('login-username').focus();
}

function showAppView(user) {
  currentUser = user;
  document.getElementById('login-view').classList.add('hidden');
  document.querySelector('.bottom-nav').style.display = '';

  const userMenu = document.getElementById('user-menu');
  userMenu.style.display = '';
  document.getElementById('user-menu-username').textContent = user.username;

  const adminBtn = document.getElementById('admin-panel-btn');
  adminBtn.classList.toggle('hidden', user.role !== 'admin');

  switchView(localStorage.getItem(VIEW_STORAGE_KEY) || 'budget-tracker');
}

async function attemptLogin(event) {
  event.preventDefault();
  const submitBtn = document.getElementById('login-submit');
  const errorEl = document.getElementById('login-error');
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;

  errorEl.classList.add('hidden');
  submitBtn.disabled = true;
  try {
    const user = await login(username, password);
    showAppView(user);
    await loadData();
    updateBudgetHero();
    renderRecentItems();
    renderActiveItems();
    renderCompletedItems();
  } catch (e) {
    errorEl.textContent = e.message;
    errorEl.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
  }
}

function toggleUserMenu(forceState) {
  const dropdown = document.getElementById('user-menu-dropdown');
  const show = forceState !== undefined ? forceState : dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden', !show);
}

// --------------------------------------------------------------------------
// Admin panel
// --------------------------------------------------------------------------

async function openAdminPanel() {
  toggleUserMenu(false);
  switchAdminView(true);
  await loadUsers();
}

function switchAdminView(showAdmin) {
  const views = ['budget-tracker-view', 'shopping-list-view', 'admin-view'];
  views.forEach(id => document.getElementById(id).classList.add('hidden'));
  document.getElementById('quick-add-bar').classList.toggle('hidden', true);
  const bottomNav = document.querySelector('.bottom-nav');
  document.body.classList.remove('shopping-list-view');
  if (!showAdmin) {
    if (bottomNav) bottomNav.style.display = '';
    switchView(appData.currentView || 'budget-tracker');
    return;
  }
  // The admin panel is a sub-page: hide the main tabs (no unselected tab
  // state) and rely on the Back button to return to the previous view.
  if (bottomNav) bottomNav.style.display = 'none';
  document.getElementById('admin-view').classList.remove('hidden');
  document.querySelectorAll('.bottom-nav__item').forEach(item => {
    item.classList.remove('bottom-nav__item--active');
  });
}

async function apiCall(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (response.status === 401) {
    handleUnauthorized();
    throw new Error('Not authenticated');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

async function loadUsers() {
  const listError = document.getElementById('admin-list-error');
  listError.classList.add('hidden');
  try {
    const data = await apiCall(`${API_BASE}/users`);
    renderUserList(data.users);
  } catch (e) {
    if (e.message !== 'Not authenticated') {
      listError.textContent = e.message;
      listError.classList.remove('hidden');
    }
  }
}

function renderUserList(users) {
  const container = document.getElementById('admin-users-list');
  document.getElementById('admin-user-count').textContent = users.length + ' USERS';
  container.innerHTML = '';

  users.forEach(user => {
    const row = document.createElement('div');
    row.className = 'admin-user-row';
    row.innerHTML = `
      <div class="admin-user-row__info">
        <span class="material-symbols-outlined admin-user-row__icon">${user.role === 'admin' ? 'shield_person' : 'person'}</span>
        <div>
          <div class="admin-user-row__name">${escapeHTML(user.username)}</div>
          <div class="admin-user-row__role">${user.role}</div>
        </div>
      </div>
      <div class="admin-user-row__actions">
        <button class="admin-user-row__btn" data-action="reset-password" aria-label="Reset password">
          <span class="material-symbols-outlined">key</span>
        </button>
        <button class="admin-user-row__btn admin-user-row__btn--danger" data-action="delete" aria-label="Delete user">
          <span class="material-symbols-outlined">delete</span>
        </button>
      </div>
    `;

    row.querySelector('[data-action="reset-password"]').addEventListener('click', () => {
      openResetPasswordDialog(user);
    });

    row.querySelector('[data-action="delete"]').addEventListener('click', async () => {
      if (!confirm(`Delete user "${user.username}" and all their data?`)) return;
      try {
        await apiCall(`${API_BASE}/users/${user.id}`, { method: 'DELETE' });
        await loadUsers();
      } catch (e) {
        if (e.message !== 'Not authenticated') {
          alert(e.message);
        }
      }
    });

    container.appendChild(row);
  });
}

async function createUserFromForm(event) {
  event.preventDefault();
  const formError = document.getElementById('admin-form-error');
  formError.classList.add('hidden');

  const username = document.getElementById('admin-new-username').value.trim();
  const password = document.getElementById('admin-new-password').value;
  const role = document.getElementById('admin-new-role').value;

  try {
    await apiCall(`${API_BASE}/users`, {
      method: 'POST',
      body: JSON.stringify({ username, password, role })
    });
    document.getElementById('admin-add-user-form').reset();
    await loadUsers();
  } catch (e) {
    if (e.message !== 'Not authenticated') {
      formError.textContent = e.message;
      formError.classList.remove('hidden');
    }
  }
}

let resetPasswordTargetId = null;
let resetPasswordReturnFocus = null;
const MODAL_FOCUSABLE_SELECTOR = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function isResetPasswordDialogOpen() {
  const overlay = document.getElementById('reset-password-overlay');
  return !!overlay && !overlay.classList.contains('hidden');
}

function getResetPasswordFocusable() {
  const overlay = document.getElementById('reset-password-overlay');
  if (!overlay) return [];
  return Array.from(overlay.querySelectorAll(MODAL_FOCUSABLE_SELECTOR))
    .filter(el => !el.hidden && !el.closest('.hidden'));
}

function openResetPasswordDialog(user) {
  resetPasswordTargetId = user.id;
  resetPasswordReturnFocus = document.activeElement;
  document.getElementById('reset-password-username').textContent = `Set a new password for "${user.username}"`;
  document.getElementById('reset-password-input').value = '';
  document.getElementById('reset-password-error').classList.add('hidden');
  document.getElementById('reset-password-overlay').classList.remove('hidden');
  document.getElementById('reset-password-input').focus();
}

function closeResetPasswordDialog() {
  document.getElementById('reset-password-overlay').classList.add('hidden');
  resetPasswordTargetId = null;
  const returnTarget = resetPasswordReturnFocus;
  resetPasswordReturnFocus = null;
  if (returnTarget && typeof returnTarget.focus === 'function' && returnTarget.isConnected !== false) {
    returnTarget.focus();
  }
}

function handleResetPasswordKeydown(e) {
  if (!isResetPasswordDialogOpen()) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeResetPasswordDialog();
    return;
  }
  if (e.key !== 'Tab') return;

  const focusable = getResetPasswordFocusable();
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;

  if (e.shiftKey) {
    if (active === first || !focusable.includes(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !focusable.includes(active)) {
    e.preventDefault();
    first.focus();
  }
}

async function submitResetPassword(event) {
  event.preventDefault();
  const errorEl = document.getElementById('reset-password-error');
  const password = document.getElementById('reset-password-input').value;

  try {
    await apiCall(`${API_BASE}/users/${resetPasswordTargetId}/password`, {
      method: 'PUT',
      body: JSON.stringify({ password })
    });
    closeResetPasswordDialog();
  } catch (e) {
    if (e.message !== 'Not authenticated') {
      errorEl.textContent = e.message;
      errorEl.classList.remove('hidden');
    }
  }
}

function setupAuthEventListeners() {
  document.getElementById('login-form').addEventListener('submit', attemptLogin);
  document.getElementById('continue-as-guest').addEventListener('click', enterGuestMode);
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('admin-panel-btn').addEventListener('click', openAdminPanel);

  document.getElementById('user-menu-trigger').addEventListener('click', () => toggleUserMenu());
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#user-menu')) {
      toggleUserMenu(false);
    }
  });

  document.getElementById('admin-back-btn').addEventListener('click', () => switchAdminView(false));
  document.getElementById('admin-add-user-form').addEventListener('submit', createUserFromForm);
  document.getElementById('reset-password-form').addEventListener('submit', submitResetPassword);
  document.getElementById('reset-password-cancel').addEventListener('click', closeResetPasswordDialog);
  // A backdrop tap deliberately does NOT close the dialog: an accidental tap
  // should not throw away a half-typed password. Cancel, Save or Escape close it.
  document.addEventListener('keydown', handleResetPasswordKeydown);
}

// ==========================================================================
// Utility Functions
// ==========================================================================

function formatCurrency(amount) {
  return '$' + amount.toFixed(2);
}

function calculateTotals() {
  let totalQty = 0;
  let subtotal = 0;

  appData.items.forEach(item => {
    const qty = parseFloat(item.quantity) || 0;
    const price = parseFloat(item.price) || 0;
    if (price > 0) {
      totalQty += qty;
    }
    subtotal += qty * price;
  });

  const tax = subtotal * TAX_RATE;
  const grandTotal = subtotal + tax;

  return { totalQty, subtotal, tax, grandTotal };
}

function getItemImpact(price) {
  const numericPrice = parseFloat(price) || 0;
  if (numericPrice >= 30) return 'high';
  if (numericPrice >= 10) return 'medium';
  return 'low';
}

function getItemImpactClass(impact) {
  switch (impact) {
    case 'high': return 'list-item-card__indicator--high';
    case 'medium': return 'list-item-card__indicator--medium';
    case 'low': return 'list-item-card__indicator--low';
    default: return 'list-item-card__indicator--low';
  }
}

function getPriceColorClass(impact) {
  switch (impact) {
    case 'high': return 'list-item-card__price--high';
    case 'medium': return 'list-item-card__price--medium';
    case 'low': return 'list-item-card__price--low';
    default: return 'list-item-card__price--low';
  }
}

function getBudgetStatusClass(percentage) {
  if (percentage >= 100) return 'danger';
  if (percentage >= 75) return 'warning';
  return 'success';
}

function getBudgetProgressClass(percentage) {
  if (percentage >= 100) return 'budget-progress__fill--danger';
  if (percentage >= 75) return 'budget-progress__fill--warning';
  return '';
}

// ==========================================================================
// Render Functions - Budget Tracker
// ==========================================================================

function updateBudgetHero() {
  const totals = calculateTotals();
  const maxBudget = parseFloat(appData.maxBudget) || 0;

  // Update spent amount
  const heroSpentEl = document.getElementById('hero-spent');
  if (heroSpentEl) {
    heroSpentEl.textContent = totals.subtotal.toFixed(2);
  }

  // Update budget input field
  const heroBudgetInput = document.getElementById('hero-budget-input');
  if (heroBudgetInput && document.activeElement !== heroBudgetInput) {
    // Only update if not currently focused (to avoid disrupting user typing)
    heroBudgetInput.value = maxBudget > 0 ? maxBudget.toFixed(2) : '';
  }

  // Calculate percentage
  let percentage = 0;
  if (maxBudget > 0) {
    percentage = (totals.subtotal / maxBudget) * 100;
  }

  // Update progress bar
  const progressFill = document.getElementById('budget-progress-fill');
  if (progressFill) {
    progressFill.style.width = Math.min(percentage, 100) + '%';

    // Remove old status classes
    progressFill.classList.remove('budget-progress__fill--warning', 'budget-progress__fill--danger');

    // Add new status class
    const progressClass = getBudgetProgressClass(percentage);
    if (progressClass) {
      progressFill.classList.add(progressClass);
    }
  }

  // Update status badge
  const statusEl = document.getElementById('budget-status');
  const percentageEl = document.getElementById('budget-percentage');

  if (statusEl) {
    if (percentage >= 100) {
      statusEl.innerHTML = '<span class="material-symbols-outlined" style="font-size: 14px;">error</span><span class="budget-hero__status-label">Over Budget</span>';
      statusEl.style.background = 'var(--tertiary-fixed)';
      statusEl.style.color = 'var(--on-tertiary-fixed-variant)';
    } else if (percentage >= 75) {
      statusEl.innerHTML = '<span class="material-symbols-outlined" style="font-size: 14px;">warning</span><span class="budget-hero__status-label">Warning</span>';
      statusEl.style.background = 'var(--secondary-fixed)';
      statusEl.style.color = 'var(--on-secondary-fixed-variant)';
    } else {
      statusEl.innerHTML = '<span class="material-symbols-outlined" style="font-size: 14px;">check_circle</span><span class="budget-hero__status-label">Healthy Status</span>';
      statusEl.style.background = 'var(--primary-fixed)';
      statusEl.style.color = 'var(--on-primary-fixed-variant)';
    }
  }

  if (percentageEl) {
    percentageEl.textContent = (100 - Math.min(percentage, 100)).toFixed(1) + '% REMAINING';
  }
}

function createRecentItemElement(item, index) {
  const impact = getItemImpact(item.price);

  const div = document.createElement('div');
  div.className = 'list-item-card list-item-card--recent fade-in';
  div.dataset.index = index;

  const price = parseFloat(item.price) || 0;
  const quantity = parseInt(item.quantity) || 1;
  const subtotal = price * quantity;

  div.innerHTML = `
    <div class="list-item-card__indicator ${getItemImpactClass(impact)}"></div>
    <div class="list-item-card__content">
      <div class="list-item-card__header">
        <span class="list-item-card__name">Item #${String(index + 1).padStart(2, '0')}</span>
      </div>
      <div class="list-item-card__price-row">
        <div class="list-item-card__qty-controls">
          <button class="list-item-card__qty-btn" data-action="decrease" aria-label="Decrease quantity">
            <span class="material-symbols-outlined">remove</span>
          </button>
          <span class="list-item-card__qty-value">${quantity}</span>
          <button class="list-item-card__qty-btn" data-action="increase" aria-label="Increase quantity">
            <span class="material-symbols-outlined">add</span>
          </button>
        </div>
        <span class="list-item-card__price-label">Price:</span>
        <input type="number" class="list-item-card__price-input ${getPriceColorClass(impact)}" value="${price.toFixed(2)}" step="0.01" min="0" aria-label="Price for item ${index + 1}"/>
        <span class="list-item-card__separator" aria-hidden="true">|</span>
        <span class="list-item-card__subtotal">
          <span class="list-item-card__subtotal-label">Subtotal:</span>
          <span class="list-item-card__price ${getPriceColorClass(impact)}">${formatCurrency(subtotal)}</span>
        </span>
      </div>
    </div>
    <button class="list-item-card__delete" aria-label="Delete item">
      <span class="material-symbols-outlined">delete</span>
    </button>
  `;

  const priceInput = div.querySelector('.list-item-card__price-input');
  priceInput.addEventListener('change', (e) => {
    const newPrice = parseFloat(e.target.value) || 0;
    item.price = newPrice.toFixed(2);
    saveItem(index, 'price', item.price);
    renderRecentItems();
    updateBudgetHero();
  });

  // Quantity buttons
  const qtyButtons = div.querySelectorAll('.list-item-card__qty-btn');
  qtyButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      let newQty = quantity;

      if (action === 'increase') {
        newQty = quantity + 1;
      } else if (action === 'decrease' && quantity > 1) {
        newQty = quantity - 1;
      }

      item.quantity = newQty.toString();
      saveItem(index, 'quantity', item.quantity);
      renderRecentItems();
      updateBudgetHero();
    });
  });

  const deleteBtn = div.querySelector('.list-item-card__delete');
  deleteBtn.addEventListener('click', () => {
    const itemId = item.id;
    appData.items.splice(index, 1);
    if (itemId) {
      deleteItem(itemId);
    }
    renderRecentItems();
    updateBudgetHero();
  });

  return div;
}

function renderRecentItems() {
  const container = document.getElementById('recent-items-list');
  const clearRecentBtn = document.getElementById('clear-recent-btn');
  const summaryEl = document.getElementById('recent-items-summary');
  const totalCount = appData.items.length;

  if (clearRecentBtn) {
    clearRecentBtn.textContent = totalCount > 0
      ? `Clear all ${totalCount} item${totalCount === 1 ? '' : 's'}`
      : 'Clear all';
  }
  if (summaryEl) {
    if (totalCount > 5) {
      summaryEl.textContent = `Showing the 5 most recent of ${totalCount} items`;
      summaryEl.classList.remove('hidden');
    } else {
      summaryEl.textContent = '';
      summaryEl.classList.add('hidden');
    }
  }

  if (totalCount === 0) {
    container.innerHTML = `
      <div class="empty-state" style="text-align: center; padding: 40px 20px; color: var(--on-surface-variant);">
        <div style="font-size: 48px; margin-bottom: 16px;">🛒</div>
        <p class="body-md">Start adding items to your shopping list</p>
      </div>
    `;
    return;
  }
  
  container.innerHTML = '';
  
  // Show last 5 items
  const recentItems = appData.items.slice(-5).reverse();
  recentItems.forEach((item, index) => {
    const originalIndex = appData.items.length - 1 - index;
    const itemElement = createRecentItemElement(item, originalIndex);
    container.appendChild(itemElement);
  });
}

// ==========================================================================
// Mobile dense rows (issue #33, Option A)
//
// On phones (<= 600px) each item renders as a single ~56px row: checkbox,
// name (ellipsis), xN qty badge, faint edit glyph. Tap the row to expand an
// inline edit panel (name, qty stepper, delete); swipe left or long-press to
// delete with an undo snackbar.
//
// Every mutation re-renders the whole list (innerHTML + append), so the UI
// state that must survive a re-render — expanded rows, in-progress name
// edits, focus — lives here, keyed by the item object itself. Item objects
// persist across renders (even before the server assigns an id), which is
// what makes the state rebuild-safe. A full re-render discards any in-flight
// swipe gesture along with its element; that is acceptable because renders
// are only triggered by user actions elsewhere, and gesture state is
// intentionally transient.
// ==========================================================================

const SWIPE_DELETE_THRESHOLD = 72; // px of leftward travel that counts as delete
const SWIPE_MIN_FRACTION = 0.25;   // ...or 25% of the row width, whichever is smaller
const SWIPE_AXIS_SLOP = 10;        // px before we commit to an axis
const LONG_PRESS_MS = 500;         // hold duration that triggers delete
const UNDO_TIMEOUT_MS = 5000;      // how long the undo snackbar stays up

const listItemUI = {
  expandedItems: new Set(), // items whose edit panel is open
  pendingFocus: null,       // { item, control } captured before a rebuild
  itemToElement: new WeakMap(),
};

// Timestamp of the last swipe/long-press gesture end. The browser fires a
// click right after a swipe releases; we use this window so that click does
// not also toggle the row's edit panel, without leaving a sticky flag that
// would swallow a later legitimate click (e.g. keyboard Enter).
let lastRowGestureEnd = 0;
const ROW_GESTURE_CLICK_GUARD_MS = 400;

/** True when the dense-rows layout is active (phones only). */
function isDenseRowsLayout() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 600px)').matches
    : false;
}

/**
 * Decide what a finished horizontal drag means.
 * @param {number} dx - horizontal travel in px (negative = leftwards)
 * @param {number} dy - vertical travel in px
 * @param {number} rowWidth - rendered width of the row
 * @returns {'delete'|'cancel'|'scroll'}
 */
function swipeAction(dx, dy, rowWidth) {
  if (Math.abs(dy) > Math.abs(dx)) return 'scroll';
  // Unknown/zero width falls back to the plain px threshold.
  const fractionThreshold = rowWidth > 0 ? rowWidth * SWIPE_MIN_FRACTION : Infinity;
  const threshold = Math.min(SWIPE_DELETE_THRESHOLD, fractionThreshold);
  return dx <= -threshold ? 'delete' : 'cancel';
}

// --- expanded-state tracking ----------------------------------------------

function isListItemExpanded(item) {
  return listItemUI.expandedItems.has(item);
}

function setListItemExpanded(item, expanded) {
  if (expanded) {
    listItemUI.expandedItems.add(item);
  } else {
    listItemUI.expandedItems.delete(item);
  }
  return isListItemExpanded(item);
}

function clearListItemExpandedState() {
  listItemUI.expandedItems.clear();
  listItemUI.pendingFocus = null;
}

// --- undo bookkeeping -------------------------------------------------------

let pendingUndo = null; // { onUndo, timer }

function setPendingUndo(onUndo, timer) {
  clearPendingUndo();
  pendingUndo = { onUndo, timer };
}

function takePendingUndo() {
  const entry = pendingUndo;
  pendingUndo = null;
  // Clear the auto-hide timer too: leaving it armed lets a previous delete's
  // expiry fire later and hide a subsequent delete's snackbar early
  // (PR #41 review, bug 2).
  if (entry && entry.timer != null) clearTimeout(entry.timer);
  return entry;
}

function clearPendingUndo() {
  if (pendingUndo) {
    clearTimeout(pendingUndo.timer);
    pendingUndo = null;
  }
}

// --- undo snackbar ----------------------------------------------------------

function ensureUndoSnackbar() {
  let el = document.getElementById('undo-snackbar');
  if (!el) {
    el = document.createElement('div');
    el.id = 'undo-snackbar';
    el.className = 'undo-snackbar hidden';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span class="undo-snackbar__message"></span>' +
      '<button type="button" class="undo-snackbar__action">Undo</button>';
    el.querySelector('.undo-snackbar__action').addEventListener('click', () => {
      const entry = takePendingUndo();
      hideUndoSnackbar();
      if (entry) entry.onUndo();
    });
    document.body.appendChild(el);
  }
  return el;
}

function showUndoSnackbar(message, onUndo) {
  const el = ensureUndoSnackbar();
  el.querySelector('.undo-snackbar__message').textContent = message;
  el.classList.remove('hidden');
  const timer = setTimeout(() => {
    clearPendingUndo();
    hideUndoSnackbar();
  }, UNDO_TIMEOUT_MS);
  setPendingUndo(onUndo, timer);
}

function hideUndoSnackbar() {
  const el = document.getElementById('undo-snackbar');
  if (el) el.classList.add('hidden');
}

// --- delete with undo -------------------------------------------------------

/**
 * Delete a list item optimistically and offer an undo that re-creates it.
 * Used by swipe-left, long-press, and the expanded panel's delete button on
 * phones; the desktop card keeps its immediate delete.
 * @param {object} item - list item to delete
 */
function deleteListItemWithUndo(item) {
  if (!item || item.saving) return;
  const index = appData.listItems.indexOf(item);
  if (index === -1) return;

  const snapshot = { name: item.name, quantity: item.quantity, completed: !!item.completed };
  appData.listItems.splice(index, 1);
  setListItemExpanded(item, false);

  renderActiveItems();
  renderCompletedItems();

  if (item.id) {
    deleteListItem(item.id);
  }

  const label = (snapshot.name || '').trim() || 'Item';
  showUndoSnackbar(`Deleted "${label}"`, () => restoreListItem(snapshot, index));
}

/**
 * Re-create a deleted item (undo path). The server assigns a fresh id and
 * appends to the end, so we re-insert locally at the original position for
 * UX; a later reload settles the order.
 * @param {{name: string, quantity: string, completed: boolean}} snapshot
 * @param {number} index - position to re-insert at
 */
function restoreListItem(snapshot, index) {
  const item = {
    name: snapshot.name || '',
    quantity: snapshot.quantity || '1',
    completed: false,
    price: ''
  };
  appData.listItems.splice(Math.min(index, appData.listItems.length), 0, item);
  renderActiveItems();
  renderCompletedItems();

  if (guestMode) {
    item.id = nextGuestId();
    if (snapshot.completed) item.completed = true;
    persistGuestData();
    renderActiveItems();
    renderCompletedItems();
    return;
  }

  fetch(`${API_BASE}/list-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: item.name, quantity: item.quantity })
  }).then(async response => {
    if (!response.ok) throw new Error('Failed to restore item');
    const data = await response.json();
    item.id = data.id;
    if (snapshot.completed && item.id) {
      item.completed = true;
      return fetch(`${API_BASE}/list-items/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true })
      });
    }
  }).then(() => {
    renderActiveItems();
    renderCompletedItems();
  }).catch(e => console.error('Error restoring list item:', e));
}

// --- focus restoration across full re-renders -------------------------------

/**
 * Remember which control inside the shopping list had focus (name input,
 * qty button, checkbox, ...) before a rebuild wipes it, so the rebuilt list
 * can put focus back on the equivalent control. Called at the top of each
 * list render.
 */
function captureShoppingListFocus() {
  const active = document.activeElement;
  if (!active || typeof active.closest !== 'function') return;
  const card = active.closest('#active-items-list .list-item-card, #completed-items-list .list-item-card');
  if (!card || !card._listItem) return;
  listItemUI.pendingFocus = { item: card._listItem, control: listControlKey(active) };
}

/** Map a focused element to a stable key for its control. */
function listControlKey(el) {
  if (el.classList.contains('list-item-card__name-input')) return 'name';
  if (el.classList.contains('list-item-card__qty-btn')) return 'qty:' + (el.dataset.action || '');
  if (el.classList.contains('list-item-card__delete')) return 'delete';
  if (el.classList.contains('list-item-card__checkbox')) return 'checkbox';
  if (el.classList.contains('list-item-row__summary')) return 'summary';
  return null;
}

const LIST_CONTROL_SELECTORS = {
  'name': '.list-item-card__name-input',
  'qty:decrease': '.list-item-card__qty-btn[data-action="decrease"]',
  'qty:increase': '.list-item-card__qty-btn[data-action="increase"]',
  'delete': '.list-item-card__delete',
  'checkbox': '.list-item-card__checkbox',
  'summary': '.list-item-row__summary',
};

/**
 * Put focus back into the (freshly rebuilt) control of the item that had it
 * before the rebuild — name inputs get the cursor at the end. Called after
 * each list render; a no-op when the control or item is gone.
 */
function restoreShoppingListFocus() {
  const pending = listItemUI.pendingFocus;
  listItemUI.pendingFocus = null;
  if (!pending || !pending.control) return;
  const el = listItemUI.itemToElement.get(pending.item);
  if (!el || !el.isConnected) return;
  const selector = LIST_CONTROL_SELECTORS[pending.control];
  const target = selector && el.querySelector(selector);
  if (!target || target === document.activeElement) return;
  target.focus();
  if (pending.control === 'name') {
    const end = target.value.length;
    if (target.setSelectionRange) target.setSelectionRange(end, end);
  }
}

// ==========================================================================
// Render Functions - Shopping List
// ==========================================================================

function createListItemElement(item, index) {
  const impact = getItemImpact(item.price);
  const div = document.createElement('div');
  div.className = `list-item-card fade-in ${item.completed ? 'list-item-card--completed' : ''}`;
  div.dataset.index = index;
  div.dataset.id = item.id;

  const name = item.name || 'Item name';
  const quantity = parseInt(item.quantity) || 1;
  const expanded = isListItemExpanded(item);
  if (expanded) div.classList.add('list-item-card--expanded');
  listItemUI.itemToElement.set(item, div);
  div._listItem = item; // lets focus capture map a focused element back to its item

  // The .list-item-row wrapper is `display: contents` on desktop (invisible
  // to layout) and the swipe surface on phones; the summary button only
  // exists in the dense-rows layout (hidden via CSS elsewhere).
  div.innerHTML = `
    <div class="list-item-card__indicator ${getItemImpactClass(impact)}"></div>
    <div class="list-item-row">
      <label class="col-check">
        <input type="checkbox" class="list-item-card__checkbox" aria-label="Toggle complete" ${item.completed ? 'checked' : ''}>
      </label>
      <button type="button" class="list-item-row__summary" aria-expanded="${expanded}">
        <span class="list-item-row__name">${escapeHTML(name)}</span>
        <span class="list-item-row__qty" aria-hidden="true">×${quantity}</span>
        <span class="material-symbols-outlined list-item-row__edit" aria-hidden="true">edit</span>
      </button>
      <div class="list-item-card__content">
        <div class="list-item-card__header">
          <input type="text" class="list-item-card__name-input" value="${escapeHTML(name)}" placeholder="Item name" aria-label="Item name"/>
        </div>
      </div>
      <div class="list-item-card__actions">
        <div class="list-item-card__qty-controls">
          <button class="list-item-card__qty-btn" data-action="decrease" aria-label="Decrease quantity">
            <span class="material-symbols-outlined">remove</span>
          </button>
          <span class="list-item-card__qty-value">${quantity}</span>
          <button class="list-item-card__qty-btn" data-action="increase" aria-label="Increase quantity">
            <span class="material-symbols-outlined">add</span>
          </button>
        </div>
        <div class="list-item-card__actions-end">
          <button type="button" class="list-item-card__done" aria-label="Done editing">
            <span class="material-symbols-outlined" aria-hidden="true">check</span>
            <span>Done</span>
          </button>
          <button class="list-item-card__delete" aria-label="Delete item">
            <span class="material-symbols-outlined">delete</span>
          </button>
        </div>
      </div>
    </div>
  `;

  const checkbox = div.querySelector('.list-item-card__checkbox');
  checkbox.addEventListener('change', () => {
    if (item.saving) return;
    toggleListItemComplete(item.id);
  });

  const summaryBtn = div.querySelector('.list-item-row__summary');
  const nameInput = div.querySelector('.list-item-card__name-input');
  const summaryName = div.querySelector('.list-item-row__name');

  // Tap (or Enter/Space, it's a button) toggles the inline edit panel. The
  // class/aria state is applied in place — no re-render, so no flicker. We
  // deliberately do NOT focus the name input: on phones that pops the
  // keyboard even when the user only wants the qty/delete controls.
  summaryBtn.addEventListener('click', (e) => {
    // Only swallow the trailing click of a pointer-driven swipe/long-press
    // (those clicks have detail >= 1). Keyboard activation fires a click with
    // detail 0 and must never be guarded, so Enter on a focused row summary
    // right after a gesture delete elsewhere still toggles the panel.
    if (e.detail > 0 && Date.now() - lastRowGestureEnd < ROW_GESTURE_CLICK_GUARD_MS) {
      return; // trailing click of a swipe/long-press, not a real tap
    }
    const nowExpanded = setListItemExpanded(item, !isListItemExpanded(item));
    div.classList.toggle('list-item-card--expanded', nowExpanded);
    summaryBtn.setAttribute('aria-expanded', String(nowExpanded));
    if (nowExpanded && isDenseRowsLayout()) {
      scheduleEnsureExpandedCardVisible(div);
    }
  });

  const doneBtn = div.querySelector('.list-item-card__done');
  if (doneBtn) {
    doneBtn.addEventListener('click', () => {
      setListItemExpanded(item, false);
      div.classList.remove('list-item-card--expanded');
      summaryBtn.setAttribute('aria-expanded', 'false');
      summaryBtn.focus();
    });
  }

  // Keep the draft on the item as the user types: if any other mutation
  // triggers a full re-render mid-edit, the rebuilt input comes back with
  // the draft intact instead of losing it.
  nameInput.addEventListener('input', () => {
    item.name = nameInput.value;
    if (summaryName) summaryName.textContent = nameInput.value;
  });
  nameInput.addEventListener('change', () => {
    // Look the index up at save time: a rebuild may have shifted positions.
    const currentIndex = appData.listItems.indexOf(item);
    if (currentIndex !== -1) saveListItem(currentIndex, 'name', item.name);
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setListItemExpanded(item, false);
      div.classList.remove('list-item-card--expanded');
      summaryBtn.setAttribute('aria-expanded', 'false');
      summaryBtn.focus();
    }
  });

  // Quantity buttons
  const qtyButtons = div.querySelectorAll('.list-item-card__qty-btn');
  qtyButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      if (item.saving) return;
      const action = btn.dataset.action;
      let newQty = quantity;
      
      if (action === 'increase') {
        newQty = quantity + 1;
      } else if (action === 'decrease' && quantity > 1) {
        newQty = quantity - 1;
      }
      
      item.quantity = newQty.toString();
      saveListItem(index, 'quantity', item.quantity);
      renderActiveItems();
      renderCompletedItems();
    });
  });

  const deleteBtn = div.querySelector('.list-item-card__delete');
  deleteBtn.addEventListener('click', () => {
    if (item.saving) return;
    if (isDenseRowsLayout()) {
      // Phone: the panel's delete goes through the undo snackbar, same as
      // swipe/long-press. Desktop keeps the immediate delete below.
      deleteListItemWithUndo(item);
      return;
    }
    const itemId = item.id;
    appData.listItems.splice(index, 1);
    if (itemId) {
      deleteListItem(itemId);
    }
    renderActiveItems();
    renderCompletedItems();
  });

  attachRowGestures(div, item);

  return div;
}

/**
 * Swipe-left-to-delete and long-press-to-delete for the dense-rows layout.
 * Pointer events with a vertical-scroll escape hatch (`touch-action: pan-y`
 * in CSS). Bound per row; a full-list re-render discards the element and any
 * in-flight gesture with it.
 * @param {HTMLElement} cardEl - the .list-item-card element
 * @param {object} item - the list item this row represents
 */
function attachRowGestures(cardEl, item) {
  const rowEl = cardEl.querySelector('.list-item-row');
  if (!rowEl) return;
  // Gestures are attached in every layout; density is re-checked when a
  // gesture starts (pointerdown), so resizing into phone width after a render
  // doesn't leave rows gesture-less until the next re-render (PR #41 review).
  // On desktop the listener is inert: pointerdown bails on the density check.

  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dy = 0;
  let decided = false;   // axis committed
  let swiping = false;   // horizontal drag in progress
  let longPressTimer = null;

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  const resetTransform = (animated) => {
    rowEl.style.transition = animated ? 'transform 150ms ease' : '';
    rowEl.style.transform = '';
    cardEl.classList.remove('list-item-card--swiping');
    if (animated) {
      setTimeout(() => { rowEl.style.transition = ''; }, 160);
    }
  };

  rowEl.addEventListener('pointerdown', (e) => {
    if (!isDenseRowsLayout()) return; // desktop: rows are plain cards
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest('.col-check')) return; // checkbox keeps its native tap target
    // Only the summary/row is the gesture surface. The expanded panel's
    // controls (name input, qty stepper, delete) live inside the card and
    // must not start swipe/long-press gestures — long-pressing the name input
    // for text selection used to delete the item, and a horizontal drag over
    // the qty stepper used to commit to the swipe axis and delete on release
    // (PR #41 review, bug 1). The summary button is the only button that
    // stays a gesture surface.
    if (e.target.closest('.list-item-card__content, .list-item-card__actions, input, select, textarea')) return;
    if (e.target.closest('button') && !e.target.closest('.list-item-row__summary')) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    dx = 0;
    dy = 0;
    decided = false;
    swiping = false;
    clearLongPress();
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (!swiping && pointerId !== null) {
        lastRowGestureEnd = Date.now();
        pointerId = null;
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try { navigator.vibrate(30); } catch (err) { /* no haptics */ }
        }
        deleteListItemWithUndo(item);
      }
    }, LONG_PRESS_MS);
  });

  rowEl.addEventListener('pointermove', (e) => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    dx = e.clientX - startX;
    dy = e.clientY - startY;

    if (!decided) {
      if (Math.abs(dx) < SWIPE_AXIS_SLOP && Math.abs(dy) < SWIPE_AXIS_SLOP) return;
      decided = true;
      clearLongPress();
      swiping = Math.abs(dx) > Math.abs(dy);
      if (!swiping) {
        pointerId = null; // vertical gesture: let the page scroll take over
        return;
      }
      if (rowEl.setPointerCapture) {
        try { rowEl.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
      }
    }

    if (swiping) {
      cardEl.classList.add('list-item-card--swiping');
      rowEl.style.transform = `translateX(${Math.min(0, dx)}px)`;
    }
  });

  const endGesture = (e) => {
    clearLongPress();
    if (pointerId === null || (e && e.pointerId !== undefined && e.pointerId !== pointerId)) return;
    pointerId = null;
    if (!swiping) return;
    swiping = false;
    lastRowGestureEnd = Date.now();
    const action = swipeAction(dx, dy, rowEl.offsetWidth);
    if (action === 'delete') {
      resetTransform(false);
      deleteListItemWithUndo(item);
    } else {
      resetTransform(true);
    }
  };

  rowEl.addEventListener('pointerup', endGesture);
  rowEl.addEventListener('pointercancel', endGesture);
}

/**
 * Keep the expanded panel's controls visible above the fixed Quick Add bar /
 * bottom nav (and inside the visual viewport when a mobile keyboard is open).
 * @param {HTMLElement} card - the expanded .list-item-card
 */
function ensureExpandedCardVisible(card) {
  if (!card || !card.isConnected) return;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return;
  const viewportHeight = typeof window.innerHeight === 'number' ? window.innerHeight : 0;
  if (!viewportHeight) return;

  const target = card.querySelector('.list-item-card__actions') || card;
  const rect = target.getBoundingClientRect();
  const topBar = document.querySelector('.top-app-bar');
  const topBarBottom = topBar ? topBar.getBoundingClientRect().bottom : 0;
  const topLimit = topBarBottom + 8;

  let bottomLimit = viewportHeight;
  if (window.visualViewport && typeof window.visualViewport.height === 'number') {
    bottomLimit = Math.min(bottomLimit, window.visualViewport.height + (window.visualViewport.offsetTop || 0));
  }

  const nav = document.querySelector('.bottom-nav');
  if (nav && nav.style.display !== 'none') {
    const navRect = nav.getBoundingClientRect();
    if (navRect.height > 0 && navRect.top > topLimit) {
      bottomLimit = Math.min(bottomLimit, navRect.top);
    }
  }
  const quickAdd = document.getElementById('quick-add-bar');
  if (quickAdd && !quickAdd.classList.contains('hidden')) {
    const barRect = quickAdd.getBoundingClientRect();
    // Only avoid the bar when it is actually inside the visible viewport;
    // with a keyboard open it may sit below visualViewport.
    if (barRect.height > 0 && barRect.top > topLimit && barRect.top < bottomLimit) {
      bottomLimit = Math.min(bottomLimit, barRect.top - 8);
    }
  }

  let delta = 0;
  if (rect.bottom > bottomLimit) {
    delta = rect.bottom - bottomLimit + 8;
  } else if (rect.top < topLimit) {
    delta = rect.top - topLimit - 8;
  }
  if (delta !== 0 && typeof window.scrollBy === 'function') {
    window.scrollBy(0, delta);
  }
}

function scheduleEnsureExpandedCardVisible(card) {
  const run = () => ensureExpandedCardVisible(card);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(run));
  } else {
    setTimeout(run, 0);
  }
}

function renderActiveItems() {
  const container = document.getElementById('active-items-list');
  const active = appData.listItems.filter(item => !item.completed);
  
  // Update count
  document.getElementById('active-count').textContent = active.length + ' ITEMS';
  
  captureShoppingListFocus();

  if (active.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="text-align: center; padding: 40px 20px; color: var(--on-surface-variant);">
        <div style="font-size: 48px; margin-bottom: 16px;">📝</div>
        <p class="body-md">No active items</p>
        <p class="body-sm" style="margin-top: 8px;">Add items to your shopping list</p>
      </div>
    `;
    return;
  }
  
  container.innerHTML = '';
  active.forEach((item, index) => {
    const originalIndex = appData.listItems.findIndex(it => it.id === item.id);
    const el = createListItemElement(item, originalIndex);
    container.appendChild(el);
  });

  restoreShoppingListFocus();
}

function renderCompletedItems() {
  const container = document.getElementById('completed-items-list');
  const completed = appData.listItems.filter(item => item.completed);
  
  const section = document.getElementById('completed-section');
  document.getElementById('completed-count').textContent = completed.length + ' ITEMS';
  
  captureShoppingListFocus();

  if (completed.length === 0) {
    section.classList.add('hidden');
    restoreShoppingListFocus();
    return;
  }
  
  section.classList.remove('hidden');
  container.innerHTML = '';
  completed.forEach((item, index) => {
    const originalIndex = appData.listItems.findIndex(it => it.id === item.id);
    const el = createListItemElement(item, originalIndex);
    container.appendChild(el);
  });

  restoreShoppingListFocus();
}

function toggleItemComplete(id) {
  const item = appData.items.find(i => i.id == id);
  if (!item) return;

  item.completed = !item.completed;

  renderRecentItems();

  if (guestMode) {
    persistGuestData();
    return;
  }

  fetch(`${API_BASE}/items/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ completed: item.completed })
  }).catch(e => console.error('Error updating complete:', e));
}

function addItemToList() {
  const item = { quantity: '1', name: '', completed: false, price: '' };
  appData.listItems.push(item);
  renderActiveItems();
  renderCompletedItems();
  saveNewListItem(item);
}

// ==========================================================================
// Multi-line entry
// Pasting (or typing) several lines at once adds one item per line, so a
// list copied from a text message lands in the shopping list as-is.
// ==========================================================================

/**
 * Split pasted/entered text into the individual item names to create.
 * @param {string} text - Raw text, possibly containing several lines
 * @returns {string[]} - Trimmed, non-empty item names in order
 */
function parseMultiLineItems(text) {
  return (text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(name => name !== '');
}

function addListItems(names) {
  const items = names
    .map(name => ({ name, quantity: '1', completed: false, price: '' }));
  appData.listItems.push(...items);
  renderActiveItems();
  renderCompletedItems();
  items.forEach(saveNewListItem);
  return items;
}

// ==========================================================================
// View Management
// ==========================================================================

const VIEW_STORAGE_KEY = 'kishop-view';

function persistCurrentView(viewName) {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, viewName);
  } catch (e) {
    console.error('Error saving current view:', e);
  }
}

function switchView(viewName) {
  appData.currentView = viewName;
  persistCurrentView(viewName);

  const budgetView = document.getElementById('budget-tracker-view');
  const listView = document.getElementById('shopping-list-view');
  const quickAddBar = document.getElementById('quick-add-bar');
  const adminView = document.getElementById('admin-view');

  // Leaving the admin panel hides it regardless of the target view
  if (adminView) {
    adminView.classList.add('hidden');
  }

  const navItems = document.querySelectorAll('.bottom-nav__item');

  // Extra bottom padding is only needed while the fixed Quick Add bar is
  // visible (shopping list) so the bar never covers the last row/controls.
  document.body.classList.toggle('shopping-list-view', viewName === 'shopping-list');

  if (viewName === 'budget-tracker') {
    budgetView.classList.remove('hidden');
    listView.classList.add('hidden');
    quickAddBar.classList.add('hidden');

    navItems.forEach(item => {
      item.classList.toggle('bottom-nav__item--active', item.dataset.view === 'budget-tracker');
    });

    renderRecentItems();
  } else if (viewName === 'shopping-list') {
    budgetView.classList.add('hidden');
    listView.classList.remove('hidden');
    quickAddBar.classList.remove('hidden');

    navItems.forEach(item => {
      item.classList.toggle('bottom-nav__item--active', item.dataset.view === 'shopping-list');
    });

    renderActiveItems();
    renderCompletedItems();
  }
}

// ==========================================================================
// Filter Chips
// ==========================================================================

function setupFilterChips() {
  const chips = document.querySelectorAll('.filter-chip');
  
  chips.forEach(chip => {
    chip.addEventListener('click', () => {
      // Remove active class from all chips
      chips.forEach(c => c.classList.remove('filter-chip--active'));
      // Add active class to clicked chip
      chip.classList.add('filter-chip--active');
      
      // Set current sort
      appData.currentSort = chip.dataset.sort;
      
      // Sort and render items
      sortAndRenderItems(appData.currentSort);
    });
  });
}

function sortAndRenderItems(sortType) {
  switch (sortType) {
    case 'recent':
      // Keep original order (most recent first)
      appData.listItems.sort((a, b) => b.position - a.position);
      break;
    case 'az':
      // Sort alphabetically by name
      appData.listItems.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      break;
    case 'quantity':
      // Sort by quantity (highest first)
      appData.listItems.sort((a, b) => (parseInt(b.quantity) || 0) - (parseInt(a.quantity) || 0));
      break;
  }

  renderActiveItems();
  renderCompletedItems();
}

// ==========================================================================
// Event Handlers
// ==========================================================================

function setupEventListeners() {
  // Theme Toggle
  document.getElementById('theme-toggle').addEventListener('click', toggleTheme);

  // Budget Input in Hero Section
  const heroBudgetInput = document.getElementById('hero-budget-input');
  if (heroBudgetInput) {
    heroBudgetInput.addEventListener('blur', () => {
      const value = heroBudgetInput.value.trim();
      if (value === '' || parseFloat(value) < 0) {
        appData.maxBudget = 0;
        heroBudgetInput.value = '';
      } else {
        appData.maxBudget = parseFloat(value);
        heroBudgetInput.value = parseFloat(value).toFixed(2);
      }
      saveBudget(appData.maxBudget);
    });

    heroBudgetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        heroBudgetInput.blur();
      }
    });
  }

  // Bottom Navigation
  const navItems = document.querySelectorAll('.bottom-nav__item');
  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      switchView(item.dataset.view);
    });
  });

  // Rapid Entry (Budget Tracker)
  const rapidPrice = document.getElementById('rapid-price');
  const rapidQuantity = document.getElementById('rapid-quantity');
  const rapidAddBtn = document.getElementById('rapid-add-btn');
  const rapidQtyDecreaseBtn = document.getElementById('rapid-qty-decrease');
  const rapidQtyIncreaseBtn = document.getElementById('rapid-qty-increase');

  if (rapidPrice && rapidQuantity && rapidAddBtn) {
    // Quantity stepper (issue #34): +/- buttons around the typed value, so
    // the common case needs no keyboard. The floor is always 1 — a 0-qty
    // item would silently vanish from the budget math — so at 1 the minus
    // button is dimmed (aria-disabled) and clicking it does nothing.
    const clampRapidQuantity = (raw) => {
      const n = Math.round(parseFloat(raw));
      return Number.isFinite(n) && n >= 1 ? n : 1;
    };
    const updateRapidQtyState = () => {
      if (rapidQtyDecreaseBtn) {
        rapidQtyDecreaseBtn.setAttribute('aria-disabled', String(clampRapidQuantity(rapidQuantity.value) <= 1));
      }
    };

    if (rapidQtyDecreaseBtn) {
      rapidQtyDecreaseBtn.addEventListener('click', () => {
        if (clampRapidQuantity(rapidQuantity.value) <= 1) return; // inert at the floor
        rapidQuantity.value = String(clampRapidQuantity(rapidQuantity.value) - 1);
        updateRapidQtyState();
      });
    }

    if (rapidQtyIncreaseBtn) {
      rapidQtyIncreaseBtn.addEventListener('click', () => {
        rapidQuantity.value = String(clampRapidQuantity(rapidQuantity.value) + 1);
        updateRapidQtyState();
      });
    }

    // Typing stays the secondary path: clamp empty/0/negative and non-integer
    // values to an integer >= 1 on blur or Enter.
    rapidQuantity.addEventListener('blur', () => {
      rapidQuantity.value = String(clampRapidQuantity(rapidQuantity.value));
      updateRapidQtyState();
    });
    rapidQuantity.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        rapidQuantity.value = String(clampRapidQuantity(rapidQuantity.value));
        updateRapidQtyState();
      }
    });
    rapidQuantity.addEventListener('input', updateRapidQtyState);
    updateRapidQtyState(); // initial state: minus dimmed at the default 1

    rapidPrice.addEventListener('input', () => {
      if (budgetDebounceTimer) clearTimeout(budgetDebounceTimer);
      budgetDebounceTimer = setTimeout(() => {
        // Could save to API if needed
      }, 300);
    });

    // Rapid Add Button
    rapidAddBtn.addEventListener('click', () => {
      const price = rapidPrice.value;
      const quantity = rapidQuantity.value || '1';

      if (price) {
        const item = { quantity, price, completed: false };
        appData.items.push(item);
        renderRecentItems();
        updateBudgetHero();
        saveNewItemToItems(item);

        // Clear inputs; the quantity reset lands on a visible 1 with the
        // minus button dimmed again.
        rapidPrice.value = '';
        rapidQuantity.value = '1';
        updateRapidQtyState();
        rapidPrice.focus();
      }
    });
  }

  // Quick Add
  // Quick Add (Shopping List)
  const quickAddInput = document.getElementById('quick-add-input');
  const quickAddSubmit = document.getElementById('quick-add-submit');
  const clearRecentBtn = document.getElementById('clear-recent-btn');

  if (quickAddInput && quickAddSubmit) {
    quickAddSubmit.addEventListener('click', () => {
      const names = parseMultiLineItems(quickAddInput.value);
      if (names.length > 0) {
        addListItems(names);
        quickAddInput.value = '';
        quickAddInput.focus();
      }
    });

    quickAddInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        quickAddSubmit.click();
      }
    });

    // Pasting multiple lines (e.g. a shopping list copied from a text
    // message) adds one item per non-empty line.
    quickAddInput.addEventListener('paste', (e) => {
      const names = parseMultiLineItems(e.clipboardData?.getData('text'));
      if (names.length > 1) {
        e.preventDefault();
        addListItems(names);
        quickAddInput.value = '';
        quickAddInput.focus();
      }
    });
  }

  // Clear Recent Button
  if (clearRecentBtn) {
    clearRecentBtn.addEventListener('click', () => {
      const count = appData.items.length;
      const label = `Clear all ${count} recent item${count === 1 ? '' : 's'}?`;
      if (confirm(label)) {
        appData.items = [];
        clearItems();
        renderRecentItems();
        updateBudgetHero();
      }
    });
  }

  // Clear All Button (Shopping List)
  const clearListBtn = document.getElementById('clear-list-btn');
  if (clearListBtn) {
    clearListBtn.addEventListener('click', () => {
      if (confirm('Clear all shopping list items?')) {
        appData.listItems = [];
        clearListItems();
        renderActiveItems();
        renderCompletedItems();
      }
    });
  }

  // Filter Chips
  setupFilterChips();

  // Keep the expanded row's qty/delete controls reachable when the visual
  // viewport shrinks (mobile keyboard) or the window is resized.
  const handleViewportResize = () => {
    const expanded = document.querySelector('.list-item-card--expanded');
    if (expanded) ensureExpandedCardVisible(expanded);
  };
  if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
    window.visualViewport.addEventListener('resize', handleViewportResize);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', handleViewportResize);
  }
}

function saveNewItemToItems(item) {
  const itemKey = item;

  if (guestMode) {
    if (!itemKey.id) itemKey.id = nextGuestId();
    itemKey.saving = false;
    persistGuestData();
    return;
  }

  itemKey.saving = true;

  fetch(`${API_BASE}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item)
  }).then(async response => {
    if (response.ok) {
      const data = await response.json();
      itemKey.id = data.id;
      itemKey.saving = false;
    }
  }).catch(e => {
    itemKey.saving = false;
    console.error('Error adding item:', e);
  });
}

// ==========================================================================
// Theme Management
// ==========================================================================

const THEME_STORAGE_KEY = 'fluid-ledger-theme';

function systemTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initTheme() {
  const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  if (savedTheme) {
    // Explicit user choice wins
    applyTheme(savedTheme);
  } else {
    // No explicit choice: follow the system preference without persisting it,
    // and keep following live OS changes until the user picks a theme.
    applyTheme(systemTheme());
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!localStorage.getItem(THEME_STORAGE_KEY)) {
        applyTheme(e.matches ? 'dark' : 'light');
      }
    });
  }
}

// Applies a theme to the UI without persisting it.
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);

  // Update theme icon
  const themeIcon = document.getElementById('theme-icon');
  if (themeIcon) {
    themeIcon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  }

  // Update theme color meta tag
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) {
    themeColor.setAttribute('content', theme === 'dark' ? '#191c19' : '#006e1c');
  }
}

// Persists an explicit user choice and applies it.
function setTheme(theme) {
  localStorage.setItem(THEME_STORAGE_KEY, theme);
  applyTheme(theme);
}

function toggleTheme() {
  const currentTheme = document.documentElement.getAttribute('data-theme');
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  setTheme(newTheme);
}

// ==========================================================================
// Initialization
// ==========================================================================

async function migrateFromLocalStorage() {
  try {
    const saved = localStorage.getItem('kishop_data');
    if (saved) {
      const data = JSON.parse(saved);
      if (data.items && data.items.length > 0) {
        console.log('Migrating data from localStorage...');
        await fetch(`${API_BASE}/items`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: data.items })
        });
        if (data.maxBudget !== undefined) {
          await fetch(`${API_BASE}/budget`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ maxBudget: data.maxBudget })
          });
        }
        localStorage.removeItem('kishop_data');
        console.log('Migration complete');
      }
    }
  } catch (e) {
    console.error('Error migrating data:', e);
  }
}

async function init() {
  // Initialize theme first
  initTheme();

  setupEventListeners();
  setupAuthEventListeners();

  // Resume a guest session from a previous visit (no account involved)
  try {
    if (localStorage.getItem(GUEST_SESSION_KEY) === 'true') {
      await enterGuestMode();
      console.log('The Fluid Ledger initialized (guest mode)');
      return;
    }
  } catch (e) {
    console.error('Error checking guest session:', e);
  }

  // Check whether the visitor already has a valid session
  let me = null;
  try {
    const response = await fetch(`${API_BASE}/auth/me`);
    if (response.ok) {
      me = (await response.json()).user;
    }
  } catch (e) {
    console.error('Error checking session:', e);
  }

  if (!me) {
    showLoginView();
    return;
  }

  showAppView(me);

  await migrateFromLocalStorage();
  await loadData();

  // Initialize budget input field
  const heroBudgetInput = document.getElementById('hero-budget-input');
  if (heroBudgetInput && appData.maxBudget) {
    heroBudgetInput.value = parseFloat(appData.maxBudget).toFixed(2);
  }

  // Initialize budget display
  updateBudgetHero();

  // Initial renders
  renderRecentItems();
  renderActiveItems();
  renderCompletedItems();

  console.log('The Fluid Ledger initialized');
}

// Start the app
document.addEventListener('DOMContentLoaded', init);

// Exported for unit tests only; has no effect in the browser.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseMultiLineItems,
    addListItems,
    // Guest mode (issue #42)
    isGuestMode,
    nextGuestId,
    loadGuestData,
    persistGuestData,
    enterGuestMode,
    exitGuestMode,
    logout,
    saveNewListItem,
    toggleListItemComplete,
    deleteListItem,
    clearListItems,
    GUEST_SESSION_KEY,
    GUEST_DATA_KEY,
    // Dense-rows layout (issue #33) — interaction logic kept pure/testable
    swipeAction,
    isListItemExpanded,
    setListItemExpanded,
    clearListItemExpandedState,
    setPendingUndo,
    takePendingUndo,
    clearPendingUndo,
    showUndoSnackbar,
    hideUndoSnackbar,
    createListItemElement,
    captureShoppingListFocus,
    restoreShoppingListFocus,
    ensureExpandedCardVisible,
    renderRecentItems,
    // Admin panel / reset-password modal (mobile usability fixes)
    isResetPasswordDialogOpen,
    openResetPasswordDialog,
    closeResetPasswordDialog,
    handleResetPasswordKeydown,
    // Rapid-entry quantity stepper (issue #34) — listener wiring for tests
    setupEventListeners,
    appData,
    LONG_PRESS_MS,
    UNDO_TIMEOUT_MS
  };
}
