const os = require('os');
const path = require('path');
const { AttendanceStore } = require('../lib/store');
const { createApp } = require('../server');

const dbPath =
  process.env.DB_PATH ||
  (process.env.VERCEL
    ? path.join(os.tmpdir(), 'pulsenfc-db.json')
    : path.join(__dirname, '..', 'data', 'db.json'));

const store = new AttendanceStore(dbPath);
const app = createApp(store);

module.exports = app;
