/**
 * Visual/Audio/Haptic feedback helper using Web Audio API & navigator.vibrate.
 */

class FeedbackEngine {
  constructor() {
    this.audioCtx = null;
    this.soundEnabled = localStorage.getItem('pulsenfc_sound') !== 'false';
    this.vibrateEnabled = localStorage.getItem('pulsenfc_vibrate') !== 'false';
  }

  _ensureContext() {
    if (!this.soundEnabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  unlockAudio() {
    this._ensureContext();
  }

  setSoundEnabled(enabled) {
    this.soundEnabled = Boolean(enabled);
    localStorage.setItem('pulsenfc_sound', String(this.soundEnabled));
  }

  setVibrateEnabled(enabled) {
    this.vibrateEnabled = Boolean(enabled);
    localStorage.setItem('pulsenfc_vibrate', String(this.vibrateEnabled));
  }

  _playToneSequence(notes) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const baseTime = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type || 'sine';
      osc.frequency.setValueAtTime(note.freq, baseTime + note.start);

      gain.gain.setValueAtTime(0.0001, baseTime + note.start);
      gain.gain.exponentialRampToValueAtTime(note.gain || 0.16, baseTime + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, baseTime + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(baseTime + note.start);
      osc.stop(baseTime + note.start + note.duration + 0.02);
    }
  }

  _vibrate(pattern) {
    if (this.vibrateEnabled && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported browsers
      }
    }
  }

  playCheckIn() {
    this._playToneSequence([
      { freq: 587.33, start: 0, duration: 0.11, type: 'sine' },
      { freq: 880.0, start: 0.1, duration: 0.18, type: 'sine' }
    ]);
    this._vibrate([45, 30, 65]);
  }

  playCheckOut() {
    this._playToneSequence([
      { freq: 783.99, start: 0, duration: 0.11, type: 'sine' },
      { freq: 523.25, start: 0.1, duration: 0.2, type: 'sine' }
    ]);
    this._vibrate([60, 40, 40]);
  }

  playCooldown() {
    this._playToneSequence([
      { freq: 440, start: 0, duration: 0.09, type: 'triangle', gain: 0.14 },
      { freq: 440, start: 0.12, duration: 0.09, type: 'triangle', gain: 0.14 }
    ]);
    this._vibrate([80, 50, 80]);
  }

  playError() {
    this._playToneSequence([
      { freq: 240, start: 0, duration: 0.16, type: 'sawtooth', gain: 0.1 },
      { freq: 190, start: 0.16, duration: 0.22, type: 'sawtooth', gain: 0.1 }
    ]);
    this._vibrate([160]);
  }
}

export const feedback = new FeedbackEngine();
