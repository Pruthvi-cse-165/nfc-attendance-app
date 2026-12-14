import { api, toLocalDateKey } from './api.js';
import { NfcScanner, QrScanner, getDeviceCapabilities } from './nfc.js';
import { feedback } from './feedback.js';

const state = {
  users: [],
  logs: [],
  settings: {
    cooldownMinutes: 5,
    scanMode: 'auto',
    activeSession: 'Morning Roll Call',
    organizationName: 'PulseNFC — Student Attendance'
  },
  modeOverride: null, // null uses settings.scanMode
  rosterFilter: 'all',
  activeView: 'scan',
  isProcessingScan: false,
  lastToastTimer: null
};

const nfcScanner = new NfcScanner();
const caps = getDeviceCapabilities();
let qrScanner = null;

// DOM helpers
const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatTime(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatDuration(minutes) {
  if (minutes === null || minutes === undefined) return '';
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(state.lastToastTimer);
  state.lastToastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

// Navigation
function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${viewName}`);
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === viewName);
  });

  if (viewName !== 'scan' && qrScanner && qrScanner.active) {
    stopQrScanner();
  }
  if (viewName === 'logs') renderLogsView();
  if (viewName === 'users') renderUsersView();
  if (viewName === 'setup') renderSetupView();
}

// Data Sync
async function refreshState() {
  const data = await api.getState(toLocalDateKey(new Date()));
  state.users = data.users || [];
  state.logs = data.logs || [];
  state.settings = { ...state.settings, ...(data.settings || {}) };
  if (!state.modeOverride) {
    syncModeButtons(state.settings.scanMode || 'auto');
  }
  renderHeader();
  renderRecentScans();
  renderDemoChips();

  if (state.activeView === 'logs') renderLogsView();
  if (state.activeView === 'users') renderUsersView();
  if (state.activeView === 'setup') renderSetupView();
}

function renderHeader() {
  $('orgTitle').textContent = state.settings.organizationName || 'PulseNFC — Student Attendance';
  const sessionInput = $('activeSessionInput');
  if (sessionInput && document.activeElement !== sessionInput) {
    sessionInput.value = state.settings.activeSession || '';
  }

  const storageBadge = $('storageBadge');
  if (api.mode === 'server') {
    storageBadge.textContent = 'Shared Server DB';
    storageBadge.className = 'meta-pill ok';
  } else {
    storageBadge.textContent = 'Local Browser Storage';
    storageBadge.className = 'meta-pill warn';
  }

  const secBadge = $('securityBadge');
  if (caps.isSecure) {
    secBadge.textContent = window.location.protocol === 'https:' ? 'HTTPS Secure' : 'Localhost Secure';
    secBadge.className = 'meta-pill ok';
  } else {
    secBadge.textContent = 'HTTP (NFC Blocked)';
    secBadge.className = 'meta-pill warn';
  }

  $('soundOnIcon').classList.toggle('hidden', !feedback.soundEnabled);
  $('soundOffIcon').classList.toggle('hidden', feedback.soundEnabled);
}

function setupCapabilityUi() {
  const banner = $('nfcCapabilityBanner');
  const startBtn = $('startNfcBtn');
  const statusPill = $('liveStatusPill');
  const statusText = $('liveStatusText');
  const helper = $('readerHelperText');

  if (caps.canUseNfc) {
    banner.classList.add('hidden');
    startBtn.disabled = false;
    statusPill.className = 'status-pill status-idle';
    statusText.textContent = 'NFC Ready';
    helper.innerHTML = 'Tap <strong>Start NFC Scan</strong>, then have each student hold their NFC ID card against the back of your phone.';
  } else {
    banner.textContent = caps.nfcReason;
    banner.className = 'banner banner-warn';
    banner.classList.remove('hidden');
    startBtn.disabled = true;
    startBtn.textContent = 'Web NFC Unavailable on This Browser';
    statusPill.className = 'status-pill status-unsupported';
    statusText.textContent = 'Fallback Active';
    helper.textContent = 'Use Manual ID entry, QR camera scan, or the Demo Tap Simulator below.';
  }

  if (!caps.hasCamera || !caps.hasBarcodeDetector) {
    $('toggleQrBtn').title = 'QR BarcodeDetector unavailable in this browser';
  }
}

function updateNfcScanningUi(isScanning) {
  const pill = $('liveStatusPill');
  const text = $('liveStatusText');
  const ring = $('nfcPulseRing');
  const btn = $('startNfcBtn');

  if (isScanning) {
    pill.className = 'status-pill status-scanning';
    text.textContent = 'Listening for NFC Tag...';
    ring.classList.add('active');
    btn.textContent = 'Stop NFC Scan';
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-secondary');
  } else {
    pill.className = caps.canUseNfc ? 'status-pill status-idle' : 'status-pill status-unsupported';
    text.textContent = caps.canUseNfc ? 'NFC Ready' : 'Fallback Active';
    ring.classList.remove('active');
    btn.textContent = caps.canUseNfc ? 'Start NFC Scan' : 'Web NFC Unavailable on This Browser';
    btn.classList.add('btn-primary');
    btn.classList.remove('btn-secondary');
  }
}

function syncModeButtons(mode) {
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
}

// Attendance Processing & Result Feedback
async function processScan({ cardId = '', payload = '', identifier = '', method = 'nfc', modeOverride = null }) {
  if (state.isProcessingScan) return;
  state.isProcessingScan = true;
  feedback.unlockAudio();

  try {
    const resolvedMode = modeOverride || state.modeOverride || state.settings.scanMode || 'auto';
    const sessionInput = $('activeSessionInput');
    const session = sessionInput ? sessionInput.value.trim() : (state.settings.activeSession || '');
    const result = await api.recordScan({
      cardId,
      payload,
      identifier,
      method,
      modeOverride: resolvedMode,
      session
    });

    renderScanResult(result, cardId || payload || identifier);

    if (result.status === 'success') {
      if (result.action === 'check-in') feedback.playCheckIn();
      else feedback.playCheckOut();
      await refreshState();
    } else if (result.status === 'cooldown') {
      feedback.playCooldown();
    } else {
      feedback.playError();
    }
  } catch (err) {
    feedback.playError();
    renderScanResult({ status: 'error', message: err.message || 'Scan failed.' }, cardId || identifier);
  } finally {
    state.isProcessingScan = false;
  }
}

function renderScanResult(result, rawScannedId) {
  const card = $('scanResultCard');
  card.classList.remove('hidden', 'result-in', 'result-out', 'result-cooldown', 'result-error');

  if (result.status === 'success') {
    const isCheckIn = result.action === 'check-in';
    card.classList.add(isCheckIn ? 'result-in' : 'result-out');
    const user = result.user;
    const durationHtml = !isCheckIn && result.durationMinutes !== null && result.durationMinutes !== undefined
      ? `<span>Session: <strong>${escapeHtml(formatDuration(result.durationMinutes))}</strong></span>`
      : '';

    card.innerHTML = `
      <div class="result-top">
        <div class="result-user">
          <div class="avatar">${escapeHtml(getInitials(user.name))}</div>
          <div>
            <h3 class="result-name">${escapeHtml(user.name)}</h3>
            <p class="result-meta">${escapeHtml(user.employeeId)}${user.role ? ` • ${escapeHtml(user.role)}` : ''}</p>
          </div>
        </div>
        <span class="badge ${isCheckIn ? 'badge-in' : 'badge-out'}">${isCheckIn ? 'Present' : 'Checked Out'}</span>
      </div>
      <p class="result-msg">${escapeHtml(result.message)}</p>
      <div class="result-footer">
        <span>Time: <strong>${escapeHtml(formatTime(result.log.timestamp))}</strong></span>
        ${result.log.session ? `<span>Session: <strong>${escapeHtml(result.log.session)}</strong></span>` : ''}
        ${durationHtml}
        <span class="mono">${escapeHtml(result.log.cardId || '')}</span>
      </div>
    `;
    return;
  }

  if (result.status === 'cooldown') {
    card.classList.add('result-cooldown');
    const mins = Math.floor(result.remainingSeconds / 60);
    const secs = result.remainingSeconds % 60;
    const waitLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    const user = result.user;

    card.innerHTML = `
      <div class="result-top">
        <div class="result-user">
          <div class="avatar" style="background: var(--amber);">${escapeHtml(getInitials(user.name))}</div>
          <div>
            <h3 class="result-name">${escapeHtml(user.name)}</h3>
            <p class="result-meta">${escapeHtml(user.employeeId)}</p>
          </div>
        </div>
        <span class="badge badge-warn">Cooldown</span>
      </div>
      <p class="result-msg">Duplicate scan prevented (${result.cooldownMinutes}m window). Last action at ${escapeHtml(formatTime(result.lastLog.timestamp))}. Try again in <strong>${escapeHtml(waitLabel)}</strong>.</p>
    `;
    return;
  }

  // Unregistered, inactive, or generic error
  card.classList.add('result-error');
  const canQuickRegister = result.status === 'unregistered' && rawScannedId;
  card.innerHTML = `
    <div class="result-top">
      <div>
        <h3 class="result-name">${result.status === 'unregistered' ? 'Unregistered NFC Card / ID' : 'Scan Error'}</h3>
        <p class="result-meta mono">${escapeHtml(rawScannedId || '')}</p>
      </div>
      <span class="badge badge-err">${escapeHtml(result.status || 'Error')}</span>
    </div>
    <p class="result-msg">${escapeHtml(result.message)}</p>
    ${canQuickRegister ? `
      <div class="result-footer">
        <button id="quickRegisterCardBtn" type="button" class="btn btn-primary btn-sm">
          Register &amp; Link This Card
        </button>
      </div>
    ` : ''}
  `;

  if (canQuickRegister) {
    $('quickRegisterCardBtn').addEventListener('click', () => {
      openUserModal({ cardId: rawScannedId });
    });
  }
}

function renderRecentScans() {
  const container = $('recentScansList');
  const recent = state.logs.slice(0, 5);
  if (recent.length === 0) {
    container.innerHTML = '<p class="empty-state">No scans recorded yet.</p>';
    return;
  }

  container.innerHTML = recent.map((log) => {
    const isCheckIn = log.action === 'check-in';
    return `
      <div class="list-item">
        <div class="list-item-main">
          <div class="list-item-title">
            <span>${escapeHtml(log.userName)}</span>
            <span class="badge ${isCheckIn ? 'badge-in' : 'badge-out'}">${isCheckIn ? 'In' : 'Out'}</span>
          </div>
          <div class="list-item-sub">
            ${escapeHtml(log.employeeId)}${log.session ? ` • ${escapeHtml(log.session)}` : ''} • ${escapeHtml((log.method || 'nfc').toUpperCase())}
            ${log.durationMinutes !== null && log.durationMinutes !== undefined ? ` • ${escapeHtml(formatDuration(log.durationMinutes))}` : ''}
          </div>
        </div>
        <div class="list-item-right">
          <strong class="text-sm">${escapeHtml(formatTime(log.timestamp))}</strong>
          <span class="text-muted text-sm">${escapeHtml(log.date)}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderDemoChips() {
  const container = $('demoTapChips');
  const userChips = state.users.slice(0, 4).map((u) => {
    const tapId = u.cardId || u.employeeId;
    return `<button type="button" class="chip-btn" data-demo-id="${escapeHtml(tapId)}">${escapeHtml(u.name)}</button>`;
  });
  userChips.push('<button type="button" class="chip-btn" data-demo-id="04:FF:00:UNKNOWN">Unknown Card</button>');
  container.innerHTML = userChips.join('');

  container.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      processScan({ cardId: btn.dataset.demoId, method: 'demo' });
    });
  });
}

// QR Camera Fallback
async function startQrScanner() {
  const box = $('qrScannerBox');
  const video = $('qrVideo');
  const status = $('qrStatusText');

  if (!qrScanner) {
    qrScanner = new QrScanner(video);
  }

  box.classList.remove('hidden');
  status.textContent = 'Starting camera...';

  try {
    await qrScanner.start({
      onDetect: (value) => {
        box.classList.add('hidden');
        showToast(`QR detected: ${value}`);
        processScan({ identifier: value, payload: value, method: 'qr' });
      },
      onError: () => {}
    });
    status.textContent = 'Point camera at a QR or barcode badge';
  } catch (err) {
    box.classList.add('hidden');
    showToast(err.message || 'Unable to start QR scanner.');
  }
}

function stopQrScanner() {
  if (qrScanner) qrScanner.stop();
  $('qrScannerBox').classList.add('hidden');
}

// Logs View (Admin)
function getFilteredLogs() {
  const dateVal = $('filterDate').value;
  const classVal = $('filterClass').value;
  const userVal = $('filterUser').value;
  const actionVal = $('filterAction').value;
  const searchVal = $('filterSearch').value.trim().toLowerCase();

  return state.logs.filter((log) => {
    if (dateVal && log.date !== dateVal) return false;
    if (classVal !== 'all' && (log.userRole || '') !== classVal) return false;
    if (userVal !== 'all' && log.userId !== userVal) return false;
    if (actionVal !== 'all' && log.action !== actionVal) return false;
    if (searchVal) {
      const hay = `${log.userName} ${log.employeeId} ${log.cardId || ''} ${log.userRole || ''} ${log.session || ''}`.toLowerCase();
      if (!hay.includes(searchVal)) return false;
    }
    return true;
  });
}

function renderLogsView() {
  // Update summary stats for today
  const activeStudents = state.users.filter((u) => u.active !== false);
  const checkedInCount = activeStudents.filter((u) => u.todayStatus === 'check-in').length;
  const checkedOutCount = activeStudents.filter((u) => u.todayStatus === 'check-out').length;
  const absentCount = activeStudents.filter((u) => u.todayStatus === 'none').length;

  $('statRegistered').textContent = String(state.users.length);
  $('statCheckedIn').textContent = String(checkedInCount);
  $('statCheckedOut').textContent = String(checkedOutCount);
  $('statAbsent').textContent = String(absentCount);

  // Populate class/section filter preserving selection
  const classSelect = $('filterClass');
  const prevClass = classSelect.value || 'all';
  const classes = [...new Set(state.users.map((u) => (u.role || '').trim()).filter(Boolean))].sort();
  classSelect.innerHTML = '<option value="all">All Classes</option>' +
    classes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  classSelect.value = classes.includes(prevClass) ? prevClass : 'all';

  // Populate student filter dropdown preserving selection
  const userSelect = $('filterUser');
  const prevVal = userSelect.value || 'all';
  userSelect.innerHTML = '<option value="all">All Students</option>' +
    state.users.map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${escapeHtml(u.employeeId)})</option>`).join('');
  userSelect.value = state.users.some((u) => u.id === prevVal) ? prevVal : 'all';

  const filtered = getFilteredLogs();
  const container = $('logsListContainer');

  if (filtered.length === 0) {
    container.innerHTML = '<p class="empty-state">No attendance records match the selected filters.</p>';
    return;
  }

  container.innerHTML = filtered.map((log) => {
    const isCheckIn = log.action === 'check-in';
    return `
      <div class="list-item">
        <div class="list-item-main">
          <div class="list-item-title">
            <span>${escapeHtml(log.userName)}</span>
            <span class="badge ${isCheckIn ? 'badge-in' : 'badge-out'}">${isCheckIn ? 'Present (In)' : 'Checked Out'}</span>
            <span class="badge badge-muted">${escapeHtml((log.method || 'nfc').toUpperCase())}</span>
          </div>
          <div class="list-item-sub">
            ${escapeHtml(log.employeeId)}${log.userRole ? ` • ${escapeHtml(log.userRole)}` : ''}${log.session ? ` • ${escapeHtml(log.session)}` : ''}
            ${log.cardId ? ` • <span class="mono">${escapeHtml(log.cardId)}</span>` : ''}
            ${log.durationMinutes !== null && log.durationMinutes !== undefined ? ` • In class ${escapeHtml(formatDuration(log.durationMinutes))}` : ''}
          </div>
        </div>
        <div class="list-item-right">
          <strong class="text-sm">${escapeHtml(formatTime(log.timestamp))}</strong>
          <span class="text-muted text-sm">${escapeHtml(log.date)}</span>
        </div>
      </div>
    `;
  }).join('');
}

function handleExportCsv() {
  const filters = {
    date: $('filterDate').value || 'all',
    classSection: $('filterClass').value,
    userId: $('filterUser').value,
    action: $('filterAction').value,
    search: $('filterSearch').value.trim()
  };

  const serverUrl = api.exportCsvUrl(filters);
  if (serverUrl) {
    window.location.href = serverUrl;
    return;
  }

  const filtered = getFilteredLogs();
  const csv = api.buildLocalCsv(filtered);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `attendance-${filters.date || 'all'}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// Students View (Teacher Roster)
function renderUsersView() {
  const query = $('userSearchInput').value.trim().toLowerCase();
  const filtered = state.users.filter((u) => {
    if (state.rosterFilter === 'present' && u.todayStatus === 'none') return false;
    if (state.rosterFilter === 'absent' && u.todayStatus !== 'none') return false;
    if (!query) return true;
    return `${u.name} ${u.employeeId} ${u.role || ''} ${u.cardId || ''}`.toLowerCase().includes(query);
  });

  const container = $('usersListContainer');
  if (filtered.length === 0) {
    container.innerHTML = '<p class="empty-state">No matching students found.</p>';
    return;
  }

  container.innerHTML = filtered.map((u) => {
    const statusBadge = u.todayStatus === 'check-in'
      ? '<span class="badge badge-in">Present</span>'
      : u.todayStatus === 'check-out'
        ? '<span class="badge badge-out">Checked Out</span>'
        : '<span class="badge badge-warn">Absent</span>';

    const cardTag = u.cardId
      ? `<span class="mono">${escapeHtml(u.cardId)}</span>`
      : '<span class="badge badge-warn">No NFC Card</span>';

    const quickMarkBtn = u.active !== false && u.todayStatus === 'none'
      ? `<button type="button" class="btn btn-primary btn-sm" data-mark-present="${escapeHtml(u.employeeId)}">Mark Present</button>`
      : '';

    return `
      <div class="list-item">
        <div class="list-item-main">
          <div class="list-item-title">
            <span>${escapeHtml(u.name)}</span>
            ${statusBadge}
            ${!u.active ? '<span class="badge badge-err">Inactive</span>' : ''}
          </div>
          <div class="list-item-sub">
            ${escapeHtml(u.employeeId)}${u.role ? ` • ${escapeHtml(u.role)}` : ''} • Card: ${cardTag}
          </div>
        </div>
        <div class="action-group">
          ${quickMarkBtn}
          <button type="button" class="btn btn-outline btn-sm" data-edit-user="${escapeHtml(u.id)}">Edit</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-del-user="${escapeHtml(u.id)}">Delete</button>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('[data-mark-present]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await processScan({
        identifier: btn.dataset.markPresent,
        method: 'manual',
        modeOverride: 'check-in'
      });
      showToast(`Marked ${btn.dataset.markPresent} present`);
    });
  });

  container.querySelectorAll('[data-edit-user]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const user = state.users.find((u) => u.id === btn.dataset.editUser);
      if (user) openUserModal(user);
    });
  });

  container.querySelectorAll('[data-del-user]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const user = state.users.find((u) => u.id === btn.dataset.delUser);
      if (!user) return;
      if (!confirm(`Delete student "${user.name}" (${user.employeeId})?`)) return;
      try {
        await api.deleteUser(user.id);
        showToast(`Deleted ${user.name}`);
        await refreshState();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

// Student Modal
function openUserModal(prefill = {}) {
  const isEdit = Boolean(prefill.id);
  $('userModalTitle').textContent = isEdit ? 'Edit Student & NFC Card' : 'Add Student';
  $('userFormId').value = prefill.id || '';
  $('userFormName').value = prefill.name || '';
  $('userFormEmpId').value = prefill.employeeId || '';
  $('userFormRole').value = prefill.role || '';
  $('userFormCardId').value = prefill.cardId || '';
  $('userFormActive').checked = prefill.active !== false;
  $('userFormError').classList.add('hidden');

  const tapBtn = $('tapToLinkBtn');
  tapBtn.disabled = !caps.canUseNfc;
  tapBtn.textContent = 'Tap NFC';
  $('tapToLinkHint').textContent = caps.canUseNfc
    ? 'Tap "Tap NFC" and hold a card to the phone to auto-fill its UID.'
    : 'Web NFC unavailable here — type or paste the NFC Card UID manually.';

  $('userModalBackdrop').classList.remove('hidden');
}

function closeUserModal() {
  $('userModalBackdrop').classList.add('hidden');
}

// Setup / Diagnostics View
function renderSetupView() {
  $('settingOrgName').value = state.settings.organizationName || 'PulseNFC — Student Attendance';
  $('settingActiveSession').value = state.settings.activeSession || '';
  $('settingCooldown').value = String(state.settings.cooldownMinutes ?? 5);
  $('settingScanMode').value = state.settings.scanMode || 'auto';
  $('settingSound').checked = feedback.soundEnabled;
  $('settingVibrate').checked = feedback.vibrateEnabled;

  const rows = [
    ['Secure Context (HTTPS / localhost)', caps.isSecure ? 'OK' : 'Required for Web NFC', caps.isSecure],
    ['Web NFC API (NDEFReader)', caps.hasWebNfc ? 'Supported' : 'Unsupported', caps.hasWebNfc],
    ['Storage Backend', api.mode === 'server' ? 'Node Server DB' : 'Browser LocalStorage', true],
    ['Camera QR (BarcodeDetector)', caps.hasBarcodeDetector ? 'Supported' : 'Use Manual ID', caps.hasBarcodeDetector]
  ];

  $('diagnosticsList').innerHTML = rows.map(([label, value, ok]) => `
    <div class="diag-row">
      <span>${escapeHtml(label)}</span>
      <span class="badge ${ok ? 'badge-in' : 'badge-warn'}">${escapeHtml(value)}</span>
    </div>
  `).join('');
}

// Event Listeners
function bindEvents() {
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.nav));
  });

  document.querySelectorAll('[data-nav-target]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.navTarget));
  });

  $('soundToggleBtn').addEventListener('click', () => {
    feedback.setSoundEnabled(!feedback.soundEnabled);
    renderHeader();
    showToast(feedback.soundEnabled ? 'Sound feedback enabled' : 'Sound feedback muted');
  });

  // Scan Mode toggle
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.modeOverride = btn.dataset.mode;
      syncModeButtons(btn.dataset.mode);
    });
  });

  // Start / Stop Web NFC
  $('startNfcBtn').addEventListener('click', async () => {
    feedback.unlockAudio();
    if (nfcScanner.isScanning) {
      nfcScanner.stop(updateNfcScanningUi);
      return;
    }

    try {
      await nfcScanner.start({
        onStateChange: updateNfcScanningUi,
        onReading: ({ serialNumber, payload }) => {
          processScan({
            cardId: serialNumber,
            payload,
            method: 'nfc'
          });
        },
        onError: (err) => {
          feedback.playError();
          showToast(err.message);
        }
      });
      showToast('NFC Reader active — hold card near device');
    } catch (err) {
      updateNfcScanningUi(false);
      feedback.playError();
      showToast(err.message || 'Could not start NFC reader.');
    }
  });

  // Manual Entry
  $('manualEntryForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('manualIdInput').value.trim();
    if (!val) return;
    $('manualIdInput').value = '';
    processScan({ identifier: val, cardId: val, method: 'manual' });
  });

  // QR Scanner
  $('toggleQrBtn').addEventListener('click', startQrScanner);
  $('stopQrBtn').addEventListener('click', stopQrScanner);

  // Logs Filters
  $('filterDate').value = toLocalDateKey(new Date());
  $('filterDate').addEventListener('change', renderLogsView);
  $('allDatesBtn').addEventListener('click', () => {
    $('filterDate').value = '';
    renderLogsView();
  });
  $('filterClass').addEventListener('change', renderLogsView);
  $('filterUser').addEventListener('change', renderLogsView);
  $('filterAction').addEventListener('change', renderLogsView);
  $('filterSearch').addEventListener('input', renderLogsView);
  $('refreshLogsBtn').addEventListener('click', refreshState);
  $('exportCsvBtn').addEventListener('click', handleExportCsv);

  // Students View
  document.querySelectorAll('[data-roster-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rosterFilter = btn.dataset.rosterFilter;
      document.querySelectorAll('[data-roster-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.rosterFilter === state.rosterFilter);
      });
      renderUsersView();
    });
  });
  $('userSearchInput').addEventListener('input', renderUsersView);
  $('openAddUserBtn').addEventListener('click', () => openUserModal());
  $('closeUserModalBtn').addEventListener('click', closeUserModal);
  $('cancelUserModalBtn').addEventListener('click', closeUserModal);
  $('userModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('userModalBackdrop')) closeUserModal();
  });

  // Tap NFC inside User Modal
  $('tapToLinkBtn').addEventListener('click', async () => {
    const btn = $('tapToLinkBtn');
    const hint = $('tapToLinkHint');
    btn.disabled = true;
    btn.textContent = 'Listening...';
    hint.textContent = 'Hold the NFC card to your phone now...';

    const wasScanning = nfcScanner.isScanning;
    if (wasScanning) nfcScanner.stop(updateNfcScanningUi);

    try {
      const res = await nfcScanner.scanOnce();
      $('userFormCardId').value = res.cardId;
      feedback.playCheckIn();
      hint.textContent = `Captured card: ${res.cardId}`;
    } catch (err) {
      feedback.playError();
      hint.textContent = err.message || 'Card capture failed.';
    } finally {
      btn.disabled = !caps.canUseNfc;
      btn.textContent = 'Tap NFC';
    }
  });

  // Save User Form
  $('userForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('userFormError');
    errEl.classList.add('hidden');

    const id = $('userFormId').value;
    const payload = {
      name: $('userFormName').value.trim(),
      employeeId: $('userFormEmpId').value.trim(),
      role: $('userFormRole').value.trim(),
      cardId: $('userFormCardId').value.trim(),
      active: $('userFormActive').checked
    };

    try {
      if (id) {
        await api.updateUser(id, payload);
        showToast(`Updated ${payload.name}`);
      } else {
        await api.createUser(payload);
        showToast(`Registered ${payload.name}`);
      }
      closeUserModal();
      await refreshState();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Settings Form
  $('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const updated = await api.updateSettings({
        organizationName: $('settingOrgName').value.trim(),
        activeSession: $('settingActiveSession').value.trim(),
        cooldownMinutes: Number($('settingCooldown').value),
        scanMode: $('settingScanMode').value
      });
      state.settings = updated;
      state.modeOverride = null;
      syncModeButtons(updated.scanMode);

      feedback.setSoundEnabled($('settingSound').checked);
      feedback.setVibrateEnabled($('settingVibrate').checked);

      renderHeader();
      showToast('Settings saved');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('clearLogsBtn').addEventListener('click', async () => {
    if (!confirm('Clear all attendance logs? Student roster will be kept.')) return;
    await api.clearLogs();
    showToast('All attendance logs cleared');
    await refreshState();
  });

  $('resetDemoBtn').addEventListener('click', async () => {
    if (!confirm('Reset student roster and logs back to initial demo data?')) return;
    await api.resetDemo();
    showToast('Demo data restored');
    await refreshState();
  });
}

// Bootstrap
async function init() {
  await api.init();
  bindEvents();
  setupCapabilityUi();
  await refreshState();
}

init();
