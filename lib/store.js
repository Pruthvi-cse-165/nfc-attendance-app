const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

/**
 * Normalize card UIDs, NDEF payloads, and employee IDs for forgiving lookup
 * (case-insensitive, ignoring colons, hyphens, and whitespace).
 */
function normalizeKey(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim().toUpperCase().replace(/[:\s-]/g, '');
}

/**
 * Format a Date as local YYYY-MM-DD.
 */
function toLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Build default seeded database so the app can be tested immediately.
 */
function createDefaultData(now = new Date()) {
  const isoNow = now.toISOString();
  const today = toLocalDateKey(now);
  const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();

  const users = [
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
  ];

  const logs = [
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
  ];

  return {
    users,
    logs,
    settings: {
      cooldownMinutes: 5,
      scanMode: 'auto',
      activeSession: 'Morning Roll Call',
      organizationName: 'PulseNFC — Student Attendance'
    }
  };
}

class AttendanceStore {
  constructor(dbFilePath) {
    this.dbFilePath = dbFilePath;
  }

  _isReadOnlyError(err) {
    return err && (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM');
  }

  _fallbackToTmp() {
    this.dbFilePath = path.join(os.tmpdir(), 'pulsenfc-db.json');
  }

  ensureInitialized() {
    try {
      const dir = path.dirname(this.dbFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (!fs.existsSync(this.dbFilePath)) {
        this._writeData(createDefaultData());
      }
    } catch (err) {
      if (this._isReadOnlyError(err)) {
        this._fallbackToTmp();
        const dir = path.dirname(this.dbFilePath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        if (!fs.existsSync(this.dbFilePath)) {
          this._writeData(createDefaultData());
        }
        return;
      }
      throw err;
    }
  }

  _readData() {
    this.ensureInitialized();
    const raw = fs.readFileSync(this.dbFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      settings: {
        cooldownMinutes: 5,
        scanMode: 'auto',
        activeSession: 'Morning Roll Call',
        organizationName: 'PulseNFC — Student Attendance',
        ...(parsed.settings || {})
      }
    };
  }

  _writeData(data) {
    try {
      const dir = path.dirname(this.dbFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${this.dbFilePath}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.dbFilePath);
    } catch (err) {
      if (this._isReadOnlyError(err)) {
        this._fallbackToTmp();
        const dir = path.dirname(this.dbFilePath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        const tmpPath = `${this.dbFilePath}.${crypto.randomUUID()}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmpPath, this.dbFilePath);
        return;
      }
      throw err;
    }
  }

  getState(dateFilter) {
    const data = this._readData();
    const targetDate = dateFilter || toLocalDateKey(new Date());
    const todayLogs = data.logs.filter((l) => l.date === targetDate);

    // Determine each user's current status for targetDate
    const latestByUser = new Map();
    for (const log of todayLogs) {
      const prev = latestByUser.get(log.userId);
      if (!prev || Date.parse(log.timestamp) >= Date.parse(prev.timestamp)) {
        latestByUser.set(log.userId, log);
      }
    }

    const usersWithStatus = data.users.map((u) => {
      const lastToday = latestByUser.get(u.id);
      return {
        ...u,
        todayStatus: lastToday ? lastToday.action : 'none',
        lastScanAt: lastToday ? lastToday.timestamp : null
      };
    });

    return {
      users: usersWithStatus,
      logs: [...data.logs].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)),
      settings: data.settings
    };
  }

  getUsers() {
    return this.getState().users;
  }

  createUser({ employeeId, studentId, name, role = '', classSection = '', cardId = '', active = true }) {
    const rawId = employeeId !== undefined ? employeeId : studentId;
    const rawClass = role || classSection || '';
    if (!name || !String(name).trim()) {
      const err = new Error('Student name is required.');
      err.statusCode = 400;
      throw err;
    }
    if (!rawId || !String(rawId).trim()) {
      const err = new Error('Student ID / Roll No. is required.');
      err.statusCode = 400;
      throw err;
    }

    const data = this._readData();
    const cleanEmpId = String(rawId).trim();
    const cleanCardId = String(cardId || '').trim();
    const empKey = normalizeKey(cleanEmpId);
    const cardKey = normalizeKey(cleanCardId);

    if (data.users.some((u) => normalizeKey(u.employeeId) === empKey)) {
      const err = new Error(`Student ID / Roll No. "${cleanEmpId}" is already registered.`);
      err.statusCode = 409;
      throw err;
    }

    if (cardKey && data.users.some((u) => normalizeKey(u.cardId) === cardKey)) {
      const owner = data.users.find((u) => normalizeKey(u.cardId) === cardKey);
      const err = new Error(`NFC Card "${cleanCardId}" is already linked to ${owner.name}.`);
      err.statusCode = 409;
      throw err;
    }

    const now = new Date().toISOString();
    const user = {
      id: `usr_${crypto.randomUUID().slice(0, 8)}`,
      employeeId: cleanEmpId,
      name: String(name).trim(),
      role: String(rawClass).trim(),
      cardId: cleanCardId,
      active: Boolean(active),
      createdAt: now,
      updatedAt: now
    };

    data.users.push(user);
    this._writeData(data);
    return user;
  }

  updateUser(id, updates) {
    const data = this._readData();
    const idx = data.users.findIndex((u) => u.id === id);
    if (idx === -1) {
      const err = new Error('Student not found.');
      err.statusCode = 404;
      throw err;
    }

    const current = data.users[idx];
    const incomingId = updates.employeeId !== undefined ? updates.employeeId : updates.studentId;
    const incomingClass = updates.role !== undefined ? updates.role : updates.classSection;
    const nextEmpId = incomingId !== undefined ? String(incomingId).trim() : current.employeeId;
    const nextName = updates.name !== undefined ? String(updates.name).trim() : current.name;
    const nextRole = incomingClass !== undefined ? String(incomingClass).trim() : current.role;
    const nextCardId = updates.cardId !== undefined ? String(updates.cardId).trim() : current.cardId;
    const nextActive = updates.active !== undefined ? Boolean(updates.active) : current.active;

    if (!nextName || !nextEmpId) {
      const err = new Error('Name and Student ID / Roll No. cannot be empty.');
      err.statusCode = 400;
      throw err;
    }

    const empKey = normalizeKey(nextEmpId);
    const cardKey = normalizeKey(nextCardId);

    if (data.users.some((u) => u.id !== id && normalizeKey(u.employeeId) === empKey)) {
      const err = new Error(`Student ID / Roll No. "${nextEmpId}" is already used by another student.`);
      err.statusCode = 409;
      throw err;
    }

    if (cardKey && data.users.some((u) => u.id !== id && normalizeKey(u.cardId) === cardKey)) {
      const owner = data.users.find((u) => u.id !== id && normalizeKey(u.cardId) === cardKey);
      const err = new Error(`NFC Card "${nextCardId}" is already linked to ${owner.name}.`);
      err.statusCode = 409;
      throw err;
    }

    const updated = {
      ...current,
      employeeId: nextEmpId,
      name: nextName,
      role: nextRole,
      cardId: nextCardId,
      active: nextActive,
      updatedAt: new Date().toISOString()
    };

    data.users[idx] = updated;
    this._writeData(data);
    return updated;
  }

  deleteUser(id) {
    const data = this._readData();
    const idx = data.users.findIndex((u) => u.id === id);
    if (idx === -1) {
      const err = new Error('User not found.');
      err.statusCode = 404;
      throw err;
    }
    const [removed] = data.users.splice(idx, 1);
    this._writeData(data);
    return removed;
  }

  updateSettings(partial) {
    const data = this._readData();
    const nextCooldown = partial.cooldownMinutes !== undefined
      ? Number(partial.cooldownMinutes)
      : data.settings.cooldownMinutes;

    if (Number.isNaN(nextCooldown) || nextCooldown < 0 || nextCooldown > 1440) {
      const err = new Error('Cooldown minutes must be between 0 and 1440.');
      err.statusCode = 400;
      throw err;
    }

    const validModes = ['auto', 'check-in', 'check-out'];
    const nextMode = partial.scanMode !== undefined ? partial.scanMode : data.settings.scanMode;
    if (!validModes.includes(nextMode)) {
      const err = new Error('Scan mode must be auto, check-in, or check-out.');
      err.statusCode = 400;
      throw err;
    }

    data.settings = {
      ...data.settings,
      cooldownMinutes: nextCooldown,
      scanMode: nextMode,
      activeSession: partial.activeSession !== undefined
        ? String(partial.activeSession).trim()
        : data.settings.activeSession,
      organizationName: partial.organizationName !== undefined
        ? String(partial.organizationName).trim() || 'PulseNFC — Student Attendance'
        : data.settings.organizationName
    };

    this._writeData(data);
    return data.settings;
  }

  getLogs({ date, userId, action, classSection, search } = {}) {
    const data = this._readData();
    let logs = [...data.logs];

    if (date && date !== 'all') {
      logs = logs.filter((l) => l.date === date);
    }
    if (userId && userId !== 'all') {
      logs = logs.filter((l) => l.userId === userId);
    }
    if (action && action !== 'all') {
      logs = logs.filter((l) => l.action === action);
    }
    if (classSection && classSection !== 'all') {
      logs = logs.filter((l) => (l.userRole || '') === classSection);
    }
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      logs = logs.filter((l) =>
        (l.userName || '').toLowerCase().includes(q) ||
        (l.employeeId || '').toLowerCase().includes(q) ||
        (l.cardId || '').toLowerCase().includes(q) ||
        (l.userRole || '').toLowerCase().includes(q) ||
        (l.session || '').toLowerCase().includes(q)
      );
    }

    logs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    return logs;
  }

  clearLogs() {
    const data = this._readData();
    data.logs = [];
    this._writeData(data);
    return { cleared: true };
  }

  resetDemo() {
    const fresh = createDefaultData();
    this._writeData(fresh);
    return fresh;
  }

  /**
   * Core attendance processing:
   * 1. Match card UID / NDEF payload / manual employee ID to an active user.
   * 2. Enforce duplicate-scan cooldown window.
   * 3. Determine check-in vs check-out and compute session duration on check-out.
   */
  recordScan({
    cardId = '',
    payload = '',
    identifier = '',
    method = 'nfc',
    modeOverride = null,
    session = '',
    now = new Date()
  }) {
    const data = this._readData();
    const candidates = [cardId, payload, identifier]
      .map((v) => String(v || '').trim())
      .filter(Boolean);

    if (candidates.length === 0) {
      const err = new Error('No NFC card ID, payload, or user ID provided.');
      err.statusCode = 400;
      throw err;
    }

    const candidateKeys = candidates.map(normalizeKey).filter(Boolean);

    // First match against linked NFC card IDs; also allow employeeId match for manual/QR or NDEF payload IDs
    let matchedUser = data.users.find(
      (u) => u.cardId && candidateKeys.includes(normalizeKey(u.cardId))
    );

    if (!matchedUser) {
      matchedUser = data.users.find(
        (u) => candidateKeys.includes(normalizeKey(u.employeeId))
      );
    }

    if (!matchedUser) {
      return {
        status: 'unregistered',
        scannedId: candidates[0],
        message: `Unrecognized student card or ID (${candidates[0]}). Register or link this card in Students.`
      };
    }

    if (!matchedUser.active) {
      return {
        status: 'inactive',
        user: matchedUser,
        scannedId: candidates[0],
        message: `${matchedUser.name} is currently marked inactive.`
      };
    }

    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    const todayKey = toLocalDateKey(nowDate);

    // Find latest log for this user across all time for cooldown check
    const userLogs = data.logs
      .filter((l) => l.userId === matchedUser.id)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    const lastLog = userLogs[0] || null;
    const cooldownMinutes = Number(data.settings.cooldownMinutes ?? 5);
    const cooldownMs = cooldownMinutes * 60 * 1000;

    if (lastLog && cooldownMs > 0) {
      const elapsedMs = nowMs - Date.parse(lastLog.timestamp);
      if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
        const remainingSeconds = Math.ceil((cooldownMs - elapsedMs) / 1000);
        return {
          status: 'cooldown',
          user: matchedUser,
          lastLog,
          cooldownMinutes,
          remainingSeconds,
          message: `Duplicate scan blocked for ${matchedUser.name}. Already ${lastLog.action === 'check-in' ? 'checked in' : 'checked out'} recently.`
        };
      }
    }

    // Determine action (check-in / check-out)
    const effectiveMode = modeOverride || data.settings.scanMode || 'auto';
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
    } else {
      // Auto mode: alternate check-in / check-out within the day
      if (lastTodayLog && lastTodayLog.action === 'check-in') {
        action = 'check-out';
        durationMinutes = Math.max(0, Math.round((nowMs - Date.parse(lastTodayLog.timestamp)) / 60000));
      } else {
        action = 'check-in';
      }
    }

    const resolvedSession = String(session || data.settings.activeSession || '').trim();
    const log = {
      id: `log_${crypto.randomUUID().slice(0, 10)}`,
      userId: matchedUser.id,
      employeeId: matchedUser.employeeId,
      userName: matchedUser.name,
      userRole: matchedUser.role,
      cardId: matchedUser.cardId || candidates[0],
      action,
      method,
      session: resolvedSession,
      timestamp: nowDate.toISOString(),
      date: todayKey,
      durationMinutes
    };

    data.logs.push(log);
    this._writeData(data);

    return {
      status: 'success',
      action,
      user: matchedUser,
      log,
      durationMinutes,
      message: `${matchedUser.name} ${action === 'check-in' ? 'checked in' : 'checked out'} successfully.`
    };
  }
}

module.exports = {
  AttendanceStore,
  normalizeKey,
  toLocalDateKey,
  createDefaultData
};
