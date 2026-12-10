import * as AU from './audio.js';

/* =================================================================
   Гости и события — звук, синтезом в Web Audio (без файлов):
   • гармонь гармониста на ярмарке — свои простые плясовые наигрыши
     (мелодия + «бас-аккорд» на сильную и слабую доли), звучит из точки;
   • колокольчик падающей звезды;
   • короткие «ноты» событий (пришла посылка, желание загадано).
   Идёт в шины игры (audio.js: audioBus), поэтому слушается ползунков
   громкости и выключателей музыки и звуков.
   ================================================================= */

const ctx = () => { const c = AU.getCtx && AU.getCtx(); return c && c.state === 'running' ? c : null; };
const bus = name => (AU.audioBus ? AU.audioBus(name) : null);
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

/* ---------- колокольчик ---------- */
function bell(c, out, t, f, vol, dur = 2.2) {
  for (const [k, a] of [[1, 1], [2.76, 0.35], [5.4, 0.15]]) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = f * k;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * a, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur / k ** 0.3);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.1);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  }
}
export function chime(kind = 'star') {
  const c = ctx(), out = bus('sfx'); if (!c || !out) return;
  const t = c.currentTime + 0.02;
  const seq = kind === 'star' ? [88, 92, 95, 100] : kind === 'wish' ? [84, 88, 91, 96] : kind === 'parcel' ? [79, 84] : [84, 91];
  seq.forEach((m, i) => bell(c, out, t + i * (kind === 'star' ? 0.11 : 0.09), mtof(m), kind === 'star' ? 0.05 : 0.06, kind === 'star' ? 2.8 : 1.6));
}

/* ---------- гармонь ---------- */
// наигрыши: пары [нота MIDI | null — пауза, длительность в долях]; аккорды по тактам (2/4)
const TUNES = [
  { // «Плясовая» — соль мажор
    bpm: 118, key: 0,
    mel: [[71, .5], [74, .5], [79, .5], [74, .5], [78, .5], [76, .5], [74, .5], [72, .5], [71, .5], [67, .5], [71, .5], [74, .5], [72, .5], [71, .5], [69, 1],
      [71, .5], [74, .5], [79, .5], [74, .5], [76, .5], [79, .5], [76, .5], [72, .5], [74, .5], [72, .5], [71, .5], [69, .5], [67, 1], [null, 1]],
    ch: ['G', 'D', 'G', 'D', 'G', 'C', 'D', 'G'],
    mel2: [[76, .5], [76, .5], [76, .5], [74, .5], [74, .5], [71, .5], [67, .5], [71, .5], [69, .5], [71, .5], [72, .5], [69, .5], [71, 1], [67, 1],
      [76, .5], [79, .5], [76, .5], [72, .5], [74, .5], [71, .5], [74, .5], [79, .5], [78, .5], [76, .5], [74, .5], [72, .5], [79, 1], [null, 1]],
    ch2: ['C', 'G', 'D', 'G', 'C', 'G', 'D', 'G'],
  },
  { // «Вечёрка» — помедленнее, ре мажор
    bpm: 100, key: 0,
    mel: [[74, 1], [78, .5], [81, .5], [83, .5], [81, .5], [78, 1], [76, .5], [78, .5], [79, .5], [76, .5], [74, 1], [null, 1],
      [74, .5], [76, .5], [78, .5], [79, .5], [81, 1], [78, 1], [79, .5], [76, .5], [73, .5], [76, .5], [74, 1], [null, 1]],
    ch: ['D', 'D', 'A', 'D', 'D', 'D', 'A', 'D'],
    mel2: [[81, .5], [83, .5], [81, .5], [79, .5], [78, 1], [74, 1], [79, .5], [78, .5], [76, .5], [74, .5], [73, 1], [69, 1],
      [74, .5], [78, .5], [81, .5], [86, .5], [83, 1], [81, 1], [79, .5], [76, .5], [73, .5], [76, .5], [74, 1], [null, 1]],
    ch2: ['D', 'D', 'G', 'A', 'D', 'G', 'A', 'D'],
  },
];
const CH = { G: [43, [55, 59, 62]], C: [48, [55, 60, 64]], D: [50, [54, 57, 62]], A: [45, [57, 61, 64]] };

export function makeAccordion() {
  let out = null, pan = null, gain = null, wantOn = false, level = 0;
  let tune = 0, part = 0, idx = 0, beat = 0, next = 0, rest = 0, playing = false;
  const pos = { x: 0, y: 1.1, z: 0 };
  function graph(c) {
    if (out) return true;
    const dst = bus('mus'); if (!dst) return false;
    gain = c.createGain(); gain.gain.value = 0;
    const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2600; tone.Q.value = 0.6;
    // мехи: лёгкое «дыхание» громкости
    const trem = c.createGain(); trem.gain.value = 0.9;
    const lfo = c.createOscillator(), lfoG = c.createGain(); lfo.frequency.value = 5.2; lfoG.gain.value = 0.07; lfo.connect(lfoG); lfoG.connect(trem.gain); lfo.start();
    pan = c.createPanner(); pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 3.2; pan.rolloffFactor = 1.25; pan.maxDistance = 60;
    out = tone; tone.connect(trem); trem.connect(gain); gain.connect(pan); pan.connect(dst);
    return true;
  }
  function reed(c, t, m, d, vol) {   // язычок гармони: две чуть расстроенные пилы и квадрат октавой ниже
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.025); g.gain.setValueAtTime(vol, t + Math.max(0.03, d - 0.06)); g.gain.linearRampToValueAtTime(0, t + d);
    g.connect(out);
    const f = mtof(m), oscs = [['sawtooth', f * 1.0035, 0.5], ['sawtooth', f * 0.9965, 0.5], ['square', f / 2, 0.22]];
    oscs.forEach(([type, fr, a], i) => {
      const o = c.createOscillator(), og = c.createGain(); o.type = type; o.frequency.value = fr; og.gain.value = a;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + d + 0.02);
      o.onended = () => { o.disconnect(); og.disconnect(); if (i === oscs.length - 1) g.disconnect(); };
    });
  }
  function schedule(c) {
    const T = TUNES[tune], sec = 60 / T.bpm, mel = part < 2 ? T.mel : T.mel2, chords = part < 2 ? T.ch : T.ch2;   // A A B B
    while (next < c.currentTime + 0.35) {
      if (rest > 0) { next += rest; rest = 0; continue; }
      const [m, d] = mel[idx], t = next, dur = d * sec;
      if (m !== null) reed(c, t, m + T.key, dur * 0.92, 0.085);
      // аккомпанемент на каждую долю: бас — на сильную, аккорд — на слабую (по половинке доли)
      for (let b = beat; b < beat + d - 1e-6; b += 0.5) {
        const bar = Math.floor(b / 2) % chords.length, ch = CH[chords[bar]], tt = t + (b - beat) * sec, off = (b % 1) > 0.25;
        if (!off) reed(c, tt, ch[0] + ((Math.floor(b) % 2) ? 7 : 0), sec * 0.42, 0.06);
        else for (const n of ch[1]) reed(c, tt, n, sec * 0.3, 0.022);
      }
      beat += d; next += dur; idx++;
      if (idx >= mel.length) {
        idx = 0; beat = 0; part++;
        if (part > 3) { part = 0; tune = (tune + 1) % TUNES.length; rest = 4 + Math.random() * 5; if (!wantOn) { playing = false; return; } }
        return schedule(c);   // новая часть — своя мелодия и аккорды
      }
    }
  }
  return {
    pos,
    // включить/выключить (выключение — доигрываем до конца наигрыша)
    set(on) { wantOn = !!on; },
    get playing() { return playing && wantOn; },
    // мехи для анимации: 0..1 (растянуты/сжаты), меняется по тактам
    bellows() { const c = ctx(); if (!c || !playing) return 0.5; const T = TUNES[tune]; return 0.5 + 0.5 * Math.sin((c.currentTime) * Math.PI * T.bpm / 120); },
    update(dt) {
      const c = ctx(); if (!c || !graph(c)) return;
      if (pan.positionX) { pan.positionX.value = pos.x; pan.positionY.value = pos.y; pan.positionZ.value = pos.z; } else pan.setPosition(pos.x, pos.y, pos.z);
      level += ((wantOn ? 1 : 0) - level) * Math.min(1, dt * 1.5);
      gain.gain.setTargetAtTime(level * 0.9, c.currentTime, 0.1);
      if (wantOn && !playing) { playing = true; next = c.currentTime + 0.1; idx = 0; beat = 0; part = 0; rest = 0; }
      if (playing) { if (next < c.currentTime - 0.5) next = c.currentTime + 0.05; schedule(c); }
    },
    stop() { wantOn = false; playing = false; level = 0; if (gain) gain.gain.value = 0; },
  };
}
