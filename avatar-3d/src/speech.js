import { clamp, lerp } from './avatar/geometry.js';

/*
 * Drives the avatar's mouth from three sources:
 *   - text spoken with the browser's speech synthesis (visemes guessed from letters)
 *   - a silent fallback when no voice is available (same visemes, timed by length)
 *   - the microphone (mouth follows loudness)
 */

const REST = { open: 0, wide: 0, round: 0, dur: 0.09 };
const V = (open, wide, round, dur = 0.085) => ({ open, wide, round, dur });

const LATIN = {
  a: V(0.95, 0.25, 0), e: V(0.5, 0.8, 0), i: V(0.3, 1, 0), o: V(0.7, 0, 0.9), u: V(0.35, 0, 1),
  m: V(0, 0, 0), b: V(0, 0, 0), p: V(0, 0, 0),
  f: V(0.12, 0.3, 0), v: V(0.12, 0.3, 0), w: V(0.25, 0, 1), y: V(0.3, 0.8, 0),
  s: V(0.18, 0.7, 0), z: V(0.18, 0.7, 0), t: V(0.22, 0.4, 0), d: V(0.25, 0.4, 0),
  l: V(0.4, 0.3, 0), r: V(0.3, 0.1, 0.4), n: V(0.25, 0.3, 0),
};
// Devanagari vowel signs and independent vowels
const DEV_VOWEL = {
  'ा': V(1, 0.2, 0, 0.12), 'आ': V(1, 0.2, 0, 0.13), 'अ': V(0.7, 0.2, 0, 0.1),
  'ि': V(0.3, 1, 0), 'ी': V(0.3, 1, 0, 0.12), 'इ': V(0.3, 1, 0), 'ई': V(0.3, 1, 0, 0.12),
  'े': V(0.5, 0.8, 0, 0.11), 'ै': V(0.7, 0.6, 0, 0.12), 'ए': V(0.5, 0.8, 0, 0.11), 'ऐ': V(0.7, 0.6, 0, 0.12),
  'ु': V(0.3, 0, 1), 'ू': V(0.3, 0, 1, 0.12), 'उ': V(0.3, 0, 1), 'ऊ': V(0.3, 0, 1, 0.12),
  'ो': V(0.65, 0, 0.9, 0.12), 'ौ': V(0.75, 0, 0.7, 0.12), 'ओ': V(0.65, 0, 0.9, 0.12), 'औ': V(0.75, 0, 0.7, 0.12),
  'ं': V(0.1, 0, 0, 0.06), 'ँ': V(0.2, 0, 0, 0.05), '्': null,
};
const DEV_LIPS = 'पफबभम';

function visemesFor(text) {
  const out = [];
  for (const raw of text) {
    const ch = raw.toLowerCase();
    if (/\s/.test(ch)) { out.push({ ...REST, dur: 0.06 }); continue; }
    if (/[.,!?;:।\-—]/.test(ch)) { out.push({ ...REST, dur: 0.22 }); continue; }
    if (LATIN[ch]) { out.push(LATIN[ch]); continue; }
    if (ch in DEV_VOWEL) {
      const v = DEV_VOWEL[ch];
      // a vowel sign replaces the inherent "a" of the consonant before it
      if (out.length && out[out.length - 1].inherent) out.pop();
      if (v) out.push(v);
      continue;
    }
    if (ch >= 'क' && ch <= 'ह') {
      out.push(DEV_LIPS.includes(ch) ? V(0, 0, 0, 0.06) : V(0.2, 0.3, 0, 0.05));
      out.push({ ...V(0.6, 0.2, 0, 0.09), inherent: true });
      continue;
    }
    if (/[a-z0-9]/.test(ch)) out.push(V(0.3, 0.3, 0, 0.07));
  }
  out.push({ ...REST, dur: 0.15 });
  return out;
}

export class Speech {
  constructor(avatar) {
    this.avatar = avatar;
    this.queue = null;       // { visemes, i, t, charAt[] }
    this.target = { open: 0, wide: 0, round: 0 };
    this.babble = false;
    this.mic = null;
    this.onState = () => {};
    this.onText = () => {};
    this.voices = [];
    this.synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (this.synth) {
      const load = () => { this.voices = this.synth.getVoices(); };
      load();
      this.synth.addEventListener?.('voiceschanged', load);
    }
  }

  get speaking() { return !!this.queue || this.babble; }

  pickVoice(text) {
    const hindi = /[ऀ-ॿ]/.test(text);
    const want = hindi ? ['hi-IN', 'hi'] : ['en-IN', 'en-GB', 'en-US', 'en'];
    for (const w of want) {
      const v = this.voices.find((x) => x.lang.replace('_', '-').toLowerCase().startsWith(w.toLowerCase()));
      if (v) return v;
    }
    return null;
  }

  /** Speak `text` aloud (if the browser can) and lip-sync to it. Resolves when done. */
  speak(text) {
    text = String(text || '').trim();
    this.stop();
    if (!text) return Promise.resolve();
    const visemes = visemesFor(text);
    // character offset at which each viseme starts, for re-syncing on word boundaries
    this.queue = { visemes, i: 0, t: 0, text, scale: 1 };
    this.avatar.talking = true;
    this.onText(text);
    this.onState(true);

    return new Promise((resolve) => {
      const finish = () => {
        if (this.queue && this.queue.text !== text) return resolve();
        this.queue = null;
        this.babble = false;
        this.avatar.talking = !!this.mic;
        this.onState(false);
        this.onText('');
        resolve();
      };
      this.finish = finish;
      const voice = this.synth ? this.pickVoice(text) : null;
      if (!this.synth || !voice) {
        // silent mode: the viseme timeline alone decides when we are done
        this.queue.silent = true;
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.pitch = 0.85;
      u.rate = 1;
      const total = visemes.length;
      u.onboundary = (ev) => {
        if (!this.queue || ev.name === 'sentence') return;
        // jump the mouth to the word the voice just reached
        const frac = ev.charIndex / Math.max(1, text.length);
        this.queue.i = Math.min(total - 1, Math.floor(frac * total));
        this.queue.t = 0;
      };
      u.onend = finish;
      u.onerror = () => { if (this.queue) this.queue.silent = true; };
      this.utterance = u; // keep a reference so it is not garbage collected mid-speech
      this.synth.speak(u);
    });
  }

  stop() {
    if (this.synth) this.synth.cancel();
    if (this.queue || this.babble) {
      this.queue = null;
      this.babble = false;
      this.avatar.talking = !!this.mic;
      this.onState(false);
      this.onText('');
    }
  }

  async toggleMic() {
    if (this.mic) {
      this.mic.stream.getTracks().forEach((t) => t.stop());
      this.mic.ctx.close();
      this.mic = null;
      this.avatar.talking = this.speaking;
      return false;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.5;
    ctx.createMediaStreamSource(stream).connect(an);
    this.mic = { stream, ctx, an, time: new Float32Array(an.fftSize), freq: new Uint8Array(an.frequencyBinCount), level: 0 };
    return true;
  }

  update(dt) {
    const tg = this.target;
    let rate = 26;
    if (this.queue) {
      const q = this.queue;
      q.t += dt;
      while (q.i < q.visemes.length && q.t > q.visemes[q.i].dur) { q.t -= q.visemes[q.i].dur; q.i++; }
      if (q.i >= q.visemes.length) {
        if (q.silent) { this.finish && this.finish(); }
        else { this.queue = null; this.babble = true; } // voice still going: keep the mouth moving
      } else {
        const v = q.visemes[q.i];
        tg.open = v.open; tg.wide = v.wide; tg.round = v.round;
      }
    } else if (this.babble) {
      const t = performance.now() / 1000;
      tg.open = 0.25 + 0.45 * Math.abs(Math.sin(t * 9.1) * Math.sin(t * 2.7 + 1));
      tg.wide = 0.5 * Math.max(0, Math.sin(t * 5.3));
      tg.round = 0.5 * Math.max(0, Math.sin(t * 3.7 + 2));
    } else if (this.mic) {
      const m = this.mic;
      m.an.getFloatTimeDomainData(m.time);
      let sum = 0;
      for (let i = 0; i < m.time.length; i++) sum += m.time[i] * m.time[i];
      const rms = Math.sqrt(sum / m.time.length);
      m.level = lerp(m.level, clamp((rms - 0.012) * 11), 0.5);
      // brighter sound -> wider mouth, duller -> rounder
      m.an.getByteFrequencyData(m.freq);
      let num = 0, den = 0;
      for (let i = 2; i < 120; i++) { num += i * m.freq[i]; den += m.freq[i]; }
      const centroid = den > 0 ? num / den : 30;
      tg.open = m.level;
      tg.wide = m.level * clamp((centroid - 28) / 30);
      tg.round = m.level * clamp((28 - centroid) / 18);
      this.avatar.talking = m.level > 0.06 || this.avatar.talking && m.level > 0.02;
      rate = 30;
    } else {
      tg.open = tg.wide = tg.round = 0;
      rate = 16;
    }
    const k = 1 - Math.exp(-rate * dt);
    const m = this.avatar.speechMouth;
    m.open = lerp(m.open, tg.open, k);
    m.wide = lerp(m.wide, tg.wide, k);
    m.round = lerp(m.round, tg.round, k);
  }
}
