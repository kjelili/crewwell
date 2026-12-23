import './style.css';

/* ══════════════════════════════════════════════════════
   CrewWell — User-owned data, role-based access
   ══════════════════════════════════════════════════════
   Architecture:
   - All data stored in localStorage, namespaced per user.
   - Each user authenticates locally (no server needed).
   - Workers see ONLY their own check-ins.
   - Project Managers see ALL check-ins for their project
     and can manage the dashboard, sites, and crews.
   - No data leaves the user's browser.
   ══════════════════════════════════════════════════════ */

/* ── Storage key prefixes ── */
// Analytics rules are shared with the agent skill so both give the same answers.
import {
  DEFAULT_CREWS,
  DEFAULT_SITES,
  computeAlerts,
  computeIncidentCorrelation,
  computeNudges,
  computeRecommendations,
  computeReferrals,
  computeStats,
  normalizeCheckin as normalizeCheckinCore,
  isHighRisk
} from '../skill/crewwell/scripts/lib/core.mjs';

const USERS_REGISTRY_KEY = 'crewwell.users.registry';
const SESSION_KEY = 'crewwell.session.active';

function userKey(userId, suffix) {
  return `crewwell.user.${userId}.${suffix}`;
}

/* ── Default data ── */


const SUPPORTED_LOCALES = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
];

/* ── Copy / i18n (abbreviated for key strings; full set below) ── */

const COPY = buildCopyTable();

/* ══════════════════════════════════════════════════════
   STATE
   ══════════════════════════════════════════════════════ */

const state = {
  currentUser: null,   // { id, displayName, role, pin }
  checkins: [],
  sites: [],
  crews: [],
  filters: { crew: 'all', site: 'all', window: 'all' },
  locale: 'en',
};

const app = document.querySelector('#app');

/* ── Boot ── */
boot();

function boot() {
  const session = loadSession();
  if (session) {
    const users = loadUsersRegistry();
    const user = users.find((u) => u.id === session.userId);
    if (user) {
      loginUser(user);
      return;
    }
  }
  renderAuthScreen();
}

/* ══════════════════════════════════════════════════════
   AUTH SCREEN
   ══════════════════════════════════════════════════════ */

function renderAuthScreen() {
  state.currentUser = null;
  clearSession();

  app.innerHTML = `
    <main class="page">
      <header class="hero">
        <p class="eyebrow">CrewWell · Site Operations Wellness</p>
        <h1 class="hero-title">Your data stays on your device. Always.</h1>
        <p class="hero-copy">
          CrewWell stores everything in your browser. No cloud, no tracking.
          Each user's check-ins and dashboards are private and isolated.
        </p>
      </header>

      <section class="panel" id="auth-panel">
        <div class="panel-title-wrap">
          <h2>Sign In or Register</h2>
          <p>Choose an existing account or create a new one. Your PIN secures your local data.</p>
        </div>

        <div id="existing-users-section"></div>

        <hr style="border-color:var(--border);margin:var(--space-5) 0;" />

        <h3 style="font-family:'Manrope',sans-serif;margin-bottom:var(--space-3);">Create New Account</h3>
        <form id="register-form" class="form-grid">
          <label class="field">
            <span>Display Name</span>
            <input id="reg-name" type="text" placeholder="e.g. Jane Foreman" required maxlength="60" autocomplete="off" />
          </label>
          <label class="field">
            <span>Role</span>
            <select id="reg-role" required>
              <option value="worker">Worker</option>
              <option value="manager">Project Manager</option>
            </select>
          </label>
          <label class="field">
            <span>PIN (4-8 digits)</span>
            <input id="reg-pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" placeholder="••••" required autocomplete="new-password" />
          </label>
          <label class="field">
            <span>Confirm PIN</span>
            <input id="reg-pin-confirm" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" placeholder="••••" required autocomplete="new-password" />
          </label>
          <div class="field-full actions-row">
            <button class="btn btn-primary" type="submit">Create Account</button>
          </div>
          <p id="reg-status" class="status-message field-full" aria-live="polite"></p>
        </form>
      </section>

      <section class="panel" style="text-align:center;">
        <p style="color:var(--text-muted);font-size:0.88rem;margin:0;">
          🔒 All data is stored locally in your browser's localStorage.<br/>
          Nothing is transmitted. Each user's data is isolated by account.
        </p>
      </section>
    </main>
  `;

  renderExistingUsers();
  wireUpRegister();
}

function renderExistingUsers() {
  const container = document.querySelector('#existing-users-section');
  const users = loadUsersRegistry();

  if (users.length === 0) {
    container.innerHTML = '<p style="color:var(--text-muted);">No accounts yet. Create one below.</p>';
    return;
  }

  container.innerHTML = `
    <h3 style="font-family:'Manrope',sans-serif;margin-bottom:var(--space-3);">Existing Accounts</h3>
    <div class="user-cards">
      ${users.map((u) => `
        <div class="user-card" data-user-id="${escapeAttr(u.id)}">
          <div class="user-card-info">
            <strong>${escapeHtml(u.displayName)}</strong>
            <span class="role-badge role-${u.role}">${u.role === 'manager' ? 'Project Manager' : 'Worker'}</span>
          </div>
          <form class="login-inline" data-user-id="${escapeAttr(u.id)}">
            <input type="password" inputmode="numeric" placeholder="PIN" minlength="4" maxlength="8" required autocomplete="current-password" class="pin-input" />
            <button class="btn btn-primary btn-sm" type="submit">Sign In</button>
          </form>
          <p class="login-error status-message error" style="display:none;"></p>
        </div>
      `).join('')}
    </div>
  `;

  container.querySelectorAll('.login-inline').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const userId = form.dataset.userId;
      const pin = form.querySelector('.pin-input').value;
      const user = users.find((u) => u.id === userId);
      const errorEl = form.closest('.user-card').querySelector('.login-error');

      if (!user || !verifyPin(pin, user.pinHash)) {
        errorEl.textContent = 'Incorrect PIN.';
        errorEl.style.display = 'block';
        return;
      }

      loginUser(user);
    });
  });
}

function wireUpRegister() {
  const form = document.querySelector('#register-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const statusEl = document.querySelector('#reg-status');
    const name = document.querySelector('#reg-name').value.trim();
    const role = document.querySelector('#reg-role').value;
    const pin = document.querySelector('#reg-pin').value;
    const pinConfirm = document.querySelector('#reg-pin-confirm').value;

    if (!name) { setEl(statusEl, 'Enter a display name.', 'error'); return; }
    if (!/^[0-9]{4,8}$/.test(pin)) { setEl(statusEl, 'PIN must be 4-8 digits.', 'error'); return; }
    if (pin !== pinConfirm) { setEl(statusEl, 'PINs do not match.', 'error'); return; }

    const users = loadUsersRegistry();
    if (users.some((u) => u.displayName.toLowerCase() === name.toLowerCase())) {
      setEl(statusEl, 'An account with that name already exists.', 'error');
      return;
    }

    const newUser = {
      id: crypto.randomUUID(),
      displayName: name,
      role,
      pinHash: hashPin(pin),
      createdAt: new Date().toISOString(),
    };

    users.push(newUser);
    saveUsersRegistry(users);

    // Initialize user-owned data
    saveUserData(newUser.id, 'checkins', []);
    saveUserData(newUser.id, 'sites', [...DEFAULT_SITES]);
    saveUserData(newUser.id, 'crews', [...DEFAULT_CREWS]);
    saveUserData(newUser.id, 'locale', 'en');

    loginUser(newUser);
  });
}

/* ── Login ── */

function loginUser(user) {
  state.currentUser = user;
  state.locale = loadUserData(user.id, 'locale') || 'en';
  state.sites = loadUserData(user.id, 'sites') || [...DEFAULT_SITES];
  state.crews = loadUserData(user.id, 'crews') || [...DEFAULT_CREWS];
  state.filters = { crew: 'all', site: 'all', window: 'all' };

  // Load check-ins scoped to this user's role:
  if (user.role === 'manager') {
    // Manager sees ALL check-ins across all users
    state.checkins = loadAllCheckins();
  } else {
    // Worker sees ONLY their own check-ins
    state.checkins = loadUserData(user.id, 'checkins') || [];
  }

  saveSession({ userId: user.id });
  renderApp();
}

function logoutUser() {
  state.currentUser = null;
  clearSession();
  renderAuthScreen();
}

/* ══════════════════════════════════════════════════════
   MAIN APP RENDER
   ══════════════════════════════════════════════════════ */

function renderApp() {
  const user = state.currentUser;
  if (!user) { renderAuthScreen(); return; }

  // Reload check-ins on every render to pick up fresh data
  if (user.role === 'manager') {
    state.checkins = loadAllCheckins();
  } else {
    state.checkins = loadUserData(user.id, 'checkins') || [];
  }

  app.innerHTML = renderLayout();
  wireUpLocale();
  wireUpUserBar();
  wireUpForm();
  wireUpFilters();
  if (user.role === 'manager') {
    wireUpSiteManagement();
  }
  refreshDashboard();
}

function renderLayout() {
  const user = state.currentUser;
  const isManager = user.role === 'manager';
  const localeOptions = SUPPORTED_LOCALES.map(
    (item) => `<option value="${item.id}" ${state.locale === item.id ? 'selected' : ''}>${item.label}</option>`,
  ).join('');

  const crewOptions = state.crews.slice().sort()
    .map((crew) => `<option value="${crew}">${crew}</option>`).join('');
  const siteOptions = state.sites.slice().sort()
    .map((site) => `<option value="${site}">${site}</option>`).join('');

  return `
    <main class="page">
      <!-- USER BAR -->
      <div class="user-bar">
        <div class="user-bar-left">
          <span class="user-bar-name">${escapeHtml(user.displayName)}</span>
          <span class="role-badge role-${user.role}">${isManager ? 'Project Manager' : 'Worker'}</span>
        </div>
        <div class="user-bar-right">
          <label class="locale-control-inline">
            <select id="locale-select" aria-label="Language">${localeOptions}</select>
          </label>
          <button id="logout-btn" class="btn btn-secondary btn-sm">Sign Out</button>
        </div>
      </div>

      <!-- HERO -->
      <header class="hero">
        <div class="hero-top">
          <p class="eyebrow">${t('appEyebrow')}</p>
          <span class="privacy-badge">🔒 Data stays on your device</span>
        </div>
        <h1 class="hero-title">${t('appTitle')}</h1>
        <p class="hero-copy">${t('appCopy')}</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="#checkin">${t('startCheckIn')}</a>
          ${isManager ? `<a class="btn btn-secondary" href="#dashboard">${t('viewDashboard')}</a>` : ''}
          ${isManager ? `<a class="btn btn-secondary" href="#site-management">${t('manageSites')}</a>` : ''}
          ${!isManager ? `<a class="btn btn-secondary" href="#my-history">My Check-In History</a>` : ''}
        </div>
      </header>

      <!-- CHECK-IN FORM -->
      <section id="checkin" class="panel">
        <div class="panel-title-wrap">
          <h2>${t('workerCheckIn')}</h2>
          <p>${t('checkInSubtitle')}</p>
        </div>
        <form id="checkin-form" class="form-grid">
          ${!isManager ? `
          <label class="field switch-field">
            <span>${t('submissionType')}</span>
            <span class="switch-wrap">
              <input id="anonymous-toggle" type="checkbox" />
              <span>${t('anonymous')}</span>
            </span>
          </label>
          <label class="field">
            <span>${t('workerName')}</span>
            <input id="worker-name" name="workerName" type="text" placeholder="${t('workerNamePlaceholder')}" value="${escapeAttr(user.displayName)}" />
          </label>` : `
          <input type="hidden" id="anonymous-toggle-hidden" value="off" />
          <label class="field">
            <span>${t('workerName')}</span>
            <input id="worker-name" name="workerName" type="text" placeholder="${t('workerNamePlaceholder')}" value="${escapeAttr(user.displayName)}" />
          </label>
          <div class="field"></div>
          `}
          <label class="field">
            <span>${t('crew')}</span>
            <select id="crew" name="crew" required>
              <option value="">${t('selectCrew')}</option>
              ${crewOptions}
            </select>
          </label>
          <label class="field">
            <span>${t('site')}</span>
            <select id="site" name="site" required>
              <option value="">${t('selectSite')}</option>
              ${siteOptions}
            </select>
          </label>
          <label class="field">
            <span>${t('stressLabel')}</span>
            <input id="stress" name="stress" type="range" min="1" max="5" value="2" />
          </label>
          <label class="field">
            <span>${t('fatigueLabel')}</span>
            <input id="fatigue" name="fatigue" type="range" min="1" max="5" value="2" />
          </label>
          <fieldset class="field">
            <legend>${t('safetyReadyQuestion')}</legend>
            <div class="radio-group">
              <label><input type="radio" name="safetyReady" value="yes" checked /> ${t('yes')}</label>
              <label><input type="radio" name="safetyReady" value="no" /> ${t('no')}</label>
            </div>
          </fieldset>
          <fieldset class="field">
            <legend>${t('incidentQuestion')}</legend>
            <div class="radio-group">
              <label><input type="radio" name="incidentRecent" value="no" checked /> ${t('no')}</label>
              <label><input type="radio" name="incidentRecent" value="yes" /> ${t('yes')}</label>
            </div>
          </fieldset>
          <label class="field field-full">
            <span>${t('notes')}</span>
            <textarea id="notes" name="notes" rows="3" maxlength="280" placeholder="${t('notesPlaceholder')}"></textarea>
          </label>
          <div class="field-full actions-row">
            <button class="btn btn-primary" type="submit">${t('submitCheckIn')}</button>
            ${isManager ? `<button id="reset-data" class="btn btn-danger" type="button">${t('resetData')}</button>` : ''}
          </div>
          <p id="status-message" class="status-message" aria-live="polite"></p>
        </form>
      </section>

      ${!isManager ? renderWorkerHistory() : ''}

      <!-- DASHBOARD (Manager only) -->
      ${isManager ? `
      <section id="dashboard" class="panel">
        <div class="panel-title-wrap">
          <h2>${t('dashboardTitle')}</h2>
          <p>${t('dashboardSubtitle')}</p>
        </div>
        <div class="filters">
          <label>${t('crew')} <select id="filter-crew"></select></label>
          <label>${t('site')} <select id="filter-site"></select></label>
          <label>${t('timeWindow')}
            <select id="filter-window">
              <option value="all">${t('allTime')}</option>
              <option value="7">${t('last7')}</option>
              <option value="14">${t('last14')}</option>
              <option value="30">${t('last30')}</option>
            </select>
          </label>
        </div>
        <div id="stats" class="stats-grid"></div>
        <div class="dashboard-grid">
          <article class="card"><h3>${t('trendAlerts')}</h3><ul id="alerts-list" class="list"></ul></article>
          <article class="card"><h3>${t('managerRecommendations')}</h3><ul id="reco-list" class="list"></ul></article>
          <article class="card"><h3>${t('supervisorNudges')}</h3><ul id="nudge-list" class="list"></ul></article>
          <article class="card"><h3>${t('incidentCorrelation')}</h3><p id="incident-correlation" class="insight-text"></p></article>
          <article class="card card-full"><h3>${t('wellnessReferrals')}</h3><ul id="referral-list" class="list"></ul></article>
        </div>
        <article class="card">
          <h3>${t('recentCheckIns')}</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>${t('time')}</th><th>${t('crew')}</th><th>${t('site')}</th>
                  <th>${t('identity')}</th><th>${t('stress')}</th><th>${t('fatigue')}</th>
                  <th>${t('safety')}</th><th>${t('incident')}</th>
                </tr>
              </thead>
              <tbody id="checkins-table"></tbody>
            </table>
          </div>
        </article>
      </section>` : ''}

      <!-- SITE & CREW MANAGEMENT (Manager only) -->
      ${isManager ? `
      <section id="site-management" class="panel">
        <div class="panel-title-wrap">
          <h2>${t('siteManagement')}</h2>
          <p>${t('siteManagementSubtitle')}</p>
        </div>
        <div class="mgmt-grid">
          <article class="card mgmt-card">
            <h3>${t('currentSites')}</h3>
            <div class="mgmt-add-row">
              <input id="new-site-name" type="text" placeholder="${t('siteNamePlaceholder')}" maxlength="60" />
              <button id="add-site-btn" class="btn btn-primary btn-sm" type="button">${t('addSite')}</button>
            </div>
            <p id="site-mgmt-status" class="status-message" aria-live="polite"></p>
            <ul id="sites-list" class="mgmt-list"></ul>
          </article>
          <article class="card mgmt-card">
            <h3>${t('currentCrews')}</h3>
            <div class="mgmt-add-row">
              <input id="new-crew-name" type="text" placeholder="${t('crewNamePlaceholder')}" maxlength="60" />
              <button id="add-crew-btn" class="btn btn-primary btn-sm" type="button">${t('addCrew')}</button>
            </div>
            <p id="crew-mgmt-status" class="status-message" aria-live="polite"></p>
            <ul id="crews-list" class="mgmt-list"></ul>
          </article>
        </div>
        <div class="actions-row" style="margin-top:var(--space-4)">
          <button id="restore-defaults-btn" class="btn btn-secondary" type="button">${t('restoreDefaults')}</button>
        </div>
      </section>` : ''}

      <!-- ROADMAP -->
      <section class="panel roadmap">
        <h2>${t('enhancedTitle')}</h2>
        <div class="chips">
          <span class="chip">User-owned local data</span>
          <span class="chip">Role-based access</span>
          <span class="chip">Multilingual check-ins</span>
          <span class="chip">${t('supervisorNudges')}</span>
          <span class="chip">${t('incidentCorrelation')}</span>
          <span class="chip">${t('wellnessReferrals')}</span>
          ${isManager ? `<span class="chip">${t('siteManagement')}</span>` : ''}
        </div>
      </section>

      <footer class="panel" style="text-align:center;">
        <p style="color:var(--text-muted);font-size:0.85rem;margin:0;">
          🔒 All data stored locally. Nothing leaves your browser. Your check-ins belong to you.
        </p>
      </footer>
    </main>
  `;
}

/* ── Worker history panel ── */

function renderWorkerHistory() {
  const checkins = state.checkins;
  const rows = checkins.slice(0, 20).map((item) => `
    <tr>
      <td>${new Date(item.timestamp).toLocaleString()}</td>
      <td>${escapeHtml(item.crew)}</td>
      <td>${escapeHtml(item.site)}</td>
      <td>${item.stress}</td>
      <td>${item.fatigue}</td>
      <td>${item.safetyReady === 'yes' ? t('ready') : t('notReady')}</td>
      <td>${item.incidentRecent === 'yes' ? t('recorded') : t('none')}</td>
    </tr>
  `).join('');

  return `
    <section id="my-history" class="panel">
      <div class="panel-title-wrap">
        <h2>My Check-In History</h2>
        <p>Only you can see your check-ins. They are stored locally and never shared with other workers.</p>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t('time')}</th><th>${t('crew')}</th><th>${t('site')}</th>
              <th>${t('stress')}</th><th>${t('fatigue')}</th>
              <th>${t('safety')}</th><th>${t('incident')}</th>
            </tr>
          </thead>
          <tbody>${rows || `<tr><td colspan="7">${t('emptyTable')}</td></tr>`}</tbody>
        </table>
      </div>
    </section>
  `;
}

/* ══════════════════════════════════════════════════════
   WIRE-UP FUNCTIONS
   ══════════════════════════════════════════════════════ */

function wireUpUserBar() {
  document.querySelector('#logout-btn').addEventListener('click', logoutUser);
}

function wireUpLocale() {
  const localeSelect = document.querySelector('#locale-select');
  localeSelect.addEventListener('change', (e) => {
    const value = String(e.target.value || 'en');
    state.locale = COPY[value] ? value : 'en';
    saveUserData(state.currentUser.id, 'locale', state.locale);
    renderApp();
  });
}

function wireUpForm() {
  const form = document.querySelector('#checkin-form');
  const anonymousToggle = document.querySelector('#anonymous-toggle');
  const workerNameInput = document.querySelector('#worker-name');
  const resetButton = document.querySelector('#reset-data');
  const user = state.currentUser;
  const isManager = user.role === 'manager';

  if (anonymousToggle) {
    anonymousToggle.addEventListener('change', () => {
      workerNameInput.disabled = anonymousToggle.checked;
      workerNameInput.required = !anonymousToggle.checked;
      if (anonymousToggle.checked) workerNameInput.value = '';
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();

    const formData = new FormData(form);
    const anonymous = anonymousToggle ? anonymousToggle.checked : false;
    const checkin = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ownerId: user.id,                      // ← data ownership tag
      ownerName: user.displayName,
      workerName: anonymous ? 'Anonymous' : String(formData.get('workerName') || '').trim(),
      anonymous,
      crew: String(formData.get('crew') || ''),
      site: String(formData.get('site') || ''),
      stress: Number(formData.get('stress') || 1),
      fatigue: Number(formData.get('fatigue') || 1),
      safetyReady: String(formData.get('safetyReady') || 'yes'),
      incidentRecent: String(formData.get('incidentRecent') || 'no'),
      notes: String(formData.get('notes') || '').trim(),
    };

    if (!checkin.crew || !checkin.site || (!anonymous && !checkin.workerName)) {
      setStatus(t('statusRequiredFields'), 'error');
      return;
    }

    // Save check-in to the SUBMITTING user's own storage
    const userCheckins = loadUserData(user.id, 'checkins') || [];
    userCheckins.unshift(checkin);
    saveUserData(user.id, 'checkins', userCheckins);

    // Update in-memory state
    state.checkins = isManager ? loadAllCheckins() : userCheckins;

    form.reset();
    if (anonymousToggle) { anonymousToggle.checked = false; }
    workerNameInput.disabled = false;
    workerNameInput.value = user.displayName;
    document.querySelector('#stress').value = '2';
    document.querySelector('#fatigue').value = '2';
    setStatus(t('statusSaved'), 'success');
    refreshDashboard();
  });

  if (resetButton) {
    resetButton.addEventListener('click', () => {
      if (!confirm('This will clear ALL check-in data for your account. Continue?')) return;
      saveUserData(user.id, 'checkins', []);
      state.checkins = user.role === 'manager' ? loadAllCheckins() : [];
      setStatus(t('statusReset'), 'success');
      refreshDashboard();
    });
  }
}

function wireUpFilters() {
  const filterCrew = document.querySelector('#filter-crew');
  const filterSite = document.querySelector('#filter-site');
  const filterWindow = document.querySelector('#filter-window');
  if (!filterCrew) return; // worker view has no filters

  filterCrew.addEventListener('change', (e) => { state.filters.crew = e.target.value; refreshDashboard(); });
  filterSite.addEventListener('change', (e) => { state.filters.site = e.target.value; refreshDashboard(); });
  filterWindow.addEventListener('change', (e) => { state.filters.window = e.target.value; refreshDashboard(); });
}

function wireUpSiteManagement() {
  const addSiteBtn = document.querySelector('#add-site-btn');
  const addCrewBtn = document.querySelector('#add-crew-btn');
  const newSiteInput = document.querySelector('#new-site-name');
  const newCrewInput = document.querySelector('#new-crew-name');
  const restoreBtn = document.querySelector('#restore-defaults-btn');
  if (!addSiteBtn) return;

  renderMgmtLists();

  addSiteBtn.addEventListener('click', () => {
    const name = newSiteInput.value.trim();
    if (!name) { setMgmtStatus('site', t('emptyName'), 'error'); return; }
    if (state.sites.some((s) => s.toLowerCase() === name.toLowerCase())) {
      setMgmtStatus('site', t('duplicateEntry'), 'error'); return;
    }
    state.sites.push(name);
    saveUserData(state.currentUser.id, 'sites', state.sites);
    newSiteInput.value = '';
    setMgmtStatus('site', t('siteAdded'), 'success');
    renderApp();
  });

  newSiteInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addSiteBtn.click(); }
  });

  addCrewBtn.addEventListener('click', () => {
    const name = newCrewInput.value.trim();
    if (!name) { setMgmtStatus('crew', t('emptyName'), 'error'); return; }
    if (state.crews.some((c) => c.toLowerCase() === name.toLowerCase())) {
      setMgmtStatus('crew', t('duplicateEntry'), 'error'); return;
    }
    state.crews.push(name);
    saveUserData(state.currentUser.id, 'crews', state.crews);
    newCrewInput.value = '';
    setMgmtStatus('crew', t('crewAdded'), 'success');
    renderApp();
  });

  newCrewInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addCrewBtn.click(); }
  });

  restoreBtn.addEventListener('click', () => {
    state.sites = [...DEFAULT_SITES];
    state.crews = [...DEFAULT_CREWS];
    saveUserData(state.currentUser.id, 'sites', state.sites);
    saveUserData(state.currentUser.id, 'crews', state.crews);
    renderApp();
  });
}

function renderMgmtLists() {
  const sitesList = document.querySelector('#sites-list');
  const crewsList = document.querySelector('#crews-list');
  if (!sitesList) return;

  sitesList.innerHTML = state.sites.slice().sort().map(
    (site) => `<li class="mgmt-item"><span>${escapeHtml(site)}</span><button class="btn-remove" data-type="site" data-name="${escapeAttr(site)}" title="${t('remove')}">&times;</button></li>`,
  ).join('');

  crewsList.innerHTML = state.crews.slice().sort().map(
    (crew) => `<li class="mgmt-item"><span>${escapeHtml(crew)}</span><button class="btn-remove" data-type="crew" data-name="${escapeAttr(crew)}" title="${t('remove')}">&times;</button></li>`,
  ).join('');

  sitesList.querySelectorAll('.btn-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm(t('confirmRemoveSite'))) return;
      state.sites = state.sites.filter((s) => s !== btn.dataset.name);
      saveUserData(state.currentUser.id, 'sites', state.sites);
      renderApp();
    });
  });

  crewsList.querySelectorAll('.btn-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm(t('confirmRemoveCrew'))) return;
      state.crews = state.crews.filter((c) => c !== btn.dataset.name);
      saveUserData(state.currentUser.id, 'crews', state.crews);
      renderApp();
    });
  });
}

/* ══════════════════════════════════════════════════════
   DASHBOARD (manager-only rendering)
   ══════════════════════════════════════════════════════ */

function refreshDashboard() {
  if (state.currentUser.role !== 'manager') return;

  const filtered = getFilteredCheckins();
  populateFilterOptions();
  renderStats(filtered);
  renderAlerts(filtered);
  renderRecommendations(filtered);
  renderSupervisorNudges(filtered);
  renderIncidentCorrelation(filtered);
  renderReferrals(filtered);
  renderTable(filtered);
}

function populateFilterOptions() {
  const crewSelect = document.querySelector('#filter-crew');
  const siteSelect = document.querySelector('#filter-site');
  if (!crewSelect) return;

  const crews = [...new Set([...state.crews, ...state.checkins.map((i) => i.crew)])].filter(Boolean).sort();
  const sites = [...new Set([...state.sites, ...state.checkins.map((i) => i.site)])].filter(Boolean).sort();

  crewSelect.innerHTML = `<option value="all">${t('allCrews')}</option>${crews.map((c) => `<option value="${c}">${c}</option>`).join('')}`;
  siteSelect.innerHTML = `<option value="all">${t('allSites')}</option>${sites.map((s) => `<option value="${s}">${s}</option>`).join('')}`;
  crewSelect.value = state.filters.crew;
  siteSelect.value = state.filters.site;
  document.querySelector('#filter-window').value = state.filters.window;
}

function getFilteredCheckins() {
  const now = Date.now();
  const days = Number(state.filters.window);
  const minTime = Number.isFinite(days) && days > 0 ? now - days * 86400000 : null;

  return state.checkins.filter((item) => {
    const matchesCrew = state.filters.crew === 'all' || item.crew === state.filters.crew;
    const matchesSite = state.filters.site === 'all' || item.site === state.filters.site;
    const matchesWindow = minTime === null || new Date(item.timestamp).getTime() >= minTime;
    return matchesCrew && matchesSite && matchesWindow;
  });
}

function renderStats(checkins) {
  const el = document.querySelector('#stats');
  if (!el) return;
  const s = computeStats(checkins);
  const stats = [
    { label: t('totalCheckIns'), value: s.total },
    { label: t('avgStress'), value: s.avgStress.toFixed(1) },
    { label: t('avgFatigue'), value: s.avgFatigue.toFixed(1) },
    { label: t('safetyReadyRate'), value: `${s.readiness}%` },
    { label: t('highRiskEntries'), value: s.highRisk },
    { label: t('incidentFlags'), value: s.incidents },
  ];
  el.innerHTML = stats.map((x) => `<article class="stat-card"><p>${x.label}</p><strong>${x.value}</strong></article>`).join('');
}

function renderAlerts(checkins) {
  const list = document.querySelector('#alerts-list');
  if (!list) return;
  list.innerHTML = computeAlerts(checkins).map((m) => `<li>${msg(m)}</li>`).join('');
}

function renderRecommendations(checkins) {
  const list = document.querySelector('#reco-list');
  if (!list) return;
  list.innerHTML = computeRecommendations(checkins).map((m) => `<li>${msg(m)}</li>`).join('');
}

function renderSupervisorNudges(checkins) {
  const list = document.querySelector('#nudge-list');
  if (!list) return;
  list.innerHTML = computeNudges(checkins).map((m) => `<li>${msg(m)}</li>`).join('');
}

function renderIncidentCorrelation(checkins) {
  const el = document.querySelector('#incident-correlation');
  if (!el) return;
  el.textContent = msg(computeIncidentCorrelation(checkins));
}

function renderReferrals(checkins) {
  const list = document.querySelector('#referral-list');
  if (!list) return;
  list.innerHTML = computeReferrals(checkins).map((m) => `<li>${msg(m)}</li>`).join('');
}

function renderTable(checkins) {
  const tbody = document.querySelector('#checkins-table');
  if (!tbody) return;
  const rows = checkins.slice(0, 12).map((item) => `
    <tr>
      <td>${new Date(item.timestamp).toLocaleString()}</td>
      <td>${escapeHtml(item.crew)}</td>
      <td>${escapeHtml(item.site)}</td>
      <td>${escapeHtml(item.workerName)}</td>
      <td>${item.stress}</td>
      <td>${item.fatigue}</td>
      <td>${item.safetyReady === 'yes' ? t('ready') : t('notReady')}</td>
      <td>${item.incidentRecent === 'yes' ? t('recorded') : t('none')}</td>
    </tr>
  `).join('');
  tbody.innerHTML = rows || `<tr><td colspan="8">${t('emptyTable')}</td></tr>`;
}

/* ══════════════════════════════════════════════════════
   DATA PERSISTENCE — ALL LOCAL, USER-NAMESPACED
   ══════════════════════════════════════════════════════ */

function saveUserData(userId, key, value) {
  try { localStorage.setItem(userKey(userId, key), JSON.stringify(value)); } catch { /* quota */ }
}

function loadUserData(userId, key) {
  try {
    const raw = localStorage.getItem(userKey(userId, key));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function loadAllCheckins() {
  // Manager aggregation: scan all registered users' check-ins
  const users = loadUsersRegistry();
  const all = [];
  for (const u of users) {
    const checkins = loadUserData(u.id, 'checkins');
    if (Array.isArray(checkins)) {
      all.push(...checkins.map((c) => normalizeCheckin(c)));
    }
  }
  // Sort newest first
  all.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  return all;
}

/* ── Users registry (shared, not user-namespaced) ── */

function loadUsersRegistry() {
  try {
    const raw = localStorage.getItem(USERS_REGISTRY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveUsersRegistry(users) {
  localStorage.setItem(USERS_REGISTRY_KEY, JSON.stringify(users));
}

/* ── Session ── */

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

/* ── PIN hashing (simple local-only hash, not crypto-grade) ── */

function hashPin(pin) {
  // Simple deterministic hash for local PIN verification.
  // This is NOT meant for server-side security — all data is local.
  let hash = 0;
  const salted = 'crewwell:' + pin + ':local';
  for (let i = 0; i < salted.length; i++) {
    const char = salted.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return String(hash);
}

function verifyPin(pin, storedHash) {
  return hashPin(pin) === storedHash;
}

/* ── Normalize ── */

function normalizeCheckin(item) {
  return normalizeCheckinCore(item, () => crypto.randomUUID());
}

/* ══════════════════════════════════════════════════════
   UTILITIES
   ══════════════════════════════════════════════════════ */

function setStatus(message, type) {
  const el = document.querySelector('#status-message');
  if (el) { el.textContent = message; el.className = `status-message ${type}`; }
}

function setMgmtStatus(type, message, cls) {
  const el = document.querySelector(`#${type}-mgmt-status`);
  if (el) { el.textContent = message; el.className = `status-message ${cls}`; }
}

function setEl(el, message, cls) {
  if (el) { el.textContent = message; el.className = `status-message ${cls}`; }
}




function t(key) {
  return (COPY[state.locale] || COPY.en)[key] || COPY.en[key] || key;
}

function msg(message) {
  return message.vars ? formatCopy(message.key, message.vars) : t(message.key);
}

function formatCopy(key, vars) {
  return t(key).replace(/\{([a-zA-Z]+)\}/g, (m, token) => (token in vars ? vars[token] : m));
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ══════════════════════════════════════════════════════
   i18n COPY TABLE
   ══════════════════════════════════════════════════════ */

function buildCopyTable() {
  return {
    en: {
      appEyebrow: 'CrewWell · Site Operations Wellness',
      appTitle: 'Daily workforce pulse and safety readiness, built for real crews.',
      appCopy: 'Capture short check-ins, detect fatigue and stress trends, and give supervisors practical recommendations before small issues become incidents.',
      startCheckIn: 'Start Check-In',
      viewDashboard: 'View Dashboard',
      manageSites: 'Manage Sites & Crews',
      workerCheckIn: 'Worker Check-In',
      checkInSubtitle: 'Mobile-first, 60-second form. Submit anonymously or by name.',
      submissionType: 'Submission Type',
      anonymous: 'Anonymous',
      workerName: 'Worker Name',
      workerNamePlaceholder: 'e.g. A. Johnson',
      crew: 'Crew', selectCrew: 'Select crew',
      site: 'Site', selectSite: 'Select site',
      stressLabel: 'Stress Level (1 low · 5 high)',
      fatigueLabel: 'Fatigue Level (1 low · 5 high)',
      safetyReadyQuestion: 'Safety Ready Today?',
      incidentQuestion: 'Near-miss or incident in last 24h?',
      yes: 'Yes', no: 'No',
      notes: 'Notes (optional)',
      notesPlaceholder: 'Any blockers, support needed, or concerns?',
      submitCheckIn: 'Submit Check-In',
      resetData: 'Reset My Data',
      dashboardTitle: 'Crew Dashboard',
      dashboardSubtitle: 'Track trends by crew and site to act quickly and confidently.',
      timeWindow: 'Time Window',
      allTime: 'All time', last7: 'Last 7 days', last14: 'Last 14 days', last30: 'Last 30 days',
      trendAlerts: 'Trend Alerts',
      managerRecommendations: 'Manager Recommendations',
      supervisorNudges: 'Supervisor Nudges',
      incidentCorrelation: 'Incident Correlation',
      wellnessReferrals: 'Wellness Referrals',
      recentCheckIns: 'Recent Check-Ins',
      time: 'Time', identity: 'Identity', stress: 'Stress', fatigue: 'Fatigue',
      safety: 'Safety', incident: 'Incident',
      ready: 'Ready', notReady: 'Not Ready', recorded: 'Recorded', none: 'None',
      allCrews: 'All crews', allSites: 'All sites',
      totalCheckIns: 'Total Check-Ins', avgStress: 'Avg Stress', avgFatigue: 'Avg Fatigue',
      safetyReadyRate: 'Safety Ready', highRiskEntries: 'High-Risk Entries', incidentFlags: 'Incident Flags',
      statusRequiredFields: 'Please complete all required fields.',
      statusSaved: 'Check-in captured successfully.',
      statusReset: 'All check-in data has been cleared.',
      emptyCheckins: 'No check-ins available yet.',
      emptyTable: 'No data yet. Submit the first check-in above.',
      noCriticalAlerts: 'No critical trend alerts right now. Continue daily monitoring.',
      alertStressRise: 'Stress trend is rising sharply in the latest cycle.',
      alertFatigueRise: 'Fatigue trend is rising and may impact shift performance.',
      alertSafetyNo: 'At least one recent check-in flagged not safety-ready.',
      recoStress: 'Run a short supervisor huddle and rebalance high-pressure tasks.',
      recoFatigue: 'Stagger breaks and assign lower-risk activities for fatigued crews.',
      recoSafety: 'Conduct immediate readiness follow-up with flagged workers.',
      recoParticipation: 'Increase check-in participation to improve trend reliability.',
      recoMaintain: 'Maintain current plan and keep daily pulse check-ins active.',
      nudgeRapid: 'Trigger a 10-minute supervisor walkthrough this shift.',
      nudgeIncident: 'Schedule an end-of-shift safety debrief.',
      nudgeTrust: 'High anonymous usage detected. Reinforce psychological safety.',
      nudgeCoverage: 'Participation is low. Remind crew leads before shift start.',
      nudgeSteady: 'Nudges are stable. Keep monitoring.',
      incidentNoSignals: 'No incident-linked check-ins yet.',
      incidentTooFew: 'Too few check-ins to compare incident and non-incident groups yet.',
      incidentHigherRisk: 'High-risk rate is {diff}% higher when incidents are reported ({withRate}% vs {withoutRate}%).',
      incidentLowerRisk: 'High-risk rate is {diff}% lower when incidents are reported ({withRate}% vs {withoutRate}%).',
      incidentNeutral: 'Incident and non-incident check-ins show similar high-risk rates ({withRate}% vs {withoutRate}%).',
      referralEap: 'Employee Assistance referral: prioritize stress support.',
      referralFatigue: 'Fatigue support referral: activate rest-and-rotation guidance.',
      referralSafety: 'Safety coaching referral: follow up with not-ready or incident-exposed workers.',
      referralPreventive: 'Preventive wellness: continue monthly resilience talks.',
      enhancedTitle: 'Enhanced Capabilities Enabled',
      noReferrals: 'No immediate referrals required.',
      siteManagement: 'Site & Crew Management',
      siteManagementSubtitle: 'Project managers can add or remove sites and crews.',
      addSite: 'Add Site', addCrew: 'Add Crew',
      siteNamePlaceholder: 'New site name', crewNamePlaceholder: 'New crew name',
      currentSites: 'Current Sites', currentCrews: 'Current Crews',
      remove: 'Remove',
      siteAdded: 'Site added.', siteRemoved: 'Site removed.',
      crewAdded: 'Crew added.', crewRemoved: 'Crew removed.',
      duplicateEntry: 'This entry already exists.', emptyName: 'Please enter a name.',
      confirmRemoveSite: 'Remove this site?', confirmRemoveCrew: 'Remove this crew?',
      restoreDefaults: 'Restore Defaults', defaultsRestored: 'Defaults restored.',
    },
    es: {
      appEyebrow: 'CrewWell · Bienestar en Operaciones',
      appTitle: 'Pulso diario del equipo y preparación de seguridad para cuadrillas reales.',
      appCopy: 'Capture registros breves, detecte tendencias de fatiga y estrés, y entregue recomendaciones prácticas.',
      startCheckIn: 'Iniciar Registro', viewDashboard: 'Ver Panel', manageSites: 'Gestionar Sitios',
      workerCheckIn: 'Registro del Trabajador',
      checkInSubtitle: 'Formulario móvil de 60 segundos.',
      submissionType: 'Tipo de Envío', anonymous: 'Anónimo',
      workerName: 'Nombre', workerNamePlaceholder: 'ej. A. Johnson',
      crew: 'Cuadrilla', selectCrew: 'Seleccione', site: 'Sitio', selectSite: 'Seleccione',
      stressLabel: 'Estrés (1-5)', fatigueLabel: 'Fatiga (1-5)',
      safetyReadyQuestion: '¿Listo para seguridad?', incidentQuestion: '¿Incidente en 24h?',
      yes: 'Sí', no: 'No', notes: 'Notas', notesPlaceholder: 'Comentarios...',
      submitCheckIn: 'Enviar', resetData: 'Reiniciar',
      dashboardTitle: 'Panel', dashboardSubtitle: 'Tendencias por cuadrilla y sitio.',
      timeWindow: 'Período', allTime: 'Todo', last7: '7 días', last14: '14 días', last30: '30 días',
      trendAlerts: 'Alertas', managerRecommendations: 'Recomendaciones',
      supervisorNudges: 'Impulsos', incidentCorrelation: 'Correlación',
      wellnessReferrals: 'Derivaciones', recentCheckIns: 'Registros Recientes',
      time: 'Hora', identity: 'Identidad', stress: 'Estrés', fatigue: 'Fatiga',
      safety: 'Seguridad', incident: 'Incidente',
      ready: 'Listo', notReady: 'No Listo', recorded: 'Registrado', none: 'Ninguno',
      allCrews: 'Todas', allSites: 'Todos',
      totalCheckIns: 'Total', avgStress: 'Estrés Prom.', avgFatigue: 'Fatiga Prom.',
      safetyReadyRate: 'Listos', highRiskEntries: 'Alto Riesgo', incidentFlags: 'Incidentes',
      statusRequiredFields: 'Complete los campos.', statusSaved: 'Guardado.',
      statusReset: 'Datos eliminados.', emptyCheckins: 'Sin registros.',
      emptyTable: 'Sin datos.', noCriticalAlerts: 'Sin alertas críticas.',
      alertStressRise: 'Estrés subiendo.', alertFatigueRise: 'Fatiga subiendo.',
      alertSafetyNo: 'Registro no listo.', recoStress: 'Reunión y rebalance.',
      recoFatigue: 'Pausas escalonadas.', recoSafety: 'Seguimiento inmediato.',
      recoParticipation: 'Aumentar participación.', recoMaintain: 'Mantener plan.',
      nudgeRapid: 'Ronda de 10 min.', nudgeIncident: 'Debrief de turno.',
      nudgeTrust: 'Uso anónimo alto.', nudgeCoverage: 'Participación baja.',
      nudgeSteady: 'Estable.', incidentNoSignals: 'Sin señales.', incidentTooFew: 'Muy pocos registros para comparar.',
      incidentHigherRisk: 'Alto riesgo {diff}% mayor ({withRate}% vs {withoutRate}%).',
      incidentLowerRisk: 'Alto riesgo {diff}% menor ({withRate}% vs {withoutRate}%).',
      incidentNeutral: 'Tasas similares ({withRate}% vs {withoutRate}%).',
      referralEap: 'Derivación apoyo emocional.', referralFatigue: 'Derivación fatiga.',
      referralSafety: 'Derivación seguridad.', referralPreventive: 'Derivación preventiva.',
      enhancedTitle: 'Capacidades Mejoradas', noReferrals: 'Sin derivaciones.',
      siteManagement: 'Gestión Sitios', siteManagementSubtitle: 'Agregar o eliminar sitios.',
      addSite: 'Agregar Sitio', addCrew: 'Agregar Cuadrilla',
      siteNamePlaceholder: 'Nuevo sitio', crewNamePlaceholder: 'Nueva cuadrilla',
      currentSites: 'Sitios', currentCrews: 'Cuadrillas', remove: 'Eliminar',
      siteAdded: 'Sitio agregado.', siteRemoved: 'Sitio eliminado.',
      crewAdded: 'Cuadrilla agregada.', crewRemoved: 'Cuadrilla eliminada.',
      duplicateEntry: 'Ya existe.', emptyName: 'Ingrese nombre.',
      confirmRemoveSite: '¿Eliminar sitio?', confirmRemoveCrew: '¿Eliminar cuadrilla?',
      restoreDefaults: 'Restaurar', defaultsRestored: 'Restaurado.',
    },
    fr: {
      appEyebrow: 'CrewWell · Bien-être Opérations',
      appTitle: 'Pulse quotidien et préparation sécurité pour les chantiers.',
      appCopy: 'Check-ins rapides, tendances fatigue/stress, recommandations superviseurs.',
      startCheckIn: 'Check-In', viewDashboard: 'Tableau de Bord', manageSites: 'Gérer Sites',
      workerCheckIn: 'Check-In Ouvrier', checkInSubtitle: 'Formulaire 60 secondes.',
      submissionType: "Type d'envoi", anonymous: 'Anonyme',
      workerName: 'Nom', workerNamePlaceholder: 'ex. A. Johnson',
      crew: 'Équipe', selectCrew: 'Sélectionner', site: 'Site', selectSite: 'Sélectionner',
      stressLabel: 'Stress (1-5)', fatigueLabel: 'Fatigue (1-5)',
      safetyReadyQuestion: 'Prêt sécurité ?', incidentQuestion: 'Incident 24h ?',
      yes: 'Oui', no: 'Non', notes: 'Notes', notesPlaceholder: 'Commentaires...',
      submitCheckIn: 'Soumettre', resetData: 'Réinitialiser',
      dashboardTitle: 'Tableau', dashboardSubtitle: 'Tendances par équipe et site.',
      timeWindow: 'Période', allTime: 'Tout', last7: '7 jours', last14: '14 jours', last30: '30 jours',
      trendAlerts: 'Alertes', managerRecommendations: 'Recommandations',
      supervisorNudges: 'Nudges', incidentCorrelation: 'Corrélation',
      wellnessReferrals: 'Orientations', recentCheckIns: 'Check-Ins Récents',
      time: 'Heure', identity: 'Identité', stress: 'Stress', fatigue: 'Fatigue',
      safety: 'Sécurité', incident: 'Incident',
      ready: 'Prêt', notReady: 'Non Prêt', recorded: 'Déclaré', none: 'Aucun',
      allCrews: 'Toutes', allSites: 'Tous',
      totalCheckIns: 'Total', avgStress: 'Stress Moy.', avgFatigue: 'Fatigue Moy.',
      safetyReadyRate: 'Prêt Sécurité', highRiskEntries: 'Haut Risque', incidentFlags: 'Incidents',
      statusRequiredFields: 'Complétez les champs.', statusSaved: 'Enregistré.',
      statusReset: 'Données effacées.', emptyCheckins: 'Aucun check-in.',
      emptyTable: 'Aucune donnée.', noCriticalAlerts: 'Aucune alerte.',
      alertStressRise: 'Stress en hausse.', alertFatigueRise: 'Fatigue en hausse.',
      alertSafetyNo: 'Non prêt signalé.', recoStress: 'Point superviseur.',
      recoFatigue: 'Pauses échelonnées.', recoSafety: 'Suivi immédiat.',
      recoParticipation: 'Augmenter participation.', recoMaintain: 'Maintenir le plan.',
      nudgeRapid: 'Ronde 10 min.', nudgeIncident: 'Débrief sécurité.',
      nudgeTrust: 'Usage anonyme élevé.', nudgeCoverage: 'Participation faible.',
      nudgeSteady: 'Stable.', incidentNoSignals: 'Aucun signal.', incidentTooFew: 'Trop peu de relevés pour comparer.',
      incidentHigherRisk: 'Haut risque {diff}% plus élevé ({withRate}% vs {withoutRate}%).',
      incidentLowerRisk: 'Haut risque {diff}% plus bas ({withRate}% vs {withoutRate}%).',
      incidentNeutral: 'Taux similaires ({withRate}% vs {withoutRate}%).',
      referralEap: 'Orientation soutien.', referralFatigue: 'Orientation fatigue.',
      referralSafety: 'Orientation sécurité.', referralPreventive: 'Orientation préventive.',
      enhancedTitle: 'Capacités Activées', noReferrals: 'Aucune orientation.',
      siteManagement: 'Gestion Sites', siteManagementSubtitle: 'Ajouter ou supprimer.',
      addSite: 'Ajouter Site', addCrew: 'Ajouter Équipe',
      siteNamePlaceholder: 'Nouveau site', crewNamePlaceholder: 'Nouvelle équipe',
      currentSites: 'Sites', currentCrews: 'Équipes', remove: 'Supprimer',
      siteAdded: 'Site ajouté.', siteRemoved: 'Site supprimé.',
      crewAdded: 'Équipe ajoutée.', crewRemoved: 'Équipe supprimée.',
      duplicateEntry: 'Existe déjà.', emptyName: 'Entrez un nom.',
      confirmRemoveSite: 'Supprimer site ?', confirmRemoveCrew: 'Supprimer équipe ?',
      restoreDefaults: 'Restaurer', defaultsRestored: 'Restauré.',
    },
  };
}
