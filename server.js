const express = require('express');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { AttendanceStore } = require('./lib/store');
const { logsToCsv } = require('./lib/csv');

function getLanIpv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

function getOrCreateHttpsCredentials(certDir, lanIps) {
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath, 'utf8'),
      cert: fs.readFileSync(certPath, 'utf8')
    };
  }

  fs.mkdirSync(certDir, { recursive: true });

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...lanIps.map((ip) => ({ type: 7, ip }))
  ];

  const selfsigned = require('selfsigned');
  const pems = selfsigned.generate(
    [{ name: 'commonName', value: 'PulseNFC Local Dev' }],
    {
      days: 365,
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [
        { name: 'basicConstraints', cA: true },
        { name: 'subjectAltName', altNames }
      ]
    }
  );

  fs.writeFileSync(keyPath, pems.private, 'utf8');
  fs.writeFileSync(certPath, pems.cert, 'utf8');

  return {
    key: pems.private,
    cert: pems.cert
  };
}

function createApp(store) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      mode: 'server',
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/state', (req, res) => {
    res.json(store.getState(req.query.date));
  });

  app.get('/api/users', (req, res) => {
    res.json({ users: store.getUsers() });
  });

  app.post('/api/users', (req, res, next) => {
    try {
      const user = store.createUser(req.body || {});
      res.status(201).json({ user });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/users/:id', (req, res, next) => {
    try {
      const user = store.updateUser(req.params.id, req.body || {});
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/users/:id', (req, res, next) => {
    try {
      const removed = store.deleteUser(req.params.id);
      res.json({ removed });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/scan', (req, res, next) => {
    try {
      const result = store.recordScan(req.body || {});
      const statusCode = result.status === 'success'
        ? 201
        : result.status === 'cooldown'
          ? 429
          : result.status === 'unregistered'
            ? 404
            : 403;
      res.status(statusCode).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/logs', (req, res) => {
    const logs = store.getLogs({
      date: req.query.date,
      userId: req.query.userId,
      action: req.query.action,
      classSection: req.query.classSection,
      search: req.query.search
    });
    res.json({ logs });
  });

  app.get('/api/logs/export.csv', (req, res) => {
    const logs = store.getLogs({
      date: req.query.date,
      userId: req.query.userId,
      action: req.query.action,
      classSection: req.query.classSection,
      search: req.query.search
    });
    const csv = logsToCsv(logs);
    const label = req.query.date && req.query.date !== 'all' ? req.query.date : 'all';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${label}.csv"`);
    res.send(csv);
  });

  app.delete('/api/logs', (req, res) => {
    res.json(store.clearLogs());
  });

  app.put('/api/settings', (req, res, next) => {
    try {
      const settings = store.updateSettings(req.body || {});
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/reset-demo', (req, res) => {
    const data = store.resetDemo();
    res.json({ ok: true, ...data });
  });

  app.use(express.static(path.join(__dirname, 'public')));

  app.use((err, _req, res, _next) => {
    const status = err.statusCode || 500;
    res.status(status).json({ error: err.message || 'Internal server error' });
  });

  return app;
}

function getDefaultDbPath() {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    return path.join(os.tmpdir(), 'pulsenfc-db.json');
  }
  return path.join(__dirname, 'data', 'db.json');
}

const defaultStore = new AttendanceStore(getDefaultDbPath());
const app = createApp(defaultStore);

if (require.main === module) {
  const useHttps = process.argv.includes('--https') || process.env.HTTPS === 'true';
  const port = Number(process.env.PORT || (useHttps ? 3443 : 3000));
  const lanIps = getLanIpv4Addresses();

  if (useHttps) {
    const credentials = getOrCreateHttpsCredentials(path.join(__dirname, 'certs'), lanIps);
    https.createServer(credentials, app).listen(port, '0.0.0.0', () => {
      console.log('\nPulseNFC Attendance (HTTPS) running:');
      console.log(`  Local:   https://localhost:${port}`);
      for (const ip of lanIps) {
        console.log(`  Network: https://${ip}:${port}`);
      }
      console.log('\nNote: Web NFC requires HTTPS. For self-signed certs, accept the browser warning once, or use cloudflared/ngrok/Firebase Hosting for a trusted cert.\n');
    });
  } else {
    http.createServer(app).listen(port, '0.0.0.0', () => {
      console.log('\nPulseNFC Attendance (HTTP) running:');
      console.log(`  Local:   http://localhost:${port}`);
      for (const ip of lanIps) {
        console.log(`  Network: http://${ip}:${port}`);
      }
      console.log('\nTip: Web NFC works on http://localhost for local debugging, or run `npm run start:https` / tunnel over HTTPS for mobile devices.\n');
    });
  }
}

app.createApp = createApp;
app.getLanIpv4Addresses = getLanIpv4Addresses;

module.exports = app;
