const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AttendanceStore, normalizeKey } = require('../lib/store');
const { logsToCsv } = require('../lib/csv');

function createTempStore() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsenfc-test-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const store = new AttendanceStore(dbPath);
  return {
    store,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true })
  };
}

test('normalizeKey normalizes case, colons, hyphens, and spaces', () => {
  assert.equal(normalizeKey('04:a2:3b:9c:12:4f:80'), '04A23B9C124F80');
  assert.equal(normalizeKey(' 04-A2 3b:9c:12:4f:80 '), '04A23B9C124F80');
  assert.equal(normalizeKey('emp-101'), 'EMP101');
});

test('records check-in, blocks duplicate scan within cooldown, and checks out after cooldown', () => {
  const { store, cleanup } = createTempStore();
  try {
    const user = store.createUser({
      employeeId: 'EMP-900',
      name: 'Priya Nair',
      role: 'Operations',
      cardId: '04:AA:BB:CC:DD:EE:01'
    });

    const t0 = new Date('2026-12-14T09:00:00.000Z');
    // Match using lowercase card UID without colons
    const checkIn = store.recordScan({
      cardId: '04aabbccddee01',
      method: 'nfc',
      now: t0
    });
    assert.equal(checkIn.status, 'success');
    assert.equal(checkIn.action, 'check-in');
    assert.equal(checkIn.user.id, user.id);

    // 2 minutes later -> blocked by default 5-minute cooldown
    const t1 = new Date('2026-12-14T09:02:00.000Z');
    const duplicate = store.recordScan({
      cardId: '04:AA:BB:CC:DD:EE:01',
      method: 'nfc',
      now: t1
    });
    assert.equal(duplicate.status, 'cooldown');
    assert.equal(duplicate.remainingSeconds, 180);

    // 45 minutes later -> check-out with duration
    const t2 = new Date('2026-12-14T09:45:00.000Z');
    const checkOut = store.recordScan({
      cardId: '04:AA:BB:CC:DD:EE:01',
      method: 'nfc',
      now: t2
    });
    assert.equal(checkOut.status, 'success');
    assert.equal(checkOut.action, 'check-out');
    assert.equal(checkOut.durationMinutes, 45);
  } finally {
    cleanup();
  }
});

test('rejects duplicate NFC card assignment across users', () => {
  const { store, cleanup } = createTempStore();
  try {
    store.createUser({
      employeeId: 'EMP-501',
      name: 'User One',
      cardId: '04:11:22:33:44:55:66'
    });

    assert.throws(
      () => store.createUser({
        employeeId: 'EMP-502',
        name: 'User Two',
        cardId: '04112233445566'
      }),
      /already linked/i
    );
  } finally {
    cleanup();
  }
});

test('returns unregistered status for unknown card and inactive status for disabled user', () => {
  const { store, cleanup } = createTempStore();
  try {
    const unknown = store.recordScan({ cardId: '04:99:88:77', method: 'nfc' });
    assert.equal(unknown.status, 'unregistered');

    store.createUser({
      employeeId: 'EMP-777',
      name: 'Inactive Member',
      cardId: '04:77:77:77',
      active: false
    });

    const inactive = store.recordScan({ cardId: '04:77:77:77', method: 'nfc' });
    assert.equal(inactive.status, 'inactive');
  } finally {
    cleanup();
  }
});

test('supports studentId, classSection, session tagging, and class filtering', () => {
  const { store, cleanup } = createTempStore();
  try {
    const student = store.createUser({
      studentId: 'STU-555',
      name: 'Riya Verma',
      classSection: 'CS-C',
      cardId: '04:55:66:77:88:99:00'
    });
    assert.equal(student.employeeId, 'STU-555');
    assert.equal(student.role, 'CS-C');

    const scan = store.recordScan({
      cardId: '04:55:66:77:88:99:00',
      method: 'nfc',
      session: 'CS-301 Algorithms'
    });
    assert.equal(scan.status, 'success');
    assert.equal(scan.log.session, 'CS-301 Algorithms');

    const filtered = store.getLogs({ classSection: 'CS-C' });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].userName, 'Riya Verma');
  } finally {
    cleanup();
  }
});

test('logsToCsv formats headers and escapes commas and formula triggers', () => {
  const csv = logsToCsv([
    {
      id: 'log_1',
      date: '2026-12-14',
      timestamp: '2026-12-14T09:00:00.000Z',
      employeeId: 'STU-1',
      userName: '=SUM(A1:A2), Doe',
      userRole: 'CS-A',
      session: 'Morning Roll Call',
      cardId: '04:AA:BB',
      action: 'check-in',
      method: 'nfc',
      durationMinutes: null
    }
  ]);

  const lines = csv.split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Student ID \/ Roll No,Student Name,Class \/ Section,Subject \/ Session/);
  assert.match(lines[1], /"'=SUM\(A1:A2\), Doe"/);
});
