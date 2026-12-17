/* ProTuner data layer — notes, tunings, temperaments (browser globals) */

const NoteNamesSharp = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const NoteNamesFlat = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

function noteName(midi, spelling = 'sharps') {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  const names = spelling === 'flats' ? NoteNamesFlat : NoteNamesSharp;
  return names[pc] + oct;
}
function noteFreq(midi, calibration = 440) {
  return calibration * Math.pow(2, (midi - 69) / 12);
}
function midiFromFreq(freq, calibration = 440) {
  return 69 + 12 * Math.log2(freq / calibration);
}
function centsBetween(freq, target) {
  return 1200 * Math.log2(freq / target);
}
function parseNote(text) {
  const s = String(text).trim();
  if (!s) return null;
  const letter = s[0].toUpperCase();
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
  if (base === undefined) return null;
  let i = 1, acc = 0;
  if (s[i] === '#' || s[i] === '♯') { acc = 1; i++; }
  else if (s[i] === 'b' || s[i] === '♭') { acc = -1; i++; }
  const oct = parseInt(s.slice(i), 10);
  if (isNaN(oct) || oct < 0 || oct > 8) return null;
  return (oct + 1) * 12 + base + acc;
}

/* ---- Temperaments: cent offset of each pitch class vs equal (C = 0) ---- */
const TEMPERAMENTS = {
  equal: {
    title: 'Равномерный (Equal)',
    desc: 'Стандартный строй, все полутоны равны.',
    offset: () => 0
  },
  just: {
    title: 'Чистый (Just)',
    desc: 'Интервалы из целых чисел, максимально чистые аккорды.',
    offset(pc) {
      const r = [1/1, 16/15, 9/8, 6/5, 5/4, 4/3, 45/32, 3/2, 8/5, 5/3, 9/5, 15/8];
      return 1200 * Math.log2(r[((pc % 12) + 12) % 12]);
    }
  },
  pythagorean: {
    title: 'Пифагорейский',
    desc: 'Построен на чистых квинтах 3:2.',
    offset(pc) { return fifthChain(pc, 1200 * Math.log2(3 / 2)); }
  },
  meantone: {
    title: 'Среднетоновый (Meantone)',
    desc: 'Уменьшенные синтонические коммы, тёплые терции.',
    offset(pc) { return fifthChain(pc, 1200 * Math.log2(3 / 2) - (1200 * Math.log2(5 / 4)) / 4); }
  },
  pureFifth: {
    title: 'Чистые квинты',
    desc: 'Квинты 3:2, терции пифагорейские.',
    offset(pc) { return fifthChain(pc, 1200 * Math.log2(3 / 2)); }
  }
};
function fifthChain(pc, fifthCents) {
  const chain = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const result = new Array(12).fill(0);
  chain.forEach((p, i) => { result[p] = i * fifthCents - Math.floor(i / 7) * 1200; });
  return result[((pc % 12) + 12) % 12];
}

/* ---- Built-in tunings ---- */
const BUILTIN_TUNINGS = [
  { name: 'Гитара — Стандарт', strings: [40, 45, 50, 55, 59, 64] },
  { name: 'Гитара — Half Step Down', strings: [39, 44, 49, 54, 58, 63] },
  { name: 'Гитара — Whole Step Down', strings: [38, 43, 48, 53, 57, 62] },
  { name: 'Гитара — Drop D', strings: [38, 45, 50, 55, 59, 64] },
  { name: 'Гитара — Drop C', strings: [36, 43, 48, 53, 57, 62] },
  { name: 'Гитара — DADGAD', strings: [38, 45, 50, 55, 57, 62] },
  { name: 'Гитара — Open D', strings: [38, 45, 50, 54, 57, 62] },
  { name: 'Гитара — Open G', strings: [38, 43, 50, 55, 59, 62] },
  { name: 'Бас — Стандарт 4', strings: [28, 33, 38, 43] },
  { name: 'Бас — Стандарт 5', strings: [28, 33, 38, 43, 48] },
  { name: 'Бас — Drop D', strings: [26, 33, 38, 43] },
  { name: 'Бас — Half Step Down', strings: [27, 32, 37, 42] },
  { name: 'Укулеле — GCEA', strings: [55, 60, 64, 69] },
  { name: 'Укулеле — D tuning', strings: [62, 66, 69, 74] },
  { name: 'Скрипка', strings: [55, 62, 69, 76] },
  { name: 'Альт', strings: [48, 55, 62, 69] },
  { name: 'Виолончель', strings: [36, 43, 50, 57] },
  { name: 'Контрабас', strings: [28, 33, 38, 43] },
  { name: 'Банджо — Open G', strings: [55, 62, 67, 71, 43] },
  { name: 'Мандолина', strings: [57, 64, 69, 76] },
  { name: 'Карманная гитара', strings: [55, 59, 62, 67] }
];
BUILTIN_TUNINGS.forEach((t, i) => { t.id = 'builtin-' + i; t.isCustom = false; });

/* ---- Defaults ---- */
const DEFAULT_SETTINGS = {
  calibration: 440,
  temperament: 'equal',
  spelling: 'sharps',
  tuningId: 'builtin-0',
  customTunings: [],
  autoDetect: true,
  referenceTone: false,
  strobe: false,
  sensitivity: 0.5,
  history: []
};
