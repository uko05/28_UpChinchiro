// UPチンチロ(28_UpChinchiro) 2026-12-05
// 試作(Downloads/チンチロ試作/チンチロ縦画面試作.html v0.33)の見た目・音・演出をもとに、サイコロの計算と精算をサーバーに移したもの。
// サーバー: 24_AccountCenter/functions/chinchiro.js(窓口)・chinchiroEngine.mjs(物理と役)
import { app, db } from './firebaseConfig.js';
import { doc, getDoc, collection, query, where, getCountFromServer } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js';

// ===================== 言語(2026-12-06) =====================
// うーこの部屋 共通の保存場所(localStorage 'lang')を読み書きして、ほかのサイトと引き継ぐ。
// 文字は tx('日本語', 'English') で出し分ける。静的な文字は index.html の data-en。
let lang = 'ja';
try { lang = localStorage.getItem('lang') === 'en' ? 'en' : 'ja'; } catch (e) {}
const tx = (ja, en) => (lang === 'en' ? en : ja);
// 役の名前(サーバーは日本語の label を返すので、英語は kind・rank から作る)
function handLabel(h) {
  if (!h) return '';
  if (lang !== 'en' || !h.kind) return h.label || '';
  if (h.spill || h.label === 'ションベン') return 'Spill';
  switch (h.kind) {
    case 'pin': return 'Pinzoro';
    case 'zoro': return `Triple ${h.rank - 90}s`;
    case '456': return 'Shigoro';
    case '123': return 'Hifumi';
    case 'me': return `Point ${h.rank}`;
    default: return 'No Point';
  }
}

// ===================== 見た目(three.js) =====================
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a1d14);
const camera = new THREE.PerspectiveCamera(44, 1.6, 0.1, 100);
camera.position.set(0, 16.4, 4.8);
camera.lookAt(0, 0, 0.45);

scene.add(new THREE.HemisphereLight(0xfff4e0, 0x3a2a1c, 0.8));
const sun = new THREE.DirectionalLight(0xfff1dc, 0.85);
sun.position.set(-1.6, 11, 1.8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 25 });
sun.shadow.bias = -0.0008;
scene.add(sun);

function woodTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#5a3d27'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    g.strokeStyle = `rgba(${30 + Math.random() * 30},${18 + Math.random() * 15},10,${0.15 + Math.random() * 0.2})`;
    g.lineWidth = 1 + Math.random() * 3;
    const y = Math.random() * 512;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x / 60 + i) * 4);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
  t.encoding = THREE.sRGBEncoding;
  return t;
}
const tableMesh = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.8 }));
tableMesh.rotation.x = -Math.PI / 2; tableMesh.position.y = -0.36; tableMesh.receiveShadow = true;
scene.add(tableMesh);

// どんぶり: 底は平ら(半径 RF まで)、そこから外は y = K (r-RF)^2 で立ち上がる(当たり判定も同じ形)
const RF = 1.0, K = 0.62, RB = 2.75;
const bowlY = (r) => (r <= RF ? 0 : K * (r - RF) * (r - RF));
const rimY = bowlY(RB);
const prof = [];
for (let i = 0; i <= 40; i++) { const r = (i / 40) * RB; prof.push(new THREE.Vector2(r, bowlY(r))); }
prof.push(new THREE.Vector2(RB + 0.08, rimY + 0.06));
prof.push(new THREE.Vector2(RB + 0.2, rimY + 0.02));
prof.push(new THREE.Vector2(RB + 0.22, rimY - 0.08));
for (let i = 1; i <= 16; i++) {
  const t = i / 16;
  prof.push(new THREE.Vector2(RB + 0.22 - t * (RB - 0.9), rimY - 0.08 - t * (rimY - 0.08 + 0.36)));
}
function bowlTexture() {
  const H = 2048;
  const c = document.createElement('canvas'); c.width = 1024; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf8f1'; g.fillRect(0, 0, 1024, H);
  const N = prof.length - 1;
  const y = (i) => (1 - i / N) * H;          // 輪郭の点の番号 → canvas の y
  g.fillStyle = '#2c4a8a';
  g.fillRect(0, y(39.4) - 3, 1024, 6);        // 内側の縁のすぐ下
  g.fillRect(0, y(36.5) - 2, 1024, 3);
  g.fillRect(0, y(41.6) - 4, 1024, 8);        // 縁の上
  // 外側の雷文の帯
  const top = Math.min(y(44.5), y(49.5)), bot = Math.max(y(44.5), y(49.5));
  const mid = (top + bot) / 2, s = Math.max(6, (bot - top) * 0.3);
  g.fillRect(0, top, 1024, 4); g.fillRect(0, bot - 4, 1024, 4);
  g.strokeStyle = '#2c4a8a'; g.lineWidth = 3;
  for (let x = 4; x < 1024; x += s * 2.8) {
    g.beginPath();
    g.moveTo(x, mid + s); g.lineTo(x, mid - s); g.lineTo(x + 2 * s, mid - s); g.lineTo(x + 2 * s, mid + s * 0.6);
    g.lineTo(x + s * 0.6, mid + s * 0.6); g.lineTo(x + s * 0.6, mid - s * 0.2); g.lineTo(x + s * 1.3, mid - s * 0.2);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  return t;
}
const bowlMesh = new THREE.Mesh(new THREE.LatheGeometry(prof, 96),
  new THREE.MeshStandardMaterial({ map: bowlTexture(), roughness: 0.2, side: THREE.DoubleSide }));
bowlMesh.receiveShadow = true; bowlMesh.castShadow = true;
const bowlGroup = new THREE.Group();   // 振る人の方へ動かす
bowlGroup.add(bowlMesh);
scene.add(bowlGroup);

// サイコロ
const SZ = 0.6, HALF = SZ / 2;
function roundedBox(size, r, seg) {
  const geo = new THREE.BoxGeometry(size, size, size, seg, seg, seg);
  const p = geo.attributes.position, v = new THREE.Vector3(), inner = size / 2 - r;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = new THREE.Vector3(Math.max(-inner, Math.min(inner, v.x)), Math.max(-inner, Math.min(inner, v.y)), Math.max(-inner, Math.min(inner, v.z)));
    const d = v.clone().sub(c).normalize().multiplyScalar(r);
    p.setXYZ(i, c.x + d.x, c.y + d.y, c.z + d.z);
  }
  geo.computeVertexNormals();
  return geo;
}
const PIPS = {
  1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};
const MAT = {};
for (let n = 1; n <= 6; n++) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f7f1e3'; g.fillRect(0, 0, 256, 256);
  for (const [x, y] of PIPS[n]) {
    const big = n === 1, r = big ? 44 : 22, cx = 128 + x * 64, cy = 128 + y * 64;
    const gr = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    if (big) { gr.addColorStop(0, '#e2483c'); gr.addColorStop(1, '#9e2018'); }
    else { gr.addColorStop(0, '#4a4440'); gr.addColorStop(1, '#141210'); }
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
  MAT[n] = new THREE.MeshStandardMaterial({ map: t, roughness: 0.35 });
}
// BoxGeometry の面の順: +x, -x, +y, -y, +z, -z(向かい合う面の合計が7)
const BASE_VALUES = [3, 4, 1, 6, 2, 5];
const FACE_NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((a) => new THREE.Vector3(...a));
const diceGeo = roundedBox(SZ, 0.08, 6);

// ===================== 音 =====================
// 音のファイルは使わず、その場で合成する。種類は「音」のリストで選ぶ。
// 当たった相手: bowl(どんぶり)・dice(サイコロどうし)・table(台)
let actx = null;
const SOUND_KEY = 'chinchiroSoundType';
const soundSel = document.getElementById('sound');

function ac() {
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
// 雑音を短く鳴らす(フィルターで音色を作る)
function noiseHit(a, { type = 'bandpass', freq, q = 4, len = 0.06, curve = 6, gain }) {
  const buf = a.createBuffer(1, Math.floor(a.sampleRate * len), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, curve);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = a.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(a.destination); src.start();
}
// 響き(高さの違う正弦波を重ねて、減っていく)
function ring(a, partials, gain) {
  const t = a.currentTime;
  for (const [freq, decay, amp] of partials) {
    const o = a.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * amp, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + decay + 0.02);
  }
}
const rnd = (x) => x * (0.92 + Math.random() * 0.16);
const SOUNDS = {
  ceramic: { name: '陶器のどんぶり・カチッ', play(a, kind, p) {
    const f = { bowl: 2400, dice: 3800, table: 1300 }[kind];
    noiseHit(a, { freq: rnd(f), q: 4, len: 0.06, gain: 0.12 + p * 0.75 });
  } },
  ceramicRing: { name: '陶器のどんぶり・チンと響く', play(a, kind, p) {
    if (kind === 'bowl') {
      noiseHit(a, { freq: rnd(3000), q: 3, len: 0.04, gain: 0.1 + p * 0.5 });
      const b = rnd(1850);
      ring(a, [[b, 0.45, 1], [b * 2.32, 0.3, 0.6], [b * 3.9, 0.18, 0.35]], 0.04 + p * 0.22);
    } else if (kind === 'dice') noiseHit(a, { freq: rnd(4200), q: 5, len: 0.04, gain: 0.1 + p * 0.6 });
    else noiseHit(a, { freq: rnd(1200), q: 2, len: 0.07, gain: 0.1 + p * 0.6 });
  } },
  wood: { name: '木の器・コトッ', play(a, kind, p) {
    if (kind === 'dice') { noiseHit(a, { freq: rnd(2600), q: 5, len: 0.04, gain: 0.1 + p * 0.6 }); return; }
    noiseHit(a, { freq: rnd(kind === 'bowl' ? 900 : 650), q: 2.5, len: 0.09, curve: 4, gain: 0.15 + p * 0.8 });
    ring(a, [[rnd(kind === 'bowl' ? 420 : 300), 0.08, 1]], 0.05 + p * 0.25);
  } },
  bone: { name: '骨のサイコロ・コツッ', play(a, kind, p) {
    const f = { bowl: 1900, dice: 2600, table: 1100 }[kind];
    noiseHit(a, { freq: rnd(f), q: 7, len: 0.05, curve: 7, gain: 0.15 + p * 0.8 });
    ring(a, [[rnd(f * 0.8), 0.035, 1]], 0.03 + p * 0.15);
  } },
  plastic: { name: 'プラスチック・カラッ', play(a, kind, p) {
    const f = { bowl: 5200, dice: 6500, table: 3500 }[kind];
    noiseHit(a, { type: 'highpass', freq: rnd(f), q: 1, len: 0.03, curve: 5, gain: 0.08 + p * 0.5 });
  } },
  metal: { name: '金属のボウル・カーン', play(a, kind, p) {
    if (kind === 'bowl') {
      noiseHit(a, { freq: rnd(3500), q: 2, len: 0.03, gain: 0.08 + p * 0.4 });
      const b = rnd(980);
      ring(a, [[b, 0.9, 1], [b * 2.76, 0.6, 0.55], [b * 5.4, 0.35, 0.3], [b * 8.9, 0.2, 0.15]], 0.03 + p * 0.2);
    } else noiseHit(a, { freq: rnd(kind === 'dice' ? 3800 : 1200), q: 4, len: 0.05, gain: 0.1 + p * 0.6 });
  } },
  soft: { name: 'ひかえめ', play(a, kind, p) {
    noiseHit(a, { type: 'lowpass', freq: rnd(kind === 'dice' ? 2200 : 1400), q: 0.7, len: 0.05, curve: 5, gain: 0.05 + p * 0.3 });
  } },
  // 2026-12-05: 「ひかえめ」が一番近いとのことで、その近くの音を3つ
  softClear: { name: 'ひかえめ・少しはっきり', play(a, kind, p) {
    noiseHit(a, { type: 'lowpass', freq: rnd(kind === 'dice' ? 3200 : 2200), q: 1.2, len: 0.045, curve: 6, gain: 0.06 + p * 0.38 });
  } },
  softDeep: { name: 'ひかえめ・少し低く重め', play(a, kind, p) {
    noiseHit(a, { type: 'lowpass', freq: rnd(kind === 'dice' ? 1600 : 950), q: 0.9, len: 0.07, curve: 4, gain: 0.07 + p * 0.38 });
  } },
  softWood: { name: 'ひかえめ・少しコトッ', play(a, kind, p) {
    noiseHit(a, { type: 'lowpass', freq: rnd(kind === 'dice' ? 2000 : 1300), q: 0.8, len: 0.05, curve: 5, gain: 0.05 + p * 0.3 });
    if (kind !== 'dice') ring(a, [[rnd(kind === 'bowl' ? 520 : 380), 0.05, 1]], 0.02 + p * 0.1);
  } },
};
// 音のリストを作る(最後に「音なし」)
soundSel.innerHTML = Object.entries(SOUNDS).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('') + '<option value="none">音なし</option>';
soundSel.value = 'soft';
try { const v = localStorage.getItem(SOUND_KEY); if (v && soundSel.querySelector(`option[value="${v}"]`)) soundSel.value = v; } catch (e) { /* 保存できない環境 */ }
let lastClack = 0;
function clack(power, pitch = 1) {
  const s = SOUNDS[soundSel.value];
  if (!s) return;
  const now = performance.now();
  if (now - lastClack < 18) return;   // 同時にたくさん当たった時に鳴らしすぎない
  lastClack = now;
  const kind = pitch > 1.2 ? 'dice' : pitch < 0.75 ? 'table' : 'bowl';
  try { s.play(ac(), kind, Math.min(1, power)); } catch (e) { console.warn('[sound]', e); }
}
// 選んだら試しに鳴らす(どんぶり→サイコロどうし→どんぶり)
soundSel.addEventListener('change', () => {
  try { localStorage.setItem(SOUND_KEY, soundSel.value); } catch (e) { /* 保存できない環境 */ }
  [[0.7, 0.9], [0.5, 1.45], [0.35, 0.9]].forEach(([p, k], i) => setTimeout(() => { lastClack = 0; clack(p, k); }, i * 140));
});


// ===================== 台の大きさ(サーバーの chinchiroEngine.mjs と同じ値) =====================
const FENCE = { x0: -9.6, x1: 9.6, z0: -6.2, z1: 6.6 };   // 画面に映る台の範囲(layoutTable() で決め直す)
const SRV_FENCE = 5.0;        // サーバーの見えない柵(どんぶりの中心から)
const HAND_Y = rimY + 1.9;    // 手に持ったサイコロの高さ
const HAND_GAP = 1.0;         // 手に持った3つの間隔

// ===================== 席・どんぶり・サイコロの表示 =====================
// 卓(サーバーの TABLES と同じ)
const RATE_TABLES = [{ rate: 10, line: 100, fee: 0 }, { rate: 100, line: 1000, fee: 0 }];   // 入場料は 2026-12-06 からなし
// カスタムレート(UP交換所で解放した人だけ。サーバーの CUSTOM_RATES と同じ)
const CUSTOM_RATES = [200, 300, 400, 500];
const customTable = (rate) => ({ rate, line: rate * 10, fee: 0, custom: true });
let customPick = 200;
try { const v = Number(localStorage.getItem('chinchiroCustomRate')); if (CUSTOM_RATES.includes(v)) customPick = v; } catch (e) {}
const SEATS = [
  { name: 'あなた', short: '自', color: '#d9a441', pos: [0, 5.75], me: true },
  { name: 'シュバルン', short: 'シ', color: '#7fb6e0', pos: [8.6, 0.2], ja: 'シュバルン', en: 'Schwarn', ja1: 'シ', en1: 'S' },
  { name: 'アッシャ', short: 'ア', color: '#e59bb5', pos: [0, -5.55], ja: 'アッシャ', en: 'Asha', ja1: 'ア', en1: 'A' },
  { name: 'クラバー', short: 'ク', color: '#9fd08a', pos: [-8.6, 0.2], ja: 'クラバー', en: 'Clabber', ja1: 'ク', en1: 'C' },
];
// CPUの名前と頭文字を、今の言語にそろえる
function applySeatNames() {
  SEATS.forEach((s, i) => {
    if (s.me) {   // ログイン前の自分の札(ログイン後は名前とアイコンになる)
      if (s.custom) return;
      s.name = tx('あなた', 'You'); s.short = tx('自', 'Me');
      const el = seatEls?.[i]; if (!el) return;
      el.querySelector('.seat-name').textContent = s.name;
      const av = el.querySelector('div.avatar'); if (av) av.textContent = s.short;
      return;
    }
    s.name = tx(s.ja, s.en); s.short = tx(s.ja1, s.en1);
    const el = seatEls?.[i]; if (!el) return;
    el.querySelector('.seat-name').textContent = s.name;
    const av = el.querySelector('.avatar'); if (av) av.textContent = s.short;
  });
  seatEls?.forEach((el) => { const o = el.querySelector('.oya'); if (o) o.textContent = tx('親', 'Dealer'); });
}
const whoName = (i) => (SEATS[i].me ? tx('あなた', 'You') : SEATS[i].name);
const BOWL_PULL = 0.26;   // 振る人の方へ、どんぶりを寄せる割合
const bowlTarget = { x: 0, z: 0 };
const CAM_FAR = { pos: new THREE.Vector3(0, 16.4, 4.8), look: new THREE.Vector3(0, 0, 0.45) };
const camNow = { pos: CAM_FAR.pos.clone(), look: CAM_FAR.look.clone() };
let camAnim = null;
// 自分の番だけ、どんぶりに少し寄る
let zoomed = false;
function zoomCamera(near) {
  zoomed = near;
  const asp = stage.clientWidth / stage.clientHeight, Hn = Math.max(11.5, 3.6 / (TAN * asp));   // 縦画面でも、どんぶりがはみ出さない近さ
  // 寄った時は「どんぶり試作_手振り」と同じ見え方(どんぶりが真ん中、同じ角度・同じ近さ)
  const look = near ? new THREE.Vector3(bowlTarget.x, 0.2, bowlTarget.z + 0.45) : CAM_FAR.look.clone();
  const pos = near ? new THREE.Vector3(bowlTarget.x, Hn, bowlTarget.z + Hn * 0.296) : CAM_FAR.pos.clone();
  return new Promise((res) => { camAnim = { fp: camNow.pos.clone(), fl: camNow.look.clone(), tp: pos, tl: look, t: 0, res }; });
}
let bowlAnim = null;
function moveBowlTo(seat) {
  const [sx, sz] = SEATS[seat].pos;
  const tx = sx * BOWL_PULL, tz = sz * BOWL_PULL * 1.1;
  return new Promise((res) => { bowlAnim = { fx: bowlGroup.position.x, fz: bowlGroup.position.z, tx, tz, t: 0, res }; bowlTarget.x = tx; bowlTarget.z = tz; });
}

const seatsEl = document.getElementById('seats');
const seatEls = SEATS.map((s, i) => {
  const el = document.createElement('div');
  el.className = 'seat s' + i;
  el.innerHTML = `<div class="seat-top"><div class="avatar" style="background:${s.color}">${s.short}</div><div class="seat-name">${s.name}</div><span class="oya">${tx('親', 'Dealer')}</span></div>
    <div class="seat-up"></div><div class="seat-bottom"><div class="seat-hand"></div><div class="seat-tries"><i></i><i></i><i></i></div></div>`;
  seatsEl.appendChild(el);
  return el;
});
applySeatNames();
// 札は CSS で画面の端に置く。画面上の位置は札そのものから測る
function seatScreen(i) {
  const r = stage.getBoundingClientRect(), e = seatEls[i].getBoundingClientRect();
  return { x: e.left + e.width / 2 - r.left, y: e.top + e.height / 2 - r.top };
}
function placeSeats() {}
// 画面の比率に合わせて、全体が見えるカメラの高さを決め、札の真下の台の位置(どんぶりを寄せる向き・CPUが投げる所)を測る
const TAN = Math.tan((44 / 2) * Math.PI / 180);
function layoutTable() {
  const w = stage.clientWidth, h = stage.clientHeight, asp = w / h;
  const H = Math.max(16.4, 4.9 / (TAN * asp));   // 縦画面では、どんぶりと左右が収まる高さまで上げる
  CAM_FAR.pos.set(0, H, H * 0.29); CAM_FAR.look.set(0, 0, 0.45);
  const cam = camera.clone(); cam.aspect = asp; cam.position.copy(CAM_FAR.pos); cam.lookAt(CAM_FAR.look); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  const ray = new THREE.Raycaster(), pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), at = (sx, sy) => {
    ray.setFromCamera(new THREE.Vector2(sx / w * 2 - 1, -(sy / h) * 2 + 1), cam); const p = new THREE.Vector3(); ray.ray.intersectPlane(pl, p); return p;
  };
  SEATS.forEach((s, i) => { const p = seatScreen(i), q = at(p.x, p.y); s.pos = [q.x, q.z]; });
  // 見えない柵は、画面に映っている台の範囲の少し内側
  const tl = at(0, 0), br = at(w, h), bl = at(0, h);
  FENCE.x0 = Math.max(tl.x, bl.x) + 0.4; FENCE.x1 = -FENCE.x0; FENCE.z0 = tl.z + 0.4; FENCE.z1 = br.z - 0.4;
  if (!camAnim && !zoomed) { camNow.pos.copy(CAM_FAR.pos); camNow.look.copy(CAM_FAR.look); camera.position.copy(camNow.pos); camera.lookAt(camNow.look); }
}

let meshes = [], play = null;
function clearDice() { meshes.forEach((m) => scene.remove(m)); meshes = []; }
const baseMats = FACE_NORMALS.map((n, i) => MAT[BASE_VALUES[i]]);
function newDice() {
  clearDice();
  meshes = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(diceGeo, baseMats);
    m.castShadow = true; m.receiveShadow = true;
    m.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    scene.add(m);
    return m;
  });
}
let hand = null;   // { x, z, side: {x,z} } 手に持っている間
// 手の中でサイコロを振る(シャカシャカ)。サーバーの返事を待つ間と、CPUが投げる前(2026-12-06)
let shaking = false, nextShakeSnd = 0;
function layoutHand() {
  if (!hand) return;
  meshes.forEach((m, i) => { m.position.set(hand.x + hand.side.x * (i - 1) * HAND_GAP, HAND_Y, hand.z + hand.side.z * (i - 1) * HAND_GAP); });
}
function speedMul() { return Number(document.getElementById('speed').value) || 1; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms / speedMul()));


function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  layoutTable();
}
window.addEventListener('resize', resize);
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (bowlAnim) {
    bowlAnim.t = Math.min(1, bowlAnim.t + dt * 1.8 * speedMul());
    const e = 1 - Math.pow(1 - bowlAnim.t, 3);
    bowlGroup.position.set(bowlAnim.fx + (bowlAnim.tx - bowlAnim.fx) * e, 0, bowlAnim.fz + (bowlAnim.tz - bowlAnim.fz) * e);
    if (bowlAnim.t >= 1) { const r = bowlAnim.res; bowlAnim = null; r(); }
  }
  if (camAnim) {
    camAnim.t = Math.min(1, camAnim.t + dt * 1.7 * speedMul());
    const e = camAnim.t < 0.5 ? 4 * camAnim.t ** 3 : 1 - Math.pow(-2 * camAnim.t + 2, 3) / 2;
    camNow.pos.lerpVectors(camAnim.fp, camAnim.tp, e); camNow.look.lerpVectors(camAnim.fl, camAnim.tl, e);
    camera.position.copy(camNow.pos); camera.lookAt(camNow.look);
    placeSeats();
    if (camAnim.t >= 1) { const r = camAnim.res; camAnim = null; r(); }
  }
  if (play) {
    // サーバーの転がり方(30コマ/秒)を、間をなめらかにつないで再生する
    play.t += dt * speedMul();
    const fi = play.t * 30;
    applySimFrame(play, fi);
    const snd = play.sim.s;
    while (play.soundIdx < snd.length && snd[play.soundIdx][0] <= fi) { const s = snd[play.soundIdx++]; clack(s[1], s[2] === 0 ? 0.9 : s[2] === 1 ? 1.45 : 0.6); }
    if (fi >= play.sim.n - 1) { applySimFrame(play, play.sim.n - 1); const p = play; play = null; p.res(p); }
  } else if (hand && shaking) {
    // 手ごと小刻みに揺らし、サイコロどうしもぶつかるように少し寄せて、ばらばらに回す
    const k = now / 1000, sx = Math.sin(k * 31) * 0.22, sz = Math.cos(k * 23) * 0.12, sy = Math.abs(Math.sin(k * 27)) * 0.18;
    meshes.forEach((m, i) => {
      const o = (i - 1) * HAND_GAP * 0.55;
      m.position.set(hand.x + hand.side.x * o + sx + Math.sin(k * 41 + i * 2.1) * 0.08, HAND_Y + sy + Math.sin(k * 37 + i) * 0.07,
        hand.z + hand.side.z * o + sz + Math.cos(k * 43 + i * 1.3) * 0.08);
      m.rotation.x += dt * (9 + i * 2.3); m.rotation.y += dt * (7 + i * 1.7); m.rotation.z += dt * (5 + i * 3.1);
    });
    if (now >= nextShakeSnd) { clack(0.22 + Math.random() * 0.18, 1.5); nextShakeSnd = now + 75 + Math.random() * 70; }
  } else if (hand) {
    meshes.forEach((m, i) => { m.position.y = HAND_Y + Math.sin(now / 300 + i * 1.7) * 0.05; m.rotation.y += dt * (0.6 + i * 0.2); });
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

const bannerEl = document.getElementById('banner'), logEl = document.getElementById('log');
// 文字か「文字を返す関数」を受け取る。関数なら言語を切り替えた時に出し直す
let bannerSrc = null;
const banner = (h) => { bannerSrc = h; bannerEl.innerHTML = typeof h === 'function' ? h() : h; };
const log = (h) => { logEl.insertAdjacentHTML('beforeend', h + '<br>'); logEl.scrollTop = logEl.scrollHeight; };
let myUP = 1000;
let rankNet = 0;   // ランキング用の勝ち負けの合計(入場料は入れない。途中退出のペナルティは入れる)
const net = [0, 0, 0, 0];
function refreshSeats(turn = -1, oya = -1) {
  const fu = document.getElementById('foot-up'); if (fu) fu.textContent = myUP.toLocaleString();
  seatEls.forEach((el, i) => {
    el.classList.toggle('turn', i === turn);
    el.classList.toggle('is-oya', i === oya);
    shown.up = myUP; shown.net[i] = net[i];
    el.querySelector('.seat-up').innerHTML = seatValueText(i);
  });
}
const seatHands = [null, null, null, null];   // 言語を切り替えた時に出し直す用
function setHand(i, h, tries) {
  seatHands[i] = h;
  const el = seatEls[i].querySelector('.seat-hand');
  el.textContent = h ? handLabel(h) : '';
  el.className = 'seat-hand ' + (h ? h.cls : '');
  [...seatEls[i].querySelectorAll('.seat-tries i')].forEach((d, k) => d.classList.toggle('used', k < tries));
}
// 精算: 払う人の札から受け取る人の札へ、UPコインが飛んでいく。届くたびに札の数字が動く
const shown = { up: 0, net: [0, 0, 0, 0] };
// この回の収支(入る前の持ちUPからの増減。入場料も含む)。ゲーム中だけ出す
function gameNetText() {
  let g = null;
  try { g = game; } catch (e) { return ''; }   // 読み込みの途中(まだ game ができていない)
  if (!g || g.startUp == null) return '';
  const v = Math.round(shown.up - g.startUp);
  return `<span class="gnet ${v > 0 ? 'plus' : v < 0 ? 'minus' : ''}">（${v >= 0 ? '+' : ''}${v.toLocaleString()}）</span>`;
}
function seatValueText(i) { return SEATS[i].me ? `${tx('持ちUP', 'UP')} <b>${Math.round(shown.up).toLocaleString()}</b>${gameNetText()}` : `${tx('収支', 'Net')} <b>${shown.net[i] >= 0 ? '+' : ''}${Math.round(shown.net[i]).toLocaleString()}</b>`; }
// コインが何百枚も届く時に、1枚ごとに画面を書き換えると描くのが追いつかず、音と字幕がずれる(2026-12-05)。
// 数字の書き換え・札の弾みは、1コマ(requestAnimationFrame)に1回だけまとめてやる
const dirtySeats = new Set(), lastPulse = new Map();
let flushReq = 0;
const pendingLabels = new Map();   // 「+○○」の表示 → 次に出す文字
function flushUi() {
  flushReq = 0;
  const now = performance.now();
  dirtySeats.forEach((i) => {
    const el = seatEls[i].querySelector('.seat-up');
    el.innerHTML = seatValueText(i);
    if (now - (lastPulse.get(el) || 0) > 90) { lastPulse.set(el, now); el.animate([{ color: '#ffd35a' }, { color: '' }], { duration: 250 }); }
  });
  dirtySeats.clear();
  pendingLabels.forEach((text, label) => {
    label.textContent = text;
    if (now - (lastPulse.get(label) || 0) > 90) { lastPulse.set(label, now); label.animate([{ transform: 'translate(-50%, -50%) scale(1.18)' }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 120, easing: 'ease-out' }); }
  });
  pendingLabels.clear();
}
function requestFlush() { if (!flushReq) flushReq = requestAnimationFrame(flushUi); }
function bumpSeat(i, delta) {
  if (SEATS[i].me) shown.up += delta; else shown.net[i] += delta;
  dirtySeats.add(i); requestFlush();
}
function gainPulse(i) {
  const card = seatEls[i], now = performance.now();
  if (now - (lastPulse.get(card) || 0) < 90) return;
  lastPulse.set(card, now);
  card.animate([{ transform: 'translate(-50%, -50%) scale(1)' }, { transform: 'translate(-50%, -50%) scale(1.07)', boxShadow: '0 0 22px rgba(255,210,80,0.9)', offset: 0.5 }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 160, easing: 'ease-out' });
}
// コインの音: 高めの2音で「キラッ」。同じ受け渡しの中で、届くたびに少しずつ高くなる(最大1オクターブ)
let lastCoin = 0;
function coinSound(step = 0) {
  if (soundSel.value === 'none' || performance.now() - lastCoin < 32) return;
  lastCoin = performance.now();
  try {
    const a = ac(), t = a.currentTime, f = 1760 * Math.pow(2, Math.min(step, 24) / 24);
    [[f, 0, 0.06], [f * 1.5, 0.055, 0.22]].forEach(([freq, at, len]) => {
      for (const [type, amp] of [['triangle', 0.09], ['square', 0.025]]) {
        const o = a.createOscillator(), g = a.createGain();
        o.type = type; o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t + at);
        g.gain.exponentialRampToValueAtTime(amp, t + at + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + len);
        o.connect(g).connect(a.destination); o.start(t + at); o.stop(t + at + len + 0.02);
      }
    });
  } catch (e) { /* 音が出せない環境 */ }
}

// 精算のコイン: 払う人の札から一気にはじけ出て、少し宙に浮いてから、受け取る人の札へ吸い込まれる。
// 1枚=1UP、500枚までは全部飛ばす(それ以上は500枚にして1枚の額を増やす)。
// 受け取る人の札は届くたびに跳ねて光り、横の「+○○」が増えていく。大きい額は最後に画面が少し揺れる
const COIN_MAX = 500;
function sparkAt(x, y) {
  for (let k = 0; k < 3; k++) {
    const el = document.createElement('div');
    el.className = 'spark';
    const ang = Math.random() * Math.PI * 2, d = 18 + Math.random() * 22;
    el.style.left = x + 'px'; el.style.top = y + 'px';
    el.style.setProperty('--sx', Math.cos(ang) * d + 'px'); el.style.setProperty('--sy', Math.sin(ang) * d + 'px');
    stage.appendChild(el); setTimeout(() => el.remove(), 480);
  }
}
// 節目の「ドゥン！」: 受け取った額がレートの半分(100UP卓なら50UP)を超えるたびに、
// 低い一撃＋ドレミの音を鳴らして画面を揺らす。回を重ねるほど音が上がり、揺れも強くなる
const DOON_SCALE = [0, 2, 4, 5, 7, 9, 11];   // ド レ ミ ファ ソ ラ シ(半音の数)
const scaleFreq = (base, level) => base * Math.pow(2, Math.min(DOON_SCALE[level % 7] + 12 * Math.floor(level / 7), 30) / 12);
// 共通: 音を1つ鳴らす(波形・高さ・大きさ・長さ。高さは途中で変えられる)
function tone(a, t, { type = 'sine', f, f2 = null, slide = 0.15, amp, len, attack = 0.005, filter = null }) {
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + slide);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(amp, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  let node = o;
  if (filter) { const fl = a.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(filter[0], t); fl.frequency.exponentialRampToValueAtTime(filter[1], t + len); fl.Q.value = filter[2] || 6; o.connect(fl); node = fl; }
  node.connect(g).connect(a.destination); o.start(t); o.stop(t + len + 0.02);
}
function thump(a, t, from = 150, to = 42, amp = 0.75, len = 0.38) { tone(a, t, { f: from, f2: to, slide: 0.22, amp, len, attack: 0.006 }); }
// ドゥンの音の種類(どれも1回ごとにド→レ→ミ…と上がる)
const DOONS = {
  stab: { name: 'ゲーム風・ジャン（和音）', play(a, t, lv) {
    const f = scaleFreq(261.6, lv);
    thump(a, t, 140, 50, 0.5, 0.3);
    [1, 1.26, 1.5, 2].forEach((m, i) => tone(a, t, { type: i % 2 ? 'square' : 'sawtooth', f: f * m, amp: 0.07, len: 0.42, attack: 0.004, filter: [5000, 900, 1] }));
  } },
  // ここから電子系(2026-12-05 追加)
  supersaw: { name: '電子・シンセ厚め（ジャーン）', play(a, t, lv) {
    const f = scaleFreq(261.6, lv);
    thump(a, t, 140, 48, 0.55, 0.3);
    [1, 1.26, 1.5].forEach((m) => [-12, -5, 0, 5, 12].forEach((cents) =>
      tone(a, t, { type: 'sawtooth', f: f * m * Math.pow(2, cents / 1200), amp: 0.022, len: 0.55, attack: 0.006, filter: [7000, 1200, 0.8] })));
  } },
  chip: { name: '電子・8bit（ピロン）', play(a, t, lv) {
    const f = scaleFreq(523.25, lv);
    thump(a, t, 130, 50, 0.4, 0.22);
    [1, 1.26, 1.5, 2].forEach((m, i) => tone(a, t + i * 0.035, { type: 'square', f: f * m, amp: 0.06, len: 0.12 + (i === 3 ? 0.2 : 0), attack: 0.002 }));
  } },
  powerUp: { name: '電子・パワーアップ（ギュイン）', play(a, t, lv) {
    const f = scaleFreq(261.6, lv);
    thump(a, t, 150, 45, 0.5, 0.3);
    tone(a, t, { type: 'square', f: f * 0.5, f2: f * 2, slide: 0.16, amp: 0.07, len: 0.3, attack: 0.003, filter: [6000, 2000, 1] });
    [1, 1.5].forEach((m) => tone(a, t + 0.14, { type: 'sawtooth', f: f * m * 2, amp: 0.05, len: 0.32, attack: 0.004, filter: [6000, 1500, 1] }));
  } },
  edm: { name: '電子・EDM（ブワン）', play(a, t, lv) {
    const f = scaleFreq(130.81, lv);
    thump(a, t, 180, 40, 0.85, 0.4);
    [1, 2, 2.52, 3].forEach((m) => tone(a, t, { type: 'sawtooth', f: f * m, amp: 0.05, len: 0.5, attack: 0.01, filter: [300, 4500, 6] }));
  } },
  pluck: { name: '電子・プラック（ポロン）', play(a, t, lv) {
    const f = scaleFreq(261.6, lv);
    thump(a, t, 130, 50, 0.4, 0.25);
    [1, 1.5, 2].forEach((m, i) => tone(a, t + i * 0.025, { type: 'sawtooth', f: f * m, amp: 0.08, len: 0.35, attack: 0.002, filter: [4500, 300, 4] }));
  } },
};
const doonSel = document.getElementById('doon-type');
doonSel.innerHTML = Object.entries(DOONS).map(([k, d]) => `<option value="${k}">${d.name}</option>`).join('') + '<option value="none">鳴らさない</option>';
const tempoSel = document.getElementById('doon-tempo');
try { const v = localStorage.getItem('chinchiroDoonTempo'); if (v && tempoSel.querySelector(`option[value="${v}"]`)) tempoSel.value = v; } catch (e) { /* 保存できない環境 */ }
tempoSel.addEventListener('change', () => {
  try { localStorage.setItem('chinchiroDoonTempo', tempoSel.value); } catch (e) { /* 保存できない環境 */ }
  const ms = Number(tempoSel.value);
  [0, 1, 2, 3].forEach((lv) => setTimeout(() => doonSound(lv), lv * ms));   // その速さでドレミファと試しに鳴らす
});
try { const v = localStorage.getItem('chinchiroDoonType'); if (v && doonSel.querySelector(`option[value="${v}"]`)) doonSel.value = v; } catch (e) { /* 保存できない環境 */ }
doonSel.addEventListener('change', () => {
  try { localStorage.setItem('chinchiroDoonType', doonSel.value); } catch (e) { /* 保存できない環境 */ }
  [0, 1, 2].forEach((lv) => setTimeout(() => doonSound(lv), lv * 420));   // ドレミと3回、試しに鳴らす
});
function doonSound(level) {
  const d = DOONS[doonSel.value];
  if (!d || soundSel.value === 'none') return;
  try { const a = ac(); d.play(a, a.currentTime, level); } catch (e) { console.warn('[doon]', e); }
}
// ドゥンの時の画面の演出(回を重ねるほど大きく)
function doonFx(to, level, milestone = null) {
  const b = seatScreen(to), r = stage.getBoundingClientRect();
  // 衝撃波の輪
  for (let k = 0; k < 1; k++) {   // 1回のドゥンに輪は1つ(音とぴったり合うように)。回を重ねるほど大きく
    const ring = document.createElement('div');
    ring.className = 'shock';
    const size = 130 + level * 26;
    ring.style.width = ring.style.height = size + 'px'; ring.style.left = b.x + 'px'; ring.style.top = b.y + 'px';
    stage.appendChild(ring);
    ring.style.borderWidth = Math.min(16, 8 + level) + 'px';
    ring.animate([{ transform: 'translate(-50%, -50%) scale(0.35)', opacity: 1 }, { transform: `translate(-50%, -50%) scale(${3.2 + level * 0.35})`, opacity: 0 }],
      { duration: 520, delay: k * 110, easing: 'cubic-bezier(.1,.7,.3,1)', fill: 'both' }).onfinish = () => ring.remove();
  }
  // 画面が金色に光る
  const fl = document.createElement('div');
  fl.className = 'flash';
  fl.style.setProperty('--fx', (b.x / r.width * 100) + '%'); fl.style.setProperty('--fy', (b.y / r.height * 100) + '%');
  stage.appendChild(fl);
  fl.animate([{ opacity: 0 }, { opacity: Math.min(1, 0.72 + level * 0.05) }, { opacity: 0 }], { duration: 360, easing: 'ease-out' }).onfinish = () => fl.remove();
  // 光の粒(多め・遠くまで)
  for (let k = 0; k < 12 + level * 2; k++) {
    const el = document.createElement('div');
    el.className = 'spark';
    const ang = Math.random() * Math.PI * 2, d = 40 + Math.random() * (50 + level * 12);
    el.style.left = b.x + 'px'; el.style.top = b.y + 'px';
    el.style.setProperty('--sx', Math.cos(ang) * d + 'px'); el.style.setProperty('--sy', Math.sin(ang) * d + 'px');
    el.style.width = el.style.height = (16 + Math.random() * 14) + 'px';
    if (SEATS[to].me) el.style.setProperty('--sc', sparkColor(level));
    stage.appendChild(el); setTimeout(() => el.remove(), 480);
  }
  // 節目の数字が飛び出す
  if (milestone == null) return;
  const m = document.createElement('div');
  m.className = 'milestone'; m.textContent = `+${milestone.toLocaleString()}`;
  m.style.left = b.x + 'px'; m.style.top = (b.y - 40) + 'px'; m.style.fontSize = (SEATS[to].me ? 2.4 + Math.min(level, 10) * 0.2 : 1.3 + Math.min(level, 10) * 0.12) + 'rem';   // 自分はCPUよりずっと大きく
  stage.appendChild(m);
  m.animate([{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 }, { transform: 'translate(-50%, -90%) scale(1.25)', opacity: 1, offset: 0.25 }, { transform: 'translate(-50%, -260%) scale(1)', opacity: 0 }],
    { duration: 900, easing: 'ease-out' }).onfinish = () => m.remove();
}
// ドゥンのたびに画面の真ん中に出す褒め言葉(だんだん大げさに)
const PRAISE = ['Nice!', 'Good!', 'Great!', 'Excellent!', 'Amazing!', 'Fantastic!', 'EEYAN!', 'Wonderful!', 'Incredible!', 'Awesome!', 'Superb!', 'Brilliant!', 'Spectacular!', 'Legendary!', 'BAKATARE!'];   // 2026-12-05: Unbelievable! をやめて、7段目に EEYAN!   // 最後の段は BAKATARE!(2026-12-05)
// 言葉ごとの色。白 → 銀 → 銅 → 金 → 光る金 → 炎の金 → ローズゴールド → プラチナ → 宝石 → 半分虹 → 虹(だんだん速く・強く光る)
const RAINBOW = 'linear-gradient(100deg, #ff5a7a, #ffb84a, #fff36a, #7dff9a, #5ac8ff, #c77dff, #ff5a7a)';
const PRAISE_STYLE = [
  { fc: '#ffffff', edge: '#3a3a3a', glow: 10, glowc: 'rgba(255,255,255,0.6)' },   // Nice!  白(前と同じ出方)
  { fc: '#d4dce6', edge: '#2a3038', glow: 12, glowc: 'rgba(210,225,240,0.7)' },   // Good!  銀(前と同じ出方)
  { fc: '#eaa06a', edge: '#3a1a08', glow: 14, glowc: 'rgba(240,150,80,0.7)' },   // Great! 銅(前と同じ出方)
  { bg: 'linear-gradient(180deg, #fff6c0 0%, #ffd34a 45%, #e08a00 55%, #ffd860 100%)', edge: '#5a2d00', glow: 16, glowc: 'rgba(255,180,40,0.9)' },   // Excellent! 金
  { bg: 'linear-gradient(100deg, #ffd34a 0%, #fff8d0 18%, #ffd34a 32%, #e08a00 55%, #ffe680 75%, #ffd34a 100%)', edge: '#5a2d00', glow: 20, glowc: 'rgba(255,180,40,0.95)', shine: true },   // Amazing! 光る金
  { bg: 'linear-gradient(100deg, #ff7a2a 0%, #ffe07a 20%, #ff4a2a 40%, #ffd34a 60%, #ff7a2a 80%, #ffe07a 100%)', edge: '#4a1000', glow: 22, glowc: 'rgba(255,110,30,0.95)', shine: true }, // Fantastic! 炎の金
  { bg: 'linear-gradient(100deg, #ffb3c6 0%, #fff0e0 20%, #f08aa8 40%, #ffd1a0 60%, #ffb3c6 80%, #fff0e0 100%)', edge: '#4a1028', glow: 24, glowc: 'rgba(255,150,190,0.95)', shine: true }, // Wonderful! ローズゴールド
  { bg: 'linear-gradient(100deg, #e8f4ff 0%, #ffffff 18%, #a8c8e8 36%, #ffffff 54%, #c8e0ff 72%, #e8f4ff 100%)', edge: '#1a2a40', glow: 26, glowc: 'rgba(180,220,255,1)', shine: true },   // Incredible! プラチナ
  { bg: 'linear-gradient(100deg, #3affb0 0%, #e0fff4 20%, #1ad0ff 40%, #b8f0ff 60%, #3affb0 80%, #e0fff4 100%)', edge: '#00302a', glow: 28, glowc: 'rgba(60,255,200,0.95)', shine: true },   // Awesome! 宝石(緑と水色)
  { bg: 'linear-gradient(100deg, #ff6ab0, #ffd34a, #5ae0ff, #ff6ab0)', edge: '#2a1030', glow: 30, glowc: 'rgba(255,160,220,0.95)', shine: true },                                      // Superb! 半分虹
  { bg: RAINBOW, edge: '#2a1200', glow: 30, glowc: 'rgba(255,255,255,0.9)', shine: true, spd: 1.0 },   // Brilliant! 虹
  { bg: RAINBOW, edge: '#2a1200', glow: 34, glowc: 'rgba(255,255,255,0.95)', shine: true, spd: 0.8 },  // Unbelievable!
  { bg: RAINBOW, edge: '#2a1200', glow: 38, glowc: 'rgba(255,220,120,1)', shine: true, spd: 0.6 },     // Spectacular!
  { bg: RAINBOW, edge: '#1a0800', glow: 44, glowc: 'rgba(255,200,80,1)', shine: true, spd: 0.45 },     // Legendary!
  { bg: RAINBOW, edge: '#000000', glow: 52, glowc: 'rgba(255,255,255,1)', shine: true, spd: 0.3 },     // BAKATARE!
];
// 光の粒の色: 言葉の色に合わせる。虹の段階(10〜)は粒ごとに色を変える
const SPARK_COLORS = ['#ffffff', '#d8e2ee', '#f0a070', '#ffd34a', '#ffe07a', '#ff7a3a', '#ff9cc0', '#cfe6ff', '#3affb0', '#ff8ad0'];
function sparkColor(level) {
  if (level >= SPARK_COLORS.length) return `hsl(${Math.floor(Math.random() * 360)}, 100%, 65%)`;
  return SPARK_COLORS[level];
}
let praiseEl = null;
function praise(to, level) {
  if (!SEATS[to].me) return;   // 自分がもらう時だけ
  if (praiseEl) praiseEl.remove();
  const tier = Math.min(4, Math.floor(level / 3));   // 3回ごとに動きや光の粒が増える(0〜4)
  const st = PRAISE_STYLE[Math.min(level, PRAISE_STYLE.length - 1)];
  const el = document.createElement('div');
  el.className = st.fc ? 'praise flat' : 'praise c' + Math.min(level, PRAISE_STYLE.length - 1) + (st.shine ? ' shine' : '');
  if (st.fc) el.style.setProperty('--fc', st.fc); else el.style.backgroundImage = st.bg;
  el.style.setProperty('--edge', st.edge); el.style.setProperty('--glow', st.glow + 'px'); el.style.setProperty('--glowc', st.glowc);
  if (st.spd) el.style.setProperty('--spd', st.spd + 's');
  el.textContent = PRAISE[Math.min(level, PRAISE.length - 1)];
  el.style.fontSize = (3 + Math.min(level, 14) * 0.32) + 'rem';
  stage.appendChild(el); praiseEl = el;
  // 画面からはみ出す長い言葉は縮める
  const maxW = stage.clientWidth * 0.9;
  if (el.offsetWidth > maxW) el.style.fontSize = (parseFloat(el.style.fontSize) * maxW / el.offsetWidth) + 'rem';
  const pop = 1.15 + tier * 0.08;
  el.animate([
    { transform: 'translate(-50%, -50%) scale(0.3)', opacity: 0 },
    { transform: `translate(-50%, -50%) scale(${pop})`, opacity: 1, offset: 0.18 },
    { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.36 },
    { transform: 'translate(-50%, -50%) scale(1.03)', opacity: 1, offset: 0.75 },
    { transform: 'translate(-50%, -60%) scale(1.06)', opacity: 0 },
  ], { duration: 1000 + tier * 120, easing: 'ease-out' }).onfinish = () => { el.remove(); if (praiseEl === el) praiseEl = null; };
  // 段階2以降: 言葉のまわりに光の粒
  if (tier >= 2) {   // Wonderful! から、言葉のまわりに光の粒(前と同じ)
    const r = stage.getBoundingClientRect(), cx = r.width / 2, cy = r.height * 0.4, w = el.offsetWidth / 2, h = el.offsetHeight / 2;
    for (let k = 0; k < 8 + tier * 6; k++) {
      setTimeout(() => {
        const sp = document.createElement('div');
        sp.className = 'spark';
        sp.style.left = (cx + (Math.random() - 0.5) * 2 * w) + 'px'; sp.style.top = (cy + (Math.random() - 0.5) * 2.4 * h) + 'px';
        const ang = Math.random() * Math.PI * 2, d = 20 + Math.random() * 40;
        sp.style.setProperty('--sx', Math.cos(ang) * d + 'px'); sp.style.setProperty('--sy', Math.sin(ang) * d + 'px');
        sp.style.width = sp.style.height = (14 + Math.random() * 18) + 'px';
        sp.style.setProperty('--sc', sparkColor(level));
        stage.appendChild(sp); setTimeout(() => sp.remove(), 480);
      }, Math.random() * 500);
    }
  }
}
// 受け取りが大きい時、最後に真ん中にドンと出す
function bigWin(to, amount, rate) {
  const x = amount / rate;
  const text = x >= 10 ? tx('超大勝ち！！', 'HUGE WIN!!') : x >= 5 ? tx('大勝ち！', 'BIG WIN!') : x >= 3 ? tx('ナイス！', 'Nice!') : '';
  if (!text) return false;
  const who = whoName(to);
  const el = document.createElement('div');
  el.className = 'bigwin';
  el.innerHTML = `<div class="t">${text}</div><div class="v">${who}　+${Math.round(amount).toLocaleString()}UP</div>`;
  stage.appendChild(el);
  el.animate([{ transform: 'translate(-50%, -50%) scale(0.2) rotate(-8deg)', opacity: 0 }, { transform: 'translate(-50%, -50%) scale(1.15) rotate(2deg)', opacity: 1, offset: 0.18 },
    { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.3 }, { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.85 }, { transform: 'translate(-50%, -50%) scale(1.05)', opacity: 0 }],
    { duration: 1800, easing: 'ease-out' }).onfinish = () => el.remove();
  const lv = Math.min(12, Math.round(x));
  doonShake(lv); doonFx(to, lv);   // 数字は「+○○」に出ているので、ここでは出さない
  return true;
}
function doonShake(level) {
  const amp = Math.min(16, 4 + level * 1.6);
  stage.animate([
    { transform: 'translate(0, 0)' }, { transform: `translate(${-amp}px, ${amp * 0.5}px)` }, { transform: `translate(${amp * 0.8}px, ${-amp * 0.6}px)` },
    { transform: `translate(${-amp * 0.5}px, ${amp * 0.3}px)` }, { transform: `translate(${amp * 0.25}px, 0)` }, { transform: 'translate(0, 0)' },
  ], { duration: 260, easing: 'ease-out' });
}

// 1人(to)が、何人か(sources: [{from, amount}])から同時に受け取る。「+○○」とドゥンは受け取る人の合計で数える
function payTo(to, sources, sp, rate) {
  const step = Math.max(1, rate / 2);   // 何UPごとに「ドゥン！」を鳴らすか
  const b = seatScreen(to);
  const label = document.createElement('div');
  label.className = 'gainlabel'; label.style.left = (b.x + 112) + 'px'; label.style.top = b.y + 'px'; label.textContent = '+0';
  if (b.x > stage.clientWidth * 0.7) label.style.left = (b.x - 112) + 'px';
  const withSound = true;   // 精算の音は全員分鳴らす(2026-12-05 決定。親から順に精算するので重ならない)
  const coins = [];
  sources.forEach((src) => {
    const n = Math.max(1, Math.min(COIN_MAX, Math.round(src.amount)));
    for (let k = 0; k < n; k++) coins.push({ from: src.from, per: src.amount / n, k, n });
  });
  const total = coins.length;
  // ドレミの速さ: ドゥンとドゥンの間(ms)を選べる。コインの流れる速さをそれに合わせる
  // (ドゥンはコインが節目の額まで届いた時に鳴るので、コインをゆっくり流すとドゥンの間も広がる)
  const sumAmount = sources.reduce((v, x) => v + x.amount, 0);
  const tempo = Number(document.getElementById('doon-tempo').value) || 300;
  const nMax = Math.max(...sources.map((x) => Math.min(COIN_MAX, Math.round(x.amount))));
  const release = Math.max(Math.min(1100, 120 + nMax * 9), Math.floor(sumAmount / step) * tempo);
  let got = 0, arrived = 0, doons = 0;
  return Promise.all(coins.map((c) => new Promise((res) => {
    const a = seatScreen(c.from);
    const spread = Math.min(150, 50 + Math.sqrt(c.n) * 7);    // はじける広さ(px)
    const dd = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / dd, uy = (b.y - a.y) / dd;
    // コインは飛ぶ直前に1枚ずつ作る(最初に何百枚もまとめて作ると、その瞬間に画面が止まる)
    const delay = ((c.k / c.n) * release) / sp;
    setTimeout(() => {
      const wrap = document.createElement('div');
      wrap.className = 'coin';
      wrap.innerHTML = '<img src="img/up_coin.png" alt="">';
      wrap.querySelector('img').style.animationDelay = `-${Math.random() * 0.42}s`;
      stage.appendChild(wrap);
      const ang = Math.random() * Math.PI * 2, r = spread * (0.35 + Math.random() * 0.65);
      const bx = a.x + ux * 55 + Math.cos(ang) * r, by = a.y + uy * 55 + Math.sin(ang) * r * 0.75;   // はじけた先(受け取る人の側に少し寄せる)
      const hx = bx + (Math.random() - 0.5) * 14, hy = by - 8 - Math.random() * 10;   // 宙に浮く
      const pt = (x, y, sc, o, easing) => ({ transform: `translate(${x - 15}px, ${y - 15}px) scale(${sc})`, opacity: o, ...(easing ? { easing } : {}) });
      const dur = (950 + Math.random() * 60) / sp;   // ほぼ同じ長さにして、届く間隔(=ドゥンの間隔)をそろえる
      const anim = wrap.animate([
        { offset: 0, ...pt(a.x, a.y, 0.3, 0, 'cubic-bezier(.15,.8,.3,1)') },
        { offset: 0.22, ...pt(bx, by, 1.15, 1, 'ease-out') },
        { offset: 0.38, ...pt(hx, hy, 1.05, 1, 'cubic-bezier(.55,0,.85,.35)') },   // ここから吸い込まれる(だんだん速く)
        { offset: 0.94, ...pt(b.x, b.y, 0.85, 1) },
        { offset: 1, ...pt(b.x, b.y, 0.4, 0) },
      ], { duration: dur, fill: 'both' });
      setTimeout(() => bumpSeat(c.from, -c.per), dur * 0.1);
      anim.onfinish = () => {
        wrap.remove();
        arrived++; got += c.per;
        if (arrived === 1) stage.appendChild(label);   // 最初の1枚が届いたら「+○○」を出す
        bumpSeat(to, c.per);
        if (withSound) coinSound(arrived);
        // 最初の1枚で1回目、そのあとは節目の額を超えるたびに鳴らす(鳴り始めを早く)
        if (Math.floor((got + 1e-6) / step) + 1 > doons) {
          doons = Math.floor((got + 1e-6) / step) + 1;
          const lv = doons - 1;
          if (withSound) doonSound(lv);
          doonShake(lv);
          doonFx(to, lv, lv === 0 ? null : Math.round(got));   // 最初の1枚で鳴らす1回目は数字なし(「+1」にならないように)
          praise(to, lv);
          label.animate([{ transform: 'translate(-50%, -50%) scale(1.6)' }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 220, easing: 'cubic-bezier(.2,1.6,.4,1)' });
          seatEls[to].animate([{ transform: 'translate(-50%, -50%) scale(1.15)' }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 240, easing: 'ease-out' });
        }
        pendingLabels.set(label, `+${Math.round(got).toLocaleString()}`); requestFlush();
        gainPulse(to);
        if (c.k % (total > 200 ? 8 : 3) === 0 || c.n < 20) sparkAt(b.x + (Math.random() - 0.5) * 50, b.y + (Math.random() - 0.5) * 24);   // 多い時は粒を間引く
        if (arrived === total) {
          setTimeout(() => { label.style.opacity = '0'; setTimeout(() => label.remove(), 450); }, 900 / sp);
        }
        res();
      };
    }, delay);
  })));
}
// 精算の順番: まず親が受け取る分(負けた子ぜんぶから同時に)、そのあと親が払う分を、親の次の席から1人ずつ
async function payCoins(transfers, rate, oya) {
  if (!transfers.length) return wait(600);
  const sp = speedMul();
  const toOya = transfers.filter((t) => t.to === oya);
  if (toOya.length) { await payTo(oya, toOya, sp, rate); await wait(450); }
  for (let n = 1; n < 4; n++) {
    const c = (oya + n) % 4;
    const fromOya = transfers.filter((t) => t.to === c);
    if (fromOya.length) { await payTo(c, fromOya, sp, rate); await wait(450); }
  }
  await wait(300);
}

function floatAt(i, text, cls) {
  const p = seatScreen(i), el = document.createElement('div');
  el.className = 'float ' + cls; el.textContent = text;
  el.style.left = p.x + 'px'; el.style.top = (p.y - 44) + 'px';
  stage.appendChild(el); setTimeout(() => el.remove(), 1900);
}

// CPU: 自分の席の方から、どんぶりの真ん中あたりへ投げる。たまに強すぎてこぼす

let waitPlayer = null;
const bigEl = document.getElementById('bigres');
function showBig(i, h, faces) {
  const who = whoName(i);
  const dice = (h.spill || h.label === 'ションベン') ? tx('どんぶりの外にこぼれました', 'A die fell out of the bowl') : [...faces].sort((a, b) => a - b).join(tx('・', '-'));
  bigEl.className = 'bigres';
  bigEl.innerHTML = `<div class="who">${esc(who)}</div><div class="name">${handLabel(h)}</div><div class="dice">${dice}</div>`;
  void bigEl.offsetWidth;   // アニメーションをやり直す
  bigEl.className = 'bigres show ' + h.cls;
}

// 親が変わる時: 「親」の丸が、前の親の札から次の親の札へ飛んでいく(最初の局は真ん中から)
let curOya = -1;
function passOya(to) {
  const from = curOya;
  const b = seatScreen(to), r = stage.getBoundingClientRect();
  const a = from >= 0 ? seatScreen(from) : { x: r.width / 2, y: r.height * 0.45 };
  refreshSeats(-1, -1);   // 移っている間は、どの札にも「親」を出さない
  const tk = document.createElement('div');
  tk.className = 'oya-token' + (lang === 'en' ? ' en' : ''); tk.textContent = tx('親', 'Dealer');
  stage.appendChild(tk);
  banner(() => tx(`親が <b>${esc(whoName(to))}</b> に移ります`, `The dealer passes to <b>${esc(whoName(to))}</b>`));
  const mx = (a.x + b.x) / 2, my = Math.min(a.y, b.y) - 90;
  const sp = speedMul();
  const anim = tk.animate([
    { transform: `translate(${a.x}px, ${a.y}px) scale(${from >= 0 ? 0.6 : 0.2})`, opacity: from >= 0 ? 1 : 0 },
    { transform: `translate(${a.x}px, ${a.y - 24}px) scale(1.25)`, opacity: 1, offset: 0.18 },
    { transform: `translate(${mx}px, ${my}px) scale(1.6)`, offset: 0.55 },
    { transform: `translate(${b.x}px, ${b.y}px) scale(1.1)`, offset: 0.88 },
    { transform: `translate(${b.x}px, ${b.y}px) scale(0.5)`, opacity: 0 },
  ], { duration: 1300 / sp, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' });
  return new Promise((res) => {
    anim.onfinish = () => {
      tk.remove(); curOya = to;
      refreshSeats(-1, to);
      const card = seatEls[to];
      card.animate([{ transform: 'translate(-50%, -50%) scale(1.12)', boxShadow: '0 0 26px rgba(255,200,60,0.95)' }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 420, easing: 'ease-out' });
      try { const a2 = ac(); if (soundSel.value !== 'none') tone(a2, a2.currentTime, { type: 'triangle', f: 880, f2: 1320, slide: 0.12, amp: 0.12, len: 0.3 }); } catch (e) { /* 音が出せない環境 */ }
      setTimeout(res, 350 / sp);
    };
  });
}

// 画面の真ん中に大きく知らせる(SEつき)。消えるまで待つ
function announce(html, cls, se) {
  bigEl.className = 'bigres';   // 前の人の役名の表示が残っていたら消す(重ならないように)
  if (praiseEl) { praiseEl.remove(); praiseEl = null; }
  const el = document.createElement('div');
  el.className = 'announce ' + (cls || '');
  el.innerHTML = html;
  stage.appendChild(el);
  try { if (se && soundSel.value !== 'none') { const a = ac(); se(a, a.currentTime); } } catch (e) { /* 音が出せない環境 */ }
  const sp = speedMul();
  const anim = el.animate([
    { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.12)', opacity: 1, offset: 0.14 },
    { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.24 },
    { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: 0.82 },
    { transform: 'translate(-50%, -50%) scale(1.04)', opacity: 0 },
  ], { duration: 1500 / sp, easing: 'ease-out' });
  return new Promise((res) => { anim.onfinish = () => { el.remove(); res(); }; });
}
// SE: 親が決まった「ピロリン」(ドミソと上がる)
function seOya(a, t) {
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(a, t + i * 0.075, { type: 'triangle', f, amp: 0.16, len: 0.22 + (i === 3 ? 0.25 : 0), attack: 0.004 }));
}
// SE: 精算タイムの「ジャジャーン」(下からせり上がって和音)
function seSettle(a, t0) {
  const t = t0 + (Number(document.getElementById('settle-delay').value) || 0) / speedMul();   // 文字が出きってから鳴るように少し遅らせる
  tone(a, t, { type: 'sawtooth', f: 220, f2: 660, slide: 0.25, amp: 0.06, len: 0.28, attack: 0.01, filter: [1200, 4000, 1] });
  thump(a, t + 0.28, 140, 45, 0.55, 0.3);
  [1, 1.26, 1.5, 2].forEach((m, i) => tone(a, t + 0.28, { type: i % 2 ? 'square' : 'sawtooth', f: 392 * m, amp: 0.07, len: 0.8, attack: 0.006, filter: [5000, 900, 1] }));
}

// ===================== サーバーとつなぐ(2026-12-05) =====================
// サイコロの転がり方と出目、精算はすべてサーバー(24_AccountCenter/functions/chinchiro.js)が決める。
// 画面は、返ってきた「出来事(events)」を順に演出するだけ。あなたの番では、なぞった方向と勢いを送る。
const functions = getFunctions(app, 'asia-northeast1');
const call = (name, data, timeout = 90000) => httpsCallable(functions, name, { timeout })(data).then((r) => r.data);
const auth = getAuth(app);
const GENSHIN_ICON_BASE = 'https://cdn.jsdelivr.net/gh/uko05/99_SharedImage@main/01_Genshin/chara_icon/';
const STARRAIL_ICON_BASE = 'https://cdn.jsdelivr.net/gh/uko05/99_SharedImage@main/02_Starrail/chara_icon/';
const DEFAULT_AVATAR_URL = 'https://cdn.jsdelivr.net/gh/uko05/99_SharedImage@main/00_common/image/sonota.png';
const avatarUrl = (game, icon) => (!game || !icon ? DEFAULT_AVATAR_URL : (game === 'starrail' ? STARRAIL_ICON_BASE : GENSHIN_ICON_BASE) + icon);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const me = { uid: null, oid: null, name: '', up: 0, chinchiro: null, role: 'general', perks: {} };
let token = null;          // サーバーが署名した途中経過(振るたびに送り返す)
let game = null;           // 今のゲームの表示用の状態(サーバーの publicState)
let lastSeat = -1;         // 今どんぶりの前にいる人
let busy = false;
let shownOyaK = -1;      // 親の知らせを出した局
// 自動の読み込み直し(TopPage00/shared/auto-reload.js)は、ゲーム中・通信中はしない(帯だけ出す)
window.ukoCanAutoReload = () => !token && !busy;

// 自分の札: アイコンと名前(おみくじと同じ)
function applyMyCard() {
  SEATS[0].custom = true;
  SEATS[0].name = me.name || tx('名無し', 'No name');
  const el = seatEls[0];
  el.querySelector('.seat-name').textContent = SEATS[0].name;
  el.querySelector('.avatar').outerHTML = `<img class="avatar avatar-img" src="${esc(avatarUrl(me.game, me.icon))}" alt="">`;
}

// サーバーの転がり方(30コマ/秒・どんぶり基準)を、どんぶりの今の位置にずらして再生する
function playSim(sim) {
  clearDice();
  meshes = [0, 1, 2].map(() => { const m = new THREE.Mesh(diceGeo, baseMats); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m; });
  hand = null; shaking = false;
  const ox = bowlTarget.x, oz = bowlTarget.z;
  return new Promise((res) => { play = { sim, ox, oz, t: 0, soundIdx: 0, res }; applySimFrame(play, 0); });
}
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
function applySimFrame(p, fi) {
  const n = p.sim.n, f = p.sim.f;
  const i0 = Math.min(Math.floor(fi), n - 1), i1 = Math.min(i0 + 1, n - 1), a = Math.min(1, Math.max(0, fi - i0));
  for (let d = 0; d < 3; d++) {
    const o0 = (i0 * 3 + d) * 7, o1 = (i1 * 3 + d) * 7, m = meshes[d];
    m.position.set(p.ox + f[o0] + (f[o1] - f[o0]) * a, f[o0 + 1] + (f[o1 + 1] - f[o0 + 1]) * a, p.oz + f[o0 + 2] + (f[o1 + 2] - f[o0 + 2]) * a);
    qa.set(f[o0 + 3], f[o0 + 4], f[o0 + 5], f[o0 + 6]); qb.set(f[o1 + 3], f[o1 + 4], f[o1 + 5], f[o1 + 6]);
    m.quaternion.slerpQuaternions(qa, qb, a);
  }
}

// 出来事を順に演出する
async function playEvents(evs) {
  for (const ev of evs) {
    if (ev.t === 'oya') {
      if (shownOyaK === ev.k) continue;   // 同じ局の親の知らせは1回だけ(2026-12-05)
      shownOyaK = ev.k;
      game.oya = ev.seat; game.k = ev.k;
      SEATS.forEach((s, i) => setHand(i, null, 0));
      clearDice(); lastSeat = -1;
      await passOya(ev.seat);
      await announce(SEATS[ev.seat].me ? tx('あなたが親です', "You're the dealer") : tx(`<small>第${ev.k + 1}局</small>${esc(SEATS[ev.seat].name)}が親です`, `<small>Round ${ev.k + 1}</small>${esc(SEATS[ev.seat].name)} is the dealer`), SEATS[ev.seat].me ? 'gold' : '', seOya);
    } else if (ev.t === 'throw') {
      const seat = ev.seat;
      if (seat !== lastSeat) {
        clearDice();
        refreshSeats(seat, game.oya);
        await moveBowlTo(seat);
        if (SEATS[seat].me) await zoomCamera(true);
        lastSeat = seat;
      }
      setHand(seat, null, ev.try);
      const isOya = seat === game.oya;
      banner(() => tx(`第${ev.k + 1}局　<b>${esc(whoName(seat))}${isOya ? '（親）' : ''}</b> の番　${ev.try}投目`,
        `Round ${ev.k + 1}　<b>${esc(whoName(seat))}${isOya ? ' (Dealer)' : ''}</b>'s turn　Throw ${ev.try}`));
      if (!SEATS[seat].me) {   // CPU: 手に持って、少し間をおいてから投げる
        const d = SEATS[seat].pos, dl = Math.hypot(d[0] - bowlTarget.x, d[1] - bowlTarget.z) || 1;
        const ux = (d[0] - bowlTarget.x) / dl, uz = (d[1] - bowlTarget.z) / dl;
        newDice();
        hand = { x: bowlTarget.x + ux * (RB + 0.35), z: bowlTarget.z + uz * (RB + 0.35), side: { x: -uz, z: ux } };
        layoutHand();
        shaking = true;
        await wait(650);
        shaking = false;
      }
      await playSim(ev.sim);
      const h = { label: ev.hand.label, kind: ev.hand.kind, rank: ev.hand.rank, spill: ev.hand.spill, cls: ev.hand.kind === 'pin' || ev.hand.kind === 'zoro' || ev.hand.kind === '456' ? 'strong' : (ev.hand.kind === '123' || ev.hand.kind === 'menashi') ? 'bad' : '' };
      setHand(seat, h, ev.try);
      showBig(seat, h, ev.sim.faces);
      await wait(1100);
      if (ev.done && SEATS[seat].me) { await wait(250); await zoomCamera(false); }
      if (!ev.done) await wait(200);
    } else if (ev.t === 'settle') {
      refreshSeats(-1, ev.oya);
      clearDice(); lastSeat = -1;
      banner(() => tx(`第${ev.k + 1}局　精算`, `Round ${ev.k + 1}　Settlement`));
      await announce(tx('精算タイム！', 'Settlement!'), 'gold', seSettle);
      shown.up = myUP; shown.net = [...net];
      await payCoins(ev.transfers, game.rate, ev.oya);
      ev.net.forEach((v, i) => { net[i] = v; });
      myUP = me.up = ev.balance;
      refreshSeats(-1, ev.oya);
      log(`第${ev.k + 1}局 親：${esc(SEATS[ev.oya].name)} → ` + (ev.transfers.length ? ev.transfers.map((t) => `${esc(SEATS[t.from].name)}→${esc(SEATS[t.to].name)} ${t.amount}`).join('、') : '動きなし'));
      await wait(500);
    }
  }
}

// あなたの番: なぞって振る→サーバーへ。返ってきた出来事を演出して、また自分の番か終わりまで
async function myTurns() {
  while (game && !game.done) {
    const seat = 0;
    if (lastSeat !== seat) { clearDice(); refreshSeats(seat, game.oya); await moveBowlTo(seat); await zoomCamera(true); lastSeat = seat; }
    refreshSeats(seat, game.oya);
    setHand(seat, null, game.tries + 1);
    const k = game.k, tri = game.tries + 1, isOya = game.oya === 0, auto = !!game.auto;
    banner(() => (auto
      ? tx(`第${k + 1}局　<b>あなた${isOya ? '（親）' : ''}</b> の番　${tri}投目　オートで振ります`, `Round ${k + 1}　<b>Your${isOya ? ' (Dealer)' : ''}</b> turn　Throw ${tri}　Auto`)
      : tx(`第${k + 1}局　<b>あなた${isOya ? '（親）' : ''}</b> の番　${tri}投目　どんぶりの上をなぞって振ってください`,
        `Round ${k + 1}　<b>Your${isOya ? ' (Dealer)' : ''}</b> turn　Throw ${tri}　Swipe over the bowl to throw`)));
    newDice();
    hand = { x: bowlTarget.x, z: bowlTarget.z + 2.15, side: { x: 1, z: 0 } };
    layoutHand();
    leaveBtn.hidden = false;
    let inp;
    if (auto) {   // オートモード: 少し間をおいて、サーバーに振ってもらう(途中の退出は、次の番の前に受け付ける)
      await wait(450);
      inp = leaveReq ? { leave: true } : { auto: true };
      leaveReq = false;
    } else {
      stage.classList.add('my-turn');
      inp = await new Promise((res) => { waitPlayer = res; });
      stage.classList.remove('my-turn');
    }
    if (inp.leave) return leaveGame();
    let r;
    try {
      busy = true;
      shaking = true;
      banner(() => tx('サイコロが転がっています…', 'Rolling…'));
      r = await call('chinchiroThrow', inp.auto ? { token, auto: true } : {
        token, hx: hand0.x - bowlTarget.x, hz: hand0.z - bowlTarget.z, sx: hand0.side.x, sz: hand0.side.z, dx: inp.dx, dz: inp.dz, power: inp.power,
      });
    } catch (e) {
      busy = false; shaking = false;
      return handleError(e);
    }
    busy = false; shaking = false;
    token = r.token || null;
    const before = { ...game };
    game = { ...game, ...r.state };
    game.oya = before.oya;   // 演出の中で更新する
    await playEvents(r.events);
    game = { ...game, ...r.state };
    if (r.finished) return finishGame(r.finished);
  }
}
let hand0 = null;   // 振った瞬間の手の位置(送る用)
let leaveReq = false;   // オート中に「退出」を押した(次の番の前に退出する)
let autoOn = false;     // 卓を選ぶ画面の「オートで遊ぶ」

function handleError(e) {
  console.error('[chinchiro]', e);
  stage.classList.remove('my-turn');
  const code = e?.code || '';
  if (code.includes('aborted')) { showNotice(() => tx('通信が重なったため、続きから読み込み直します。', 'Requests overlapped. Reloading to continue…')); setTimeout(() => location.reload(), 1500); return; }
  showNotice(() => tx('通信に失敗しました。少し待ってから開き直してください。', 'Connection failed. Please wait a moment and reopen the page.'));
}
function showNotice(f) { banner(() => esc(f())); }

async function startGame(t) {
  if (busy) return;
  const useAuto = autoOn && (Number(me.perks.autoGames) || 0) > 0;
  lastTable = t;
  busy = true;
  document.getElementById('start-ov').hidden = true;
  banner(() => tx('卓を用意しています…', 'Preparing the table…'));
  let r;
  try {
    r = await call('chinchiroStart', { rate: t.rate, auto: useAuto, seatDirs: SEATS.map((s) => ({ x: s.pos[0], z: s.pos[1] })) });
  } catch (e) {
    busy = false;
    document.getElementById('start-ov').hidden = false;
    const msg = e?.message || '';
    if (/not enough UP/.test(msg)) return showStart(() => tx('UPが足りません', 'Not enough UP'));
    if (/not open yet/.test(msg)) return showStart(() => tx('ただいま準備中です（管理者のみ遊べます）', 'Coming soon (admins only for now)'));
    if (/no auto games/.test(msg)) { me.perks.autoGames = 0; autoOn = false; return showStart(() => tx('オートモードの残りがありません', 'No auto games left')); }
    return handleError(e);
  }
  busy = false;
  // UP交換所の品の残り(サーバーと同じ決まりで、画面の表示だけ先に減らす)
  if (useAuto) me.perks.autoGames = Math.max(0, (Number(me.perks.autoGames) || 0) - 1);
  const bk = t.rate === 10 ? 'boost10' : t.rate === 100 ? 'boost100' : null;
  if (bk && (Number(me.chinchiro?.[`games${t.rate}`]) || 0) >= 3 && (Number(me.perks[bk]) || 0) > 0) me.perks[bk] -= 1;
  await beginFromServer(r, t);
}
async function beginFromServer(r, t) {
  token = r.token;
  game = { ...r.state };
  shownOyaK = r.resume ? r.state.k : -1;
  net.fill(0); r.state.net.forEach((v, i) => { net[i] = v; });
  myUP = me.up = r.state.balance;
  shown.up = myUP; shown.net = [...net];
  document.getElementById('start-ov').hidden = true;
  lastTable = RATE_TABLES.find((x) => x.rate === r.state.rate) || (CUSTOM_RATES.includes(r.state.rate) ? customTable(r.state.rate) : lastTable);
  if (r.resume) {
    log('途中のゲームの続きから始めます');
    banner(() => tx('途中のゲームの続きから始めます', 'Continuing your unfinished game'));
    curOya = game.oya; refreshSeats(-1, game.oya);
    (r.state.res || []).forEach((h, i) => setHand(i, h ? { label: h.label, kind: h.kind, rank: h.rank, spill: h.spill, cls: '' } : null, 0));
  } else {
    log(`<b>${game.rate}UP卓</b>に入場`);
    curOya = -1; refreshSeats();
  }
  leaveBtn.hidden = false;
  await playEvents(r.events || []);
  await myTurns();
}

async function leaveGame() {
  if (!token) return;
  busy = true;
  banner(() => tx('残りを自動で振って精算しています…', 'Auto-throwing the rest and settling…'));
  try {
    const r = await call('chinchiroLeave', { token });
    busy = false;
    game = { ...game, ...r.state };
    myUP = me.up = r.state.balance;
    return finishGame(r.finished, true);
  } catch (e) {
    busy = false;
    return handleError(e);
  }
}

function finishGame(fin, left = false) {
  token = null; leaveBtn.hidden = true;
  stage.classList.remove('my-turn');
  if (zoomed) zoomCamera(false);
  me.up = myUP;
  const c = me.chinchiro || {}, mk = monthKeyNow();
  c.net = (c.net || 0) + fin.rankNet; c.games = (c.games || 0) + 1;
  if (game?.rate === 10 || game?.rate === 100) c[`games${game.rate}`] = (c[`games${game.rate}`] || 0) + 1;
  if (c.monthKey === mk) c.monthNet = (c.monthNet || 0) + fin.rankNet; else { c.monthKey = mk; c.monthNet = fin.rankNet; }
  me.chinchiro = c;
  endInfo = { total: fin.delta - (game?.fee || 0), left, busted: game.busted, net0: game.net[0], fee: game.fee, penalty: fin.penalty || 0, up: myUP };
  renderEnd();
  document.getElementById('end-ov').hidden = false;
  banner(() => tx('おつかれさまでした', 'Thanks for playing'));
  refreshSeats();
}
let endInfo = null;
function renderEnd() {
  const e = endInfo; if (!e) return;
  document.getElementById('end-title').textContent = e.left ? tx('途中で退出しました', 'You left the game') : e.busted ? tx('持ちUPがなくなりました', 'You ran out of UP') : tx('親が一周しました', 'The dealer went around once');
  const sumEl = document.getElementById('end-sum');
  sumEl.textContent = `${e.total >= 0 ? '+' : ''}${e.total.toLocaleString()} UP`;
  sumEl.style.color = e.total > 0 ? 'var(--win)' : e.total < 0 ? 'var(--lose)' : 'var(--muted)';
  const sg = e.net0 >= 0 ? '+' : '';
  document.getElementById('end-detail').textContent = tx(
    `勝ち負け ${sg}${e.net0}UP` + (e.fee ? `、入場料 −${e.fee}UP` : '') + (e.penalty ? `、退出のペナルティ −${e.penalty}UP` : '') + `。持ちUP ${e.up.toLocaleString()}UP`,
    `Win/loss ${sg}${e.net0} UP` + (e.fee ? `, entry fee −${e.fee} UP` : '') + (e.penalty ? `, leave penalty −${e.penalty} UP` : '') + `. Your UP: ${e.up.toLocaleString()} UP`);
}

// 卓を選ぶ画面。UPが足りない時は、UPを集める所へ案内する
let startNotice = '';
function showStart(notice = '') {
  startNotice = notice;
  const noticeText = typeof notice === 'function' ? notice() : notice;
  if (!token) game = null;   // 卓を選ぶ画面では、この回の収支は出さない
  document.getElementById('end-ov').hidden = true;
  const ov = document.getElementById('start-ov');
  ov.hidden = false;
  document.getElementById('my-up-start').textContent = me.up.toLocaleString();
  document.getElementById('my-up-start').parentElement.hidden = !me.oid;   // ログインしていない時は持ちUPを出さない
  const list = document.getElementById('table-list');
  list.innerHTML = '';
  if (!me.uid || !me.oid) {
    list.innerHTML = `<p class="need">${me.uid ? tx('おみくじのIDとつながっていません。アカウントセンターでつなげてください。', 'Your account is not linked to an Omikuji ID. Please link it at the Account Center.') : tx('UPチンチロで遊ぶには、アカウントセンターでのログインが必要です。', 'To play UP Chinchiro, please log in at the Account Center.')}</p>
      <a class="table-btn primary link-btn" href="https://uko05.github.io/24_AccountCenter/" target="_blank" rel="noopener"><b>${tx('アカウントセンターへ', 'Go to the Account Center')}</b></a>`;
    banner(() => tx('ログインしてください', 'Please log in'));
    return;
  }
  RATE_TABLES.forEach((t) => {
    const b = document.createElement('button');
    const ok = me.up >= t.line;
    b.className = 'table-btn' + (ok ? ' primary' : '');
    b.disabled = !ok;
    b.classList.add('sq');
    b.innerHTML = `<b class="sq-rate">${t.rate}<small>${tx('UP卓', ' UP')}</small></b>`
      + `<span class="sq-line">${tx(`入場ライン<br>${t.line.toLocaleString()}UP`, `Min.<br>${t.line.toLocaleString()} UP`)}</span>`
      + (ok ? '' : `<span class="short">${tx(`あと ${(t.line - me.up).toLocaleString()}UP`, `${(t.line - me.up).toLocaleString()} UP short`)}</span>`);
    // UP交換所で買った排出率アップの残り(はじめてのボーナスは出さない)
    const bl = Number(me.perks[t.rate === 10 ? 'boost10' : 'boost100']) || 0;
    if (bl > 0) b.insertAdjacentHTML('beforeend', `<span class="boost-tag">${tx(`排出率アップ あと${bl}試合`, `Better odds: ${bl} left`)}</span>`);
    b.addEventListener('click', () => startGame(t));
    list.appendChild(b);
  });
  // オートモード(UP交換所で買った残りがある時だけ)
  const autoLeft = Number(me.perks.autoGames) || 0;
  if (autoLeft > 0) {
    const row = document.createElement('label');
    row.className = 'auto-row';
    row.innerHTML = `<input type="checkbox"${autoOn ? ' checked' : ''}> ${tx(`オートで遊ぶ（残り${autoLeft}試合）`, `Play on auto (${autoLeft} left)`)}`;
    row.querySelector('input').addEventListener('change', (e) => { autoOn = e.target.checked; });
    list.appendChild(row);
  } else autoOn = false;
  // 3つ目: カスタムレート(リストでレートを選んで入る)
  if (me.perks.customRate === true) {
    const box = document.createElement('div');
    box.className = 'table-btn custom-box sq';
    const opts = CUSTOM_RATES.map((r) => `<option value="${r}"${r === customPick ? ' selected' : ''}>${tx(`${r}UP卓`, `${r} UP`)}</option>`).join('');
    box.innerHTML = `<b class="custom-title">${tx('カスタムレート', 'Custom rate')}</b><select class="custom-sel">${opts}</select>
      <span class="custom-line"></span><button type="button" class="custom-go"></button>`;
    const sel = box.querySelector('.custom-sel'), go = box.querySelector('.custom-go'), lineEl = box.querySelector('.custom-line');
    const sync = () => {
      const t = customTable(Number(sel.value)), ok = me.up >= t.line;
      lineEl.innerHTML = tx(`入場ライン ${t.line.toLocaleString()}UP`, `Min. ${t.line.toLocaleString()} UP`)
        + (ok ? '' : `<span class="short">${tx(`あと ${(t.line - me.up).toLocaleString()}UP`, `${(t.line - me.up).toLocaleString()} UP short`)}</span>`);
      go.disabled = !ok; go.className = 'custom-go' + (ok ? ' primary' : '');
      go.textContent = tx('入る', 'Join');
    };
    sel.addEventListener('change', () => { customPick = Number(sel.value); try { localStorage.setItem('chinchiroCustomRate', String(customPick)); } catch (e) {} sync(); });
    go.addEventListener('click', () => startGame(customTable(Number(sel.value))));
    sync();
    list.appendChild(box);
  }
  if (me.up < RATE_TABLES[0].line) {
    list.insertAdjacentHTML('beforeend', `<p class="need">${tx('UPが足りません。UPを集めてからまた来てください。', 'Not enough UP. Collect some UP and come back.')}</p>
      <div class="need-links"><a class="link-btn" href="https://uko05.github.io/08_UPoint/" target="_blank" rel="noopener">${tx('ミッションでUPを集める', 'Earn UP with missions')}</a>
      <a class="link-btn" href="https://uko05.github.io/14_GenshinOmikuji/" target="_blank" rel="noopener">${tx('おみくじでUPを集める', 'Earn UP with Omikuji')}</a></div>`);
  }
  if (noticeText) list.insertAdjacentHTML('afterbegin', `<p class="need">${esc(noticeText)}</p>`);
  clearDice(); SEATS.forEach((s, i) => setHand(i, null, 0)); net.fill(0); refreshSeats();
  banner(() => tx('卓を選んでください', 'Choose a table'));   // 遊べるかどうかはサーバーが決める(試し期間は管理者とテスト用アカウントだけ)
}
// 終わった後: 同じレートでもう一度(UPが足りなければトップへ)・トップに戻る
let lastTable = null;
document.getElementById('again-top').addEventListener('click', () => showStart());
document.getElementById('again-same').addEventListener('click', () => {
  const t = lastTable;
  if (!t) return showStart();
  if (me.up < t.line) return showStart(() => tx(`${t.rate}UP卓に入るには、あと ${(t.line - me.up).toLocaleString()}UP 必要です`, `You need ${(t.line - me.up).toLocaleString()} more UP for the ${t.rate} UP table`));
  document.getElementById('end-ov').hidden = true;
  startGame(t);
});

// 退出(途中でやめる): 残りは自動で振って精算。ペナルティ レート×3
const leaveBtn = document.getElementById('leave-open');
const leaveOv = document.getElementById('leave-ov');
leaveBtn.addEventListener('click', () => {
  if (!token || busy) return;
  document.getElementById('leave-text').textContent = tx(`残りは自動で振って精算します。ペナルティとして ${(game.rate * 3).toLocaleString()}UP がかかります。退出しますか？`,
    `The rest will be thrown automatically and settled. You will pay a penalty of ${(game.rate * 3).toLocaleString()} UP. Leave the game?`);
  leaveOv.hidden = false;
});
document.getElementById('leave-no').addEventListener('click', () => { leaveOv.hidden = true; });
document.getElementById('leave-yes').addEventListener('click', () => {
  if (game?.auto && !waitPlayer) { leaveReq = true; leaveOv.hidden = true; banner(() => tx('次のあなたの番の前に退出します…', 'Leaving before your next turn…')); return; }
  leaveOv.hidden = true;
  if (waitPlayer) { const r = waitPlayer; waitPlayer = null; r({ leave: true }); }
});

// ===================== ランキング =====================
const rankOv = document.getElementById('rank-ov');
const fmtUp = (v) => `${v >= 0 ? '+' : ''}${Math.round(v).toLocaleString()} UP`;
let rankTab = 'month', rankData = null;
const monthKeyNow = () => { const d = new Date(Date.now() + 9 * 3600 * 1000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
async function renderRank() {
  document.querySelectorAll('#rank-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === rankTab));
  const mk = monthKeyNow();
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  document.getElementById('rank-desc').textContent = rankTab === 'month'
    ? tx(`${Number(mk.slice(5))}月の勝ち負けの合計です（10UP卓と100UP卓の合計。途中退出のペナルティは入ります）。`,
      `Total win/loss for ${MON[Number(mk.slice(5)) - 1]} (10 UP and 100 UP tables combined; leave penalties included).`)
    : tx('これまでの勝ち負けの合計です（10UP卓と100UP卓の合計。途中退出のペナルティは入ります）。',
      'All-time total win/loss (10 UP and 100 UP tables combined; leave penalties included).');
  const listEl = document.getElementById('rank-list'), meEl = document.getElementById('rank-me');
  if (!rankData) {
    listEl.innerHTML = `<li class="loading">${tx('読み込み中…', 'Loading…')}</li>`;
    try { const snap = await getDoc(doc(db, 'chinchiroMeta', 'ranking')); rankData = snap.exists() ? snap.data() : { all: [], month: [] }; } catch (e) { rankData = { all: [], month: [] }; }
  }
  const rows = (rankTab === 'month' && rankData.monthKey !== mk) ? [] : (rankData[rankTab] || []);
  listEl.innerHTML = rows.length ? rows.map((r, i) =>
    `<li><span class="no">${i + 1}</span><img class="rk-av" src="${esc(avatarUrl(r.game, r.icon))}" alt=""><span class="nm">${esc(r.name || tx('名無し', 'No name'))}</span><span class="v ${r.v < 0 ? 'neg' : ''}">${fmtUp(r.v)}</span></li>`).join('')
    : `<li class="loading">${tx('まだだれも遊んでいません', 'No one has played yet')}</li>`;
  const t = rankData.updatedAt?.toDate?.();
  document.getElementById('rank-time').textContent = tx(`トップ5は 0・4・8・12・16・20時 に更新${t ? `（${t.getMonth() + 1}/${t.getDate()} ${t.getHours()}:00 更新）` : ''}。自分の順位は今の数字です。`,
    `The top 5 updates at 0, 4, 8, 12, 16 and 20 o'clock (JST)${t ? ` (last: ${t.getMonth() + 1}/${t.getDate()} ${t.getHours()}:00)` : ''}. Your own rank is live.`);
  if (!me.oid) { meEl.innerHTML = `<span>${tx('ログインすると、自分の順位が出ます', 'Log in to see your rank')}</span>`; return; }
  const c = me.chinchiro || {};
  const mine = rankTab === 'month' ? (c.monthKey === mk ? (c.monthNet || 0) : 0) : (c.net || 0);
  const played = rankTab === 'month' ? c.monthKey === mk : (c.games || 0) > 0;
  const you = tx('あなた', 'You');
  if (!played) { meEl.innerHTML = `<span>${you}　${tx('まだ記録なし', 'No record yet')}</span><span class="v">${fmtUp(0)}</span>`; return; }
  meEl.innerHTML = `<span>${you}　…</span>`;
  try {
    const users = collection(db, 'omikujiUsers');
    const q = rankTab === 'month'
      ? query(users, where('chinchiro.monthKey', '==', mk), where('chinchiro.monthNet', '>', mine))
      : query(users, where('chinchiro.net', '>', mine));
    const above = (await getCountFromServer(q)).data().count;
    meEl.innerHTML = `<span>${you}　${tx(`${above + 1}位`, `#${above + 1}`)}</span><span class="v ${mine < 0 ? 'neg' : ''}">${fmtUp(mine)}</span>`;
  } catch (e) {
    meEl.innerHTML = `<span>${you}</span><span class="v ${mine < 0 ? 'neg' : ''}">${fmtUp(mine)}</span>`;
  }
}
document.getElementById('rank-open').addEventListener('click', () => { renderRank(); rankOv.hidden = false; });
document.querySelectorAll('#rank-tabs button').forEach((b) => b.addEventListener('click', () => { rankTab = b.dataset.tab; renderRank(); }));
document.getElementById('rank-close').addEventListener('click', () => { rankOv.hidden = true; });
rankOv.addEventListener('click', (e) => { if (e.target === rankOv) rankOv.hidden = true; });
const howtoOv = document.getElementById('howto-ov');
document.getElementById('howto-open').addEventListener('click', () => { howtoOv.hidden = false; });
document.getElementById('howto-close').addEventListener('click', () => { howtoOv.hidden = true; });
howtoOv.addEventListener('click', (e) => { if (e.target === howtoOv) howtoOv.hidden = true; });
// 言語の切り替え: 静的な文字(data-en)・CPUの名前・役・帯・開いている画面を出し直す
function applyStaticText() {
  document.querySelectorAll('[data-en]').forEach((el) => {
    if (el.dataset.ja == null) el.dataset.ja = el.innerHTML;
    el.innerHTML = lang === 'en' ? el.dataset.en : el.dataset.ja;
  });
}
function setLang(l, first = false) {
  lang = l === 'en' ? 'en' : 'ja';
  document.documentElement.lang = lang;
  document.querySelectorAll('#lang-switch button').forEach((x) => x.classList.toggle('on', x.dataset.lang === lang));
  try { localStorage.setItem('lang', lang); } catch (e) {}
  applyStaticText();
  applySeatNames();
  if (first) return;
  const fu = document.getElementById('foot-up'); if (fu && me.oid) fu.textContent = myUP.toLocaleString();
  const su = document.getElementById('my-up-start'); if (su) { su.textContent = me.up.toLocaleString(); su.parentElement.hidden = !me.oid; }
  if (SEATS[0].custom && !me.name) { SEATS[0].name = tx('名無し', 'No name'); seatEls[0].querySelector('.seat-name').textContent = SEATS[0].name; }
  seatHands.forEach((h, i) => { const el = seatEls[i].querySelector('.seat-hand'); el.textContent = h ? handLabel(h) : ''; });
  seatEls.forEach((el, i) => { el.querySelector('.seat-up').innerHTML = seatValueText(i); });   // 精算の途中でも数字は動かさない
  if (typeof bannerSrc === 'function') bannerEl.innerHTML = bannerSrc();
  if (!document.getElementById('start-ov').hidden) showStart(startNotice);
  if (!document.getElementById('end-ov').hidden) renderEnd();
  if (!rankOv.hidden) renderRank();
  if (!leaveOv.hidden && game) document.getElementById('leave-text').textContent = tx(`残りは自動で振って精算します。ペナルティとして ${(game.rate * 3).toLocaleString()}UP がかかります。退出しますか？`,
    `The rest will be thrown automatically and settled. You will pay a penalty of ${(game.rate * 3).toLocaleString()} UP. Leave the game?`);
}
setLang(lang, true);
document.querySelectorAll('#lang-switch button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
['pointerdown', 'pointerup'].forEach((t) => ['rank-open', 'rank-ov', 'howto-open', 'howto-ov', 'lang-switch', 'foot', 'leave-open', 'leave-ov', 'start-ov', 'end-ov'].forEach((id) =>
  document.getElementById(id)?.addEventListener(t, (e) => e.stopPropagation())));

// ===================== 最初に: ログイン → おみくじのID → 持ちUP・名前・アイコン → 途中のゲーム =====================
async function boot() {
  banner(() => tx('読み込み中…', 'Loading…'));
  // ログイン状態はずっと見張る。別のタブ(アカウントセンター)でログイン・ログアウトして戻った時は、
  // ゲーム中でなければ読み込み直して、真ん中の表示を合わせる(2026-12-06。下のログイン表示だけ変わっていた)
  const user = await new Promise((res) => {
    let first = true, seenUid = null;
    onAuthStateChanged(auth, (u) => {
      const uid = u ? u.uid : null;
      if (first) { first = false; seenUid = uid; res(u); return; }
      if (uid === seenUid) return;
      seenUid = uid;
      if (!token && !busy) location.reload();
    });
  });
  me.uid = user ? user.uid : null;
  if (me.uid) {
    try {
      const link = await getDoc(doc(db, 'accountLinks', me.uid));
      me.oid = link.exists() ? link.data().omikujiUserId : null;
    } catch (e) { console.error(e); }
  }
  if (me.oid) {
    const [u, av, role] = await Promise.all([
      getDoc(doc(db, 'omikujiUsers', me.oid)), getDoc(doc(db, 'userAvatars', me.oid)), getDoc(doc(db, 'sharedUserRoles', me.oid)),
    ].map((p) => p.catch(() => null)));
    const d = u?.exists() ? u.data() : {};
    me.up = Number(d.ukoPoints) || 0; me.name = d.name || ''; me.chinchiro = d.chinchiro || null;
    me.game = av?.exists() ? av.data().game : null; me.icon = av?.exists() ? av.data().icon : null;
    me.perks = { ...(d.sitePerks?.chinchiro || {}) };   // UP交換所の品: customRate / autoGames / boost10 / boost100
    me.role = role?.exists() ? role.data().role || 'general' : 'general';
    myUP = me.up;
    applyMyCard();
    document.getElementById('foot-up').textContent = me.up.toLocaleString();
    // 途中のゲームがあれば続きから
    try {
      const r = await call('chinchiroStart', { resumeOnly: true });
      if (r.resume) return beginFromServer(r, null);
    } catch (e) { console.error('[chinchiro] resume check failed', e); }
  }
  showStart();
}

// ===================== なぞって振る =====================
const aim = document.getElementById('aim'), powerEl = document.getElementById('power');
const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -HAND_Y);
function worldAt(ev) {
  const r = stage.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(plane, p) ? p : null;
}
let drag = null;
const powerOf = (a, b) => Math.min(1, a.distanceTo(b) / 5.5);
const colorOf = (p) => (p < 0.45 ? '#7fd17f' : p < 0.75 ? '#f0c24a' : '#ff6a5a');
stage.addEventListener('pointerdown', (ev) => {
  if (!waitPlayer || play || busy) return;
  const w = worldAt(ev); if (!w) return;
  drag = { w0: w, x0: ev.clientX, y0: ev.clientY };
  const L = SRV_FENCE - 0.6;   // サーバーの柵の内側(どんぶり基準)
  hand.x = bowlTarget.x + Math.max(-L, Math.min(L, w.x - bowlTarget.x)); hand.z = bowlTarget.z + Math.max(-L, Math.min(L, w.z - bowlTarget.z));
  layoutHand();
  stage.setPointerCapture(ev.pointerId);
});
stage.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const w = worldAt(ev); if (!w) return;
  const p = powerOf(drag.w0, w), r = stage.getBoundingClientRect();
  const ddx = w.x - drag.w0.x, ddz = w.z - drag.w0.z, dl = Math.hypot(ddx, ddz);
  if (dl > 0.2) { hand.side = { x: -ddz / dl, z: ddx / dl }; layoutHand(); }
  const x0 = drag.x0 - r.left, y0 = drag.y0 - r.top, x1 = ev.clientX - r.left, y1 = ev.clientY - r.top;
  const ang = Math.atan2(y1 - y0, x1 - x0), c = colorOf(p);
  const hx = (a) => x1 - Math.cos(ang + a) * 16, hy = (a) => y1 - Math.sin(ang + a) * 16;
  aim.innerHTML = `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${c}" stroke-width="5" stroke-linecap="round"/><polygon points="${x1},${y1} ${hx(0.45)},${hy(0.45)} ${hx(-0.45)},${hy(-0.45)}" fill="${c}"/>`;
  powerEl.style.display = 'block';
  powerEl.innerHTML = `${tx('勢い', 'Power')} <b style="color:${c}">${Math.round(p * 100)}%</b>`;
});
function endDrag(ev) {
  if (!drag) return;
  const w = worldAt(ev), d = drag; drag = null;
  aim.innerHTML = ''; powerEl.style.display = 'none';
  if (!w || !waitPlayer) return;
  const dx = w.x - d.w0.x, dz = w.z - d.w0.z, len = Math.hypot(dx, dz);
  if (len < 0.25) return;
  if (actx && actx.state === 'suspended') actx.resume();
  const r = waitPlayer; waitPlayer = null;
  hand0 = { x: hand.x, z: hand.z, side: { ...hand.side } };   // 振った瞬間の手の位置(サーバーへ送る)
  r({ dx: dx / len, dz: dz / len, power: powerOf(d.w0, w) });
}
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', () => { drag = null; aim.innerHTML = ''; powerEl.style.display = 'none'; });


resize();
requestAnimationFrame(loop);
boot();


