// Lightweight Web Audio API sound effects (no external audio assets needed)
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, duration: number, type: OscillatorType = 'sine', gain = 0.08, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const vol = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
  vol.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
  vol.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + delay + 0.015);
  vol.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);
  osc.connect(vol);
  vol.connect(ctx.destination);
  osc.start(ctx.currentTime + delay);
  osc.stop(ctx.currentTime + delay + duration + 0.02);
}

export function playTap(enabled: boolean) {
  if (!enabled) return;
  playTone(520, 0.06, 'triangle', 0.05);
}

export function playCorrect(enabled: boolean, streak = 1) {
  if (!enabled) return;
  const boost = Math.min(streak, 6) * 28;
  playTone(523.25 + boost, 0.14, 'triangle', 0.08, 0);
  playTone(659.25 + boost, 0.18, 'sine', 0.085, 0.07);
  if (streak >= 3) {
    playTone(783.99 + boost, 0.24, 'sine', 0.08, 0.14);
  }
}

export function playWrong(enabled: boolean) {
  if (!enabled) return;
  playTone(210, 0.14, 'sawtooth', 0.05, 0);
  playTone(170, 0.22, 'triangle', 0.055, 0.08);
}

export function playSwipe(enabled: boolean) {
  if (!enabled) return;
  playTone(340, 0.08, 'sine', 0.04);
}
