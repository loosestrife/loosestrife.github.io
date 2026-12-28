// Procedural Web Audio SFX Engine (no external audio files required)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, duration, type = 'triangle', gainVal = 0.14, delay = 0, endFreq = null) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playStep() {
    this.tone(240, 0.08, 'triangle', 0.12, 0, 360);
  }

  playJump() {
    this.tone(220, 0.14, 'square', 0.08, 0, 520);
  }

  playMelee() {
    this.tone(180, 0.09, 'sawtooth', 0.11, 0, 90);
  }

  playBarrelThrow() {
    this.tone(310, 0.12, 'triangle', 0.12, 0, 170);
  }

  playHit() {
    this.tone(140, 0.11, 'sawtooth', 0.16, 0, 55);
    this.tone(420, 0.06, 'square', 0.08, 0.01, 180);
  }

  playBarrelSmash() {
    this.tone(120, 0.16, 'sawtooth', 0.18, 0, 42);
    this.tone(260, 0.08, 'square', 0.1, 0.02, 70);
  }

  playKO() {
    this.tone(320, 0.15, 'sawtooth', 0.15, 0, 120);
    this.tone(220, 0.25, 'triangle', 0.15, 0.12, 75);
  }

  playCapture() {
    this.tone(392, 0.11, 'triangle', 0.14, 0);
    this.tone(494, 0.11, 'triangle', 0.14, 0.09);
    this.tone(587, 0.18, 'triangle', 0.16, 0.18);
  }

  playGanked() {
    this.tone(311, 0.18, 'sawtooth', 0.15, 0, 290);
    this.tone(233, 0.28, 'sawtooth', 0.16, 0.16, 180);
    this.tone(155, 0.35, 'sawtooth', 0.16, 0.36, 110);
  }

  playConsecrate() {
    const notes = [261.6, 329.6, 392.0, 523.2];
    notes.forEach((n, i) => this.tone(n, 0.25, 'triangle', 0.13, i * 0.1));
  }

  playVictory() {
    const notes = [392, 523.2, 659.2, 784, 659.2, 1046.5];
    notes.forEach((n, i) => this.tone(n, 0.22, 'triangle', 0.15, i * 0.11));
  }
}

export const sfx = new SoundEngine();
