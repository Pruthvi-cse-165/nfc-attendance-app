/**
 * OPTIONAL FIREBASE FIRESTORE ADAPTER (Reference Template)
 * ---------------------------------------------------------
 * By default, PulseNFC runs with the included Node/Express backend (shared LAN DB)
 * or automatic localStorage fallback when hosted statically.
 *
 * If you prefer a serverless Firebase Hosting + Cloud Firestore backend:
 * 1. Create a Firebase project and enable Cloud Firestore.
 * 2. Replace the firebaseConfig object below with your project's keys.
 * 3. Wire these helpers into public/js/api.js (replacing the localStorage branch).
 */

/*
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  addDoc,
  setDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT.appspot.com',
  messagingSenderId: 'YOUR_SENDER_ID',
  appId: 'YOUR_APP_ID'
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

export async function findUserByCardOrId(normalizedKey) {
  const usersSnap = await getDocs(collection(db, 'users'));
  return usersSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .find((u) =>
      (u.cardId || '').replace(/[:\s-]/g, '').toUpperCase() === normalizedKey ||
      (u.employeeId || '').replace(/[:\s-]/g, '').toUpperCase() === normalizedKey
    );
}

export async function getLatestUserLog(userId) {
  const q = query(
    collection(db, 'attendance_logs'),
    where('userId', '==', userId),
    orderBy('timestamp', 'desc'),
    limit(1)
  );
  const snap = await getDocs(q);
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

export async function writeAttendanceLog(logEntry) {
  const ref = await addDoc(collection(db, 'attendance_logs'), logEntry);
  return { id: ref.id, ...logEntry };
}
*/
