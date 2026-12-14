const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { AttendanceStore } = require('../lib/store');
const { createApp } = require('../server');

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsenfc-api-'));
  const store = new AttendanceStore(path.join(tmpDir, 'db.json'));
  const app = createApp(store);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    cleanup: async () => {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test('HTTP API: user registration, NFC scan, cooldown 429, and CSV export', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const createRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: 'EMP-300',
        name: 'Elena Rostova',
        role: 'Security',
        cardId: '04:DE:AD:BE:EF:00:01'
      })
    });
    assert.equal(createRes.status, 201);

    const scan1 = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId: '04:DE:AD:BE:EF:00:01', method: 'nfc' })
    });
    assert.equal(scan1.status, 201);
    const scan1Json = await scan1.json();
    assert.equal(scan1Json.action, 'check-in');

    // Immediate rescan hits cooldown (429)
    const scan2 = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId: '04deadbeef0001', method: 'nfc' })
    });
    assert.equal(scan2.status, 429);
    const scan2Json = await scan2.json();
    assert.equal(scan2Json.status, 'cooldown');

    const csvRes = await fetch(`${baseUrl}/api/logs/export.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type'), /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /Elena Rostova/);
  } finally {
    await cleanup();
  }
});

test('server.js exports callable Express app using tmpdir on Vercel', async () => {
  const prevVercel = process.env.VERCEL;
  const prevDbPath = process.env.DB_PATH;
  const tmpDb = path.join(os.tmpdir(), 'pulsenfc-db.json');
  if (fs.existsSync(tmpDb)) fs.rmSync(tmpDb, { force: true });

  process.env.VERCEL = '1';
  delete process.env.DB_PATH;
  delete require.cache[require.resolve('../server')];

  const app = require('../server');
  assert.equal(typeof app, 'function');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);

    const stateRes = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(stateRes.status, 200);
    assert.equal(fs.existsSync(tmpDb), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (fs.existsSync(tmpDb)) fs.rmSync(tmpDb, { force: true });
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    delete require.cache[require.resolve('../server')];
  }
});
