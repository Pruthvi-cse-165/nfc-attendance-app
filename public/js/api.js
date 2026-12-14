/**
 * API Client with automatic fallback to LocalStorage when deployed statically
 * (e.g. Firebase Hosting / GitHub Pages without the Node backend).
 */

const STORAGE_KEY = 'pulsenfc_local_db_v1';

export function normalizeKey(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim().toUpperCase().replace(/[:\s-]/g, '');
}

export function toLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createSeedLocalDb() {
  const now = new Date();
  const isoNow = now.toISOString();
  const today = toLocalDateKey(now);
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();

  return {
    users: [
      {
        id: 'usr_101',
        employeeId: 'STU-101',
        name: 'Aarav Sharma',
        role: 'CS-A (Sem 4)',
        cardId: '04:A2:3B:9C:12:4F:80',
        active: true,
        createdAt: isoNow,
        updatedAt: isoNow
      },
      {
        id: 'usr_102',
        employeeId: 'STU-102',
        name: 'Maya Lin',
        role: 'CS-A (Sem 4)',
        cardId: '04:7E:11:4A:88:2B:01',
        active: true,
        createdAt: isoNow,
        updatedAt: isoNow
      },
      {
        id: 'usr_103',
        employeeId: 'STU-103',
        name: "Liam O'Connor",
        role: 'CS-B (Sem 4)',
        cardId: '04:D9:54:2C:71:9A:04',
        active: true,
        createdAt: isoNow,
        updatedAt: isoNow
      },
      {
        id: 'usr_104',
        employeeId: 'STU-104',
        name: 'Priya Nair',
        role: 'ECE-A (Sem 4)',
        cardId: '04:3C:88:1F:45:6D:12',
        active: true,
        createdAt: isoNow,
        updatedAt: isoNow
      }
    ],
    logs: [
      {
        id: 'log_seed_1',
        userId: 'usr_101',
        employeeId: 'STU-101',
        userName: 'Aarav Sharma',
        userRole: 'CS-A (Sem 4)',
        cardId: '04:A2:3B:9C:12:4F:80',
        action: 'check-in',
        method: 'nfc',
        session: 'Morning Roll Call',
        timestamp: twoHoursAgo,
        date: today,
        durationMinutes: null
      }
    ],
    settings: {
      cooldownMinutes: 5,
      scanMode: 'auto',
      activeSession: 'Morning Roll Call',
      organizationName: 'PulseNFC — Student Attendance'
    }
  };
}

function readLocalDb() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    const seed = createSeedLocalDb();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
  return JSON.parse(raw);
}

function writeLocalDb(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

class AttendanceClient {
  constructor() {
    this.mode = 'detecting'; // 'server' | 'local'
  }

  async init() {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json && json.ok) {
          this.mode = 'server';
          return this.mode;
        }
      }
    } catch {
      // Static hosting or offline -> fall back to browser storage
    }
    this.mode = 'local';
    return this.mode;
  }

  async _fetchJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 429 && res.status !== 404 && res.status !== 403) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return { status: res.status, ok: res.ok, data };
  }

  async getState(dateFilter) {
    if (this.mode === 'server') {
      const q = dateFilter ? `?date=${encodeURIComponent(dateFilter)}` : '';
      const { data } = await this._fetchJson(`/api/state${q}`);
      return data;
    }

    const db = readLocalDb();
    const targetDate = dateFilter || toLocalDateKey(new Date());
    const todayLogs = db.logs.filter((l) => l.date === targetDate);
    const latestByUser = new Map();
    for (const log of todayLogs) {
      const prev = latestByUser.get(log.userId);
      if (!prev || Date.parse(log.timestamp) >= Date.parse(prev.timestamp)) {
        latestByUser.set(log.userId, log);
      }
    }
    const users = db.users.map((u) => {
      const lastToday = latestByUser.get(u.id);
      return {
        ...u,
        todayStatus: lastToday ? lastToday.action : 'none',
        lastScanAt: lastToday ? lastToday.timestamp : null
      };
    });
    return {
      users,
      logs: [...db.logs].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)),
      settings: db.settings
    };
  }

  async recordScan(payload) {
    if (this.mode === 'server') {
      const { data } = await this._fetchJson('/api/scan', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      return data;
    }

    const db = readLocalDb();
    const candidates = [payload.cardId, payload.payload, payload.identifier]
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    if (!candidates.length) {
      throw new Error('No NFC card ID or user ID provided.');
    }
    const keys = candidates.map(normalizeKey).filter(Boolean);

    let user = db.users.find((u) => u.cardId && keys.includes(normalizeKey(u.cardId)));
    if (!user) {
      user = db.users.find((u) => keys.includes(normalizeKey(u.employeeId)));
    }
    if (!user) {
      return {
        status: 'unregistered',
        scannedId: candidates[0],
        message: `Unrecognized card or ID (${candidates[0]}). Register or link this card in Admin.`
      };
    }
    if (!user.active) {
      return {
        status: 'inactive',
        user,
        scannedId: candidates[0],
        message: `${user.name} is currently marked inactive.`
      };
    }

    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    const todayKey = toLocalDateKey(nowDate);
    const userLogs = db.logs
      .filter((l) => l.userId === user.id)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    const lastLog = userLogs[0] || null;
    const cooldownMinutes = Number(db.settings.cooldownMinutes ?? 5);
    const cooldownMs = cooldownMinutes * 60 * 1000;

    if (lastLog && cooldownMs > 0) {
      const elapsedMs = nowMs - Date.parse(lastLog.timestamp);
      if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
        return {
          status: 'cooldown',
          user,
          lastLog,
          cooldownMinutes,
          remainingSeconds: Math.ceil((cooldownMs - elapsedMs) / 1000),
          message: `Duplicate scan blocked for ${user.name}.`
        };
      }
    }

    const effectiveMode = payload.modeOverride || db.settings.scanMode || 'auto';
    const lastTodayLog = userLogs.find((l) => l.date === todayKey) || null;
    let action = 'check-in';
    let durationMinutes = null;

    if (effectiveMode === 'check-in') {
      action = 'check-in';
    } else if (effectiveMode === 'check-out') {
      action = 'check-out';
      if (lastTodayLog && lastTodayLog.action === 'check-in') {
        durationMinutes = Math.max(0, Math.round((nowMs - Date.parse(lastTodayLog.timestamp)) / 60000));
      }
    } else if (lastTodayLog && lastTodayLog.action === 'check-in') {
      action = 'check-out';
      durationMinutes = Math.max(0, Math.round((nowMs - Date.parse(lastTodayLog.timestamp)) / 60000));
    }

    const log = {
      id: `log_${Math.random().toString(36).slice(2, 10)}`,
      userId: user.id,
      employeeId: user.employeeId,
      userName: user.name,
      userRole: user.role,
      cardId: user.cardId || candidates[0],
      action,
      method: payload.method || 'nfc',
      session: String(payload.session || db.settings.activeSession || '').trim(),
      timestamp: nowDate.toISOString(),
      date: todayKey,
      durationMinutes
    };
    db.logs.push(log);
    writeLocalDb(db);

    return {
      status: 'success',
      action,
      user,
      log,
      durationMinutes,
      message: `${user.name} ${action === 'check-in' ? 'checked in' : 'checked out'} successfully.`
    };
  }

  async createUser(userPayload) {
    if (this.mode === 'server') {
      const { data } = await this._fetchJson('/api/users', {
        method: 'POST',
        body: JSON.stringify(userPayload)
      });
      return data.user;
    }

    const db = readLocalDb();
    const empId = String(userPayload.employeeId || '').trim();
    const name = String(userPayload.name || '').trim();
    const cardId = String(userPayload.cardId || '').trim();
    if (!name || !empId) throw new Error('Name and User ID are required.');
    if (db.users.some((u) => normalizeKey(u.employeeId) === normalizeKey(empId))) {
      throw new Error(`User ID "${empId}" is already registered.`);
    }
    if (cardId && db.users.some((u) => normalizeKey(u.cardId) === normalizeKey(cardId))) {
      throw new Error(`NFC Card "${cardId}" is already linked to another user.`);
    }
    const now = new Date().toISOString();
    const user = {
      id: `usr_${Math.random().toString(36).slice(2, 10)}`,
      employeeId: empId,
      name,
      role: String(userPayload.role || '').trim(),
      cardId,
      active: userPayload.active !== false,
      createdAt: now,
      updatedAt: now
    };
    db.users.push(user);
    writeLocalDb(db);
    return user;
  }

  async updateUser(id, updates) {
    if (this.mode === 'server') {
      const { data } = await this._fetchJson(`/api/users/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(updates)
      });
      return data.user;
    }

    const db = readLocalDb();
    const idx = db.users.findIndex((u) => u.id === id);
    if (idx === -1) throw new Error('User not found.');
    const cur = db.users[idx];
    const next = {
      ...cur,
      employeeId: updates.employeeId !== undefined ? String(updates.employeeId).trim() : cur.employeeId,
      name: updates.name !== undefined ? String(updates.name).trim() : cur.name,
      role: updates.role !== undefined ? String(updates.role).trim() : cur.role,
      cardId: updates.cardId !== undefined ? String(updates.cardId).trim() : cur.cardId,
      active: updates.active !== undefined ? Boolean(updates.active) : cur.active,
      updatedAt: new Date().toISOString()
    };
    if (db.users.some((u) => u.id !== id && normalizeKey(u.employeeId) === normalizeKey(next.employeeId))) {
      throw new Error(`User ID "${next.employeeId}" is already in use.`);
    }
    if (next.cardId && db.users.some((u) => u.id !== id && normalizeKey(u.cardId) === normalizeKey(next.cardId))) {
      throw new Error(`NFC Card "${next.cardId}" is already linked to another user.`);
    }
    db.users[idx] = next;
    writeLocalDb(db);
    return next;
  }

  async deleteUser(id) {
    if (this.mode === 'server') {
      await this._fetchJson(`/api/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return;
    }
    const db = readLocalDb();
    db.users = db.users.filter((u) => u.id !== id);
    writeLocalDb(db);
  }

  async updateSettings(settings) {
    if (this.mode === 'server') {
      const { data } = await this._fetchJson('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings)
      });
      return data.settings;
    }
    const db = readLocalDb();
    db.settings = { ...db.settings, ...settings };
    writeLocalDb(db);
    return db.settings;
  }

  async clearLogs() {
    if (this.mode === 'server') {
      await this._fetchJson('/api/logs', { method: 'DELETE' });
      return;
    }
    const db = readLocalDb();
    db.logs = [];
    writeLocalDb(db);
  }

  async resetDemo() {
    if (this.mode === 'server') {
      await this._fetchJson('/api/reset-demo', { method: 'POST' });
      return;
    }
    writeLocalDb(createSeedLocalDb());
  }

  exportCsvUrl({ date, userId, action, classSection, search }) {
    if (this.mode === 'server') {
      const params = new URLSearchParams();
      if (date) params.set('date', date);
      if (userId) params.set('userId', userId);
      if (action) params.set('action', action);
      if (classSection) params.set('classSection', classSection);
      if (search) params.set('search', search);
      return `/api/logs/export.csv?${params.toString()}`;
    }
    return null;
  }

  buildLocalCsv(logs) {
    const headers = [
      'Log ID', 'Date', 'Time', 'ISO Timestamp', 'Student ID / Roll No', 'Student Name',
      'Class / Section', 'Subject / Session', 'NFC Card ID', 'Action', 'Method', 'Duration (min)'
    ];
    const rows = logs.map((log) => {
      const dt = new Date(log.timestamp);
      const localTime = Number.isNaN(dt.getTime()) ? '' : dt.toLocaleTimeString('en-US', { hour12: false });
      return [
        log.id, log.date, localTime, log.timestamp, log.employeeId,
        log.userName, log.userRole || '', log.session || '', log.cardId || '',
        log.action, log.method || 'nfc',
        log.durationMinutes !== null && log.durationMinutes !== undefined ? log.durationMinutes : ''
      ].map(escapeCsvCell).join(',');
    });
    return [headers.join(','), ...rows].join('\r\n');
  }
}

export const api = new AttendanceClient();
