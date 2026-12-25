/* Nirma Smart Attendance: a coder's desk in three.js, and a rubber duck with opinions about your leaves.
   The laptop's and the phone's screens are drawn on canvases. Scrolling picks the scene. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = document.documentElement, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mq = matchMedia('(max-width: 760px), (max-width: 1100px) and (orientation: portrait)'), handy = () => mq.matches;
const now = () => performance.now() / 1000, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), ease = v => { v = clamp(v); return v * v * (3 - 2 * v); };

/* ───────── the maths, in whole numbers so nothing is lost to rounding */
const leaves = (p, t, goal) => 100 * p < goal * t || !t ? 0 : Math.floor((100 * p - goal * t) / goal);
const needed = (p, t, goal) => 100 * p >= goal * t ? 0 : Math.ceil((goal * t - 100 * p) / (100 - goal));
const pct = (p, t) => t ? Math.round(p / t * 10000) / 100 : 0;
const moodOf = (p, t, goal) => !t ? 'edge' : 100 * p < goal * t ? 'low' : leaves(p, t, goal) ? 'safe' : 'edge';

const st = { scene: 'hero', at: now(), p: 24, t: 25, goal: 85, mood: '', hop: 0, ring: -9, typed: 0 };

/* ───────── drawing the screens */
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, g: c.getContext('2d') }; };
const LAP = canvas(1280, 800), PH = canvas(390, 800);
const SANS = '"Schibsted Grotesk", system-ui, sans-serif', MONO = '"JetBrains Mono", ui-monospace, monospace';
const box = (g, x, y, w, h, r, c, line) => { g.beginPath(); g.roundRect(x, y, w, h, r); if (c) { g.fillStyle = c; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = 1.5; g.stroke(); } };
const txt = (g, s, x, y, size, c, w = 400, align = 'left', f = SANS) => { g.font = `${w} ${size}px ${f}`; g.fillStyle = c; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y); };
const BLUE = '#2563eb', GREEN = '#0b8a5b', RED = '#d3262d', AMBER = '#c2610c', INK = '#111827', SOFT = '#64748b', LINE = '#e2e8f0';
const tone = (p, t, goal) => ({ safe: GREEN, edge: AMBER, low: RED })[moodOf(p, t, goal)];

/* An editor: every line is a list of [text, colour] */
const K = '#ff9d6b', F = '#8ab4ff', N = '#ffd22e', C = '#7d879c', W = '#e8ebf2', G = '#7fd6a4', R = '#ff8a8a';
function editor(g, file, lines, d, speed = 46) {
  g.fillStyle = '#12151d'; g.fillRect(0, 0, 1280, 800); g.fillStyle = '#1b1f2a'; g.fillRect(0, 0, 1280, 64);
  box(g, 0, 0, 340, 64, 0, '#12151d'); g.fillStyle = N; g.fillRect(0, 0, 340, 4); txt(g, file, 36, 34, 24, W, 400, 'left', MONO);
  let left = calm ? 1e6 : Math.max(0, d * speed), end = null; const all = left;
  g.font = `400 31px ${MONO}`; const cw = g.measureText('m').width;
  lines.forEach((l, i) => {
    const y = 118 + i * 56; txt(g, String(i + 1), 62, y, 24, '#4b5367', 400, 'right', MONO); if (left <= 0) return; let x = 100;
    for (const [s, c] of l) { const part = s.slice(0, Math.floor(left)); left -= s.length; if (part) txt(g, part, x, y, 31, c, 400, 'left', MONO); x += part.length * cw; if (left <= 0) break; }
    left -= 3; end = [x, y];
  });
  if (end && (left <= 0 || Math.floor(d * 2) % 2)) box(g, end[0] + 4, end[1] - 19, 15, 38, 2, N);
  st.typed = left <= 0 ? all : 0;
}
const HERO = [
  [['// the only question that matters', C]],
  [['function ', K], ['canISkip', F], ['(present, total, goal) {', W]],
  [['  const ', K], ['max = present / goal - total', W]],
  [['  return ', K], ['Math.', W], ['max', F], ['(', W], ['0', N], [', Math.', W], ['floor', F], ['(max))', W]],
  [['}', W]], [['', W]],
  [['> ', C], ['canISkip', F], ['(', W], ['24', N], [', ', W], ['25', N], [', ', W], ['0.85', N], [')', W]],
  [['3', G]], [['', W]],
  [['// three. three whole classes', C]]
];
const WHY = [
  [['$ ', C], ['git log --oneline', W]],
  [['a1f0c3e ', N], ['read the attendance table', W]],
  [['7be2d19 ', N], ['count leaves per subject', W]],
  [['c40d8aa ', N], ['count labs separately, ouch', W]],
  [['e93b771 ', N], ['add a calendar', W]],
  [['5d2fa06 ', N], ['add an Android app', W]],
  [['0b8c4e2 ', N], ['fix bug: went to class', W]],
  [['', W]],
  [['$ ', C], ['time saved by all this code', W]],
  [['error: ', R], ['negative number', W]]
];
function appHead(g, title, sub) { g.fillStyle = '#f1f5f9'; g.fillRect(0, 0, 1280, 800); g.fillStyle = '#fff'; g.fillRect(0, 0, 1280, 84); box(g, 36, 20, 44, 44, 11, BLUE); txt(g, 'A+', 58, 43, 20, '#fff', 600, 'center'); txt(g, title, 98, 33, 23, INK, 600); txt(g, sub, 98, 60, 16, SOFT); }
function gauge(g, x, y, w, h, v, goal, c) { box(g, x, y, w, h, h / 2, LINE); box(g, x, y, Math.max(h, w * clamp(v / 100)), h, h / 2, c); g.fillStyle = INK; g.fillRect(x + w * goal / 100 - 2, y - 9, 4, h + 18); }
function report(g, x, y, w, p, t, goal, name, k = 1) { // the side panel's cards
  const c = tone(p, t, goal), n = leaves(p, t, goal), m = needed(p, t, goal), one = n === 1;
  box(g, x, y, w, 176, 18, '#fff', LINE); txt(g, name, x + 28, y + 44, 28, INK, 600); txt(g, `${p} present of ${t}`, x + 28, y + 80, 20, SOFT); txt(g, pct(p, t) + '%', x + w - 28, y + 58, 48, c, 600, 'right'); gauge(g, x + 28, y + 124, w - 56, 16, pct(p, t), goal, c); 
  box(g, x, y + 194, w, 116, 18, c + '17', c + '55'); txt(g, m ? `Attend ${m} in a row` : `${n} ${one ? 'leave' : 'leaves'} allowed`, x + 28, y + 236, 30, c, 600); txt(g, m ? `to get back to ${goal}%` : n ? `and you stay at or above ${goal}%` : 'attend all of them for now', x + 28, y + 276, 20, c);
  if (k) { txt(g, 'If you take leaves', x, y + 348, 22, INK, 600); [1, 2, 3, 4].forEach((a, i) => { const cw = (w - 16) / 2, X = x + (i % 2) * (cw + 16), Y = y + 374 + (i >> 1) * 92; box(g, X, Y, cw, 78, 14, '#fff', LINE); txt(g, `${a} ${a > 1 ? 'leaves' : 'leave'}`, X + 20, Y + 40, 20, SOFT); txt(g, pct(p, t + a) + '%', X + cw - 20, Y + 40, 26, 100 * p >= goal * (t + a) ? GREEN : RED, 600, 'right'); }); }
}
const COURSES = [['Object Oriented Programming', 'Lecture', 24, 25], ['Object Oriented Programming', 'Practical', 11, 12], ['Data Structures', 'Lecture', 34, 36], ['Data Structures', 'Practical', 13, 15], ['Operating System', 'Lecture', 37, 42], ['Operating System', 'Practical', 14, 14], ['Computer Networks', 'Practical', 12, 14]];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], WEEK = [
  ['Web Tech', 'Networks', 'OOP', 'DS'], ['OS', 'DS', 'DBMS lab', 'OOP'], ['Holiday'], ['DS lab', 'OS', 'Web Tech', 'Networks'], ['DS', 'OOP', 'OS lab', 'DBMS']], MARK = ['ppap', 'papp', 'h', 'ppmp', 'aapp'];
const MARKS = { p: ['Present', GREEN], a: ['Absent', RED], m: ['Missing', AMBER], h: ['Holiday', '#6d5bd0'] };
const arrow = (g, x, y) => { g.beginPath(); [[0, 0], [0, 34], [8, 27], [14, 40], [20, 37], [14, 25], [25, 25]].forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](x + a, y + b)); g.closePath(); g.fillStyle = '#111'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke(); };
const LAPTOP = {
  hero: (g, d) => editor(g, 'leave.js', HERO, d, 38),
  why: (g, d) => editor(g, 'terminal', WHY, d, 60),
  try(g) { appHead(g, 'Smart Attendance', 'Your numbers'); report(g, 240, 112, 800, st.p, st.t, st.goal, 'Your subject'); txt(g, `Target ${st.goal}%`, 1244, 44, 20, INK, 500, 'right'); },
  info(g, d) {
    g.fillStyle = '#eef3f9'; g.fillRect(0, 0, 1280, 800); txt(g, 'Student attendance report', 48, 56, 30, INK, 600); box(g, 36, 100, 1208, 660, 20, '#fff', LINE);
    ['Course', 'Present', 'Absent', 'Percentage'].forEach((h, i) => txt(g, h, [68, 520, 660, 800][i], 144, 20, SOFT, 500)); const hit = d > 1.7;
    COURSES.forEach(([n, k, p, t], i) => { const y = 212 + i * 78; g.fillStyle = LINE; g.fillRect(68, y - 39, 1144, 1.5); txt(g, n, 68, y - 10, 22, INK, 500); txt(g, k, 68, y + 17, 16, SOFT); txt(g, p, 520, y, 22, INK); txt(g, t - p, 660, y, 22, INK); txt(g, pct(p, t) + '%', 800, y, 22, INK, 500); const on = i === 0 && hit; box(g, 1070, y - 24, 118, 48, 11, on ? BLUE : '#eaf2ff', '#a9c8ff'); txt(g, 'Info', 1129, y + 1, 21, on ? '#fff' : BLUE, 600, 'center'); });
    const k = ease((d - 2) / 0.6); if (k > 0) { g.fillStyle = `rgba(15,23,42,${0.35 * k})`; g.fillRect(0, 0, 1280, 800); const x = 1280 - 660 * k; g.fillStyle = '#f8fafc'; g.fillRect(x, 0, 660, 800); txt(g, 'Smart Attendance', x + 36, 50, 28, INK, 600); report(g, x + 36, 96, 588, 24, 25, 85, 'OOP, lecture'); }
    if (d < 2.5) { const m = ease(d / 1.5); arrow(g, 620 + 520 * m, 620 - 410 * m); }
  },
  all(g, d) {
    appHead(g, 'Nirma Smart Attendance', 'All subjects'); txt(g, 'Target 85%', 1244, 44, 20, INK, 500, 'right');
    [['Subjects', COURSES.length, INK], ['Below target', 0, RED], ['Safe leaves', COURSES.reduce((s, [, , p, t]) => s + leaves(p, t, 85), 0), GREEN]].forEach(([n, v, c], i) => { box(g, 36 + i * 408, 108, 392, 120, 16, '#fff', LINE); txt(g, n, 60 + i * 408, 142, 19, SOFT); txt(g, v, 60 + i * 408, 190, 44, c, 600); });
    box(g, 36, 246, 1208, 530, 16, '#fff', LINE); const add = calm ? 2 : Math.floor(clamp((d - 1) / 1.1, 0, 4)) % 5;
    COURSES.slice(0, 6).forEach(([n, k, p, t], i) => { const y = 294 + i * 84, extra = i === 2 ? add : 0, l = leaves(p, t, 85); if (i) { g.fillStyle = LINE; g.fillRect(60, y - 42, 1160, 1.5); } txt(g, n, 60, y - 11, 21, INK, 600); txt(g, k, 60, y + 16, 16, SOFT); box(g, 470, y - 22, 190, 44, 22, (l ? GREEN : AMBER) + '1c'); txt(g, `${l} ${l === 1 ? 'leave' : 'leaves'} safe`, 565, y + 1, 19, l ? GREEN : AMBER, 600, 'center'); txt(g, 'Leaves', 720, y, 18, SOFT); box(g, 800, y - 22, 150, 44, 10, '#f1f5f9'); txt(g, '−', 824, y, 24, INK, 500, 'center'); txt(g, extra, 875, y + 1, 21, INK, 600, 'center'); txt(g, '+', 926, y, 24, INK, 500, 'center'); if (i === 2 && d % 1.1 > 0.9 && add < 4) box(g, 906, y - 20, 40, 40, 10, BLUE + '44'); txt(g, pct(p, t + extra) + '%', 1212, y, 27, 100 * p >= 85 * (t + extra) ? GREEN : RED, 600, 'right'); });
  },
  back(g, d) {
    const k = way(d), p = 20 + k, t = 27 + k, c = tone(p, t, 85); g.fillStyle = '#12151d'; g.fillRect(0, 0, 1280, 800);
    [[['while ', K], ['(attendance < ', W], ['85', N], [') {', W]], [['  goToClass', F], ['()', W]], [['}', W]]].forEach((l, i) => { let x = 64; l.forEach(([s, col]) => { txt(g, s, x, 82 + i * 58, 36, col, 400, 'left', MONO); x += g.measureText(s).width; }); });
    txt(g, `class ${k} of 20`, 64, 318, 28, C, 400, 'left', MONO); for (let i = 0; i < 20; i++) box(g, 64 + (i % 10) * 116, 362 + (i >> 1 > 4 ? 1 : 0) * 92, 100, 76, 14, i < k ? (c === RED ? '#ff8a8a' : G) : '#232938');
    txt(g, pct(p, t) + '%', 64, 668, 118, c === RED ? R : G, 600); txt(g, k >= 20 ? 'Welcome back' : 'Set an alarm', 1210, 690, 34, W, 500, 'right');
  },
  week(g, d) {
    appHead(g, 'Calendar', 'This week'); Object.values(MARKS).forEach(([n, c], i) => { box(g, 712 + i * 136, 34, 18, 18, 5, c); txt(g, n, 738 + i * 136, 44, 18, INK); });
    let k = 0; WEEK.forEach((day, i) => { const x = 36 + i * 244; txt(g, DAYS[i], x + 8, 124, 23, INK, 600); if (MARK[i] === 'h') { const on = calm || d > 0.4 + ++k * 0.13; box(g, x, 154, 232, 618, 16, on ? '#6d5bd022' : '#fff', LINE); if (on) txt(g, 'Holiday', x + 116, 463, 25, '#6d5bd0', 600, 'center'); return; } day.forEach((s, j) => { const on = calm || d > 0.4 + ++k * 0.13, [n, c] = MARKS[MARK[i][j]], y = 154 + j * 156; box(g, x, y, 232, 150, 16, '#fff', LINE); if (on) { box(g, x, y, 232, 150, 16, c + '1c'); box(g, x, y, 9, 150, [16, 0, 0, 16], c); } txt(g, s, x + 28, y + 48, 25, INK, 600); txt(g, ['11:40', '12:35', '2:25', '4:30'][j], x + 28, y + 80, 18, SOFT); if (on) txt(g, n, x + 28, y + 116, 19, c, 600); }); });
  },
  phone: (g, d) => editor(g, 'morning.js', [[['const ', K], ['alarm', W], [' = ', W], ['"8:00"', G]], [['if ', K], ['(', W], ['canISkip', F], ['(today)) {', W]], [['  alarm', W], ['.', W], ['snooze', F], ['()', W]], [['} ', W], ['else ', K], ['{', W]], [['  coffee', W], ['.', W], ['refill', F], ['()', W]], [['}', W]]], d, 30)
};
const way = d => calm ? 20 : Math.floor(clamp((d % 12 - 1) / 7) * 20);
function phoneScreen(g, d) {
  g.fillStyle = '#f1f5f9'; g.fillRect(0, 0, 390, 800); txt(g, '7:59', 34, 30, 17, INK, 600); box(g, 334, 23, 26, 13, 4, INK); g.beginPath(); g.arc(195, 28, 9, 0, 7); g.fillStyle = '#000'; g.fill();
  const c = st.scene === 'phone' ? (calm ? 3 : d % 11) : 3;
  if (c < 2) { g.fillStyle = '#fff'; g.fillRect(0, 60, 390, 740); txt(g, 'Autofill saved login', 195, 220, 26, INK, 600, 'center'); txt(g, 'Unlock with your fingerprint', 195, 258, 18, SOFT, 400, 'center'); const on = c > 1.1; g.beginPath(); g.arc(195, 430, 72, 0, 7); g.fillStyle = on ? GREEN : '#eaf2ff'; g.fill(); g.lineWidth = 6; g.lineCap = 'round'; g.strokeStyle = on ? '#fff' : BLUE; if (on) { g.beginPath(); g.moveTo(165, 432); g.lineTo(188, 454); g.lineTo(228, 408); g.stroke(); } else for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(195, 440, 12 + i * 12, Math.PI * (1.02 - i * 0.03), Math.PI * (1.98 + i * 0.04)); g.stroke(); } return; }
  box(g, 20, 66, 40, 40, 10, BLUE); txt(g, 'A+', 40, 87, 18, '#fff', 600, 'center'); txt(g, 'Smart Attendance', 74, 87, 22, INK, 600); txt(g, '85%', 366, 87, 19, BLUE, 600, 'right');
  const y0 = c > 6 ? -300 * ease((c - 6) / 1.2) * ease((10.6 - c) / 1) : 0; g.save(); g.beginPath(); g.rect(0, 124, 390, 676); g.clip();
  COURSES.forEach(([n, k, p, t], i) => { const y = 130 + i * 158 + y0, l = leaves(p, t, 85), col = l ? GREEN : AMBER; box(g, 16, y, 358, 146, 16, '#fff', LINE); txt(g, n.replace('Object Oriented Programming', 'OOP'), 36, y + 32, 21, INK, 600); txt(g, k, 36, y + 58, 16, SOFT); txt(g, pct(p, t) + '%', 354, y + 40, 25, col, 600, 'right'); box(g, 32, y + 80, 326, 48, 11, col + '1c'); txt(g, l ? `${l} ${l === 1 ? 'leave' : 'leaves'} allowed` : '0 leaves, attend all', 50, y + 105, 19, col, 600); }); g.restore();
}

/* ───────── what the duck thinks */
const LINES = { hero: 'Three leaves. I would not tell anyone', why: 'I heard this code explained. Twice', info: 'Press the button. I counted already', all: 'So many subjects, so few mornings', back: 'I am fine. Just disappointed', week: 'Tuesday. Explain Tuesday', phone: 'Five more minutes' };
function opinion() {
  const n = leaves(st.p, st.t, st.goal), m = needed(st.p, st.t, st.goal);
  if (!st.t) return 'No classes yet. Suspicious'; if (m > 60) return `${m} classes. See you next year`; if (m > 15) return `${m} in a row. Bring a pillow`; if (m > 1) return `${m} in a row. Set ${m} alarms`; if (m) return 'One class. Even you can do that';
  if (!n) return 'Zero. Not even for a wedding'; if (n === 1) return 'One. Save it for a Monday'; if (n > 9) return `${n}? Who went to all those classes, you?`; return `${n} leaves. Pack sunglasses`;
}
const says = $('#says'); let bubble = '';
function say(s) { bubble = s; says.textContent = s; says.classList.toggle('on', !!s); }
function barColour() { $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--room').trim(); }
new MutationObserver(barColour).observe(root, { attributeFilter: ['data-theme'] });
function mood(m) { if (m === st.mood) return; const was = st.mood; st.mood = m; root.dataset.mood = m; barColour(); if (was) st.hop = 1; if (m === 'low') st.ring = now(); }

/* ───────── the calculator */
const inP = $('#p'), inT = $('#t');
function calc() {
  const { p, t, goal } = st, n = leaves(p, t, goal), m = needed(p, t, goal), f = goal / 100;
  if (document.activeElement !== inP) inP.value = p; if (document.activeElement !== inT) inT.value = t;
  $('#num').textContent = m || n; $('#verdict').textContent = !t ? 'Ask again after the first class' : m ? `${m === 1 ? 'class' : 'classes in a row'} to get back to ${goal}%. You are at ${pct(p, t)}%` 
    : !n ? `leaves. You are at ${pct(p, t)}% and need ${goal}%, so go to the next one` : `${n === 1 ? 'leave' : 'leaves'} and you still have ${goal}%. You are at ${pct(p, t)}%`;
  $('#formula').textContent = m ? `ceil((${f} × ${t} − ${p}) / ${+(1 - f).toFixed(2)}) = ${m}` : `floor(${p} / ${f}) − ${t} = ${n}`;
  if (st.scene === 'try') { mood(moodOf(p, t, goal)); say(opinion()); }
}
const setTo = (p, t) => { st.t = clamp(Math.round(t) || 0, 0, 999); st.p = clamp(Math.round(p) || 0, 0, st.t); };
const DO = { 'p-': () => setTo(st.p - 1, st.t), 'p+': () => setTo(st.p + 1, Math.max(st.t, st.p + 1)), 't-': () => setTo(st.p, st.t - 1), 't+': () => setTo(st.p, st.t + 1), skip: () => setTo(st.p, st.t + 1), go: () => setTo(st.p + 1, st.t + 1) };
$$('[data-do]').forEach(b => b.addEventListener('click', () => { DO[b.dataset.do](); st.hop = 1; calc(); }));
inP.addEventListener('input', () => { const v = parseInt(inP.value, 10) || 0; setTo(v, Math.max(v, st.t)); calc(); }); inT.addEventListener('input', () => { const v = parseInt(inT.value, 10) || 0; st.t = clamp(v, 0, 999); calcSoft(); });
/* while "30" is being typed it is "3" for a moment: only settle the attended classes when leaving the field */
function calcSoft() { const keep = st.p; if (st.p > st.t) st.p = st.t; calc(); st.p = keep; }
[inP, inT].forEach(i => { i.addEventListener('blur', () => { setTo(st.p, st.t); calc(); }); i.addEventListener('focus', () => i.select()); i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); }); });
$$('[name=goal]').forEach(r => r.addEventListener('change', () => { st.goal = +r.value; setTo(st.p, st.t); calc(); }));

/* ───────── the desk */
const stage = $('#stage'), host = $('#room'); let room = null, mini = false, lit = null, orbit = 0, orbitTo = 0, grab = null, mx = 0, my = 0;
function buildRoom() {
  const T = window.THREE; if (!T) return null; let r; try { r = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); } catch { return null; }
  r.outputColorSpace = T.SRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap; host.append(r.domElement);
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, 0.1, 80), pm = new T.PMREMGenerator(r); scene.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.42;
  const mat = (color, roughness = 0.6, metalness = 0, more) => new T.MeshStandardMaterial({ color, roughness, metalness, ...more });
  const add = (geo, m, x = 0, y = 0, z = 0, to = scene, shadow = true) => { const o = new T.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = shadow; to.add(o); return o; };
  const group = (x = 0, y = 0, z = 0, to = scene) => { const o = new T.Group(); o.position.set(x, y, z); to.add(o); return o; };
  const block = (w, h, d, c = 0.04) => new T.RoundedBoxGeometry(w, h, d, 4, c), ball = (s = 1) => new T.SphereGeometry(s, 40, 28), rod = (a, b, h, n = 40) => new T.CylinderGeometry(a, b, h, n);
  const screenOf = c => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const shade = new T.ShadowMaterial(); add(new T.PlaneGeometry(60, 60), shade).rotation.x = -Math.PI / 2;
  const sky = new T.HemisphereLight('#ffffff', '#8fa3d8', 0.75); scene.add(sky); const sun = new T.DirectionalLight('#fff3dc', 1.75); sun.position.set(-4.5, 7, 5); sun.castShadow = true; sun.shadow.mapSize.set(handy() ? 1024 : 2048, handy() ? 1024 : 2048); Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, far: 24 }); sun.shadow.radius = 5; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; scene.add(sun);

  /* laptop */
  const lap = group(), alu = mat('#dfe3ea', 0.38, 0.55), dark = mat('#20242e', 0.55); add(block(3.4, 0.12, 2.35, 0.05), alu, 0, 0.08, 0, lap); add(block(3.06, 0.02, 1.06, 0.01), dark, 0, 0.142, -0.36, lap); add(block(1.1, 0.012, 0.66, 0.005), mat('#cdd2dc', 0.4, 0.4), 0, 0.143, 0.72, lap);
  const keys = new T.InstancedMesh(block(0.185, 0.05, 0.175, 0.02), mat('#f4f5f8', 0.6), 70), dummy = new T.Object3D(), push = new Float32Array(70); keys.castShadow = false; keys.receiveShadow = true; lap.add(keys);
  const accent = { 0: '#ff6b2c', 69: '#ff6b2c', 41: '#ffd22e' }, white = new T.Color('#f4f5f8'); for (let i = 0; i < 70; i++) keys.setColorAt(i, accent[i] ? new T.Color(accent[i]) : white);
  const setKeys = () => { for (let i = 0; i < 70; i++) { dummy.position.set(-1.4 + (i % 14) * 0.2155, 0.172 - push[i] * 0.028, -0.78 + (i / 14 | 0) * 0.21); dummy.updateMatrix(); keys.setMatrixAt(i, dummy.matrix); } keys.instanceMatrix.needsUpdate = true; }; setKeys();
  const lid = group(0, 0.13, -1.14, lap); lid.rotation.x = -0.24; add(block(3.4, 2.2, 0.08, 0.04), alu, 0, 1.1, 0, lid); add(block(3.32, 2.12, 0.02, 0.01), mat('#0b0d12', 0.3), 0, 1.1, 0.036, lid);
  const lapTex = screenOf(LAP.c); add(new T.PlaneGeometry(3.2, 2), new T.MeshBasicMaterial({ map: lapTex, toneMapped: false }), 0, 1.11, 0.048, lid, false);

  /* books, with this term's subjects on their backs */
  const books = group(-2.75, 0, -0.55); books.rotation.y = 0.34;
  [['Operating System', '#e4572e', 1.62], ['Data Structures', '#f4f1e8', 1.5], ['Computer Networks', '#14307f', 1.56]].forEach(([n, c, w], i) => { const y = 0.15 + i * 0.29, b = group(i * 0.05, y, 0, books); b.rotation.y = [0, 0.12, -0.07][i]; add(block(w, 0.27, 1.1, 0.03), mat(c, 0.7), 0, 0, 0, b); add(block(w - 0.05, 0.2, 1.08, 0.01), mat('#fffaf0', 0.9), 0.05, 0, -0.03, b); const s = canvas(640, 100); txt(s.g, n, 320, 53, 54, i === 1 ? '#14307f' : '#fff', 600, 'center'); add(new T.PlaneGeometry(1.4, 0.22), new T.MeshBasicMaterial({ map: screenOf(s.c), transparent: true }), 0, 0, 0.556, b, false); });
  /* alarm clock */
  const clock = group(-2.72, 0.87, -0.5), red = mat('#ff6b2c', 0.35), brass = mat('#ffd22e', 0.3, 0.3); { clock.rotation.y = 0.5; const b = add(rod(0.36, 0.36, 0.24), red, 0, 0.42, 0, clock); b.rotation.x = Math.PI / 2; const f = canvas(256, 256), g = f.g; g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(128, 128, 128, 0, 7); g.fill(); g.strokeStyle = '#14171f'; g.lineCap = 'round'; for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.lineWidth = i % 3 ? 5 : 11; g.beginPath(); g.moveTo(128 + Math.sin(a) * 100, 128 - Math.cos(a) * 100); g.lineTo(128 + Math.sin(a) * 114, 128 - Math.cos(a) * 114); g.stroke(); } g.lineWidth = 14; g.beginPath(); g.moveTo(128, 128); g.lineTo(82, 158); g.stroke(); g.lineWidth = 9; g.beginPath(); g.moveTo(128, 128); g.lineTo(122, 40); g.stroke(); add(new T.PlaneGeometry(0.62, 0.62), new T.MeshBasicMaterial({ map: screenOf(f.c), transparent: true }), 0, 0.42, 0.125, clock, false); [-1, 1].forEach(s => { const bell = add(new T.SphereGeometry(0.15, 28, 14, 0, 7, 0, 1.6), brass, s * 0.23, 0.72, 0, clock); bell.rotation.z = -s * 0.6; add(rod(0.03, 0.02, 0.16), red, s * 0.2, 0.08, 0, clock).rotation.z = s * 0.4; }); add(rod(0.02, 0.02, 0.2), brass, 0, 0.82, 0, clock); }
  /* a glass of chai */
  const chai = group(-2.25, 0, 1.0); { const wall = [[0.2, 0], [0.225, 0.03], [0.24, 0.3], [0.3, 0.72], [0.28, 0.72], [0.222, 0.3], [0.2, 0.06], [0, 0.06]].map(a => new T.Vector2(...a)); add(new T.LatheGeometry(wall, 12), new T.MeshPhysicalMaterial({ color: '#fff', roughness: 0.08, transparent: true, opacity: 0.32, side: T.DoubleSide, flatShading: true }), 0, 0, 0, chai, false); add(rod(0.265, 0.205, 0.5), mat('#b06a34', 0.35), 0, 0.33, 0, chai); add(rod(0.268, 0.268, 0.015), mat('#d59a5f', 0.6), 0, 0.585, 0, chai); }
  /* sticky note */
  const note = group();
  { const n = canvas(300, 300); n.g.fillStyle = '#ffd22e'; n.g.fillRect(0, 0, 300, 300); ['git commit', '-m "slept"'].forEach((s, i) => txt(n.g, s, 28, 118 + i * 52, 38, '#14171f', 500, 'left', MONO)); const p = add(new T.PlaneGeometry(0.62, 0.62), new T.MeshStandardMaterial({ map: screenOf(n.c), roughness: 0.9, side: T.DoubleSide }), -2.95, 0.012, 1.05); p.rotation.set(-Math.PI / 2, 0, 0.25); p.castShadow = false; note.add(p); }
  /* phone */
  const phone = group(), shell = mat('#1a1d26', 0.35, 0.4);
  /* light and dark: the page's mode also changes the light on the desk */
  const mode = () => { const dark = root.dataset.theme !== 'light'; shade.color.set(dark ? '#000000' : '#1b2440'); shade.opacity = dark ? 0.5 : 0.2; sky.intensity = dark ? 0.55 : 0.9; sun.intensity = dark ? 1.6 : 1.8; shell.color.set(dark ? '#5a6072' : '#1a1d26'); };
  mode(); new MutationObserver(mode).observe(root, { attributeFilter: ['data-theme'] });
  add(block(0.98, 1.98, 0.1, 0.05), shell, 0, 0, 0, phone); const phTex = screenOf(PH.c); add(new T.PlaneGeometry(0.9, 1.846), new T.MeshBasicMaterial({ map: phTex, toneMapped: false }), 0, 0, 0.052, phone, false); add(block(0.3, 0.3, 0.03, 0.012), mat('#2a2e3a', 0.3, 0.5), -0.26, 0.74, -0.06, phone);

  /* the duck */
  const spot = group(), duck = group(0, 0, 0, spot), yellow = new T.MeshPhysicalMaterial({ color: '#ffb800', roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.3 }), orange = mat('#ff6a1a', 0.4), black = mat('#0d0f14', 0.18);
  const part = (s, m, x, y, z, a, b, c, to = duck) => { const o = add(ball(s), m, x, y, z, to); o.scale.set(a, b, c); return o; };
  part(0.62, yellow, 0, 0.47, 0, 1, 0.78, 1.18); const tail = part(0.26, yellow, 0, 0.72, -0.66, 0.9, 0.6, 1.15); tail.rotation.x = 0.75; [-1, 1].forEach(s => { const w = part(0.36, yellow, s * 0.55, 0.52, -0.1, 0.34, 0.66, 1.05); w.rotation.set(0.25, 0, -s * 0.18); });
  const head = group(0, 1.12, 0.3, duck); part(0.43, yellow, 0, 0, 0, 1, 0.97, 1, head); const beakUp = part(0.2, orange, 0, -0.045, 0.43, 1.05, 0.3, 1, head), beakLow = part(0.17, orange, 0, -0.115, 0.4, 0.95, 0.25, 0.9, head); beakUp.rotation.x = -0.12;
  const eyes = group(0, 0, 0, head); [-1, 1].forEach(s => { part(0.062, black, s * 0.17, 0.11, 0.365, 1, 1.15, 0.6, eyes); part(0.018, mat('#fff', 0.3), s * 0.17 + 0.02, 0.14, 0.4, 1, 1, 0.6, eyes); });
  const shades = group(0, 0.12, 0.41, head); [-1, 1].forEach(s => { const g = add(block(0.27, 0.17, 0.05, 0.024), black, s * 0.165, 0, 0, shades); g.rotation.y = s * 0.28; const arm = add(block(0.03, 0.03, 0.42, 0.01), black, s * 0.36, 0.03, -0.24, shades); arm.rotation.y = -s * 0.3; }); add(block(0.12, 0.03, 0.04, 0.01), black, 0, 0.05, 0.02, shades);
  const specs = group(0, 0.11, 0.42, head); [-1, 1].forEach(s => { add(new T.TorusGeometry(0.125, 0.018, 12, 36), black, s * 0.165, 0, 0, specs).rotation.y = s * 0.25; add(block(0.025, 0.025, 0.4, 0.01), black, s * 0.34, 0.02, -0.23, specs).rotation.y = -s * 0.3; }); add(rod(0.012, 0.012, 0.08), black, 0, 0.02, 0.015, specs).rotation.z = Math.PI / 2;
  /* its beach */
  const beach = group(0.62, 0, -0.62, spot); { add(rod(0.035, 0.035, 2.5), mat('#fffaf0', 0.5), 0, 1.25, 0, beach); const top = group(0, 2.36, 0, beach); for (let i = 0; i < 10; i++) add(new T.ConeGeometry(1.25, 0.5, 5, 1, true, i * Math.PI / 5, Math.PI / 5), mat(i % 2 ? '#ff6b2c' : '#fffaf0', 0.75, 0, { side: T.DoubleSide }), 0, 0, 0, top); add(ball(0.07), mat('#ff6b2c'), 0, 0.27, 0, top); beach.rotation.z = -0.16; }
  const towel = add(block(1.5, 0.03, 1.9, 0.012), mat('#ff6b2c', 0.95), 0, 0.016, 0, spot); const stripe = [-0.42, 0, 0.42].map(z => add(block(1.502, 0.032, 0.16, 0.012), mat('#fffaf0', 0.95), 0, 0.0165, z, spot));

  /* camera: turn, height, target x y z, width and height to show. Then the duck: x z turn */
  const PROPS = { hero: 1, why: 1 }; /* books, chai, note and phone only where there is room for them */
  const WIDE = { hero: [[-0.2, 0.2, 0.25, 0.98, 0, 6.6, 3.5], [2.55, 0.7, -0.5]], why: [[0.2, 0.24, 0, 0.95, 0, 6.7, 3.5], [2.45, 0.6, -0.6]], try: [[-0.28, 0.2, 0.95, 1, 0.1, 5.5, 3.2], [2.55, 0.7, -0.6]], info: [[-0.1, 0.12, 0.8, 1.15, -0.2, 5.3, 3], [2.6, 0.5, -0.6]], all: [[-0.2, 0.12, 0.8, 1.15, -0.2, 5.3, 3], [2.6, 0.5, -0.6]], back: [[-0.22, 0.18, 0.95, 1, 0, 5.5, 3.2], [2.95, 0.7, -0.5]], week: [[-0.05, 0.13, 0.8, 1.15, -0.2, 5.3, 3], [2.6, 0.5, -0.7]], phone: [[-0.16, 0.12, 0.85, 1.15, 0.4, 5.4, 3.2], [2.55, 0.9, -0.6]] };
  const TALL = { hero: [[-0.2, 0.2, 0.2, 1, 0, 4.5, 3.4], [1.42, 1.5, -0.45]], why: [[0.2, 0.24, 0, 1, 0, 4.4, 3.4], [1.35, 1.5, -0.6]], try: [[-0.22, 0.2, 0.25, 1, 0.2, 4.4, 3.2], [1.42, 1.5, -0.45]], info: [[0.06, 0.13, 0.1, 1.1, -0.3, 3.9, 2.9], [1.38, 1.6, -0.6]], all: [[-0.06, 0.13, 0.1, 1.1, -0.3, 3.9, 2.9], [1.38, 1.6, -0.6]], back: [[-0.2, 0.2, 0.2, 0.95, 0.2, 4.4, 3.2], [1.35, 1.6, -0.45]], week: [[0.05, 0.13, 0.1, 1.1, -0.3, 3.9, 2.9], [1.38, 1.6, -0.6]], phone: [[-0.1, 0.12, 0.1, 1.05, 0.6, 4, 3.3], [1.3, 1.9, -0.45]] };
  const HOLD = { wide: [0.1, 1.28, 1.9, -0.05, -0.12, 0.04, 1.2], tall: [-0.35, 1.2, 2, -0.04, 0.1, 0.03, 1.12], rest: [-1.98, 0.9, 0.02, -0.3, 0.3, 0, 0.92] };
  let width = 0, height = 0, was = '', first = true, area = [0, 1]; const cur = { c: [...WIDE.hero[0]], d: [...WIDE.hero[1]], h: [...HOLD.rest], low: 0, sun: 1, geek: 0, props: 1 }, v3 = new T.Vector3(), ray = new T.Raycaster(), v2 = new T.Vector2();
  function size() { const k = host.clientWidth + 'x' + host.clientHeight; if (k === was) return; was = k; width = host.clientWidth; height = host.clientHeight; r.setPixelRatio(Math.min(devicePixelRatio, handy() ? 1.75 : 2)); r.setSize(width, height, false); r.domElement.style.width = width + 'px'; r.domElement.style.height = height + 'px'; cam.aspect = width / height; first = true; }
  let look = 0, spinAt = -9;
  function frame(t, dt) {
    const h = handy(), k = calm || first ? 1 : 1 - Math.exp(-dt * 4), q = calm || first ? 1 : 1 - Math.exp(-dt * 8), [c, d] = (h ? TALL : WIDE)[st.scene], hold = st.scene === 'phone' ? (h ? HOLD.tall : HOLD.wide) : HOLD.rest, low = st.mood === 'low', to = (o, i, v, s) => { o[i] += (v - o[i]) * s; };
    c.forEach((v, i) => to(cur.c, i, v, k)); d.forEach((v, i) => to(cur.d, i, v, k)); hold.forEach((v, i) => to(cur.h, i, v, k)); to(cur, 'low', low ? 1 : 0, q); to(cur, 'props', PROPS[st.scene] ? 1 : 0, q); to(cur, 'sun', st.mood === 'safe' ? 1 : 0, q); to(cur, 'geek', st.mood === 'edge' ? 1 : 0, q);
    if (!grab) orbitTo *= Math.exp(-dt * 1.2); orbit += (orbitTo - orbit) * (calm ? 1 : 1 - Math.exp(-dt * 10));
    /* the free part of the picture: right of the words, or above them */
    const goal = h ? region() : [height / 2 + 24, height * 0.8]; area = first ? goal : area.map((v, i) => v + (goal[i] - v) * k); first = false;
    const [yaw, pitch, tx, ty, tz, w, hh] = cur.c, vf = Math.tan(cam.fov * Math.PI / 360), hf = vf * cam.aspect, dist = Math.max(w / (h ? 1 : 0.57) / (2 * hf), hh / (2 * vf * area[1] / height)), a = yaw + orbit + mx * 0.06, b = clamp(pitch - my * 0.03, 0.05, 0.6);
    cam.position.set(tx + Math.sin(a) * Math.cos(b) * dist, ty + Math.sin(b) * dist, tz + Math.cos(a) * Math.cos(b) * dist); cam.lookAt(tx, ty, tz); cam.setViewOffset(width, height, h ? 0 : -width * 0.205, height / 2 - area[0], width, height);
    phone.position.set(...cur.h.slice(0, 3)); phone.rotation.set(...cur.h.slice(3, 6)); phone.scale.setScalar(cur.h[6] * (st.scene === 'phone' ? 1 : Math.max(0.01, cur.props))); phone.visible = st.scene === 'phone' || cur.props > 0.02;
    [books, chai, note].forEach(o => { o.visible = cur.props > 0.02; o.scale.setScalar(Math.max(0.01, cur.props)); });
    /* duck */
    st.hop *= Math.exp(-dt * 5); const jump = Math.sin(clamp(st.hop) * Math.PI), s = h ? 0.86 : 0.95; spot.position.set(cur.d[0], 0, cur.d[1]); spot.rotation.y = cur.d[2]; spot.scale.setScalar(s); look += (mx * 0.4 - look) * k; const turn = calm ? 0 : (1 - ease((t - spinAt) / 0.6)) * Math.PI * 2;
    duck.position.y = 0.03 + jump * 0.34 + cur.low * 0.5; duck.position.x = -cur.low * 0.35; duck.rotation.set(0, turn, cur.low * 1.72); duck.scale.set(1 + jump * 0.05, 1 - jump * 0.06, 1 + jump * 0.05); head.rotation.set(0, look * (1 - cur.low), 0); const talk = t - sayAt < 0.7 && !calm ? Math.abs(Math.sin((t - sayAt) * 18)) : 0; beakLow.rotation.x = talk * 0.5; beakLow.position.y = -0.115 - talk * 0.04;
    shades.visible = cur.sun > 0.03; shades.position.y = 0.12 + (1 - cur.sun) * 0.5; shades.scale.setScalar(Math.max(0.01, cur.sun)); specs.visible = cur.geek > 0.03; specs.position.y = 0.11 + (1 - cur.geek) * 0.5; specs.scale.setScalar(Math.max(0.01, cur.geek)); eyes.visible = cur.sun < 0.8;
    beach.visible = towel.visible = cur.sun > 0.02; stripe.forEach(o => o.visible = towel.visible); beach.scale.setScalar(Math.max(0.01, cur.sun)); if (h && !mini && ['info', 'all', 'week'].includes(st.scene)) beach.visible = false; /* it would hide the screen */ beach.rotation.y = (1 - cur.sun) * 2; [towel, ...stripe].forEach(o => o.scale.x = Math.max(0.01, cur.sun));
    const ringing = !calm && t - st.ring < 2.2; clock.rotation.z = ringing ? Math.sin(t * 55) * 0.09 : 0; const onBooks = !low && cur.low < 0.5; /* it lives on the books, and comes over to wake you when it has to */
    if (onBooks) clock.position.set(-2.72, 0.87, -0.5); else clock.position.set(cur.d[0] + 0.15, (ringing ? Math.abs(Math.sin(t * 30)) * 0.06 : 0), cur.d[1] - 1.5); clock.rotation.y = onBooks ? 0.5 : -0.35; const cs = onBooks ? cur.props : cur.low * 1.25; clock.visible = cs > 0.02; clock.scale.setScalar(Math.max(0.01, cs));
    /* keys follow the typing */
    let moved = false; if (st.typed && !calm && Math.random() < 0.45) push[Math.random() * 70 | 0] = 1; for (let i = 0; i < 70; i++) if (push[i] > 0.01) { push[i] *= Math.exp(-dt * 14); moved = true; } if (moved) setKeys();
    lapTex.needsUpdate = phTex.needsUpdate = dirty; r.render(scene, cam);
    /* the bubble over its head */
    if (bubble) { head.getWorldPosition(v3); v3.y += 0.5; v3.project(cam); const x = (v3.x + 1) / 2 * width, y = (1 - v3.y) / 2 * height, bw = says.offsetWidth, bh = says.offsetHeight; says.style.transform = `translate(${(h ? clamp(x - bw - 46, 12, width - bw - 12) : clamp(x - bw * 0.35, 12, width - bw - 12)).toFixed(1)}px, ${(h ? y + height * 0.075 : Math.max(80, y - bh - 10)).toFixed(1)}px)`; }
  }
  const hit = e => { const b = r.domElement.getBoundingClientRect(); v2.set((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2); ray.setFromCamera(v2, cam); return ray.intersectObject(duck, true).length > 0; };
  size(); return { frame, size, hit, spin: () => { spinAt = now(); } };
}
const miniPx = () => Math.max(230, innerHeight * 0.34);
function region() { if (mini) return [56 + (miniPx() - 56) / 2, miniPx() - 60]; const p = $(`.step[data-step=${st.scene}] .panel`), bottom = p.offsetHeight + 24, free = Math.max(150, innerHeight - 60 - bottom); return [60 + free / 2, free]; }

/* ───────── scrolling */
let sayAt = -9, dirty = true;
const steps = $$('.step'), shows = $$('[data-show]'), MOOD = { hero: 'safe', why: 'edge', info: 'safe', all: 'safe', back: 'low', week: 'safe', phone: 'safe' };
function enter(s, again) { if (s === st.scene && !again) return; st.scene = s; st.at = sayAt = now(); st.typed = 0; if (s === 'try') calc(); else { mood(MOOD[s]); say(LINES[s]); } }
function pick() {
  $('.bar').classList.toggle('solid', $('.paper').getBoundingClientRect().top < 72 && !handy());
  const past = handy() && $('.tour').getBoundingClientRect().bottom < innerHeight * 0.6; if (past !== mini) { mini = past; stage.classList.toggle('mini', mini); if (!mini) { lit?.classList.remove('lit'); lit = null; } }
  if (mini) { const line = miniPx() + 72; let best = null, dist = 1e9; for (const s of shows) { const b = s.getBoundingClientRect(), d = b.top > line ? b.top - line : Math.max(0, line - b.bottom); if (d < dist) { dist = d; best = s; } } if (best !== lit) { lit?.classList.remove('lit'); lit = best; best.classList.add('lit'); enter(best.dataset.show); } return; }
  const line = innerHeight * (handy() ? 0.62 : 0.5); let s = steps[0]; for (const x of steps) if (x.getBoundingClientRect().top <= line) s = x; enter(s.dataset.step);
}
addEventListener('scroll', pick, { passive: true }); addEventListener('resize', () => { room?.size(); pick(); }); mq.addEventListener('change', () => { room?.size(); pick(); });

/* ───────── hands on */
let ctx = null;
function quack() { try { ctx ??= new (window.AudioContext || webkitAudioContext)(); const t = ctx.currentTime, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), v = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(210, t + 0.18); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 3; v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.16, t + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t + 0.22); o.connect(f).connect(v).connect(ctx.destination); o.start(t); o.stop(t + 0.24); } catch { /* no sound, no problem */ } }
const QUACKS = ['Quack', 'I am a rubber duck, not a lawyer', 'Have you tried attending?', 'Works on my machine', 'That is a feature', 'Ask me about your code instead']; let q = 0;
host.addEventListener('pointerdown', e => { grab = { x: e.clientX, y: e.clientY, from: orbitTo, far: 0 }; });
addEventListener('pointermove', e => { if (grab) { const d = e.clientX - grab.x; grab.far = Math.max(grab.far, Math.abs(d)); orbitTo = clamp(grab.from - d / innerWidth * 2, -0.9, 0.9); } else if (e.pointerType === 'mouse') { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; host.style.cursor = host.contains(e.target) && room?.hit(e) ? 'pointer' : ''; } });
['pointerup', 'pointercancel'].forEach(n => addEventListener(n, () => { setTimeout(() => { grab = null; }); }));
host.addEventListener('click', e => { if (grab?.far > 8 || !room?.hit(e)) return; st.hop = 1; sayAt = now(); room.spin(); quack(); say(QUACKS[q++ % QUACKS.length]); });

/* On an Android phone the main button gets the app, not the browser extension */
if (/Android/i.test(navigator.userAgent)) { const b = $('[data-get]'); b.href = $('.way[data-show=phone] .btn').href; b.textContent = 'Get the app'; }

/* ───────── every frame */
let last = 0, drawn = -9;
function loop() {
  requestAnimationFrame(loop); const t = now(), b = stage.getBoundingClientRect(); if (document.hidden || b.bottom < 0 || b.top > innerHeight || (mini && !grab && t - last < 0.03)) return;
  const dt = Math.min(0.1, t - last); last = t; const d = t - st.at;
  if (st.scene === 'back') { const k = way(d); mood(k >= 20 ? 'edge' : 'low'); const line = k >= 20 ? 'I never doubted you' : LINES.back; if (bubble === LINES.back || bubble === 'I never doubted you') if (bubble !== line) { say(line); sayAt = t; } }
  dirty = t - drawn > 0.04; if (dirty) { drawn = t; LAP.g.save(); LAPTOP[st.scene](LAP.g, d); LAP.g.restore(); phoneScreen(PH.g, d); }
  room?.frame(t, dt);
}
room = buildRoom(); if (!room) { root.classList.add('flat'); host.append(LAP.c); }
calc(); enter('hero', true); pick(); loop(); document.fonts?.load(`600 20px ${SANS}`); document.fonts?.load(`400 20px ${MONO}`);
})();
