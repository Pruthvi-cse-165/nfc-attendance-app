/**
 * Web NFC (NDEFReader) + QR Camera Scanner + Capability Detection
 */

export function getDeviceCapabilities() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isSecure = window.isSecureContext;
  const hasWebNfc = 'NDEFReader' in window;
  const hasBarcodeDetector = 'BarcodeDetector' in window;
  const hasCamera = Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  let nfcReason = '';
  if (!isSecure) {
    nfcReason = 'Web NFC requires HTTPS (or localhost). Current page is not in a secure context.';
  } else if (!hasWebNfc) {
    if (isIOS) {
      nfcReason = 'iOS Safari does not support Web NFC. Use Manual ID or QR Scan below.';
    } else if (!isAndroid) {
      nfcReason = 'Web NFC is available on Chrome for Android (89+). Use Manual ID, QR, or Demo Tap below.';
    } else {
      nfcReason = 'This browser does not expose NDEFReader. Try Chrome on Android or use Manual ID / QR below.';
    }
  }

  return {
    isIOS,
    isAndroid,
    isSecure,
    hasWebNfc,
    canUseNfc: isSecure && hasWebNfc,
    hasBarcodeDetector,
    hasCamera,
    nfcReason
  };
}

/**
 * Decode NDEFMessage records into readable strings and extract an identifier if present.
 */
export function parseNdefMessage(message) {
  if (!message || !Array.isArray(message.records)) {
    return { payloadText: '', parsedId: '', records: [] };
  }

  const decoded = [];
  for (const record of message.records) {
    try {
      const encoding = record.encoding || 'utf-8';
      const decoder = new TextDecoder(encoding);

      if (record.recordType === 'text') {
        const text = decoder.decode(record.data).trim();
        decoded.push({ type: 'text', value: text });
      } else if (record.recordType === 'url' || record.recordType === 'absolute-url') {
        const urlStr = decoder.decode(record.data).trim();
        decoded.push({ type: 'url', value: urlStr });
      } else if (record.recordType === 'mime') {
        const mimeText = decoder.decode(record.data).trim();
        decoded.push({ type: 'mime', value: mimeText, mediaType: record.mediaType });
      } else if (record.data) {
        const fallbackText = new TextDecoder('utf-8').decode(record.data).trim();
        if (fallbackText) {
          decoded.push({ type: record.recordType || 'unknown', value: fallbackText });
        }
      }
    } catch {
      // Ignore unreadable binary record
    }
  }

  let parsedId = '';
  for (const item of decoded) {
    if (!item.value) continue;
    if (item.value.startsWith('{') && item.value.endsWith('}')) {
      try {
        const obj = JSON.parse(item.value);
        parsedId = String(obj.cardId || obj.employeeId || obj.userId || obj.id || '').trim();
        if (parsedId) break;
      } catch {
        // Not valid JSON, fall back to raw string
      }
    }
    if (item.type === 'url') {
      try {
        const url = new URL(item.value);
        const paramId = url.searchParams.get('id') || url.searchParams.get('card') || url.searchParams.get('uid');
        parsedId = (paramId || url.pathname.split('/').filter(Boolean).pop() || '').trim();
        if (parsedId) break;
      } catch {
        parsedId = item.value;
        break;
      }
    }
    parsedId = item.value;
    break;
  }

  return {
    payloadText: decoded.map((d) => d.value).filter(Boolean).join(' | '),
    parsedId,
    records: decoded
  };
}

export class NfcScanner {
  constructor() {
    this.controller = null;
    this.isScanning = false;
  }

  async start({ onReading, onError, onStateChange }) {
    if (this.isScanning) return;
    if (!('NDEFReader' in window)) {
      throw new Error('Web NFC (NDEFReader) is not supported on this browser.');
    }
    if (!window.isSecureContext) {
      throw new Error('Web NFC requires a secure HTTPS context.');
    }

    this.controller = new AbortController();
    const reader = new window.NDEFReader();

    reader.addEventListener('reading', (event) => {
      const serialNumber = (event.serialNumber || '').trim();
      const { payloadText, parsedId } = parseNdefMessage(event.message);
      if (onReading) {
        onReading({
          serialNumber,
          payload: parsedId || payloadText,
          rawPayload: payloadText
        });
      }
    });

    reader.addEventListener('readingerror', () => {
      if (onError) {
        onError(new Error('Could not read NFC tag. Hold card steady and try again.'));
      }
    });

    await reader.scan({ signal: this.controller.signal });
    this.isScanning = true;
    if (onStateChange) onStateChange(true);
  }

  stop(onStateChange) {
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
    this.isScanning = false;
    if (onStateChange) onStateChange(false);
  }

  /**
   * Capture a single NFC card tap (used in Admin to link a card to a user).
   */
  async scanOnce({ timeoutMs = 20000 } = {}) {
    if (!('NDEFReader' in window) || !window.isSecureContext) {
      throw new Error('Web NFC is unavailable on this device or non-HTTPS origin.');
    }

    const controller = new AbortController();
    const reader = new window.NDEFReader();

    return new Promise(async (resolve, reject) => {
      const timer = setTimeout(() => {
        controller.abort();
        reject(new Error('NFC card capture timed out.'));
      }, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        controller.abort();
      };

      reader.addEventListener('reading', (event) => {
        const serialNumber = (event.serialNumber || '').trim();
        const { parsedId, payloadText } = parseNdefMessage(event.message);
        cleanup();
        resolve({
          cardId: serialNumber || parsedId || payloadText,
          serialNumber,
          payload: parsedId || payloadText
        });
      });

      reader.addEventListener('readingerror', () => {
        cleanup();
        reject(new Error('Failed to read NFC tag. Try holding the card closer.'));
      });

      try {
        await reader.scan({ signal: controller.signal });
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }
}

export class QrScanner {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.stream = null;
    this.rafId = null;
    this.active = false;
  }

  async start({ onDetect, onError }) {
    if (this.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera access is not available in this browser.');
    }
    if (!('BarcodeDetector' in window)) {
      throw new Error('In-browser QR BarcodeDetector is not supported here. Use Manual ID entry instead.');
    }

    const detector = new window.BarcodeDetector({
      formats: ['qr_code', 'code_128', 'code_39', 'ean_13']
    });

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });

    this.videoEl.srcObject = this.stream;
    await this.videoEl.play();
    this.active = true;

    let lastScan = 0;
    const tick = async () => {
      if (!this.active) return;
      const now = Date.now();
      if (now - lastScan > 450 && this.videoEl.readyState >= 2) {
        lastScan = now;
        try {
          const codes = await detector.detect(this.videoEl);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            const raw = codes[0].rawValue.trim();
            this.stop();
            if (onDetect) onDetect(raw);
            return;
          }
        } catch (err) {
          if (onError) onError(err);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}
