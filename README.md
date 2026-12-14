# PulseNFC — Mobile-First NFC Attendance Web App

A mobile-first web application for marking attendance using **Web NFC (`NDEFReader`)** on supported Android browsers, with **Manual ID entry**, **Camera QR/Barcode scanning**, and a **Quick Demo Tap Simulator** for unsupported browsers (such as iOS Safari and desktop browsers).

## Tech Stack

- **Frontend:** Vanilla HTML5, CSS3, ES Modules JavaScript (zero build step, mobile-first UI, Web Audio API chimes, `navigator.vibrate`, Web NFC `NDEFReader`, `BarcodeDetector` QR fallback).
- **Backend & Persistence:** Lightweight Node.js + Express REST API (`server.js`) with atomic JSON file storage (`data/db.json`) so multiple devices (e.g., an Android NFC kiosk phone and a desktop admin dashboard) share the same live attendance database.
- **Static / Serverless Compatibility:** If the frontend (`public/`) is deployed statically (e.g., Firebase Hosting or GitHub Pages) without the Node backend, `public/js/api.js` automatically falls back to browser `localStorage`. A reference Firebase Firestore adapter is also included in `public/js/firebase-adapter.example.js`.

---

## Key Features

1. **Web NFC Reading (`NDEFReader`)**
   - Reads both the NFC tag's unique `serialNumber` (UID) and NDEF payload records (`text`, `url`, JSON payloads, `mime`).
   - Normalizes card UIDs (case-insensitive, ignoring colons/hyphens/spaces) so `04:a2:3b:9c:12:4f:80` and `04A23B9C124F80` match reliably.
   - Includes a **"Tap NFC"** button inside the Admin user form to link a physical card to a user with one tap.
2. **Smart Attendance & Cooldown Logic**
   - Automatically toggles **Check-In** and **Check-Out** per user per day (or switchable to fixed Check-In / Check-Out mode).
   - Computes session duration on Check-Out.
   - Prevents duplicate scans within a configurable cooldown window (default **5 minutes**).
   - Plays distinct Web Audio API chimes + vibration + high-contrast status cards.
   - Unrecognized NFC cards display a **"Register & Link This Card"** shortcut.
3. **Admin & Logs Dashboard**
   - Daily summary counters (Registered, Checked In, Checked Out, Scans Today).
   - Filter logs by **Date**, **User**, **Event Type**, or **Search** text.
   - **Export to CSV** (RFC-4180 compliant with spreadsheet formula neutralization).
   - Register, edit, activate/deactivate, or delete users and link/unlink NFC cards.

---

## Quick Start

```bash
cd nfc-attendance-app
npm install
npm start
```

Open `http://localhost:3000` on your computer.

---

## Running Over HTTPS (Required for Web NFC on Mobile)

The **Web NFC API (`NDEFReader`)** only works in a **secure context (HTTPS)** (or `http://localhost` via USB debugging). On a real phone over Wi-Fi, you **must** serve the app over HTTPS.

### Option A: Built-in Self-Signed HTTPS Server (Fastest on Local Wi-Fi)

```bash
npm run start:https
```

1. The terminal prints your LAN URL, e.g. `https://192.168.1.42:3443`.
2. Open that URL in **Chrome on Android** (Android 89+ with NFC enabled in system settings).
3. Accept the self-signed certificate warning (`Advanced` -> `Proceed to ...`).
4. Tap **Start NFC Scan** and hold an NFC card (NTAG213/215/216, MIFARE Classic UID, etc.) to the back of your phone.

> Note: Some Android Chrome versions restrict Web NFC on untrusted self-signed certs. If `NDEFReader` is blocked by the self-signed warning, use **Option B** or **Option C** below for a browser-trusted HTTPS certificate.

### Option B: Trusted HTTPS Tunnel via Cloudflare Tunnel or ngrok (Recommended for Testing)

Start the regular HTTP server:
```bash
npm start
```

Then in a second terminal, expose port `3000` over a trusted HTTPS URL:

- **Cloudflare Tunnel (no account needed):**
  ```bash
  cloudflared tunnel --url http://localhost:3000
  ```
- **ngrok:**
  ```bash
  ngrok http 3000
  ```

Open the generated `https://...` URL on your Android phone in Chrome. Because it has a real trusted TLS certificate, Web NFC works immediately without certificate warnings.

### Option C: USB Debugging via `adb reverse` (Android + Chrome)

If your Android phone is connected via USB with USB Debugging enabled:
```bash
npm start
adb reverse tcp:3000 tcp:3000
```
Open `http://localhost:3000` in Chrome on your Android phone. `localhost` is treated as a secure context by Chrome, so Web NFC works directly.

### Option D: Deploy Static Frontend to Firebase Hosting (Production HTTPS)

If you want permanent HTTPS hosting:
1. Initialize Firebase Hosting pointing `public` directory to `nfc-attendance-app/public`.
2. Optionally wire `public/js/firebase-adapter.example.js` into `public/js/api.js` for Cloud Firestore multi-device sync.
3. Run `firebase deploy`.

---

## Running Tests

```bash
npm test
```
