// 무대 콘티 — 배우를 원하는 자리에 원하는 자세로 세우고, 구도를 직접 잡아 찍어서 스토리보드로 공유한다.
// 배우 모델·뼈 이름은 «극장 미리보기»의 기본 배우(m_act·f_act)를 그대로 쓴다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { POSES, POSE_CATS, mirrorPose } from './poses.js';
import { readScript, splitScenes } from './script.js';
import { COSTUMES, HEADS, WEARS, HANDS, WCOLS, KH, LEGLESS, kindFor, metrics, buildAcc, buildGrav } from './costume.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 9);
const clone = o => JSON.parse(JSON.stringify(o));
const DEG = Math.PI / 180;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KEY = 'mudae-conti-v1';

/* ───────── 상태 ───────── */
const newState = () => ({
  stage: { kind: 'stage', w: 10, d: 8, ch: 3, back: 'black', zones: true, legs: false, floor: 'wood', mirror: false, tape: false, tw: 8, td: 6 },
  light: 'bright', names: true,
  cam: { p: [0, 2.6, 11], t: [0, 1.1, -4], mm: 35 },
  actors: [], props: [], ink: [],
});
const demoState = () => { const s = newState();
  s.actors.push({ id: uid(), name: '배우 1', sex: 'm', h: 1.74, x: -1.3, z: -3.6, ry: 20, pose: 'point' },
                { id: uid(), name: '배우 2', sex: 'f', h: 1.64, x: 1.2, z: -4.2, ry: -25, pose: 'shock' });
  s.props.push({ id: uid(), type: 'chair', x: 2.4, z: -5, ry: -30 });
  return s; };
let S = newState();
let PJ = { v: 1, title: '', author: '', cuts: [], cur: -1 };   // cut = {id, scene, desc, line, script, cast, st|null}
const thumbs = new Map();
let sel = null;                // {t:'a'|'p', id}
const multi = new Set();       /* 여러 배우 고르기(Shift+누르기) — 대형 잡기·묶어 옮기기. 원인(사용성 시험: 8명 대형 하나에 끌기 8번) */
let playing = false;
let tool = 'none', inkCol = '#ff3b30';
const hist = [];

/* ───────── 렌더러 ───────── */
const view = $('#view'), inkCv = $('#ink'), labelsEl = $('#labels');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
const cv = renderer.domElement; view.prepend(cv);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#08080a');
const cam = new THREE.PerspectiveCamera(40, 16 / 9, .05, 300);

// 끌기 핸들러를 OrbitControls 보다 먼저 건다 — 배우를 잡으면 카메라가 같이 돌지 않게(원인: 같은 pointerdown 을 둘 다 받음)
cv.addEventListener('pointerdown', onDown, { capture: true });
const ctl = new OrbitControls(cam, cv); ctl.enableDamping = true; ctl.dampingFactor = .12; ctl.screenSpacePanning = true;
ctl.addEventListener('change', () => { S.cam.p = cam.position.toArray().map(r3); S.cam.t = ctl.target.toArray().map(r3); saveSoon(); markDirty(); });
function r3(v) { return Math.round(v * 1000) / 1000; }

/* ───────── 조명 ───────── */
const hemi = new THREE.HemisphereLight(0xffffff, 0x2a2622, 1); scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(3, 9, 8); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 }); key.shadow.bias = -.0004;
key.target.position.set(0, 0, -4); scene.add(key, key.target);
const backL = new THREE.DirectionalLight(0x8899ff, 0); backL.position.set(0, 6, -14); backL.target.position.set(0, 0, -2); scene.add(backL, backL.target);
const spots = [...Array(6)].map(() => { const s = new THREE.SpotLight(0xfff4e0, 0, 0, .3, .55, 2); s.castShadow = true; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -.0005; scene.add(s, s.target); return s; });
const LIGHTS = { bright: '작업등 (밝게)', warm: '따뜻한 무대', night: '밤 (차갑게)', pin: '핀 조명', silhouette: '실루엣' };

/* ───────── 무대 ───────── */
const stageG = new THREE.Group(); scene.add(stageG);
let cycMat = null, stageSig = '';
const BACK = { black: '#141416', white: '#d9d8d2', sky: '#7fa6d6', red: '#5a1414' };
function mat(c, r = .8) { return new THREE.MeshStandardMaterial({ color: c, roughness: r }); }
/* ───────── 벽·막 질감 (v8) ─────────
   그림 파일 없이 캔버스로 그린다(오프라인·용량 0). 반복 무늬는 실제 치수(m)로 맞춰 벽 크기가 바뀌어도 벽돌 크기는 그대로다.
   그림 막(하늘·숲·밤)은 반복 없이 벽 한 장에 한 번. 무작위는 고정 씨앗이라 같은 벽은 늘 같은 그림 → 컷 사진이 매번 같다 */
const WALLS = { plain: '민무늬 (색만)', velvet: '벨벳 주름 막', brick: '붉은 벽돌', whitebrick: '흰 벽돌', concrete: '노출 콘크리트', wood: '나무 판자', hanji: '한지 창호', tile: '흰 타일', wallpaper: '무늬 벽지', stone: '돌담', sky: '그림 막 · 낮 하늘', forest: '그림 막 · 숲', night: '그림 막 · 밤하늘' };
const PAINTED = new Set(['sky', 'forest', 'night']);
const TILE_M = { velvet: [1.2, 1], brick: [1.38, .9], whitebrick: [1.38, .9], concrete: [1.8, 1.8], wood: [1.2, 2], hanji: [1.2, 1.2], tile: [1.2, 1.2], wallpaper: [1, 1], stone: [2, 2] };   // 무늬 한 장이 덮는 실제 크기(m)
const wallTexCache = new Map();
function rng(seed) { let a = seed >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }
function drawWall(kind, tint) {
  const painted = PAINTED.has(kind), PX = 256, [tw, th] = TILE_M[kind] || [1, 1];
  const c = document.createElement('canvas'); c.width = painted ? 2048 : Math.round(tw * PX); c.height = painted ? 1024 : Math.round(th * PX);
  const x = c.getContext('2d'), W = c.width, H = c.height, R = rng(kind.length * 977 + 13), m = PX;   // m = 1m 당 화소
  const noise = (a, lo = -1, hi = 1) => { const im = x.getImageData(0, 0, W, H), d = im.data; for (let i = 0; i < d.length; i += 4) { const n = (R() * (hi - lo) + lo) * a; d[i] += n; d[i + 1] += n; d[i + 2] += n; } x.putImageData(im, 0, 0); };
  if (kind === 'velvet') { const t = new THREE.Color(tint); t.r = Math.max(t.r, .1); t.g = Math.max(t.g, .1); t.b = Math.max(t.b, .11); const per = .3 * m;   /* 검정 막도 주름이 읽히게 바닥 밝기 10% (실측 1차: 검정 벨벳이 민무늬와 구별 안 됨) */   /* 주름 간격 30cm: 무대 막 실물 주름(풀니스 100%) 정도 */
    for (let i = 0; i < W; i++) { const k = .45 + .55 * (.5 + .5 * Math.cos(i / per * Math.PI * 2)) ** 2; x.fillStyle = `rgb(${t.r * 255 * k + 18 * k | 0},${t.g * 255 * k + 18 * k | 0},${t.b * 255 * k + 18 * k | 0})`; x.fillRect(i, 0, 1, H); } noise(6); }
  else if (kind === 'brick' || kind === 'whitebrick') { const bw = .23 * m, bh = .075 * m, mo = .012 * m, white = kind === 'whitebrick';   /* 표준 벽돌 230×75mm, 줄눈 12mm */
    x.fillStyle = white ? '#cfcbc2' : '#8a8478'; x.fillRect(0, 0, W, H);
    for (let r = 0; r * (bh + mo) < H; r++) for (let k = -1; k * (bw + mo) < W + bw; k++) { const ox = (r % 2) * (bw + mo) / 2, v = R();
      x.fillStyle = white ? `rgb(${228 + v * 20 | 0},${226 + v * 18 | 0},${220 + v * 16 | 0})` : `rgb(${130 + v * 50 | 0},${52 + v * 26 | 0},${38 + v * 18 | 0})`;
      x.fillRect(k * (bw + mo) + ox, r * (bh + mo), bw, bh); } noise(white ? 5 : 10); }
  else if (kind === 'concrete') { x.fillStyle = '#9d9b96'; x.fillRect(0, 0, W, H); noise(16); for (let i = 0; i < 60; i++) { x.fillStyle = `rgba(${R() < .5 ? '60,60,60' : '200,200,200'},.05)`; x.beginPath(); x.arc(R() * W, R() * H, R() * 40 + 10, 0, 7); x.fill(); }
    x.strokeStyle = 'rgba(70,70,70,.5)'; x.lineWidth = 2; x.strokeRect(1, 1, W - 2, H - 2); x.fillStyle = 'rgba(55,55,55,.8)';
    for (const [a, b] of [[.15, .15], [.85, .15], [.15, .85], [.85, .85], [.5, .5]]) { x.beginPath(); x.arc(a * W, b * H, .012 * m, 0, 7); x.fill(); } }   /* 거푸집 판 90×180cm 이음선 + 폼타이 구멍 */
  else if (kind === 'wood') { const pw = .15 * m; for (let k = 0; k * pw < W; k++) { const v = R(); x.fillStyle = `rgb(${120 + v * 40 | 0},${84 + v * 28 | 0},${52 + v * 18 | 0})`; x.fillRect(k * pw, 0, pw, H);
      x.strokeStyle = 'rgba(40,25,12,.22)'; x.lineWidth = 1; for (let j = 0; j < 7; j++) { const gx = k * pw + R() * pw; x.beginPath(); x.moveTo(gx, 0); x.bezierCurveTo(gx + 6, H / 3, gx - 6, H * .66, gx + 3, H); x.stroke(); }
      x.fillStyle = 'rgba(30,18,8,.6)'; x.fillRect(k * pw, 0, 2, H); } noise(6); }
  else if (kind === 'hanji') { x.fillStyle = '#efe6cf'; x.fillRect(0, 0, W, H); noise(7); x.fillStyle = '#5a3c22'; const g = .3 * m, lw = .025 * m;   /* 창호 문살 30cm 격자, 살 두께 2.5cm */
    for (let k = 0; k <= W / g; k++) x.fillRect(k * g - lw / 2, 0, lw, H); for (let k = 0; k <= H / g; k++) x.fillRect(0, k * g - lw / 2, W, lw); }
  else if (kind === 'tile') { const g = .2 * m, gr = .008 * m; x.fillStyle = '#8f9496'; x.fillRect(0, 0, W, H); for (let r = 0; r < H / g; r++) for (let k = 0; k < W / g; k++) { const v = R(); x.fillStyle = `rgb(${236 + v * 12 | 0},${238 + v * 10 | 0},${238 + v * 10 | 0})`; x.fillRect(k * g + gr, r * g + gr, g - gr * 2, g - gr * 2); } }
  else if (kind === 'wallpaper') { x.fillStyle = '#e6dcc6'; x.fillRect(0, 0, W, H); const g = .25 * m; x.fillStyle = 'rgba(150,120,80,.35)';
    for (let r = 0; r <= H / g; r++) for (let k = 0; k <= W / g; k++) { const cx = k * g + (r % 2) * g / 2, cy = r * g; x.beginPath(); x.moveTo(cx, cy - g * .22); x.lineTo(cx + g * .14, cy); x.lineTo(cx, cy + g * .22); x.lineTo(cx - g * .14, cy); x.closePath(); x.fill(); }
    x.fillStyle = 'rgba(150,120,80,.18)'; for (let k = 0; k < W; k += g / 2) x.fillRect(k, 0, 1, H); noise(4); }
  else if (kind === 'stone') { x.fillStyle = '#5c5a55'; x.fillRect(0, 0, W, H); const g = .32 * m;
    for (let r = 0; r * g * .8 < H + g; r++) for (let k = -1; k * g < W + g; k++) { const v = R(); x.fillStyle = `rgb(${120 + v * 60 | 0},${116 + v * 56 | 0},${106 + v * 50 | 0})`; x.beginPath(); x.ellipse(k * g + (r % 2) * g / 2 + (R() - .5) * g * .2, r * g * .8, g * (.4 + R() * .12), g * (.3 + R() * .1), (R() - .5) * .5, 0, 7); x.fill(); } noise(10); }
  else if (kind === 'sky') { const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#5d8fc9'); gr.addColorStop(.75, '#b9d3ea'); gr.addColorStop(1, '#e4ecef'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 14; i++) { const cx = R() * W, cy = H * (.12 + R() * .45), s = 60 + R() * 90; x.fillStyle = 'rgba(255,255,255,.75)'; for (let j = 0; j < 6; j++) { x.beginPath(); x.ellipse(cx + (j - 2.5) * s * .45, cy + (R() - .5) * s * .3, s * (.5 + R() * .3), s * (.32 + R() * .15), 0, 0, 7); x.fill(); } } }
  else if (kind === 'forest') { const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#9fc0c8'); gr.addColorStop(1, '#d9e4d0'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
    for (const [lay, col, sz] of [[0, '#7f9c88', .55], [1, '#557a5c', .75], [2, '#2f5238', 1]]) { x.fillStyle = col; for (let k = -1; k < 26; k++) { const cx = k * W / 24 + R() * 40, base = H, th = H * (.45 + R() * .25) * sz; x.fillRect(cx - 5 * sz, base - th * .35, 10 * sz, th * .35); x.beginPath(); x.moveTo(cx, base - th); x.lineTo(cx + 55 * sz, base - th * .25); x.lineTo(cx - 55 * sz, base - th * .25); x.closePath(); x.fill(); } } }
  else if (kind === 'night') { const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#060a1c'); gr.addColorStop(1, '#1d2a52'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 420; i++) { const r = R() < .06 ? 2.2 : 1; x.fillStyle = `rgba(255,255,240,${.35 + R() * .6})`; x.fillRect(R() * W, R() * H * .85, r, r); } x.fillStyle = '#f4efd6'; x.beginPath(); x.arc(W * .78, H * .22, 46, 0, 7); x.fill(); x.fillStyle = '#060a1c'; x.beginPath(); x.arc(W * .78 + 18, H * .22 - 8, 42, 0, 7); x.fill(); }
  return c;
}
// 벽 한 장(W×H m)에 붙일 재질. 무늬 캔버스는 종류·색마다 한 번만 그리고, 반복 수만 벽마다 다르게
function wallMat(kind, W, H, tint = '#141416', rough = .92) {
  if (!WALLS[kind] || kind === 'plain') return new THREE.MeshStandardMaterial({ color: tint, roughness: rough });
  const key = kind + (kind === 'velvet' ? tint : ''); let cv = wallTexCache.get(key); if (!cv) { cv = drawWall(kind, tint); wallTexCache.set(key, cv); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (!PAINTED.has(kind)) { const [tw, th] = TILE_M[kind] || [1, 1]; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / tw, H / th); }
  const b = PAINTED.has(kind) ? null : t.clone(); if (b) { b.colorSpace = THREE.NoColorSpace; b.needsUpdate = true; }
  return new THREE.MeshStandardMaterial({ color: '#ffffff', map: t, bumpMap: b, bumpScale: kind === 'velvet' ? 3 : 1.5, roughness: kind === 'tile' ? .35 : rough });
}
function buildStage() {
  const s = S.stage, sig = JSON.stringify(s); if (sig === stageSig) return; stageSig = sig;
  stageG.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.bumpMap?.dispose(); o.material?.dispose?.(); }); stageG.clear();
  const { w, d } = s, sh = Math.max(12, Math.max(w, d) * .8);
  Object.assign(key.shadow.camera, { left: -sh, right: sh, top: sh, bottom: -sh, far: 60 }); key.shadow.camera.updateProjectionMatrix();
  if (s.kind === 'room') { buildRoom(s); return; }   /* 연습실은 buildRoom 이 cycMat 을 정한다(v8 검증: 안 쓰는 재질이 해제 안 됐다) */
  cycMat = wallMat(s.wall || 'plain', w + 6, 8, BACK[s.back] || BACK.black, .95);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(w, .9, d), mat('#3b3631', .88)); floor.position.set(0, -.45, -d / 2); floor.receiveShadow = true; stageG.add(floor);
  for (const sx of [-1, 1]) { const wf = new THREE.Mesh(new THREE.BoxGeometry(WING, .9, d), mat('#1f1c1a', .95)); wf.position.set(sx * (w / 2 + WING / 2), -.451, -d / 2); wf.receiveShadow = true; stageG.add(wf); }   /* 옆 무대(날개) 바닥: 등퇴장 대기 자리 */
  const aud = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), mat('#0c0c0d', 1)); aud.rotation.x = -Math.PI / 2; aud.position.set(0, -.9, 20); stageG.add(aud);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(w, .012, .03), new THREE.MeshBasicMaterial({ color: '#77736a' })); edge.position.set(0, .006, -.015); stageG.add(edge);
  const cyc = new THREE.Mesh(new THREE.PlaneGeometry(w + 6, 8), cycMat); cyc.position.set(0, 3.1, -d); cyc.receiveShadow = true; stageG.add(cyc);
  for (const sx of [-1, 1]) { const wall = new THREE.Mesh(new THREE.PlaneGeometry(d + .5, 8), mat('#0b0b0c', 1)); wall.rotation.y = -sx * Math.PI / 2; wall.position.set(sx * (w / 2 + 3), 3.1, -d / 2); stageG.add(wall); }
  if (s.legs) for (let i = 0; i < 3; i++) for (const sx of [-1, 1]) { const z = -d * (.18 + .3 * i), leg = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6, .04), mat('#0e0e10', 1)); leg.position.set(sx * (w / 2 + .15), 3, z); leg.castShadow = true; stageG.add(leg); }
  if (s.zones) stageG.add(zoneMesh(w, d, -d / 2));
}
// 연습실: 잰 너비·깊이·천장 높이 그대로. 벽은 안쪽만 보이게(밖에 있는 카메라 쪽 벽은 저절로 안 보임 — 인형의 집 방식)
const FLOORS = { wood: '#9a7650', black: '#1c1c1f', grey: '#77777c', white: '#d9d6cf' };
function buildRoom(s) {
  const { w, d } = s, ch = s.ch || 3;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(FLOORS[s.floor] || FLOORS.wood, .75)); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -d / 2); floor.receiveShadow = true; stageG.add(floor);
  const out = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), mat('#0a0a0b', 1)); out.rotation.x = -Math.PI / 2; out.position.set(0, -.02, -d / 2); stageG.add(out);
  const wk = s.wall || 'plain', side = PAINTED.has(wk) ? { sky: '#a9c6e2', forest: '#8fae98', night: '#0c1430' }[wk] : null,   /* 그림 막은 뒷벽 한 장에만(실측 1차: 옆벽까지 그리니 달이 세 개). 옆·앞벽은 그 그림의 바탕색 */
    wm = (W, H) => side ? wallMat('plain', W, H, side, .9) : wallMat(wk, W, H, wk === 'velvet' ? '#7a1f1f' : '#d6d2ca', .9), wallM = PAINTED.has(wk) ? wallMat(wk, w, ch) : wm(w, ch), mirM = new THREE.MeshStandardMaterial({ color: '#a9bccb', roughness: .12, metalness: .35 });
  const wall = (W, x, z, ry, m) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(W, ch), m); o.position.set(x, ch / 2, z); o.rotation.y = ry; o.receiveShadow = true; stageG.add(o); return o; };
  wall(w, 0, -d, 0, s.mirror ? mirM : wallM); wall(w, 0, 0, Math.PI, wm(w, ch)); wall(d, -w / 2, -d / 2, Math.PI / 2, wm(d, ch)); wall(d, w / 2, -d / 2, -Math.PI / 2, wm(d, ch));   /* 옆벽은 깊이 d 라 반복 수가 다르다 */
  const base = new THREE.MeshStandardMaterial({ color: '#3a3a3e' });   // 걸레받이: 벽과 바닥의 경계가 보여야 크기가 읽힌다
  for (const [W, x, z, ry] of [[w, 0, -d + .005, 0], [d, -w / 2 + .005, -d / 2, Math.PI / 2], [d, w / 2 - .005, -d / 2, -Math.PI / 2]]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(W, .1), base); b.position.set(x, .05, z); b.rotation.y = ry; stageG.add(b); }
  cycMat = wallM;
  if (s.tape) { // 공연할 무대 크기를 바닥에 테이핑 (앞 벽에서 60cm 띄움)
    const tw = Math.min(s.tw, w), td = Math.min(s.td, d - .6), z0 = -.6, tm = new THREE.MeshBasicMaterial({ color: '#ffd23a' });
    const tape = (L, x, z, rot) => { const t = new THREE.Mesh(new THREE.BoxGeometry(L, .004, .05), tm); t.position.set(x, .003, z); t.rotation.y = rot; stageG.add(t); };
    tape(tw, 0, z0, 0); tape(tw, 0, z0 - td, 0); tape(td, -tw / 2, z0 - td / 2, Math.PI / 2); tape(td, tw / 2, z0 - td / 2, Math.PI / 2); tape(.3, 0, z0 - td / 2, 0); tape(.3, 0, z0 - td / 2, Math.PI / 2);
    if (s.zones) stageG.add(zoneMesh(tw, td, z0 - td / 2));
  } else if (s.zones) stageG.add(zoneMesh(w, d, -d / 2));
}
// 무대 구역 9칸: 객석에서 보아 왼쪽 = 하수, 오른쪽 = 상수
function zoneMesh(w, d, cz) {
  const px = 110, c = document.createElement('canvas'); c.width = Math.round(w * px); c.height = Math.round(d * px);
  const x = c.getContext('2d'); x.strokeStyle = 'rgba(255,255,255,.16)'; x.lineWidth = 3; x.setLineDash([18, 14]);
  for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(c.width * i / 3, 0); x.lineTo(c.width * i / 3, c.height); x.stroke(); x.beginPath(); x.moveTo(0, c.height * i / 3); x.lineTo(c.width, c.height * i / 3); x.stroke(); }
  x.setLineDash([]); x.fillStyle = 'rgba(255,255,255,.38)'; x.font = `600 ${Math.round(px * .3)}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const col = ['하수', '중앙', '상수'], row = ['뒤', '가운데', '앞'];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) x.fillText(`${col[k]} ${row[r]}`, c.width * (k + .5) / 3, c.height * (r + .5) / 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(0, .004, cz); m.renderOrder = 1; return m;
}

/* ───────── 오브제 ───────── */
function boxM(w, h, d, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y + h / 2, z); return o; }
function chairG(seat = .45, col = '#8a6a4a') {
  const g = new THREE.Group(), m = mat(col, .7), w = .44, d = .42, t = .04;
  g.add(boxM(w, t, d, m, 0, seat - t, 0));
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(boxM(.035, seat - t, .035, m, x * (w / 2 - .03), 0, z * (d / 2 - .03)));
  g.add(boxM(w, .42, .03, m, 0, seat, -d / 2 + .015)); return g;
}
// 원인(실측: «수레»가 세로로 찌그러짐): 글씨 그림 비율이 면 비율과 달랐다 → 면의 가로·세로 비율로 그린다
function labelTex(text, col = '#222', aspect = 3.2) {
  const W = 512, H = Math.max(64, Math.round(W / Math.max(.3, aspect))), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  x.fillStyle = col; x.fillRect(0, 0, W, H); x.fillStyle = '#fff'; const t0 = String(text || '').slice(0, 10); let fs = Math.min(H * .5, W * .8 / Math.max(1, t0.length) * 1.1);
  x.font = `700 ${fs}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t0, W / 2, H / 2 + fs * .04);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const PROPS = {
  chair:  { n: '의자', w: .44, d: .42, h: .45, col: '#8a6a4a', stand: 1, build: p => chairG(p.h, p.col) },
  table:  { n: '탁자', w: 1.2, d: .7, h: .74, col: '#8a6a4a', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7); g.add(boxM(p.w, .04, p.d, m, 0, p.h - .04, 0)); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(boxM(.05, p.h - .04, .05, m, x * (p.w / 2 - .05), 0, z * (p.d / 2 - .05))); return g; } },
  riser:  { n: '평대', w: 1.8, d: .9, h: .4, col: '#3d3d44', rs: 1, stand: 1, build: p => boxM(p.w, p.h, p.d, mat(p.col, .9)) },
  stairs: { n: '계단', w: 1.2, d: .9, h: .6, col: '#3d3d44', rs: 1, stand: 1,
            build: p => { const g = new THREE.Group(), m = mat(p.col, .9); for (let i = 0; i < 3; i++) { const dd = p.d * (3 - i) / 3; g.add(boxM(p.w, p.h * (i + 1) / 3, dd, m, 0, 0, -p.d / 2 + dd / 2)); } return g; },
            top: (lx, lz, p) => p.h * Math.min(3, Math.floor((p.d / 2 - lz) / (p.d / 3)) + 1) / 3 },
  box:    { n: '상자', w: .5, d: .5, h: .5, col: '#b08a5a', rs: 1, stand: 1, build: p => boxM(p.w, p.h, p.d, mat(p.col, .8)) },
  door:   { n: '문', w: 1, d: .12, h: 2.1, col: '#6b5a48', build: p => { const g = new THREE.Group(), m = mat(p.col, .7); g.add(boxM(.08, p.h, p.d, m, -p.w / 2, 0, 0), boxM(.08, p.h, p.d, m, p.w / 2, 0, 0), boxM(p.w + .08, .08, p.d, m, 0, p.h, 0)); const dr = boxM(p.w - .04, p.h - .02, .04, mat('#8c7760', .6)); dr.position.x = (p.w - .04) / 2; const piv = new THREE.Group(); piv.position.x = -p.w / 2 + .02; piv.rotation.y = -.5; piv.add(dr); g.add(piv); return g; } },
  screen: { n: '병풍', w: 2.4, d: .3, h: 1.5, col: '#e8dcc0', rs: 1, build: p => { const g = new THREE.Group(), n = 8, a = .35, pw = p.w / n / Math.cos(a); let x = -p.w / 2;   // 8폭 지그재그: 한 폭씩 앞뒤로 꺾는다
            for (let i = 0; i < n; i++) { const dz = (i % 2 ? -1 : 1) * Math.sin(a) * pw, dx = Math.cos(a) * pw, pan = boxM(pw, p.h, .025, mat(i % 2 ? p.col : '#dccfb0', .85)); pan.rotation.y = -Math.atan2(dz, dx); pan.position.x = x + dx / 2; pan.position.z = Math.sin(a) * pw / 2; /* 짝수 폭은 0→앞, 홀수 폭은 앞→0 이라 가운데 z 는 같다 */ x += dx; g.add(pan); } return g; } },
  pillar: { n: '기둥', w: .3, d: .3, h: 3, col: '#9a3b2e', rs: 1, build: p => { const o = new THREE.Mesh(new THREE.CylinderGeometry(p.w / 2, p.w / 2, p.h, 24), mat(p.col, .7)); o.position.y = p.h / 2; return o; } },
  tree:   { n: '나무', w: 1.4, d: 1.4, h: 2.6, col: '#4f7a3a', rs: 1, build: p => { const g = new THREE.Group(), tr = new THREE.Mesh(new THREE.CylinderGeometry(.08, .12, p.h * .45, 10), mat('#5a4030')); tr.position.y = p.h * .225; const cr = new THREE.Mesh(new THREE.IcosahedronGeometry(p.w / 2, 1), mat(p.col, .9)); cr.scale.y = (p.h * .62) / p.w; cr.position.y = p.h * .66; g.add(tr, cr); return g; } },
  mic:    { n: '스탠드 마이크', w: .3, d: .3, h: 1.55, col: '#222222', build: p => { const g = new THREE.Group(), m = mat(p.col, .4); const b = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, .02, 20), m); b.position.y = .01; const s = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, p.h, 8), m); s.position.y = p.h / 2; const h = new THREE.Mesh(new THREE.SphereGeometry(.03, 12, 8), m); h.position.y = p.h + .03; g.add(b, s, h); return g; } },
  scr:    { n: '스크린', w: 3.2, d: .1, h: 1.8, col: '#f2f2f2', rs: 1, build: p => { const g = new THREE.Group(); g.add(boxM(p.w, p.h, .03, new THREE.MeshStandardMaterial({ color: p.col, roughness: .9, emissive: '#222' }), 0, .9, 0)); for (const sx of [-1, 1]) g.add(boxM(.04, .9 + p.h, .04, mat('#222'), sx * p.w / 2, 0, -.03)); return g; } },
  bench:  { n: '벤치', w: 1.5, d: .4, h: .45, col: '#8a6a4a', rs: 1, stand: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7); g.add(boxM(p.w, .05, p.d, m, 0, p.h - .05, 0)); for (const x of [-1, 1]) g.add(boxM(.06, p.h - .05, p.d * .8, m, x * (p.w / 2 - .1), 0, 0)); return g; } },
  pyeong: { n: '평상', w: 1.8, d: 1.2, h: .45, col: '#9a7650', rs: 1, stand: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .75); g.add(boxM(p.w, .06, p.d, m, 0, p.h - .06, 0)); for (let i = 1; i < 6; i++) g.add(boxM(.012, .005, p.d, mat('#5a4430'), -p.w / 2 + p.w * i / 6, p.h, 0)); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(boxM(.08, p.h - .06, .08, m, x * (p.w / 2 - .06), 0, z * (p.d / 2 - .06))); return g; } },
  bed:    { n: '침대', w: 1.1, d: 2.0, h: .5, col: '#e8e2d4', rs: 1, stand: 1, build: p => { const g = new THREE.Group(); g.add(boxM(p.w, p.h * .55, p.d, mat('#6a5038'), 0, 0, 0), boxM(p.w - .04, p.h * .45, p.d - .04, mat(p.col, .95), 0, p.h * .55, 0), Object.assign(boxM(p.w * .7, .12, .35, mat('#ffffff', .95), 0, p.h, -p.d / 2 + .25), { name: 'soft' }), boxM(p.w, .8, .06, mat('#6a5038'), 0, 0, -p.d / 2)); return g; } },
  sofa:   { n: '소파', w: 1.9, d: .85, h: .42, col: '#4a5a7a', rs: 1, stand: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .95); g.add(boxM(p.w, p.h, p.d, m, 0, 0, 0), boxM(p.w, .45, .2, m, 0, p.h, -p.d / 2 + .1)); for (const x of [-1, 1]) g.add(boxM(.18, .22, p.d, m, x * (p.w / 2 - .09), p.h, 0)); return g; } },
  jar:    { n: '장독', w: .55, d: .55, h: .7, col: '#4a2e1e', rs: 1, build: p => { const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(p.w / 2 * (.55 + .45 * Math.sin(Math.PI * Math.min(1, t * 1.15))) * (t > .9 ? .7 : 1), p.h * t)); } const o = new THREE.Mesh(new THREE.LatheGeometry(pts, 28), mat(p.col, .35)); const lid = new THREE.Mesh(new THREE.CylinderGeometry(p.w * .38, p.w * .4, .05, 24), mat(p.col, .35)); lid.position.y = p.h; const g = new THREE.Group(); g.add(o, lid); return g; } },
  window: { n: '창문', w: 1.2, d: .1, h: 1.2, col: '#e8e2d4', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7), y0 = .9; for (const x of [-1, 1]) g.add(boxM(.06, p.h, p.d, m, x * p.w / 2, y0, 0)); g.add(boxM(p.w, .06, p.d, m, 0, y0, 0), boxM(p.w, .06, p.d, m, 0, y0 + p.h, 0), boxM(.03, p.h, p.d * .6, m, 0, y0, 0)); const gl = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshStandardMaterial({ color: '#a9c4dc', transparent: true, opacity: .35, side: THREE.DoubleSide })); gl.position.y = y0 + p.h / 2; g.add(gl); for (const x of [-1, 1]) g.add(boxM(.05, y0, .05, mat('#333'), x * p.w / 2, 0, 0)); return g; } },
  curtain:{ n: '천 막', w: 3, d: .2, h: 3, col: '#7a1f1f', rs: 1, build: p => { const n = 24, geo = new THREE.PlaneGeometry(p.w, p.h, n, 1), a = geo.attributes.position; for (let i = 0; i < a.count; i++) a.setZ(i, Math.sin(a.getX(i) / p.w * n * Math.PI) * p.d * .4); geo.computeVertexNormals(); const o = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: p.col, roughness: .95, side: THREE.DoubleSide })); o.position.y = p.h / 2; return o; } },
  lamp:   { n: '조명 스탠드', w: .6, d: .6, h: 1.9, col: '#222226', build: p => { const g = new THREE.Group(), m = mat(p.col, .4); for (const a of [0, 2.1, 4.2]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .9, 6), m); l.position.set(Math.cos(a) * .2, .4, Math.sin(a) * .2); l.rotation.set(Math.sin(a) * .45, 0, -Math.cos(a) * .45); g.add(l); } g.add(boxM(.03, p.h - .8, .03, m, 0, .8, 0)); const hd = new THREE.Mesh(new THREE.CylinderGeometry(.12, .16, .24, 16, 1, true), new THREE.MeshStandardMaterial({ color: p.col, side: THREE.DoubleSide })); hd.position.set(0, p.h, .06); hd.rotation.x = 1.1; g.add(hd); return g; } },
  tag:    { n: '임시 오브제', w: .6, d: .6, h: .8, col: '#c9c2b6', rs: 1, lab: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .8), sh = p.shape || 'box';
            if (sh === 'box') { const front = new THREE.MeshStandardMaterial({ map: labelTex(p.label || '오브제', '#555', p.w / p.h) }), o = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.d), [m, m, m, m, front, m]); o.position.y = p.h / 2; g.add(o); }
            else { const geo = sh === 'cyl' ? new THREE.CylinderGeometry(p.w / 2, p.w / 2, p.h, 24) : sh === 'cone' ? new THREE.ConeGeometry(p.w / 2, p.h, 24) : sh === 'ball' ? new THREE.SphereGeometry(.5, 24, 16) : new THREE.BoxGeometry(p.w, p.h, .03), o = new THREE.Mesh(geo, sh === 'panel' ? [m, m, m, m, new THREE.MeshStandardMaterial({ map: labelTex(p.label || '오브제', '#555', p.w / p.h) }), m] : m);
              if (sh === 'ball') o.scale.set(p.w, p.h, p.d); o.position.y = p.h / 2; g.add(o); }
            return g; } },
  /* v8 추가 오브제 24종 — 대본에 흔한 장소(집·학교·거리)를 도형 조합으로. 앞면 = +z(객석 쪽) */
  stool:  { n: '스툴', w: .36, d: .36, h: .45, col: '#8a6a4a', build: p => { const g = new THREE.Group(), m = mat(p.col, .7), s = new THREE.Mesh(new THREE.CylinderGeometry(p.w / 2, p.w / 2, .05, 24), m); s.position.y = p.h - .025; g.add(s); for (const a of [0, 2.094, 4.189]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, p.h - .05, 8), m); l.position.set(Math.cos(a) * p.w * .33, (p.h - .05) / 2, Math.sin(a) * p.w * .33); g.add(l); } return g; } },
  cushion:{ n: '방석', w: .5, d: .5, h: .08, col: '#9a3b2e', stand: 1, build: p => { const g = new THREE.Group(), o = boxM(p.w, p.h, p.d, mat(p.col, .95)); g.add(o, boxM(p.w * .6, .005, p.d * .6, mat('#e8c46a', .9), 0, p.h, 0)); return g; } },
  desk:   { n: '책상', w: 1.2, d: .6, h: .75, col: '#a07c58', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7); g.add(boxM(p.w, .04, p.d, m, 0, p.h - .04, 0), boxM(.04, p.h - .04, p.d, m, -p.w / 2 + .02, 0, 0), boxM(p.w * .35, p.h - .04, p.d, m, p.w / 2 - p.w * .175, 0, 0), boxM(p.w - .04, .35, .02, m, 0, p.h - .4, -p.d / 2 + .01)); for (const y of [.12, .38]) g.add(boxM(.12, .02, .02, mat('#333', .4), p.w / 2 - p.w * .175, y * (p.h / .75), p.d / 2 + .005)); return g; } },
  roundtable:{ n: '원탁', w: .9, d: .9, h: .74, col: '#8a6a4a', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7), t = new THREE.Mesh(new THREE.CylinderGeometry(p.w / 2, p.w / 2, .04, 40), m); t.position.y = p.h - .02; const c = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, p.h - .04, 12), m); c.position.y = (p.h - .04) / 2; const b = new THREE.Mesh(new THREE.CylinderGeometry(p.w * .28, p.w * .3, .03, 32), m); b.position.y = .015; g.add(t, c, b); return g; } },
  lowtable:{ n: '밥상', w: .9, d: .6, h: .32, col: '#7a4a2a', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .5); g.add(boxM(p.w, .035, p.d, m, 0, p.h - .035, 0), boxM(p.w + .03, .015, p.d + .03, m, 0, p.h - .05, 0)); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(boxM(.045, p.h - .05, .045, m, x * (p.w / 2 - .07), 0, z * (p.d / 2 - .07))); return g; } },
  wardrobe:{ n: '옷장', w: 1.2, d: .6, h: 2, col: '#b8a488', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7), dk = mat('#5a4a3a', .6); g.add(boxM(p.w, p.h, p.d, m), boxM(.01, p.h - .1, .01, dk, 0, .05, p.d / 2 + .003)); for (const x of [-1, 1]) g.add(boxM(.02, .25, .03, dk, x * .06, p.h * .5, p.d / 2 + .015)); g.add(boxM(p.w + .04, .05, p.d + .04, m, 0, p.h, 0)); return g; } },
  shelf:  { n: '책장', w: 1, d: .35, h: 1.8, col: '#8a6a4a', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7), n = 5, cols = ['#7a1f1f', '#2b4c7e', '#e8dcc0', '#3d5a3a', '#c9a24a', '#5a4a6a', '#222'];
            g.add(boxM(.03, p.h, p.d, m, -p.w / 2 + .015), boxM(.03, p.h, p.d, m, p.w / 2 - .015), boxM(p.w, p.h, .02, m, 0, 0, -p.d / 2 + .01));
            for (let i = 0; i <= n; i++) { const y = i * (p.h - .03) / n; g.add(boxM(p.w, .03, p.d, m, 0, y, 0)); if (i === n) break; let x = -p.w / 2 + .04, k = i * 3;   /* 책: 칸마다 정해진 순서로(무작위 없이) 높이·두께를 바꿔 채운다 */
              while (x < p.w / 2 - .08) { const bw = .025 + ((k * 7) % 5) * .008, bh = (p.h / n) * (.55 + ((k * 3) % 4) * .08); g.add(boxM(bw, bh, p.d * .75, mat(cols[k % cols.length], .8), x + bw / 2, y + .03, .01)); x += bw + .004; k++; } }
            return g; } },
  fridge: { n: '냉장고', w: .7, d: .7, h: 1.8, col: '#e8e8e6', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .35), dk = mat('#9a9a9a', .3); g.add(boxM(p.w, p.h, p.d, m), boxM(p.w - .02, .008, .01, dk, 0, p.h * .62, p.d / 2 + .003), boxM(.025, .35, .03, dk, p.w / 2 - .08, p.h * .66, p.d / 2 + .015), boxM(.025, .3, .03, dk, p.w / 2 - .08, p.h * .25, p.d / 2 + .015)); return g; } },
  counter:{ n: '싱크대', w: 1.8, d: .6, h: .9, col: '#e4e0d8', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .6), top = mat('#8a8a8e', .35), dk = mat('#555', .4); g.add(boxM(p.w, p.h - .04, p.d - .04, m, 0, 0, -.02), boxM(p.w, .04, p.d, top, 0, p.h - .04, 0), boxM(.5, .012, .36, mat('#3a3a3e', .2), -p.w * .2, p.h - .005, 0));
            for (let i = 1; i < 3; i++) g.add(boxM(.008, p.h - .14, .01, dk, -p.w / 2 + p.w * i / 3, .07, p.d / 2 - .015)); const f = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, .3, 8), dk); f.position.set(-p.w * .2, p.h + .15, -p.d / 2 + .1); const sp = boxM(.025, .025, .18, dk, -p.w * .2, p.h + .28, -p.d / 2 + .18); g.add(f, sp); return g; } },
  tv:     { n: '텔레비전', w: 1.2, d: .4, h: 1.2, col: '#4a3a2c', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .7); g.add(boxM(p.w, .5, p.d, m), boxM(p.w * .9, (p.h - .55) * .95, .05, mat('#101012', .25), 0, .55, 0), boxM(p.w * .86, (p.h - .55) * .85, .01, new THREE.MeshStandardMaterial({ color: '#1c2430', roughness: .1, emissive: '#0a1220' }), 0, .58, .03), boxM(.25, .05, .15, mat('#101012'), 0, .5, 0)); return g; } },
  piano:  { n: '피아노', w: 1.5, d: .6, h: 1.25, col: '#141414', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .2); g.add(boxM(p.w, p.h, p.d * .55, m, 0, 0, -p.d * .225), boxM(p.w, .06, p.d * .45, m, 0, .68, p.d * .275), boxM(p.w - .1, .02, p.d * .3, mat('#f4f2ec', .4), 0, .74, p.d * .3));
            for (let i = 0; i < 36; i++) if ([1, 3, 6, 8, 10].includes(i % 12)) g.add(boxM(.014, .015, p.d * .17, m, -p.w / 2 + .05 + (p.w - .1) * (i + .5) / 36, .76, p.d * .25)); for (const x of [-1, 1]) g.add(boxM(.05, .68, .05, m, x * (p.w / 2 - .05), 0, p.d * .42)); return g; } },
  plant:  { n: '화분', w: .5, d: .5, h: 1.2, col: '#3f6b35', build: p => { const g = new THREE.Group(), pot = new THREE.Mesh(new THREE.CylinderGeometry(p.w * .38, p.w * .28, p.h * .3, 20), mat('#a0522d', .8)); pot.position.y = p.h * .15; const st = new THREE.Mesh(new THREE.CylinderGeometry(.015, .02, p.h * .4, 6), mat('#5a4030')); st.position.y = p.h * .45; g.add(pot, st);   /* 줄기: 잎 덩어리가 화분에서 14cm 떠 보였다(v8 검증) */
            for (const [x, y, z, r] of [[0, .5, 0, .3], [-.12, .66, .05, .22], [.13, .7, -.04, .22], [0, .84, .02, .18]]) { const l = new THREE.Mesh(new THREE.IcosahedronGeometry(p.w * r * 1.6, 1), mat(p.col, .9)); l.position.set(x * p.w * 2, y * p.h, z * p.w * 2); g.add(l); } return g; } },
  mirror: { n: '전신 거울', w: .6, d: .4, h: 1.7, col: '#6b5a48', build: p => { const g = new THREE.Group(), fr = new THREE.Group(), m = mat(p.col, .6); fr.add(boxM(p.w, p.h, .04, m, 0, 0, 0), boxM(p.w - .08, p.h - .08, .01, new THREE.MeshStandardMaterial({ color: '#c9d6de', roughness: .05, metalness: .9 }), 0, .04, .022)); fr.rotation.x = -.12; fr.position.z = .06; g.add(fr, boxM(.04, p.h * .9, .04, m, 0, 0, -p.d / 2 + .05)); return g; } },
  coatrack:{ n: '옷걸이', w: .5, d: .5, h: 1.8, col: '#4a3a2c', build: p => { const g = new THREE.Group(), m = mat(p.col, .6), po = new THREE.Mesh(new THREE.CylinderGeometry(.02, .025, p.h, 10), m); po.position.y = p.h / 2; g.add(po); for (const a of [0, 1.571, 3.142, 4.712]) { const l = boxM(.03, .02, p.w / 2, m, Math.sin(a) * p.w / 4, 0, Math.cos(a) * p.w / 4); l.rotation.y = a; g.add(l); const h = boxM(.015, .015, .12, m, Math.sin(a) * .06, p.h - .12, Math.cos(a) * .06); h.rotation.set(-.6, a, 0); g.add(h); }
            const coat = boxM(.36, .7, .12, mat('#5a6a7a', .95), 0, p.h - .85, .1); g.add(coat); return g; } },
  rug:    { n: '러그', w: 2, d: 1.4, h: .01, col: '#7a3a2a', rs: 1, build: p => { const g = new THREE.Group(); g.add(boxM(p.w, .008, p.d, mat(p.col, 1)), boxM(p.w - .2, .009, p.d - .2, mat('#c9a46a', 1)), boxM(p.w - .32, .01, p.d - .32, mat(p.col, 1))); return g; } },
  suitcase:{ n: '캐리어', w: .45, d: .28, h: .65, col: '#2b4c7e', build: p => { const g = new THREE.Group(), m = mat(p.col, .4), dk = mat('#222', .5); g.add(boxM(p.w, p.h - .05, p.d, m, 0, .05, 0)); for (const x of [-1, 1]) { g.add(boxM(.015, .4, .015, dk, x * .1, p.h, -p.d / 2 + .03)); const wh = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .03, 12), dk); wh.rotation.z = Math.PI / 2; wh.position.set(x * (p.w / 2 - .05), .025, -p.d / 2 + .04); g.add(wh); } g.add(boxM(.22, .02, .02, dk, 0, p.h + .4, -p.d / 2 + .03)); for (let i = 1; i < 4; i++) g.add(boxM(.008, p.h - .1, .005, mat('#1f3a62', .4), -p.w / 2 + p.w * i / 4, .08, p.d / 2 + .002)); return g; } },
  trash:  { n: '쓰레기통', w: .4, d: .4, h: .6, col: '#5a6a5a', build: p => { const g = new THREE.Group(), o = new THREE.Mesh(new THREE.CylinderGeometry(p.w / 2, p.w * .4, p.h, 20, 1, true), new THREE.MeshStandardMaterial({ color: p.col, roughness: .6, side: THREE.DoubleSide })); o.position.y = p.h / 2; const b = new THREE.Mesh(new THREE.CircleGeometry(p.w * .4, 20), mat(p.col)); b.rotation.x = -Math.PI / 2; b.position.y = .01; g.add(o, b); return g; } },
  streetlamp:{ n: '가로등', w: .5, d: .5, h: 3.5, col: '#2e3236', build: p => { const g = new THREE.Group(), m = mat(p.col, .5), po = new THREE.Mesh(new THREE.CylinderGeometry(.05, .08, p.h, 12), m); po.position.y = p.h / 2; g.add(po, boxM(.6, .05, .06, m, .3, p.h - .05, 0)); const hd = new THREE.Mesh(new THREE.CylinderGeometry(.08, .2, .18, 16), m); hd.position.set(.55, p.h - .14, 0); const bulb = new THREE.Mesh(new THREE.SphereGeometry(.09, 12, 8), new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffd98a', emissiveIntensity: 1.2 })); bulb.position.set(.55, p.h - .24, 0); g.add(hd, bulb); return g; } },
  busstop:{ n: '정류장 표지판', w: .5, d: .1, h: 2.4, col: '#2b6c4e', build: p => { const g = new THREE.Group(), po = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, p.h, 10), mat('#9a9a9e', .4)); po.position.y = p.h / 2; const sg = new THREE.Mesh(new THREE.BoxGeometry(p.w, .5, .03), [mat(p.col), mat(p.col), mat(p.col), mat(p.col), new THREE.MeshStandardMaterial({ map: labelTex(p.label || '정류장', p.col, p.w / .5) }), mat(p.col)]); sg.position.y = p.h - .3; g.add(po, sg); return g; } },
  fence:  { n: '울타리', w: 2, d: .1, h: 1, col: '#9a7650', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .8), n = Math.max(3, Math.round(p.w / .14)); for (let i = 0; i < n; i++) g.add(boxM(.08, p.h * (i % 2 ? .92 : 1), .025, m, -p.w / 2 + .04 + (p.w - .08) * i / (n - 1), 0, 0)); for (const y of [.25, .7]) g.add(boxM(p.w, .07, .025, m, 0, p.h * y, -.03)); return g; } },
  lantern:{ n: '청사초롱', w: .3, d: .3, h: 1.9, col: '#b52a2a', build: p => { const g = new THREE.Group(), po = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, p.h, 8), mat('#3a2a1a')); po.position.y = p.h / 2; g.add(po, boxM(.03, .03, .3, mat('#3a2a1a'), 0, p.h - .03, .14));
            const lt = (c, y, hh) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(.13, .13, hh, 16), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: .5, roughness: .9 })); o.position.set(0, y, .28); g.add(o); }; lt('#2b4c9e', p.h - .2, .12); lt(p.col, p.h - .36, .22); return g; } },
  podium: { n: '연단', w: .7, d: .5, h: 1.15, col: '#6b4a32', rs: 1, build: p => { const g = new THREE.Group(), m = mat(p.col, .6), b = boxM(p.w * .9, p.h - .1, p.d * .8, m); const t = boxM(p.w * 1.05, .04, p.d * .9, m, 0, p.h - .1, .02); t.rotation.x = .25; g.add(b, t); return g; } },
  blackboard:{ n: '칠판', w: 2.4, d: .5, h: 2, col: '#24452f', rs: 1, build: p => { const g = new THREE.Group(), fr = mat('#a07c58', .7), bh = Math.min(1.2, p.h - .8); g.add(boxM(p.w, bh, .04, mat(p.col, .9), 0, p.h - bh, 0), boxM(p.w + .08, .04, .04, fr, 0, p.h, 0), boxM(p.w + .08, .04, .1, fr, 0, p.h - bh - .04, .02)); for (const x of [-1, 1]) { g.add(boxM(.04, bh + .08, .04, fr, x * (p.w / 2 + .02), p.h - bh - .04, 0), boxM(.05, p.h, .05, fr, x * (p.w / 2 - .1), 0, -.12), boxM(.06, .04, p.d, fr, x * (p.w / 2 - .1), 0, 0)); } return g; } },
  ladder: { n: '사다리', w: .5, d: .8, h: 1.8, col: '#b8a070', build: p => { const g = new THREE.Group(), m = mat(p.col, .7), a = Math.atan2(p.d / 2, p.h), L = p.h / Math.cos(a);
            for (const s of [-1, 1]) { const side = new THREE.Group(); for (const x of [-1, 1]) side.add(boxM(.04, L, .025, m, x * p.w / 2, 0, 0)); if (s > 0) for (let i = 1; i <= 5; i++) side.add(boxM(p.w, .03, .05, m, 0, L * i / 6, .01)); side.rotation.x = -s * a; side.position.z = s * p.d / 2; g.add(side); } g.add(boxM(p.w + .04, .05, .12, m, 0, p.h - .03, 0)); return g; } },
  /* 소도구(2026-12-25 연출가 요청: 커피컵·화병·스탠드 조명 등) — 탁자·책상 위에 얹는 작은 물건. 크기는 실물 치수(m) 그대로, 크기 슬라이더 없음 */
  cup:    { n: '커피컵', w: .09, d: .09, h: .1, col: '#f2efe8', build: p => { const g = new THREE.Group(), m = mat(p.col, .35), b = new THREE.Mesh(new THREE.CylinderGeometry(.04, .033, p.h, 20), m); b.position.y = p.h / 2; const c = new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, .004, 20), mat('#3b2416', .3)); c.position.y = p.h - .012; const hd = new THREE.Mesh(new THREE.TorusGeometry(.022, .006, 8, 16, Math.PI), m); hd.rotation.z = -Math.PI / 2; hd.position.set(.04, p.h * .5, 0); g.add(b, c, hd); return g; } },
  vase:   { n: '화병', w: .22, d: .22, h: .55, col: '#2f5f8a', build: p => { const g = new THREE.Group(), vh = p.h * .5, pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(.045 + .05 * Math.sin(Math.PI * Math.min(1, t * 1.25)) * (t < .85 ? 1 : .3), vh * t)); } g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 24), mat(p.col, .25)));
            for (const [a, r, hh, fc] of [[0, .05, .26, '#e04a5a'], [2.1, .06, .22, '#f2d24a'], [4.2, .045, .28, '#f4f0ea'], [1, .02, .3, '#e86a9a']]) { const st = new THREE.Mesh(new THREE.CylinderGeometry(.004, .004, hh, 5), mat('#4f7a3a')); st.position.set(Math.cos(a) * r * .5, vh + hh / 2 - .04, Math.sin(a) * r * .5); st.rotation.set(Math.sin(a) * .25, 0, -Math.cos(a) * .25); const f = new THREE.Mesh(new THREE.IcosahedronGeometry(.032, 0), mat(fc, .8)); f.scale.y = .7; f.position.set(Math.cos(a) * r, vh + hh - .05, Math.sin(a) * r); g.add(st, f); } return g; } },
  floorlamp:{ n: '스탠드 조명', w: .42, d: .42, h: 1.6, col: '#f3e6c8', build: p => { const g = new THREE.Group(), dk = mat('#2a2a2c', .4), b = new THREE.Mesh(new THREE.CylinderGeometry(.14, .15, .03, 24), dk); b.position.y = .015; const po = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, p.h - .3, 8), dk); po.position.y = (p.h - .3) / 2 + .03;
            const sh = new THREE.Mesh(new THREE.CylinderGeometry(.13, .21, .3, 24, 1, true), new THREE.MeshStandardMaterial({ color: p.col, emissive: '#ffcf7a', emissiveIntensity: .55, roughness: .9, side: THREE.DoubleSide })); sh.position.y = p.h - .15; const bu = boxM(.06, .08, .06, new THREE.MeshStandardMaterial({ color: '#fff6dc', emissive: '#ffe2a0', emissiveIntensity: 1.2 }), 0, p.h - .25, 0); g.add(b, po, sh, bu); return g; } },
  desklamp:{ n: '탁상 조명', w: .2, d: .3, h: .45, col: '#2f5f4a', build: p => { const g = new THREE.Group(), m = mat(p.col, .35), b = new THREE.Mesh(new THREE.CylinderGeometry(.08, .09, .025, 20), m); b.position.y = .0125;
            const rod = (a, c) => { const A = new THREE.Vector3(...a), C = new THREE.Vector3(...c), o = new THREE.Mesh(new THREE.CylinderGeometry(.009, .009, A.distanceTo(C), 8), m); o.position.copy(A).add(C).multiplyScalar(.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), C.clone().sub(A).normalize()); return o; };   /* 막대는 두 점을 잇는다. 원인(첫 렌더): 팔 두 토막이 받침·갓과 떨어져 떠 보였다 */
            const E = [0, p.h - .1, -.06], H = [0, p.h - .06, .08];
            const sh = new THREE.Mesh(new THREE.CylinderGeometry(.03, .075, .11, 18, 1, true), new THREE.MeshStandardMaterial({ color: p.col, roughness: .4, side: THREE.DoubleSide })); sh.position.set(0, H[1] - .04, H[2] + .02); sh.rotation.x = .45; const bu = boxM(.035, .03, .035, new THREE.MeshStandardMaterial({ color: '#fff6dc', emissive: '#ffe2a0', emissiveIntensity: 1.2 }), 0, H[1] - .09, H[2] + .04); g.add(b, rod([0, .02, 0], E), rod(E, H), sh, bu); return g; } },
  books:  { n: '책', w: .26, d: .19, h: .12, col: '#7a1f1f', build: p => { const g = new THREE.Group(); [[p.col, 0, .045, 0], ['#2b4c7e', .1, .04, .012], ['#c9a24a', -.15, .035, -.01]].reduce((y, [c, r, t, ox]) => { const k = boxM(.24, t, .17, mat(c, .8), ox, y, 0); k.rotation.y = r; g.add(k, boxM(.23, t * .8, .005, mat('#f4f0e6', .9), ox, y + t * .1, .086).rotateY(r)); return y + t; }, 0); return g; } },
  bottle: { n: '병', w: .08, d: .08, h: .3, col: '#2f6b3a', build: p => { const pts = [[.035, 0], [.036, .18], [.03, .21], [.013, .25], [.013, p.h - .01], [.015, p.h]].map(([r, y]) => new THREE.Vector2(r, y)); const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 20), new THREE.MeshStandardMaterial({ color: p.col, roughness: .15, transparent: true, opacity: .85 })), (o => (o.position.y = .1, o))(new THREE.Mesh(new THREE.CylinderGeometry(.0365, .0365, .07, 20, 1, true), mat('#f2ead8', .9)))); return g; } },
  phone:  { n: '휴대폰', w: .075, d: .155, h: .01, col: '#1a1a1c', build: p => { const g = new THREE.Group(); g.add(boxM(p.w, p.h, p.d, mat(p.col, .3)), boxM(p.w - .008, .001, p.d - .012, new THREE.MeshStandardMaterial({ color: '#16202c', roughness: .1, emissive: '#0c1622' }), 0, p.h, 0)); return g; } },
  tape:   { n: '바닥 표시', w: .45, d: .45, h: 0, col: '#ffd23a', build: p => { const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: p.col }); for (const a of [.785, -.785]) { const t = new THREE.Mesh(new THREE.BoxGeometry(p.w * 1.2, .006, .05), m); t.rotation.y = a; t.position.y = .004; g.add(t); } return g; } },
};
const SEATS = new Set(['chair', 'bench', 'sofa', 'bed', 'pyeong', 'box', 'riser', 'stairs', 'table', 'jar', 'tag', 'stool', 'cushion', 'suitcase', 'desk', 'lowtable']);   // 앉는 자세일 때 엉덩이를 받칠 수 있는 것
const SHAPES = { box: '상자', cyl: '원기둥', cone: '원뿔', ball: '공', panel: '판(글씨)' };
const PCOLS = ['#7a1f1f', '#4a5a7a', '#4a2e1e', '#8a6a4a', '#3d3d44', '#b08a5a', '#e8dcc0', '#9a3b2e', '#4f7a3a', '#c9c2b6', '#f2f2f2', '#2b4c7e', '#ffd23a'];
const pdef = p => ({ ...PROPS[p.type], ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null)) });

/* ───────── 나이 ─────────
   모델은 성인 5종뿐이라 나이는 «키·머리 비율·자세»로 나타낸다 [가정: 의학 성장표가 아니라 무대에서 읽히는 정도]
   아역 키 1.2m 안팎 → 머리가 몸의 1/6 꼴이 되게 머리 뼈를 1.25배(성인 1/7.5 ÷ 1/6) · 노인은 등이 굽고 정수리 머리칼이 희다 */
// kf: 머리를 키운 만큼 전체 키가 커지는 것을 되돌림(실측 아역 126cm→목표 122cm, 청소년 170→168)
const AGES = { child: { n: '아역', h: { m: 1.22, f: 1.2 }, head: 1.25, kf: .968 }, teen: { n: '청소년', h: { m: 1.68, f: 1.58 }, head: 1.06, kf: .988 }, adult: { n: '성인', h: { m: 1.74, f: 1.64 }, head: 1 }, elder: { n: '노인', h: { m: 1.67, f: 1.54 }, head: 1, stoop: 1 } };
const ageOf = d => AGES[d.age] || AGES.adult;
const ageH = (age, sex) => (AGES[age] || AGES.adult).h[sex === 'f' ? 'f' : 'm'];

/* ───────── 배우 모델 ───────── */
const lib = {}, loader = new GLTFLoader();
function loadKind(k) {
  return lib[k] ??= new Promise((res, rej) => loader.load(`assets/people/${k}.glb`, g => {
    g.scene.updateMatrixWorld(true); const rest = {}, pos = {};
    g.scene.traverse(b => { if (b.isBone) { const n = b.userData.name || b.name, kk = n.replace(/([a-z])\.?([RL])$/, '$1$2'); b.name = kk; rest[kk] = b.getWorldQuaternion(Q()); pos[kk] = b.getWorldPosition(V()); } });
    res({ scene: g.scene, rest, pos, kind: k, m: metrics(g.scene, pos) });
  }, undefined, e => rej(e)));
}
// 흰 셔츠·검은 바지 색 바꾸기 (극장 미리보기 tintAct 와 같은 판정식)
function tintAct(m, shirt, pants, grey = 0, top = 1.7, front = .1, han = 0) {
  if (!shirt && !pants && !grey && !han) return; const a = new THREE.Color(shirt || '#ffffff'), b = new THREE.Color(pants || '#000000');
  m.onBeforeCompile = sh => { sh.uniforms.uSh = { value: a }; sh.uniforms.uPa = { value: b }; sh.uniforms.uOn = { value: new THREE.Vector2(shirt ? 1 : 0, pants ? 1 : 0) }; sh.uniforms.uGr = { value: new THREE.Vector3(grey, top, front) }; sh.uniforms.uHan = { value: han };
    sh.vertexShader = 'varying float vBy; varying float vBz;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBy=position.y; vBz=position.z;');
    sh.fragmentShader = 'uniform vec3 uSh; uniform vec3 uPa; uniform vec2 uOn; uniform vec3 uGr; uniform float uHan; varying float vBy; varying float vBz;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
    { vec3 c=diffuseColor.rgb; float mx=max(c.r,max(c.g,c.b)), mn=min(c.r,min(c.g,c.b));
      float ms=uOn.x*smoothstep(.20,.36,mn)*(1.-smoothstep(.07,.13,mx-mn))*step(.80,vBy)*step(vBy,1.47);
      float mp=uOn.y*(1.-smoothstep(.10,.20,mx))*smoothstep(.06,.10,vBy)*(1.-smoothstep(.93,.99,vBy));
      diffuseColor.rgb=mix(diffuseColor.rgb, uSh*min(1.25,mx*1.2), ms); diffuseColor.rgb=mix(diffuseColor.rgb, uPa*(.45+mx*6.), mp);
      float hs=uHan*max(smoothstep(.36,.5,mx-mn), step(c.r+.06,c.b)*smoothstep(.12,.24,c.b-c.r))*step(vBy,uGr.y-.3);   /* 파란 띠는 채도가 낮아 따로: 파랑>빨강(피부는 늘 빨강>파랑) */   /* 남자 한복: 풍물 색띠(빨·노·파, 채도 큼)를 저고리 흰색으로. 목 위(얼굴)는 안 건드림 */
      diffuseColor.rgb=mix(diffuseColor.rgb, vec3(.93,.91,.87)*(.6+mx*.45), hs);
      float hb=uHan*smoothstep(.5,.7,mn)*smoothstep(uGr.y-.13,uGr.y-.10,vBy);   /* 흰 머리띠 → 머리색 */
      diffuseColor.rgb=mix(diffuseColor.rgb, vec3(.05,.045,.04), hb);
      float mh=uGr.x*(1.-smoothstep(.16,.30,mx))*max(smoothstep(uGr.y-.10,uGr.y-.075,vBy), smoothstep(uGr.y-.26,uGr.y-.23,vBy)*(1.-smoothstep(uGr.z-.09,uGr.z-.06,vBz)));   /* 흰 머리: 정수리 10cm + 얼굴 앞면에서 6cm 넘게 뒤에 있는 옆·뒷머리. 원인(실측 1차): 정수리만 희어 베레모처럼 보였다. 눈썹·눈은 앞면이라 안 건드림 */
      diffuseColor.rgb=mix(diffuseColor.rgb, vec3(.78,.77,.74)*(.55+mx*1.8), mh); }`); };
  m.customProgramCacheKey = () => 'tintAct' + (shirt || '') + (pants || '') + grey + han + top.toFixed(2) + front.toFixed(2);
}
function makeBody(a, shirt, pants, act, grey) {
  const c = a.scene.clone(true), src = [], dst = [], B = {}; a.scene.traverse(q => src.push(q)); c.traverse(q => dst.push(q));
  const map = new Map(src.map((q, i) => [q, dst[i]])), parts = []; c.traverse(q => { if (q.isBone) B[q.name] = q; });
  src.forEach((q, i) => { if (!q.isSkinnedMesh) return; const d = dst[i];
    d.bind(new THREE.Skeleton(q.skeleton.bones.map(b => map.get(b)), q.skeleton.boneInverses), q.bindMatrix);
    d.material = q.material.clone(); d.material.metalness = 0;
    if (d.material.map) { d.material.color.setScalar(.8); d.material.map.anisotropy = 8; tintAct(d.material, act ? shirt : '', act ? pants : '', grey ? 1 : 0, a.m.top, a.m.head.front, a.kind === 'm_stand' ? 1 : 0); }   /* 무늬 없는 천(한복 치마·댕기)은 원래 색 그대로 */
    d.castShadow = d.receiveShadow = true; d.frustumCulled = false; parts.push(d); });
  return { root: c, parts, B };
}
const PAR = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck' };
for (const s of 'RL') Object.assign(PAR, { ['upperarm' + s]: 'chest', ['forearm' + s]: 'upperarm' + s, ['hand' + s]: 'forearm' + s, ['fing' + s]: 'hand' + s, ['thigh' + s]: 'hips', ['shin' + s]: 'thigh' + s, ['foot' + s]: 'shin' + s });
const ORDER = ['hips', 'spine', 'chest', 'neck', 'head', 'thighR', 'shinR', 'footR', 'thighL', 'shinL', 'footL', 'upperarmR', 'forearmR', 'handR', 'fingR', 'upperarmL', 'forearmL', 'handL', 'fingL'];
const E = e => e ? Q().setFromEuler(new THREE.Euler(e[0], e[1], e[2], 'YXZ')) : Q();
const aim = (from, to, base) => Q().setFromUnitVectors(from.clone().applyQuaternion(base).normalize(), to.clone().normalize()).multiply(base);
const DEF = { ua: [.12, -1, .02], fa: [.06, -1, .14], th: [.06, -1, 0], sh: [.03, -1, -.02] };
// 자세 = 뼈마다 «쉬는 자세에서 얼마나 돌았나»(D). 팔다리는 마디 방향을 겨눠서 정한다 — 모델의 뼈 축을 몰라도 된다
function poseRig(rig, pose, hy = 0, hp = 0, stoop = 0) {
  const { pos, rest, B } = rig, D = {}, add = (e, a) => [(e?.[0] || 0) + a, e?.[1] || 0, e?.[2] || 0];
  // 노인: 등을 굽히고(척추 +0.16·가슴 +0.24 rad) 목을 들어 얼굴은 앞을 보게(−0.20·−0.12). 원인(실측 1차 0.10·0.14): 옆에서 봐도 굽은 게 안 읽혔다
  D.hips = E(pose.hips); D.spine = D.hips.clone().multiply(E(stoop ? add(pose.spine, .16) : pose.spine)); D.chest = D.spine.clone().multiply(E(stoop ? add(pose.chest, .24) : pose.chest));
  const nk = add(pose.neck, stoop ? -.20 : 0), hd = add(pose.head, stoop ? -.12 : 0);
  D.neck = D.chest.clone().multiply(E([nk[0] + hp * .4, nk[1] + hy * .4, nk[2]])); D.head = D.neck.clone().multiply(E([hd[0] + hp * .6, hd[1] + hy * .6, hd[2]]));
  for (const s of 'RL') {
    const sg = s === 'R' ? -1 : 1, sp = { ...DEF, ...(pose[s] || {}) }, dir = v => V(v[0] * sg, v[1], v[2]).normalize(), ab = sp.aw ? D.hips : D.chest;
    const u = 'upperarm' + s, e = 'forearm' + s, h = 'hand' + s, f = 'fing' + s;
    if (B[u] && B[e] && B[h]) { D[u] = aim(pos[e].clone().sub(pos[u]), dir(sp.ua).applyQuaternion(ab), D.chest); D[e] = aim(pos[h].clone().sub(pos[e]), dir(sp.fa).applyQuaternion(ab), D[u]); D[h] = D[e].clone(); D[f] = D[h].clone(); }
    const t = 'thigh' + s, k = 'shin' + s, ft = 'foot' + s;
    if (B[t] && B[k] && B[ft]) { D[t] = aim(pos[k].clone().sub(pos[t]), dir(sp.th).applyQuaternion(D.hips), D.hips); D[k] = aim(pos[ft].clone().sub(pos[k]), dir(sp.sh).applyQuaternion(D.hips), D[t]); D[ft] = sp.ft === 'shin' ? D[k].clone() : D.hips.clone(); }
  }
  for (const b of ORDER) { const o = B[b]; if (!o || !D[b]) continue; const q = D[b].clone().multiply(rest[b]), p = PAR[b];
    if (p && D[p]) o.quaternion.copy(D[p].clone().multiply(rest[p]).invert().multiply(q)); else { o.quaternion.copy(q); o.position.copy(pos.hips); } }
}

/* ───────── 장면 맞추기 ───────── */
const actors = new Map(), props = new Map();
const ringGeo = new THREE.RingGeometry(.42, .5, 40).rotateX(-Math.PI / 2), ringMat = new THREE.MeshBasicMaterial({ color: '#ff6b4a', transparent: true, opacity: .9, depthWrite: false });
const selBox = new THREE.BoxHelper(undefined, 0xff6b4a); selBox.visible = false; scene.add(selBox);
let loadingN = 0;
function poseOf(d) { const p = POSES[d.pose] || POSES.stand; return d.mir ? mirrorPose(p) : p; }
const syncTok = new Map();
async function syncActor(d) {
  const kind = kindFor(d), act = /_act$/.test(kind), tok = (syncTok.get(d.id) || 0) + 1; syncTok.set(d.id, tok);
  loadingN++; updLoading(); let lk; try { lk = await loadKind(kind); } finally { loadingN--; updLoading(); }
  if (syncTok.get(d.id) !== tok) return;   /* 더 새 요청이 있으면 이건 버린다. 원인(검증 A7): 의상을 빠르게 바꾸면 늦게 온 옛 모델이 화면에 남았다 */
  let a = actors.get(d.id);
  if (!a) { a = { id: d.id, g: new THREE.Group() }; a.ring = new THREE.Mesh(ringGeo, ringMat); a.ring.visible = false; a.ring.renderOrder = 2;
    a.hit = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()); a.hit.visible = false; a.hit.userData.ref = { t: 'a', id: d.id };
    a.g.add(a.ring, a.hit); scene.add(a.g); actors.set(d.id, a); }
  const ag = ageOf(d), sig = kind + '|' + (act ? (d.shirt || '') + '|' + (d.pants || '') : '') + '|' + (ag.stoop ? 'g' : '');
  if (a.sig !== sig) { if (a.inner) { a.g.remove(a.inner); a.body.parts.forEach(p => p.material.dispose()); }
    a.body = makeBody(lk, d.shirt, d.pants, act, ag.stoop); a.inner = new THREE.Group(); a.inner.add(a.body.root); a.g.add(a.inner);
    a.rig = { B: a.body.B, pos: lk.pos, rest: lk.rest }; a.sig = sig; a.psig = null; a.asig = null; }
  const as = JSON.stringify([d.head, d.wear, d.wc, d.hc, d.pR, d.pL]); if (a.asig !== as) { buildAcc(a, d, lk); a.asig = as; a.psig = null; }
  const k = (d.h || ageH(d.age, d.sex)) / KH[kind] * (ag.kf || 1); a.inner.scale.setScalar(k); a.body.B.head?.scale.setScalar(ag.head);
  let p = poseOf(d); if (kind === 'f_seat') p = { ...p, hips: [0, 0, 0], spine: [0, 0, 0], lift: 0 };   /* 이미 앉은 모델: 엉덩이·허리 돌림은 빼고 팔·고개만 */
  a.legless = LEGLESS.has(kind) && kind === 'f_stand';
  const ps = JSON.stringify([d.pose, !!d.mir, d.hy || 0, d.hp || 0, k, d.pR, d.pL, d.wc, d.age, kind]);
  if (a.psig !== ps) { poseRig(a.rig, p, (d.hy || 0) * DEG, (d.hp || 0) * DEG, ag.stoop); measure(a, p, k, d, lk); a.psig = ps; }
  a.d = d; placeActor(a);
}
// 자세를 바꾼 뒤 «실제 살»의 맨 아래를 재서 바닥에 붙인다(뼈 위치로 추정하면 발바닥·무릎·엉덩이마다 오차가 다름)
// 앉는 높이 = 골반 바로 밑(±12cm) 메시의 가장 낮은 점. 원인(배포 전 검증: 남자 한복은 골반뼈가 허리에 붙어 «뼈 높이 − 10cm» 식이 맞지 않아 의자에서 발이 5cm, 침대 걸터앉기에서 몸이 11cm 묻혔다)
function buttRel(a, hp, box) { let lo = Infinity; const v = V(); for (const m of a.body.parts) { const n = m.geometry.attributes.position.count, st = Math.max(1, Math.floor(n / 6000));
    for (let i = 0; i < n; i += st) { m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); if (Math.abs(v.x - hp.x) < .12 && Math.abs(v.z - hp.z) < .12 && v.y < hp.y && v.y < lo) lo = v.y; } }
  return lo === Infinity ? null : Math.max(.25, lo - box.min.y); }
function measure(a, pose, k, d, lk) {
  const g = a.g, ry = g.rotation.y, gp = g.position.clone(); g.rotation.y = 0; g.position.set(0, 0, 0); g.updateMatrixWorld(true);
  const box = new THREE.Box3(), b = new THREE.Box3();
  for (const m of a.body.parts) { m.skeleton.update(); m.computeBoundingBox(); b.copy(m.boundingBox).applyMatrix4(m.matrixWorld); box.union(b); }
  a.box = box;
  // 닿는 점: 몸 가장 낮은 곳에서 22cm 안에 있는 관절(서면 발, 누우면 머리·가슴·엉덩이·발, 무릎 꿇으면 정강이). 받침 높이는 이 점들 밑에서 잰다
  // 원인(전수 검사: 작은 상자 위 엎드리기에서 몸이 상자를 뚫었다): 관절 몇 개로는 배·가슴 밑을 놓쳤다 → 자세 잡힌 몸 메시에서 낮은 점을 10cm 칸마다 하나씩 뽑는다
  a.contacts = []; { const seen = new Set(), v = V(); for (const m of a.body.parts) { const n = m.geometry.attributes.position.count, st = Math.max(1, Math.floor(n / 4000));
    for (let i = 0; i < n; i += st) { m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); if (v.y - box.min.y > .2) continue; const key = Math.round(v.x * 10) + ',' + Math.round(v.z * 10); if (seen.has(key)) continue; seen.add(key); a.contacts.push([v.x, v.z]); } } }
  if (!a.contacts.length) a.contacts.push([(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2]);
  a.seat = null;
  a.sink = 0;   /* 여자 한복 앉는 자세는 kindFor 가 앉은 모델(f_seat)로 바꿔 끼운다 — 몸을 바닥에 묻지 않는다 */
  if (a.chair) { a.g.remove(a.chair); a.chair = null; }
  if (pose.chair) { const hp = a.body.B.hips.getWorldPosition(V()), seat = lk.kind === 'f_seat' ? .03 : buttRel(a, hp, box) ?? Math.max(.25, hp.y - .1 * k - box.min.y);   /* 앉은 한복 모델은 치마 밑면이 곧 엉덩이 */ a.seat = { x: hp.x, z: hp.z - .06, rel: seat }; }   /* 가짜 의자는 만들지 않는다(연출가 12-24 «의자를 만들지 말고 찾아봐») → snapSeat 이 무대 위 앉을 자리로 데려간다 */
  buildGrav(a, d, lk, box.min.y);
  const sz = box.getSize(V()), c = box.getCenter(V()); a.hit.scale.set(Math.max(.45, sz.x), sz.y, Math.max(.45, sz.z)); a.hit.position.copy(c);
  g.rotation.y = ry; g.position.copy(gp);
}
/* 배우 높이. 원인(연출가 12-24 «침대 위에서 눕기 하면 바닥으로 사라진다»): ① 침대·소파·벤치가 «올라설 수 있음»이 아니었다 ② 받침을 배우 원점 한 점에서만 쟀다
   → 닿는 점마다 재서 가장 높은 면에 얹는다. 앉는 자세는 엉덩이 밑에 앉을 자리(의자·벤치·소파·침대…)가 있으면 거기에 앉히고 가짜 의자를 숨긴다 */
function placeActor(a) {
  { const d = a.d, [x0, x1, z0, z1] = bounds('a', d); d.x = r3(Math.max(x0, Math.min(x1, d.x))); d.z = r3(Math.max(z0, Math.min(z1, d.z))); }   /* 자세가 바뀌어 몸이 길어져도 무대 안에 */
  const d = a.d, lift = poseOf(d).lift || 0, ry = (d.ry || 0) * DEG, cs = Math.cos(ry), sn = Math.sin(ry), W = (x, z) => [d.x + x * cs + z * sn, d.z - x * sn + z * cs];
  let base = 0, sink = a.sink || 0; const hs = (a.contacts || [[0, 0]]).map(([x, z]) => support(...W(x, z)));
  if (/^(lie|down)$/.test(d.pose) && hs.length > 2) { const o = [...hs].sort((p, q) => p - q), md = o[Math.floor(o.length * .5)]; base = Math.max(...o.filter(h => h <= md + .15)); const ctr = a.box.getCenter(V()); base = Math.max(base, Math.min(o.at(-1), support(...W(ctr.x, ctr.z)))); }   /* 몸 가운데 밑의 받침에도 눕는다(재검증 새3: 평대·소파를 가로질러 누우면 바닥에 눕고 .2 박혔다) */   /* 누운 몸은 닿는 점 대부분이 있는 높이에 눕는다. 원인(검증 A4: 소파 눕기가 등받이 .87 위로 올라갔다 — 한 점 최댓값을 썼다) */
  else base = Math.max(0, ...hs);
  if (a.seat) { const [sx, sz] = W(a.seat.x, a.seat.z), sh = supportHit(sx, sz, true), top = sh.y; let fl = 0;
    let onSeat = 0; for (const [x, z] of a.contacts) { fl = Math.max(fl, support(...W(x, z), false, sh.id)); if (sh.id && supportHit(...W(x, z), true).id === sh.id) onSeat++; }
    /* 발 높이는 앉은 가구를 빼고 잰다(걸터앉기). 원인(실측: 침대 끝에 걸터앉으면 침대 위에 의자가 생겼다). 단 발 대부분이 그 가구 위면(침대 한가운데) 발이 가구를 뚫으니 가구 윗면을 발판으로 본다 */
    const sp = S.props.find(p => p.id === sh.id); if (onSeat > a.contacts.length / 2 && !/^(chair|bench|sofa)$/.test(sp?.type || '')) fl = Math.max(fl, top);   /* 의자·벤치·소파는 늘 걸터앉는다(발을 올리지 않음) */
    const own = top > fl + (sp?.type === 'cushion' ? .03 : .2) && top < fl + 1.1;   /* 방석(8cm)은 20cm 문턱에 걸려 앉는 자리로 안 쳤다(v8 검증 H3: 방석 위 +0.26 공중) */ if (own) { base = a.legless ? top - a.seat.rel : Math.max(fl, top - a.seat.rel - .06); sink = 0; } }   /* 엉덩이를 좌판에서 6cm까지 눌러 발을 바닥 쪽으로, 발은 바닥 아래로 안 간다(배포 전 검증: 남자 한복 발 -.05) */
  a.g.position.set(d.x, base - a.box.min.y + lift - sink, d.z); a.g.rotation.y = ry;
  a.ring.position.y = a.box.min.y - lift + sink + .012; a.ring.position.x = a.box.getCenter(V()).x; a.ring.position.z = a.box.getCenter(V()).z;
}
function syncProp(d) {
  let o = props.get(d.id); const p = pdef(d), sig = JSON.stringify([d.type, p.w, p.d, p.h, p.col, p.label, p.shape]);
  if (!o) { o = { id: d.id, g: new THREE.Group() }; scene.add(o.g); props.set(d.id, o); }
  if (o.sig !== sig) { o.g.traverse(x => { x.geometry?.dispose(); }); o.g.clear(); const m = p.build(p);
    m.traverse(x => { if (x.isMesh) { x.userData.ref = { t: 'p', id: d.id }; x.castShadow = x.receiveShadow = true; } }); o.g.add(m); o.sig = sig; }
  o.d = d; o.g.position.set(d.x, d.y || 0, d.z); orient(o.g, d);
}
// 돌리기 순서 YXZ: 먼저 방향(ry)을 정하고, 그 방향 기준으로 앞뒤(rx)·좌우(rz)로 기울인다
function orient(g, d) { const flat = d.type === 'tape'; g.rotation.set(flat ? 0 : (d.rx || 0) * DEG, (d.ry || 0) * DEG, flat ? 0 : (d.rz || 0) * DEG, 'YXZ'); }   /* 바닥 표시는 돌리기만 한다. 원인(배포 전 검증 B3): 눕히면 바닥 아래 0.21m로 파고들었다 — 높이·물리 계산이 tape 를 빼고 하기 때문 */

/* ───────── 쌓기(중력) ─────────
   오브제를 낮은 것부터 하나씩 내려놓는다. 놓을 자리 바닥면 3×3 점에서 위→아래로 광선을 쏴, 이미 놓인 오브제 중 가장 높은 면에 얹는다.
   끄는 중인 오브제와 그 위에 쌓인 것은 맨 나중에 놓아 «남의 위로 올라가게» 한다. 원인 기록: 예전 support()는 평대·계단·상자 «면적»만 봐서 상자 위 상자, 탁자 위 소품이 안 됐다 */
const downRay = new THREE.Raycaster(), DOWN = new THREE.Vector3(0, -1, 0);
function rayTop(x, z, objs, maxY = Infinity) { downRay.set(V(x, 60, z), DOWN); downRay.far = 120; const h = downRay.intersectObjects(objs, true).find(x => x.object.name !== 'soft' && x.point.y <= maxY);   /* 베개처럼 꺼지는 것은 받침으로 안 센다(검증 A4: 침대 눕기가 베개 높이 .12 떠 있었다) */ if (!h) return null; let o = h.object; while (o && !o.userData.ref) o = o.parent; return { y: h.point.y, id: o?.userData.ref.id }; }
const UP = new THREE.Vector3(0, 1, 0);
function rayBottom(x, z, obj) { downRay.set(V(x, -60, z), UP); downRay.far = 120; const h = downRay.intersectObject(obj, true)[0]; return h ? h.point.y : null; }
function stackedOn(id) { const out = new Set([id]); for (let grow = true; grow;) { grow = false; for (const p of S.props) if (p.on && out.has(p.on) && !out.has(p.id)) { out.add(p.id); grow = true; } } return out; }
/* settle 의 상자는 정밀(꼭짓점) 상자로 잰다. 원인(배포 v8d 검증: 비스듬히 멈춘 나무가 0.21~0.32m 떠 있었다): 기울어진 둥근 부품은 대충 상자가 실제보다 아래로 커져 바닥에서 그만큼 띄웠다 */
const physRest = new Map();   /* 물리로 멈춘 높이(저장 안 함, 옮기면 지움) */
function settle(last) {
  const k = p => (last?.has(p.id) ? 1e3 : 0) + (p.y || 0), order = [...S.props].sort((a, b) => k(a) - k(b)), done = [];
  for (const d of order) { const o = props.get(d.id); if (!o) continue; orient(o.g, d);
    if (d.type === 'tape') { o.g.position.set(d.x, 0, d.z); o.g.updateMatrixWorld(true); continue; }   /* 물리 뒤에도 기울기만 남기고 높이·받침은 늘 다시 잰다. 원인(검증 A2): phys 표시가 붙으면 받침을 지우거나 옮겨도 공중에 떠 있었다 */
    o.g.position.set(d.x, 0, d.z); o.g.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(o.g, true), sx = bb.max.x - bb.min.x, sz = bb.max.z - bb.min.z;
    // 점마다 «그 자리 내 아랫면 높이»를 따로 잰다. 원인(실측: 탁자를 작은 상자 위로 끌면 탁자가 상자 위에 올라탔다): 3×3 점이 다리 사이 빈 곳에서도 밑의 상자를 받침으로 셌다
    let lift = -bb.min.y, on = null;
    // 재는 점 = 5×5 격자(아랫면을 밑에서 광선으로) + 실제 꼭짓점을 8×8 칸에 모은 칸별 최저점. 원인(검증 A5): 격자가 의자 다리를 놓쳐 좌판 밑면을 바닥으로 잡아 다리가 탁자를 뚫었다
    const cols = []; for (const i of [.02, .25, .5, .75, .98]) for (const j of [.02, .25, .5, .75, .98]) { const x = bb.min.x + sx * i, z = bb.min.z + sz * j, mine = rayBottom(x, z, o.g); if (mine !== null) cols.push([x, z, mine]); }
    { const bins = new Map(), v = V(); o.g.traverse(m => { if (!m.isMesh) return; const pa = m.geometry.attributes.position, st = Math.max(1, Math.floor(pa.count / 3000));
        for (let i = 0; i < pa.count; i += st) { v.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld); const kx = Math.min(7, Math.floor((v.x - bb.min.x) / (sx || 1) * 8)), kz = Math.min(7, Math.floor((v.z - bb.min.z) / (sz || 1) * 8)), key = kx * 8 + kz, b = bins.get(key);
          if (!b || v.y < b[2]) bins.set(key, [v.x, v.z, v.y]); } });
      for (const b of bins.values()) cols.push(b); }
    /* 물리로 멈춘 자리는 «내 밑면보다 위에 있는 면»을 받침으로 안 센다. 원인(v9 검증 H1): 물리 중 쓰러진 문이 피아노 위로 기울어 있었는데, 다시 잴 때 그 문 윗면을 받침으로 잡아 피아노를 1.15m 띄웠다. 끌어다 놓은 것(자리·각도가 바뀐 것)은 예전처럼 위에서 내려 잰다 */
    const pr = physRest.get(d.id), keep = pr && pr.x === d.x && pr.z === d.z && pr.rx === d.rx && pr.ry === d.ry && pr.rz === d.rz; if (pr && !keep) physRest.delete(d.id);
    for (const [x, z, mine] of cols) { const h = rayTop(x, z, done, keep ? mine + pr.y + .05 : Infinity); if (h && h.y - mine > lift) { lift = h.y - mine; on = h.id; } }
    d.y = r3(lift); d.on = on || undefined; o.g.position.y = d.y; o.g.updateMatrixWorld(true); if (!d.hide) done.push(o.g); }
}
// 배우가 설 높이: «올라설 수 있음» 오브제의 실제 윗면(쌓인 것 포함)
function supportHit(x, z, seat, skip) {
  const objs = []; for (const p of S.props) if ((pdef(p).stand || seat && SEATS.has(p.type)) && p.type !== 'tape' && !p.hide && p.id !== skip) { const o = props.get(p.id); if (o) objs.push(o.g); }
  const h = objs.length ? rayTop(x, z, objs) : null; return h && h.y > 0 ? h : { y: 0, id: null };
}
function support(x, z, seat, skip) { return supportHit(x, z, seat, skip).y; }
async function syncScene() {
  buildStage();
  for (const [id, a] of actors) if (!S.actors.some(d => d.id === id)) { scene.remove(a.g); actors.delete(id); }
  for (const [id, o] of props) if (!S.props.some(d => d.id === id)) { scene.remove(o.g); props.delete(id); }
  S.props.forEach(syncProp); settle();
  await Promise.all(S.actors.map(d => syncActor(d).catch(e => { console.warn('배우 그리기 실패', d.name, e); toast(`«${d.name}» 배우를 그리다 문제가 생겼어요 — 의상을 바꿔 보세요`); })));   /* 한 명이 실패해도 앱은 열린다(검증 A1: 저장 뒤 앱이 아예 안 열렸다) */
  for (const a of actors.values()) placeActor(a);
  applyVis(); applyLight(); drawInk(); updSel();
}
function replaceAll(last) { settle(last); for (const a of actors.values()) placeActor(a); updSel(); }
function applyCam() { cam.position.fromArray(S.cam.p); ctl.target.fromArray(S.cam.t); cam.fov = 2 * Math.atan(10.125 / S.cam.mm) / DEG; cam.updateProjectionMatrix(); ctl.update(); }
function updLoading() { $('#loading').style.display = loadingN ? '' : 'none'; }

function applyLight() {
  const m = S.light, set = (h, hc, hg, k, kc, b) => { hemi.intensity = h; hemi.color.set(hc); hemi.groundColor.set(hg); key.intensity = k; key.color.set(kc); backL.intensity = b; };
  cycMat.emissive.set('#000'); cycMat.emissiveIntensity = 1; spots.forEach(s => s.intensity = 0); key.position.set(3, 9, 8);
  if (m === 'bright') set(1, '#ffffff', '#2a2622', 1.8, '#ffffff', 0);
  else if (m === 'warm') { set(.35, '#ffe2c0', '#20160e', 2.4, '#ffc78a', .9); key.position.set(-4, 8, 7); backL.color.set('#6a7cff'); }
  else if (m === 'night') { set(.22, '#5a78c8', '#0a0e18', .9, '#8fb0ff', .5); key.position.set(6, 9, 2); backL.color.set('#4060c0'); }
  else if (m === 'pin') { set(.035, '#8090c0', '#000000', 0, '#fff', 0);
    let list = S.actors.filter(a => a.pin); if (!list.length) list = S.actors;
    list.slice(0, spots.length).forEach((d, i) => { const s = spots[i], y = support(d.x, d.z); s.position.set(d.x, y + 7.5, d.z + 2.2); s.target.position.set(d.x, y, d.z); s.intensity = 160; }); }
  else if (m === 'silhouette') { set(.03, '#405080', '#000', 0, '#fff', .35); backL.color.set('#ffffff'); cycMat.emissive.set(S.stage.back === 'black' ? '#7fa6d6' : cycMat.color); cycMat.emissiveIntensity = 1.3; }
}

/* ───────── 화면 크기 ───────── */
function resize() {
  const r = $('#viewWrap').getBoundingClientRect(); let w = r.width, h = w * 9 / 16; if (h > r.height) { h = r.height; w = h * 16 / 9; }
  w = Math.max(200, Math.floor(w)); h = Math.floor(w * 9 / 16);
  view.style.width = w + 'px'; view.style.height = h + 'px';
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h); cam.aspect = 16 / 9; cam.updateProjectionMatrix();
  inkCv.width = w * devicePixelRatio; inkCv.height = h * devicePixelRatio; inkCv.style.width = w + 'px'; inkCv.style.height = h + 'px'; drawInk();
}
new ResizeObserver(resize).observe($('#viewWrap'));

/* ───────── 이름표 ───────── */
function labelPoints() {
  const out = [];
  for (const a of actors.values()) { if (!a.body) continue; const p = a.body.B.head.getWorldPosition(V()); p.y += .32 * a.inner.scale.x; out.push({ p, text: a.d.name || '배우', sel: sel?.t === 'a' && sel.id === a.id }); }
  for (const o of props.values()) { const q = pdef(o.d); if (!o.d.label || q.lab) continue; const p = o.g.position.clone(); p.y += (q.h || 0) + .2; out.push({ p, text: o.d.label, sel: false }); }
  return out;
}
function updLabels() {
  if (!S.names) { labelsEl.innerHTML = ''; return; }
  const w = view.clientWidth, h = view.clientHeight, pts = labelPoints(); let html = '';
  for (const l of pts) { const v = l.p.clone().project(cam); if (v.z > 1) continue; html += `<div class="lab${l.sel ? ' sel' : ''}" style="left:${((v.x + 1) / 2 * w).toFixed(1)}px;top:${((1 - v.y) / 2 * h).toFixed(1)}px">${esc(l.text)}</div>`; }
  if (labelsEl._h !== html) { labelsEl.innerHTML = html; labelsEl._h = html; }
}
function drawLabels(x, W, H) {
  if (!S.names) return; x.font = `600 ${Math.round(H * .028)}px "Apple SD Gothic Neo","Noto Sans KR",sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (const l of labelPoints()) { const v = l.p.clone().project(cam); if (v.z > 1) continue; const px = (v.x + 1) / 2 * W, py = (1 - v.y) / 2 * H, tw = x.measureText(l.text).width + H * .03, th = H * .042;
    x.fillStyle = 'rgba(0,0,0,.62)'; x.beginPath(); x.roundRect(px - tw / 2, py - th, tw, th, th / 2); x.fill(); x.fillStyle = '#fff'; x.fillText(l.text, px, py - th / 2); }
}

/* ───────── 동선 그리기 ───────── */
/* 화살표는 무대 바닥 좌표(w: [[x,z]…])로 저장해 시점을 바꿔도 바닥을 따라온다. 원인(사용성 시험: «위에서» 그린 화살표가 정면에서 46px 어긋났다) — 펜과 옛 화살표는 화면 비율(pts) 그대로 */
function inkProj(a, b, W, H) { const v = V(a, .02, b).project(cam); return v.z > 1 ? null : [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H]; }
function inkPaint(x, W, H, list, extra) {
  const lw = Math.max(2, H * .0065); x.lineCap = 'round'; x.lineJoin = 'round';
  for (const s of [...list, ...(extra ? [extra] : [])]) { const P = s.w ? s.w.map(([a, b]) => inkProj(a, b, W, H)).filter(Boolean) : (s.pts || []).map(([a, b]) => [a * W, b * H]); if (!P.length) continue; x.strokeStyle = x.fillStyle = s.c; x.lineWidth = lw;
    x.beginPath(); x.moveTo(...P[0]); for (const p of P.slice(1)) x.lineTo(...p); x.stroke();
    if (s.t === 'arrow' && P.length > 1) { const [ax, ay] = P.at(-1), [bx, by] = P.length > 2 ? P[Math.max(0, P.length - 4)] : P[0], an = Math.atan2(ay - by, ax - bx), L = H * .035;
      x.beginPath(); x.moveTo(ax, ay); x.lineTo(ax - L * Math.cos(an - .45), ay - L * Math.sin(an - .45)); x.lineTo(ax - L * Math.cos(an + .45), ay - L * Math.sin(an + .45)); x.closePath(); x.fill(); } }
}
let stroke = null;
function drawInk() { const x = inkCv.getContext('2d'); x.clearRect(0, 0, inkCv.width, inkCv.height); inkPaint(x, inkCv.width, inkCv.height, S.ink, stroke); }
function inkXY(e) { const r = inkCv.getBoundingClientRect(); return [r3((e.clientX - r.left) / r.width), r3((e.clientY - r.top) / r.height)]; }
function inkFloor(e) { setRay(e); const p = planeHit(0); return p && Math.abs(p.x) < 60 && Math.abs(p.z) < 60 ? [r3(p.x), r3(p.z)] : null; }
inkCv.addEventListener('pointerdown', e => { if (tool === 'none') return; e.preventDefault(); inkCv.setPointerCapture(e.pointerId);
  if (tool === 'arrow') { const p = inkFloor(e); if (!p) return toast('바닥 위에서 그어 주세요'); stroke = { t: 'arrow', c: inkCol, w: [p] }; } else stroke = { t: tool, c: inkCol, pts: [inkXY(e)] }; });
inkCv.addEventListener('pointermove', e => { if (!stroke) return;
  if (stroke.w) { const p = inkFloor(e), l = stroke.w.at(-1); if (p && Math.hypot(p[0] - l[0], p[1] - l[1]) > .04) { stroke.w.push(p); drawInk(); } return; }
  const p = inkXY(e), l = stroke.pts.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) > .004) { stroke.pts.push(p); drawInk(); } });
inkCv.addEventListener('pointerup', () => { if (!stroke) return; if ((stroke.w || stroke.pts).length > 1) { pushHist(); S.ink.push(stroke); after(); } stroke = null; drawInk(); });
inkCv.addEventListener('pointercancel', () => { stroke = null; drawInk(); });

/* ───────── 고르기·끌기 ───────── */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let drag = null, downAt = null;
function setRay(e) { const r = cv.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam); }
function pick(e) {
  setRay(e); const objs = [...[...actors.values()].filter(a => !a.d.hide).map(a => a.hit), ...[...props.values()].filter(o => !o.d.hide).map(o => o.g)];
  const h = ray.intersectObjects(objs, true); for (const x of h) { let o = x.object; while (o && !o.userData.ref) o = o.parent; if (o) return { ...o.userData.ref, at: x.point }; } return null;
}
function dataOf(r) { return r ? (r.t === 'a' ? S.actors : S.props).find(d => d.id === r.id) : null; }
// 놓을 수 있는 범위: 연습실은 벽 안, 무대는 무대 바닥+옆 무대(날개). 오브제는 제 크기 절반만큼 안으로. 원인(검증 A10·A11: 무대 밖 공중에 서고, 방을 줄이면 큰 오브제가 벽을 뚫었다)
function halfOf(t, d) { if (t === 'a') { const a = actors.get(d.id); if (!a?.box) return [.2, .2]; const r = (d.ry || 0) * DEG, c = Math.cos(r), sn = Math.sin(r), b = a.box, xs = [], zs = []; for (const x of [b.min.x, b.max.x]) for (const z of [b.min.z, b.max.z]) { xs.push(x * c + z * sn); zs.push(-x * sn + z * c); }
    const mnx = Math.min(...xs), mxx = Math.max(...xs), mnz = Math.min(...zs), mxz = Math.max(...zs); return [Math.max(.15, (mxx - mnx) / 2), Math.max(.15, (mxz - mnz) / 2), (mxx + mnx) / 2, (mxz + mnz) / 2]; }   /* 누운 배우는 몸 길이만큼(재검증 새5: 앞 끝에서 누우면 59cm 가 객석 위로 나갔다) */ const o = props.get(d.id); if (!o) return [.2, .2]; const b = new THREE.Box3().setFromObject(o.g); return [(b.max.x - b.min.x) / 2, (b.max.z - b.min.z) / 2, b.getCenter(V()).x - o.g.position.x, b.getCenter(V()).z - o.g.position.z]; }
function bounds(t, d) { const st = S.stage, room = st.kind === 'room', [hx, hz, cx = 0, cz = 0] = halfOf(t, d), m = room ? .05 : 0, X = room ? st.w / 2 : st.w / 2 + WING, Z0 = -st.d, Z1 = 0;
  const a = -X + m + hx - cx, b = X - m - hx - cx, c = Z0 + m + hz - cz, e = Z1 - m - hz - cz; return [Math.min(a, b), Math.max(a, b), Math.min(c, e), Math.max(c, e)].map((v, i) => a > b && i < 2 || c > e && i > 1 ? (i < 2 ? -cx : (Z0 + Z1) / 2 - cz) : v); }
const WING = 2.8;
function planeHit(y) { const p = V(); return ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), -y), p) ? p : null; }
function onDown(e) {
  if (e.button !== 0 || playing) return; downAt = [e.clientX, e.clientY];
  const hit = pick(e); if (!hit) return; const r = { t: hit.t, id: hit.id };
  if (e.shiftKey && r.t === 'a') { e.stopImmediatePropagation(); toggleMulti(r.id); downAt = null; return; }
  if (r.t === 'a' && multi.size > 1 && multi.has(r.id)) { const d0 = dataOf(r), grp = S.actors.filter(a => multi.has(a.id) && !a.lock && !a.hide);
    if (!grp.includes(d0)) { toast('잠긴 배우예요'); return; } ctl.enabled = false; sel = r; updSel();
    drag = { r, d: d0, y: hit.at.y, off: [d0.x - hit.at.x, d0.z - hit.at.z], moved: false, grp }; cv.setPointerCapture(e.pointerId); return; }
  if (multi.size) { multi.clear(); }
  const d = dataOf(r); if (!d) return; if (d.lock) { select(r); toast('잠긴 레이어예요 — 오른쪽 레이어에서 🔒를 풀면 움직여요'); return; } ctl.enabled = false; select(r);
  // 원인(실측: 120px 끌었는데 5.6m 튐): 바닥 높이 평면으로 끌면 몸통을 잡았을 때 시선이 지평선 쪽이라 확대된다 → 잡은 점 높이의 평면으로 끈다
  const y = hit.at.y;
  const stack = r.t === 'p' ? stackedOn(d.id) : null;
  if (stack && S.props.some(q => stack.has(q.id) && q !== d && q.lock)) { toast('위에 잠긴 오브제가 있어서 못 옮겨요'); ctl.enabled = true; return; }
  /* 오브제 위에 선 배우도 같이 옮긴다(검증 A13) */
  const riders = stack ? S.actors.filter(a => { const o = actors.get(a.id); return o && !a.lock && stack.has(supportHit(a.x, a.z, !!a.seat).id); }) : [];
  drag = { r, d, y, off: [d.x - hit.at.x, d.z - hit.at.z], moved: false, stack, riders }; cv.setPointerCapture(e.pointerId);
}
cv.addEventListener('pointermove', e => {
  if (!drag) return; setRay(e); const p = planeHit(drag.y); if (!p) return;
  if (!drag.moved) { pushHist(); drag.moved = true; }
  const ox = drag.d.x, oz = drag.d.z, [mx0, mx1, mz0, mz1] = bounds(drag.r.t, drag.d);
  drag.d.x = r3(Math.max(mx0, Math.min(mx1, p.x + drag.off[0]))); drag.d.z = r3(Math.max(mz0, Math.min(mz1, p.z + drag.off[1])));
  if (drag.grp) { const dx = drag.d.x - ox, dz = drag.d.z - oz; drag.d.x = ox; drag.d.z = oz;   /* 묶음: 한 명이라도 범위를 넘으면 그만큼 덜 옮긴다 */
    let ax = dx, az = dz; for (const a of drag.grp) { const [x0, x1, z0, z1] = bounds('a', a); ax = Math.max(x0 - a.x, Math.min(x1 - a.x, ax)); az = Math.max(z0 - a.z, Math.min(z1 - a.z, az)); }
    for (const a of drag.grp) { a.x = r3(a.x + ax); a.z = r3(a.z + az); placeActor(actors.get(a.id)); } }
  else if (drag.r.t === 'a') placeActor(actors.get(drag.d.id));
  else { const dx = drag.d.x - ox, dz = drag.d.z - oz;   /* 위에 쌓인 것도 같이 옮긴다 */
    for (const q of S.props) if (drag.stack.has(q.id)) { if (q !== drag.d) { q.x = r3(q.x + dx); q.z = r3(q.z + dz); } delete q.phys; const o = props.get(q.id); if (o) o.g.position.set(q.x, o.g.position.y, q.z); }
    for (const a of drag.riders) { a.x = r3(a.x + dx); a.z = r3(a.z + dz); }
    replaceAll(drag.stack); if (S.light === 'pin') applyLight(); }
  if (S.light === 'pin') applyLight(); updSel();
});
cv.addEventListener('pointerup', e => {
  if (drag) { if (drag.moved) after(); drag = null; ctl.enabled = true; return; }
  if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 4 && e.button === 0) select(null);
  downAt = null;
});
function select(r, keepMulti) { sel = r && dataOf(r) ? r : null; if (!keepMulti) multi.clear(); updSel(); renderPanel(); renderActorList(); }
function toggleMulti(id) { if (sel?.t === 'a' && !multi.size) multi.add(sel.id); if (multi.has(id)) multi.delete(id); else multi.add(id); for (const i of [...multi]) if (!S.actors.some(a => a.id === i)) multi.delete(i);
  sel = multi.size ? { t: 'a', id: multi.has(id) ? id : [...multi].at(-1) } : null; if (multi.size === 1) multi.clear(); updSel(); renderPanel(); renderActorList(); }
function updSel() {
  for (const a of actors.values()) a.ring.visible = multi.has(a.id) || sel?.t === 'a' && sel.id === a.id;
  const o = sel?.t === 'p' ? props.get(sel.id) : null; selBox.visible = !!o; if (o) selBox.setFromObject(o.g);
}

/* ───────── 바꾸기·되돌리기·저장 ───────── */
// 기록 한 칸 = 무대 + 지금 컷 번호. 카메라는 컷을 열 때만 되돌린다. 원인(검증 A8·B6): 되돌리면 카메라가 튀고, 컷을 연 뒤 되돌리면 무대와 선택 컷이 어긋나 남의 컷을 덮어썼다
function pushHist(cut) { if (playing) return; hist.push(JSON.stringify({ s: S, cur: PJ.cuts[PJ.cur]?.id ?? null, cut: !!cut }));   /* 컷은 번호 말고 id 로(재검증 새1: 컷을 지운 뒤 되돌리면 남의 컷을 가리켰다) */ if (hist.length > 80) hist.shift(); }
async function undo() { if (playing) return; if (!hist.length) return toast('되돌릴 것이 없어요'); const h = JSON.parse(hist.pop()), cam = S.cam; S = h.s || h; if (!h.cut) S.cam = cam; if (h.cur !== undefined && h.cur !== null) { const k = PJ.cuts.findIndex(c => c.id === h.cur); if (k >= 0) PJ.cur = k; } if (sel && !dataOf(sel)) sel = null; await syncScene(); applyCam(); renderAll(); saveSoon(); }
function after() { saveSoon(); markDirty(); renderActorList(); }
let saveT = 0;
function saveSoon() { clearTimeout(saveT); saveT = setTimeout(save, 400); }
function save() { if (playing) { saveSoon(); return; } try { localStorage.setItem(KEY, JSON.stringify({ ...PJ, work: S })); } catch (e) { toast('저장 공간이 모자라요 — 파일로 저장해 두세요'); } }
async function mutate(fn, full) { pushHist(); fn(); if (full) await syncScene(); after(); }

/* ───────── 의자 앉기: 가장 가까운 빈 자리 찾기 ─────────
   자리 후보(오브제 기준 좌표 x,z · 바라보는 방향): 의자=가운데 / 벤치·소파=폭을 따라 · 침대·평상=긴 옆면과 앞면 가장자리 18cm 안.
   다른 배우가 이미 앉은 자리(35cm 안)는 건너뛴다. 배우 엉덩이가 자리에 오게 몸 위치를 거꾸로 계산하고, 자리 방향을 보게 돌린다 */
function seatSpots(p, near) {
  const q = pdef(p), a = (p.ry || 0) * DEG, c = Math.cos(a), sn = Math.sin(a), toW = (x, z) => [p.x + x * c + z * sn, p.z - x * sn + z * c];
  const loc = [(near[0] - p.x) * c - (near[1] - p.z) * sn, (near[0] - p.x) * sn + (near[1] - p.z) * c], cl = (v, m) => Math.max(-m, Math.min(m, v)), out = [];
  const add = (x, z, f) => out.push({ w: toW(x, z), ry: (p.ry || 0) + f }), along = (m, fn) => { fn(cl(near ? loc[0] : 0, m)); for (let v = -m; v <= m + 1e-6; v += .55) fn(v); }, alongZ = (m, fn) => { fn(cl(loc[1], m)); for (let v = -m; v <= m + 1e-6; v += .55) fn(v); };   /* 긴 가구는 55cm 간격 자리를 다 내놓는다. 원인(실측: 소파에 둘째 배우가 못 앉았다) */
  if (p.type === 'chair') add(0, .02, 0);
  if (p.type === 'stool' || p.type === 'suitcase') add(0, 0, 0);
  if (p.type === 'bench') along(q.w / 2 - .25, x => { add(x, 0, 0); add(x, 0, 180); });
  if (p.type === 'sofa') along(q.w / 2 - .3, x => add(x, .1, 0));
  if (p.type === 'bed' || p.type === 'pyeong') { alongZ(q.d / 2 - .3, z => { add(q.w / 2 - .18, z, 90); add(-q.w / 2 + .18, z, -90); }); along(q.w / 2 - .3, x => add(x, q.d / 2 - .18, 0)); }
  return out;
}
async function snapSeat(d) {
  const a = actors.get(d.id); if (!a?.seat) return; let best = null;
  const taken = S.actors.filter(o => o !== d && poseOf(o).chair).map(o => { const t = actors.get(o.id)?.seat, r = (o.ry || 0) * DEG; return t ? [o.x + t.x * Math.cos(r) + t.z * Math.sin(r), o.z - t.x * Math.sin(r) + t.z * Math.cos(r)] : [o.x, o.z]; });
  for (const p of S.props) { if (p.hide || !/^(chair|bench|sofa|bed|pyeong|stool|suitcase)$/.test(p.type)   /* 방석은 뺀다: «의자 앉기»로 데려가면 0.26m 공중(v8b 검증 N1). 방석은 «바닥 앉기»로 앉는다 */ || (Math.abs(p.rx || 0) + Math.abs(p.rz || 0)) > 20) continue;
    for (const sp of seatSpots(p, [d.x, d.z])) { if (taken.some(t => Math.hypot(t[0] - sp.w[0], t[1] - sp.w[1]) < .35)) continue;
      if (supportHit(sp.w[0], sp.w[1], true).id !== p.id) continue;   /* 그 자리에 다른 물건이 올라가 있으면 못 앉는다(검증 A13) */
      const dist = Math.hypot(sp.w[0] - d.x, sp.w[1] - d.z); if (!best || dist < best.dist) best = { ...sp, dist }; } }
  if (!best) { toast('앉을 의자가 없어요 — 왼쪽 «오브제 놓기»에서 의자·벤치·소파를 놓으면 거기 앉아요'); return; }
  const r = ((best.ry + 540) % 360) - 180, rr = r * DEG; d.ry = r; d.x = r3(best.w[0] - (a.seat.x * Math.cos(rr) + a.seat.z * Math.sin(rr))); d.z = r3(best.w[1] - (-a.seat.x * Math.sin(rr) + a.seat.z * Math.cos(rr)));
  placeActor(a); updSel(); after();
}

/* ───────── 물리 적용 (cannon-es, MIT) ─────────
   오브제마다 «자기 방향 기준 상자»(공은 구) 하나로 근사해 중력 9.8 로 떨어뜨린다. 최대 5초 또는 전부 멈추면 끝, 결과 자리·기울기를 그대로 저장(phys)한다.
   배우는 물리에 넣지 않는다. 마찰 .6·반발 .05 [가정: 나무·천 소품이 튀지 않고 미끄러지지 않는 정도] */
let physOn = false;
async function runPhysics() {
  if (physOn) return; const C = await import('./vendor/cannon/cannon-es.js'); physOn = true; pushHist();
  const W = new C.World({ gravity: new C.Vec3(0, -9.82, 0), allowSleep: true }); W.defaultContactMaterial.friction = .6; W.defaultContactMaterial.restitution = .05;
  const ground = new C.Body({ mass: 0 }); ground.addShape(new C.Plane()); ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0); W.addBody(ground);
  const st = S.stage; if (st.kind === 'room') for (const [x, z, hx, hz] of [[-st.w / 2 - .1, -st.d / 2, .1, st.d], [st.w / 2 + .1, -st.d / 2, .1, st.d], [0, -st.d - .1, st.w, .1], [0, .1, st.w, .1]]) { const b = new C.Body({ mass: 0 }); b.addShape(new C.Box(new C.Vec3(hx, 5, hz))); b.position.set(x, 5, z); W.addBody(b); }
  const L = [];
  for (const d of S.props) { const o = props.get(d.id); if (!o || d.type === 'tape' || d.hide) continue;
    const sv = [o.g.position.clone(), o.g.quaternion.clone()]; o.g.position.set(0, 0, 0); o.g.quaternion.identity(); o.g.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(o.g), c = bb.getCenter(V()), hs = bb.getSize(V()).multiplyScalar(.5).max(V(.01, .01, .01)); o.g.position.copy(sv[0]); o.g.quaternion.copy(sv[1]); o.g.updateMatrixWorld(true);
    // 부품(메시)마다 상자 하나. 원인(실측: 탁자를 통짜 상자로 잡았더니 밑의 상자와 겹쳐 튀었다): 다리 사이 빈 곳도 막혀 있었다
    const ball = d.type === 'tag' && d.shape === 'ball', b = new C.Body({ type: d.lock ? C.Body.STATIC : C.Body.DYNAMIC, mass: d.lock ? 0 : 1, sleepSpeedLimit: .08, sleepTimeLimit: .4, linearDamping: .05, angularDamping: .1 }); let vol = 0;
    // 무게중심 com = 부품 부피 가중 중심. 원인(실측: 눕힌 의자 3개가 전부 벌떡 일어섰다): cannon 은 몸체 원점을 무게중심으로 쓰는데 오브제 원점이 발끝(바닥면)이라 «발 쪽이 무거운» 물체가 됐다
    const parts = [], inv = new THREE.Matrix4().copy(o.g.matrixWorld).invert();
    if (ball) parts.push([c, null, hs.x * hs.y * hs.z * 4.2]);
    else o.g.traverse(m => { if (!m.isMesh) return; m.geometry.computeBoundingBox(); const mb = m.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(m.matrixWorld)), mh = mb.getSize(V()).multiplyScalar(.5).max(V(.006, .006, .006)), round = /Icosahedron|Sphere|Dodecahedron/.test(m.geometry.type); parts.push([mb.getCenter(V()), mh, mh.x * mh.y * mh.z * (round ? 4.19 : 8), round]); });   /* 둥근 부품은 공 여러 개로. 원인(배포 전 검증: 나무를 평대 모서리에 넘어뜨리면 0.065m 이상 떠 있었다): 잎 덩어리를 상자로 잡아 상자 모서리가 실제 잎 밖으로 나왔다 */
    const com = V(); for (const [pc, , v] of parts) { com.addScaledVector(pc, v); vol += v; } com.divideScalar(vol || 1);
    for (const [pc, mh, , round] of parts) { const o3 = (x, y, z) => new C.Vec3(pc.x - com.x + x, pc.y - com.y + y, pc.z - com.z + z);
      if (round) { const r = Math.min(mh.x, mh.y, mh.z), ax = mh.x >= mh.y && mh.x >= mh.z ? 'x' : mh.y >= mh.z ? 'y' : 'z', L = mh[ax] - r, n = L > 1e-3 ? Math.max(2, Math.ceil(L / (r * .35)) + 1) : 1;
        for (let i = 0; i < n; i++) { const t = n > 1 ? -L + 2 * L * i / (n - 1) : 0, rr = r; b.addShape(new C.Sphere(rr), o3(ax === 'x' ? t : 0, ax === 'y' ? t : 0, ax === 'z' ? t : 0)); } }
      else b.addShape(mh ? new C.Box(new C.Vec3(mh.x, mh.y, mh.z)) : new C.Sphere(Math.min(hs.x, hs.y, hs.z)), o3(0, 0, 0)); }
    if (!d.lock) { b.mass = Math.max(.5, vol * 250); b.updateMassProperties(); }   /* 잠긴 오브제는 움직이지 않는 벽처럼(재검증 새6) */
    const wc = com.clone().applyQuaternion(sv[1]).add(sv[0]); b.position.set(wc.x, wc.y + .002, wc.z); b.quaternion.set(sv[1].x, sv[1].y, sv[1].z, sv[1].w); W.addBody(b); L.push({ d, o, b, com }); }
  toast('물리 적용 중…');
  await new Promise(res => { let t = 0; const t0 = performance.now(); const step = () => { const now = performance.now(), dt = Math.min(.05, (now - (step.l || t0)) / 1000); step.l = now; W.step(1 / 120, dt, 8); t += dt;
      for (const { o, b, com } of L) { o.g.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w); o.g.position.set(b.position.x, b.position.y, b.position.z).sub(com.clone().applyQuaternion(o.g.quaternion)); }
      updSel(); if (t > 5 || (t > .3 && L.every(x => x.b.sleepState === C.Body.SLEEPING))) res(); else requestAnimationFrame(step); }; requestAnimationFrame(step); });
  const e = new THREE.Euler();
  for (const { d, o } of L) { e.setFromQuaternion(o.g.quaternion, 'YXZ'); Object.assign(d, { x: r3(o.g.position.x), y: r3(o.g.position.y), z: r3(o.g.position.z), rx: Math.round(e.x / DEG * 10) / 10, ry: Math.round(e.y / DEG * 10) / 10, rz: Math.round(e.z / DEG * 10) / 10 }); delete d.on; delete d.phys; physRest.set(d.id, { x: d.x, z: d.z, rx: d.rx, ry: d.ry, rz: d.rz, y: d.y }); }
  physOn = false; replaceAll(); renderPanel(); after(); toast('물리 적용 끝 — 떨어진 자리와 기울기가 저장됐어요');
}
window.__phys = runPhysics;

/* ───────── 추가·지우기 ───────── */
function freeSpot() { const used = S.actors.map(a => a.x); for (const x of [0, -1.5, 1.5, -3, 3, -4.5, 4.5, -.75, .75]) if (!used.some(u => Math.abs(u - x) < .6)) return x; return (Math.random() - .5) * 6; }
async function addActor(sex, name, age = 'adult') {
  const n = S.actors.length + 1, d = { id: uid(), name: name || `${age === 'adult' ? '배우' : AGES[age].n} ${n}`, sex, age, h: ageH(age, sex), x: freeSpot(), z: -S.stage.d / 2, ry: 0, pose: 'stand' };
  await mutate(() => S.actors.push(d), true); select({ t: 'a', id: d.id }); return d;
}
async function addProp(type) {
  const q = PROPS[type], d = { id: uid(), type, x: r3((Math.random() - .5) * 2), z: r3(-S.stage.d / 2 - .8), ry: 0 };
  if (q.lab) d.label = '오브제';
  await mutate(() => S.props.push(d), true); select({ t: 'p', id: d.id });
}
async function removeSel() { if (!sel) return; const r = sel; await mutate(() => { if (r.t === 'a') S.actors = S.actors.filter(d => d.id !== r.id); else S.props = S.props.filter(d => d.id !== r.id); }, true); select(null); }
async function dupSel() { const d = dataOf(sel); if (!d) return; const c = { ...clone(d), id: uid(), x: r3(d.x + .8) }; { const [x0, x1] = bounds(sel.t, d); if (c.x > x1) c.x = r3(Math.max(x0, d.x - .8)); }   /* 끝에서 복제하면 반대쪽에 (재검증 새4) */ if (sel.t === 'a') c.name = d.name + ' 복사';
  await mutate(() => (sel.t === 'a' ? S.actors : S.props).push(c), true); select({ t: sel.t, id: c.id }); }

/* ───────── 오른쪽 칸 ───────── */
const SHIRTS = [['', '#f4f4f4', '흰 셔츠(원래)'], ['#202024', '#202024', '검정'], ['#b8322a', '#b8322a', '빨강'], ['#2b4c7e', '#2b4c7e', '파랑'], ['#d9b23a', '#d9b23a', '노랑'], ['#3f7a4a', '#3f7a4a', '초록'], ['#8a8a90', '#8a8a90', '회색'], ['#e7a6b8', '#e7a6b8', '분홍']];
const PANTS = [['', '#151515', '검정(원래)'], ['#3a5a8a', '#3a5a8a', '청바지'], ['#b9a37e', '#b9a37e', '베이지'], ['#e8e8e8', '#e8e8e8', '흰색'], ['#6a2020', '#6a2020', '자주'], ['#4a4a50', '#4a4a50', '회색']];
function renderPanel() {
  const el = $('#panel'); for (const i of [...multi]) if (!S.actors.some(a => a.id === i)) multi.delete(i); const d = dataOf(sel);
  if (multi.size > 1) { el.innerHTML = `<h3>배우 ${multi.size}명 골랐어요</h3>
      <p class="hint" style="font-size:12px">고른 배우 아무나 끌면 다 같이 움직여요. Shift+누르기로 더하고 빼요.</p>
      <h3 style="margin-top:10px">대형</h3>
      <div class="face form">${Object.entries(FORMS).map(([k, n]) => `<button data-form="${k}">${n}</button>`).join('')}</div>
      <label class="sl">간격 <input type="range" id="formGap" min="50" max="300" value="${Math.round(formGap * 100)}"><b>${Math.round(formGap * 100)}cm</b></label>
      <h3 style="margin-top:10px">다 같이 보기</h3>
      <div class="face"><button data-gry="0">객석</button><button data-gry="90">상수 쪽</button><button data-gry="-90">하수 쪽</button><button data-gry="180">뒤</button></div>
      <div class="face" style="margin-top:4px;grid-template-columns:1fr 1fr"><button data-gry="in">가운데 보기</button><button data-gry="out">바깥 보기</button></div>
      <div class="row" style="margin-top:10px"><button data-op="unmulti">고르기 풀기</button></div>`; return; }
  if (!d) { el.innerHTML = `<h3>고른 것 없음</h3><p class="hint">화면에서 배우나 오브제를 누르면 여기서 자세·방향·크기를 바꿀 수 있어요.<br><br>배우를 <b>끌면</b> 자리를 옮기고, 빈 곳을 끌면 카메라가 돌아갑니다.<br>휠로 확대, 오른쪽 버튼으로 끌면 화면이 옆으로 움직여요.</p>`; return; }
  if (sel.t === 'a') {
    let poses = ''; for (const c of POSE_CATS) { poses += `<div class="cat">${c}</div><div class="poses">`; for (const [k, p] of Object.entries(POSES)) if (p.c === c) poses += `<button data-pose="${k}" class="${d.pose === k ? 'on' : ''}">${p.n}</button>`; poses += '</div>'; }
    el.innerHTML = `<h3>배우</h3><input class="name" data-f="name" value="${esc(d.name)}">
      <div class="face" style="margin-top:6px">${Object.entries(AGES).map(([k, a]) => `<button data-age2="${k}" class="${(d.age || 'adult') === k ? 'on' : ''}">${a.n}</button>`).join('')}</div>
      <div class="row" style="margin-top:6px"><button data-sex="m" class="${d.sex !== 'f' ? 'on' : ''}">남자</button><button data-sex="f" class="${d.sex === 'f' ? 'on' : ''}">여자</button><div class="sp"></div><label class="ck"><input type="checkbox" data-f="mir" ${d.mir ? 'checked' : ''}> 좌우 반전</label></div>
      <label class="sl">키 <input type="range" data-f="h" data-k="100" min="90" max="200" value="${Math.round((d.h || 1.7) * 100)}"><b>${Math.round((d.h || 1.7) * 100)}cm</b></label>
      ${poses}
      <h3 style="margin-top:12px">방향</h3>
      <div class="face"><button data-ry="0">객석</button><button data-ry="90">상수 쪽</button><button data-ry="-90">하수 쪽</button><button data-ry="180">뒤</button></div>
      <label class="sl">몸 <input type="range" data-f="ry" min="-180" max="180" value="${d.ry || 0}"><b>${d.ry || 0}°</b></label>
      <label class="sl">고개 ↔ <input type="range" data-f="hy" min="-70" max="70" value="${d.hy || 0}"><b>${d.hy || 0}°</b></label>
      <label class="sl">고개 ↕ <input type="range" data-f="hp" min="-40" max="45" value="${d.hp || 0}"><b>${d.hp || 0}°</b></label>
      <h3 style="margin-top:12px">의상</h3>
      <div class="face">${Object.entries(COSTUMES).map(([k, n]) => `<button data-cos="${k}" class="${(d.cos === 'pung' ? 'han' : d.cos || 'act') === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${!d.cos || d.cos === 'act' ? `<div class="sw">${SHIRTS.map(([v, c, n]) => `<button title="윗옷 ${n}" data-shirt="${v}" style="background:${c}" class="${(d.shirt || '') === v ? 'on' : ''}"></button>`).join('')}</div>
      <div class="sw">${PANTS.map(([v, c, n]) => `<button title="바지 ${n}" data-pants="${v}" style="background:${c}" class="${(d.pants || '') === v ? 'on' : ''}"></button>`).join('')}</div>` : ''}
      <label class="sl">덧입기 ${sel_('wear', WEARS, d.wear)}</label>
      <label class="sl">머리 ${sel_('head', HEADS, d.head)}</label>
      ${d.wear || /umbrella|bag/.test((d.pR || '') + (d.pL || '')) || /hat|band|mask/.test(d.head || '') ? `<div class="sw" title="덧입기·모자·우산 색">${WCOLS.map(c => `<button data-wc="${c}" style="background:${c}" class="${(d.wc || WCOLS[0]) === c ? 'on' : ''}"></button>`).join('')}</div>` : ''}
      <h3 style="margin-top:12px">손 소도구</h3>
      <label class="sl">오른손 ${sel_('pR', HANDS, d.pR)}</label>
      <label class="sl">왼손 ${sel_('pL', HANDS, d.pL)}</label>
      <p class="hint" style="font-size:11px">표정은 바꿀 수 없어요. 고개 방향과 자세로 감정을 보여 주세요.</p>
      <label class="ck"><input type="checkbox" data-f="pin" ${d.pin ? 'checked' : ''}> 핀 조명 받기 (조명 «핀 조명»일 때)</label>
      <div class="row" style="margin-top:10px"><button data-op="dup">복제</button><button data-op="del">지우기</button></div>`;
  } else {
    const q = pdef(d);
    el.innerHTML = `<h3>오브제 · ${PROPS[d.type].n}</h3>
      <input class="name" data-f="label" placeholder="${q.lab ? '오브제 이름 (앞면에 적힘)' : '이름표 (비우면 안 보임)'}" value="${esc(d.label || '')}">
      <label class="sl">방향 <input type="range" data-f="ry" min="-180" max="180" value="${Math.round(d.ry || 0)}"><b>${Math.round(d.ry || 0)}°</b></label>
      <label class="sl">앞뒤 기울기 <input type="range" data-f="rx" min="-180" max="180" value="${Math.round(d.rx || 0)}"><b>${Math.round(d.rx || 0)}°</b></label>
      <label class="sl">좌우 기울기 <input type="range" data-f="rz" min="-180" max="180" value="${Math.round(d.rz || 0)}"><b>${Math.round(d.rz || 0)}°</b></label>
      <div class="face"><button data-tilt="0,0">바로 세우기</button><button data-tilt="0,90">옆으로 눕히기</button><button data-tilt="-90,0">앞으로 눕히기</button><button data-tilt="180,0">뒤집기</button></div>
      ${q.lab ? `<div class="face" style="margin:6px 0">${Object.entries(SHAPES).map(([k, n]) => `<button data-shape="${k}" class="${(d.shape || 'box') === k ? 'on' : ''}">${n}</button>`).join('')}</div>` : ''}
      ${q.rs ? `<label class="sl">너비 <input type="range" data-f="w" data-k="100" min="10" max="1200" value="${Math.round(q.w * 100)}"><b>${Math.round(q.w * 100)}cm</b></label>
      <label class="sl">깊이 <input type="range" data-f="d" data-k="100" min="5" max="600" value="${Math.round(q.d * 100)}"><b>${Math.round(q.d * 100)}cm</b></label>
      <label class="sl">높이 <input type="range" data-f="h" data-k="100" min="5" max="500" value="${Math.round(q.h * 100)}"><b>${Math.round(q.h * 100)}cm</b></label>` : ''}
      <h3 style="margin-top:10px">색</h3><div class="sw">${PCOLS.map(c => `<button data-col="${c}" style="background:${c}" class="${q.col === c ? 'on' : ''}"></button>`).join('')}</div>
      ${d.type !== 'tape' ? `<label class="ck"><input type="checkbox" data-f="stand" ${q.stand ? 'checked' : ''}> 배우가 올라설 수 있음</label>` : ''}
      <p class="hint">다른 오브제 위로 끌어 놓으면 그 위에 얹혀요. 밑에 깔린 걸 옮기면 위에 쌓인 것도 같이 와요.</p>
      <button class="wide" data-op="phys">🧱 물리 적용 — 놓은 대로 떨어뜨려 보기</button>
      <div class="row" style="margin-top:10px"><button data-op="dup">복제</button><button data-op="del">지우기</button></div>`;
  }
}
function sel_(f, opts, v) { return `<select data-f="${f}">${Object.entries(opts).map(([k, n]) => `<option value="${k}" ${(v || '') === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`; }
let sliding = false;
async function setField(f, v) {
  const d = dataOf(sel); if (!d) return; d[f] = v;
  if (sel.t === 'a') await syncActor(d); else { delete d.phys; syncProp(d); replaceAll(stackedOn(d.id)); }   /* 돌리거나 키운 오브제를 먼저 놓고 그 위 것들을 나중에(검증 A6: 뒤집은 탁자가 제 위 상자 위로 올라탔다) */
  if (S.light === 'pin') applyLight(); updSel(); after();
}
$('#panel').addEventListener('input', e => { if (e.target.id !== 'formGap') return; formGap = +e.target.value / 100; e.target.nextElementSibling.textContent = e.target.value + 'cm'; if (lastForm) applyForm(lastForm, true); });
/* ───────── 대형 (고른 배우들을 원·줄·대각선 등으로) ─────────
   지금 무리의 가운데를 중심으로 자리를 만들고, 자리와 배우를 «왼쪽부터»(원은 각도 순) 짝지어 덜 엇갈리게 한다. 간격 기본 1m [가정: 팔 벌려 안 닿는 정도] */
const FORMS = { line: '가로 한 줄', line2: '두 줄 엇갈림', col: '세로 한 줄', diag: '대각선', circle: '원', arc: '반원', v: '쐐기(V)' };
let formGap = 1, lastForm = null;
function groupSel() { return S.actors.filter(a => multi.has(a.id) && !a.lock); }
function formSlots(k, n, g) {
  const out = [], c = i => i - (n - 1) / 2;
  if (k === 'line') for (let i = 0; i < n; i++) out.push([c(i) * g, 0]);
  if (k === 'col') for (let i = 0; i < n; i++) out.push([0, c(i) * g]);
  if (k === 'diag') for (let i = 0; i < n; i++) out.push([c(i) * g * .7071, -c(i) * g * .7071]);
  if (k === 'line2') { const f = Math.ceil(n / 2); for (let i = 0; i < n; i++) { const r = i < f ? 0 : 1, j = r ? i - f : i, m = r ? n - f : f; out.push([(j - (m - 1) / 2) * g + (r && m === f ? g / 2 : 0), r ? -g / 2 : g / 2]); } }
  if (k === 'circle') { const R = Math.max(.8, g * n / (2 * Math.PI)); for (let i = 0; i < n; i++) { const a = Math.PI / 2 + i * 2 * Math.PI / n; out.push([R * Math.cos(a), R * Math.sin(a)]); } }
  if (k === 'arc') { const R = Math.max(1, g * (n - 1) / Math.PI); for (let i = 0; i < n; i++) { const a = Math.PI + (n > 1 ? i / (n - 1) : .5) * Math.PI; out.push([R * Math.cos(a), R * Math.sin(a) + R / 2]); } }
  if (k === 'v') { for (let i = 0; i < n; i++) { const s2 = Math.ceil(i / 2), sd = i % 2 ? -1 : 1; out.push([sd * s2 * g * .7, -s2 * g * .7]); } const mz = out.reduce((a, p) => a + p[1], 0) / n; out.forEach(p => p[1] -= mz); }
  return out;
}
function applyForm(k, quiet) {
  const A = groupSel(); if (A.length < 2) return toast('잠기지 않은 배우를 둘 이상 골라 주세요'); lastForm = k;
  const n = A.length; let cx = A.reduce((s, a) => s + a.x, 0) / n, cz = A.reduce((s, a) => s + a.z, 0) / n;
  /* 공간에 맞춘다: 대형이 공간보다 크면 간격을 줄이고, 40cm 밑이면 안 만든다. 원인(v7 검증 H5: 벽에서 잘라 10명이 한 점에 겹쳤다) */
  const B = A.map(a => bounds('a', a)), X0 = Math.max(...B.map(b => b[0])), X1 = Math.min(...B.map(b => b[1])), Z0 = Math.max(...B.map(b => b[2])), Z1 = Math.min(...B.map(b => b[3]));
  const ext = L => [Math.min(...L.map(p => p[0])), Math.max(...L.map(p => p[0])), Math.min(...L.map(p => p[1])), Math.max(...L.map(p => p[1]))], minD = L => { let m = 1e9; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) m = Math.min(m, Math.hypot(L[i][0] - L[j][0], L[i][1] - L[j][1])); return m; };
  let g = formGap, sl = formSlots(k, n, g);
  for (let t = 0; t < 40; t++) { const [a, b, c, d] = ext(sl); if (b - a <= X1 - X0 + 1e-6 && d - c <= Z1 - Z0 + 1e-6) break; g *= .95; sl = formSlots(k, n, g); }
  { const [a, b, c, d] = ext(sl); if (b - a > X1 - X0 + 1e-6 || d - c > Z1 - Z0 + 1e-6 || minD(sl) < .4) return toast(`${FORMS[k]}로 ${n}명은 이 공간에 안 들어가요 (40cm 넘게 띄울 수 없음) — 다른 대형이나 인원을 줄여 보세요`);
    cx = Math.max(X0 - a, Math.min(X1 - b, cx)); cz = Math.max(Z0 - c, Math.min(Z1 - d, cz));
    /* 고른 배우 중 잠긴 배우는 장애물 — 자리가 40cm 안에 떨어지면 대형을 옆으로 밀어 피한다. 원인(v7a 검증 H5: 잠긴 배우 위에 겹쳤다) */
    const fixed = S.actors.filter(o => multi.has(o.id) && o.lock && !o.hide), ok = (x, z) => sl.every(p => fixed.every(o => Math.hypot(x + p[0] - o.x, z + p[1] - o.z) >= .4));
    if (fixed.length && !ok(cx, cz)) { let best = null; for (let r = .1; r <= 4 && !best; r += .1) for (let t = 0; t < 24; t++) { const x = cx + r * Math.cos(t * Math.PI / 12), z = cz + r * Math.sin(t * Math.PI / 12);
        if (x + a >= X0 - 1e-6 && x + b <= X1 + 1e-6 && z + c >= Z0 - 1e-6 && z + d <= Z1 + 1e-6 && ok(x, z)) { best = [x, z]; break; } }
      if (!best) return toast(`잠긴 배우 자리를 피해서 ${FORMS[k]}를 놓을 곳이 없어요 — 잠금을 풀거나 그 배우를 고르기에서 빼 보세요`); [cx, cz] = best; } }
  const round = k === 'circle', ang = (x, z) => Math.atan2(z, x), key = round ? (p => ang(p[0], p[1])) : (p => p[0] * 1000 + p[1]);
  const As = [...A].sort((a, b) => round ? ang(a.x - cx, a.z - cz) - ang(b.x - cx, b.z - cz) : (a.x - b.x) * 1000 + (a.z - b.z)), Ss = [...sl].sort((a, b) => key(a) - key(b));
  if (!quiet || !sliding) pushHist();
  As.forEach((a, i) => { a.x = r3(cx + Ss[i][0]); a.z = r3(cz + Ss[i][1]);
    a.ry = round ? Math.round(Math.atan2(cx - a.x, cz - a.z) / DEG) : 0; placeActor(actors.get(a.id)); });
  if (S.light === 'pin') applyLight(); updSel(); after();
  if (!quiet || g < formGap - .005) toast(`${FORMS[k]} 대형 — 간격 ${Math.round(g * 100)}cm${g < formGap - .005 ? ` (공간에 맞춰 ${Math.round(formGap * 100)}cm에서 줄임)` : ''}${round ? ' · 가운데를 봐요' : ' · 객석을 봐요'}`);
}
function faceGroup(v) { const A = groupSel(); if (!A.length) return; pushHist(); const n = A.length, cx = A.reduce((s, a) => s + a.x, 0) / n, cz = A.reduce((s, a) => s + a.z, 0) / n;
  for (const a of A) { let r = v === 'in' ? Math.atan2(cx - a.x, cz - a.z) / DEG : v === 'out' ? Math.atan2(a.x - cx, a.z - cz) / DEG : +v; a.ry = Math.round(((r + 540) % 360) - 180); placeActor(actors.get(a.id)); }
  updSel(); after(); }
$('#panel').addEventListener('pointerdown', e => { if (e.target.type === 'range') { pushHist(); sliding = true; } });
$('#panel').addEventListener('input', e => {
  const t = e.target, f = t.dataset.f; if (!f) return; if (lockedSel()) return;
  if (t.type === 'range') { const v = t.dataset.k ? +t.value / +t.dataset.k : +t.value; t.nextElementSibling.textContent = t.dataset.k ? t.value + 'cm' : t.value + '°'; if (!sliding) pushHist(); setField(f, v); }
  else if (t.type === 'checkbox') { pushHist(); setField(f, t.checked); }
  else if (t.tagName === 'SELECT') { pushHist(); const hc = f === 'head' || f === 'wear'; setField(f, t.value).then(renderPanel); }
  else { setField(f, t.value); if (sel?.t === 'a') renderActorList(); }
});
$('#panel').addEventListener('change', e => { sliding = false; if (e.target.type === 'text' || e.target.classList.contains('name')) pushHist(); });
const lockedSel = () => { const d = dataOf(sel); if (d?.lock) { toast('잠긴 레이어예요 — 오른쪽 레이어에서 🔒를 풀면 바뀌어요'); renderPanel(); return true; } return false; };   /* 재검증 새2: 오른쪽 칸 지우기·기울기는 잠금을 무시했다 */
$('#panel').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
  if (ds.form) return applyForm(ds.form); if (ds.gry !== undefined) return faceGroup(ds.gry); if (ds.op === 'unmulti') return select(null);
  if (ds.op !== 'dup' && !b.closest('.ly') && lockedSel()) return;
  if (ds.pose) { pushHist(); await setField('pose', ds.pose); if (poseOf(dataOf(sel)).chair) await snapSeat(dataOf(sel)); renderPanel(); }
  else if (ds.sex) { pushHist(); const d = dataOf(sel); d.h = Math.round(ageH(d.age, ds.sex) * (d.h || ageH(d.age, d.sex)) / ageH(d.age, d.sex) * 100) / 100; await setField('sex', ds.sex); renderPanel(); }   /* 맞춘 키 비율은 그대로(검증 A13) */
  else if (ds.age2) { pushHist(); const d = dataOf(sel); d.h = ageH(ds.age2, d.sex); await setField('age', ds.age2); renderPanel(); }
  else if (ds.ry !== undefined) { pushHist(); await setField('ry', +ds.ry); renderPanel(); }
  else if (ds.shirt !== undefined) { pushHist(); await setField('shirt', ds.shirt); renderPanel(); }
  else if (ds.pants !== undefined) { pushHist(); await setField('pants', ds.pants); renderPanel(); }
  else if (ds.col) { pushHist(); await setField('col', ds.col); renderPanel(); }
  else if (ds.cos) { pushHist(); await setField('cos', ds.cos); renderPanel(); }
  else if (ds.wc) { pushHist(); const d = dataOf(sel); d.hc = ds.wc; await setField('wc', ds.wc); renderPanel(); }
  else if (ds.shape) { pushHist(); await setField('shape', ds.shape); renderPanel(); }
  else if (ds.op === 'del') removeSel(); else if (ds.op === 'dup') dupSel(); else if (ds.op === 'phys') runPhysics();
  else if (ds.tilt) { if (dataOf(sel)?.type === 'tape') return; pushHist(); const d = dataOf(sel), [rx, rz] = ds.tilt.split(',').map(Number); d.rx = rx; await setField('rz', rz); renderPanel(); }
});

/* ───────── 왼쪽 칸 ───────── */
/* ───────── 레이어 (포토샵처럼: 무대 위 모든 것 · 보이기 👁 · 잠그기 🔒) ─────────
   쌓인 오브제는 받침 밑에 들여쓰기. 숨긴 것은 화면·컷·받침 계산에서 빠지고, 잠근 것은 끌리지 않는다 */
function renderActorList() {
  const P = S.props, kids = id => P.filter(p => p.on === id), rows = [];
  const row = (t, d, dep) => rows.push(`<div class="ly ${sel?.id === d.id || multi.has(d.id) ? 'on' : ''} ${d.hide ? 'hid' : ''}" data-ly="${t}:${d.id}" style="padding-left:${6 + dep * 14}px">
      <button class="ic" data-eye title="${d.hide ? '보이기' : '숨기기'}">${d.hide ? '◌' : '👁'}</button><span class="k">${t === 'a' ? (AGES[d.age]?.n || '배우') : dep ? '└' : '▣'}</span>
      <span class="nm">${esc(t === 'a' ? d.name : d.label || PROPS[d.type].n)}</span><button class="ic ${d.lock ? 'lk' : ''}" data-lock title="${d.lock ? '잠금 풀기' : '잠그기 (못 움직이게)'}">${d.lock ? '🔒' : '🔓'}</button></div>`);
  S.actors.forEach(d => row('a', d, 0));
  const walk = (d, dep) => { row('p', d, dep); kids(d.id).forEach(k => walk(k, dep + 1)); };
  P.filter(p => !p.on || !P.some(q => q.id === p.on)).forEach(d => walk(d, 0));
  $('#layN').textContent = S.actors.length + P.length;
  $('#layList').innerHTML = rows.join('') || '<div class="hint" style="padding:8px">무대가 비었어요</div>';
}
$('#layList').addEventListener('click', e => {
  const r = e.target.closest('[data-ly]'); if (!r) return; const [t, id] = r.dataset.ly.split(':'), d = (t === 'a' ? S.actors : S.props).find(x => x.id === id); if (!d) return;
  if (e.target.closest('[data-eye]')) { pushHist(); d.hide = !d.hide || undefined; applyVis(); replaceAll(); after(); return; }
  if (e.target.closest('[data-lock]')) { pushHist(); d.lock = !d.lock || undefined; after(); return; }
  if (e.shiftKey && t === 'a') return toggleMulti(id);
  select({ t, id });
});
function applyVis() { for (const a of actors.values()) a.g.visible = !a.d.hide; for (const o of props.values()) o.g.visible = !o.d.hide; }
$('#allActors').onclick = () => { if (S.actors.length < 2) return toast('배우가 둘 이상이어야 해요'); multi.clear(); S.actors.forEach(a => multi.add(a.id)); sel = { t: 'a', id: S.actors[0].id }; updSel(); renderPanel(); renderActorList(); };
$('#clearAll').onclick = async () => {
  if (!S.actors.length && !S.props.length && !S.ink.length) return toast('이미 비어 있어요');
  await mutate(() => { S.actors = []; S.props = []; S.ink = []; }, true); select(null); toast('무대를 비웠어요 — ⌘Z(되돌리기)로 살릴 수 있어요');
};
$('#addBtns').innerHTML = Object.entries(AGES).map(([k, a]) => `<button data-add="m" data-age="${k}">${a.n} 남</button><button data-add="f" data-age="${k}">${a.n} 여</button>`).join('');
$$('[data-add]').forEach(b => b.onclick = () => addActor(b.dataset.add, null, b.dataset.age));
/* 오브제가 44종이 되어 한 덩어리로는 못 찾는다 → 대본에 나오는 장소 기준 4묶음 */
const PCATS = [['소도구', 'cup vase floorlamp desklamp books bottle phone'], ['가구', 'chair stool cushion bench sofa bed pyeong table desk roundtable lowtable wardrobe shelf'], ['집 · 생활', 'door window fridge counter tv piano mirror coatrack rug plant suitcase trash box jar'], ['거리 · 바깥', 'tree streetlamp busstop fence lantern pillar'], ['무대 · 학교', 'riser stairs screen curtain scr mic lamp podium blackboard ladder tag tape']];
{ const seen = new Set(); $('#propBtns').innerHTML = PCATS.map(([c, ks]) => `<div class="pcat">${c}</div>` + ks.split(' ').filter(k => PROPS[k]).map(k => (seen.add(k), `<button data-prop="${k}">${PROPS[k].n}</button>`)).join('')).join('') + Object.keys(PROPS).filter(k => !seen.has(k)).map(k => `<button data-prop="${k}">${PROPS[k].n}</button>`).join(''); }
$('#propBtns').onclick = e => { const b = e.target.closest('[data-prop]'); if (b) addProp(b.dataset.prop); };
$('#lightBtns').innerHTML = Object.entries(LIGHTS).map(([k, n]) => `<button data-light="${k}">${n}</button>`).join('');
$('#lightBtns').onclick = e => { const b = e.target.closest('[data-light]'); if (!b) return; pushHist(); S.light = b.dataset.light; applyLight(); renderStageUI(); after(); };
function renderStageUI() {
  const st = S.stage, room = st.kind === 'room';
  $$('[data-kind]').forEach(b => b.classList.toggle('on', b.dataset.kind === (st.kind || 'stage')));
  $$('.only-room').forEach(e => e.hidden = !room); $$('.only-stage').forEach(e => e.hidden = room); $$('.only-tape').forEach(e => e.hidden = !(room && st.tape));
  for (const el of $$('[data-st]')) { const v = st[el.dataset.st] ?? (el.dataset.st === 'wall' ? 'plain' : undefined); if (el.type === 'checkbox') el.checked = !!v; else if (document.activeElement !== el) el.value = v ?? ''; }
  $('#stArea').textContent = `${st.w} × ${st.d} m · ${Math.round(st.w * st.d * 10) / 10}㎡${room ? ` · 천장 ${st.ch}m` : ''}`;
  $('#names').checked = S.names;
  $$('[data-light]').forEach(b => b.classList.toggle('on', b.dataset.light === S.light));
  $('#lens').value = S.cam.mm; $('#lensV').textContent = S.cam.mm + 'mm';
}
function stageChanged() { S.props.forEach(syncProp); for (const [t, L] of [['a', S.actors], ['p', S.props]]) for (const d of L) { const [x0, x1, z0, z1] = bounds(t, d); d.x = r3(Math.max(x0, Math.min(x1, d.x))); d.z = r3(Math.max(z0, Math.min(z1, d.z))); } S.props.forEach(syncProp); buildStage(); applyLight(); replaceAll(); renderStageUI(); after(); }
$$('[data-kind]').forEach(b => b.onclick = () => { pushHist(); S.stage.kind = b.dataset.kind; stageChanged(); camPreset('front'); });
for (const el of $$('[data-st]')) {
  const f = el.dataset.st, num = el.type === 'number';
  el.addEventListener('change', () => {
    let v = el.type === 'checkbox' ? el.checked : num ? +el.value : el.value;
    if (num) { const lo = +el.min, hi = +el.max; if (!isFinite(v) || v <= 0) { renderStageUI(); return toast('숫자로 넣어 주세요 (m 단위, 예: 8.4)'); } v = Math.round(Math.min(hi, Math.max(lo, v)) * 100) / 100; }
    pushHist(); S.stage[f] = v; stageChanged();
  });
}
$('#names').onchange = e => { pushHist(); S.names = e.target.checked; after(); };

/* ───────── 카메라 ───────── */
const CAMS = { front: '객석 정면', low: '앞줄', high: '높은 객석', top: '위에서', right: '상수 쪽', left: '하수 쪽' };
$('#camBtns').innerHTML = Object.entries(CAMS).map(([k, n]) => `<button data-cam="${k}">${n}</button>`).join('');
$('#camBtns').onclick = e => { const b = e.target.closest('[data-cam]'); if (b) camPreset(b.dataset.cam); };
function camPreset(n) {
  const { w, d } = S.stage, c = -d / 2;
  const P = { front: [[0, 2.4, d * .6 + 6], [0, 1.1, c]], low: [[0, 1.15, 3], [0, 1.2, c]], high: [[0, 7.5, d + 9], [0, .5, c]],
    top: [[0, Math.max(w * 1.05, d * 1.6) + 3, c + .02], [0, 0, c]], right: [[w / 2 + 6, 2.2, c + 1.5], [0, 1.1, c]], left: [[-w / 2 - 6, 2.2, c + 1.5], [0, 1.1, c]] }[n];
  S.cam.p = P[0]; S.cam.t = P[1]; if (n === 'top') S.cam.mm = 28; applyCam(); renderStageUI(); saveSoon(); markDirty();
}
$('#lens').addEventListener('input', e => { S.cam.mm = +e.target.value; applyCam(); renderStageUI(); saveSoon(); markDirty(); });

/* ───────── 그리기 도구 ───────── */
const INKC = ['#ff3b30', '#ffd23a', '#ffffff', '#3aa0ff'];
$('#inkCols').innerHTML = INKC.map(c => `<button class="dot${c === inkCol ? ' on' : ''}" data-ic="${c}" style="background:${c}" title="선 색"></button>`).join('');
$('#inkCols').onclick = e => { const b = e.target.closest('[data-ic]'); if (!b) return; inkCol = b.dataset.ic; $$('[data-ic]').forEach(x => x.classList.toggle('on', x === b)); };
$$('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
function setTool(t) { tool = t; $$('[data-tool]').forEach(x => x.classList.toggle('on', x.dataset.tool === t)); inkCv.classList.toggle('live', t !== 'none'); }
$('#inkUndo').onclick = () => { if (!S.ink.length) return; pushHist(); S.ink.pop(); drawInk(); after(); };
$('#inkClear').onclick = () => { if (!S.ink.length) return; pushHist(); S.ink = []; drawInk(); after(); };

/* ───────── 찍기 ───────── */
async function snap() {
  const ringOn = [...actors.values()].map(a => a.ring.visible), boxOn = selBox.visible;
  actors.forEach(a => a.ring.visible = false); selBox.visible = false;
  const W = 1280, H = 720, pr = renderer.getPixelRatio(), sz = renderer.getSize(new THREE.Vector2());
  renderer.setPixelRatio(1); renderer.setSize(W, H, false); renderer.render(scene, cam);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(cv, 0, 0, W, H);
  drawLabels(x, W, H); inkPaint(x, W, H, S.ink);
  renderer.setPixelRatio(pr); renderer.setSize(sz.x, sz.y); [...actors.values()].forEach((a, i) => a.ring.visible = ringOn[i]); selBox.visible = boxOn;
  return c.toDataURL('image/jpeg', .86);
}
function flash() { const f = $('#flash'); f.style.transition = 'none'; f.style.opacity = .7; requestAnimationFrame(() => { f.style.transition = 'opacity .35s'; f.style.opacity = 0; }); }
async function capture() {
  if (playing) return; if (loadingN) return toast('배우를 불러오는 중이에요. 잠시 뒤에 찍어 주세요');
  const img = await snap(); flash();
  const cur = PJ.cuts[PJ.cur];
  if (cur && !cur.st) { cur.st = clone(S); thumbs.set(cur.id, img); }        // 대본에서 만든 빈 컷이면 그 자리에 찍는다
  else { const c = { id: uid(), scene: cur?.scene || '', sceneNo: cur?.sceneNo, desc: '', line: '', script: cur?.script || '', cast: cur?.cast || [], st: clone(S) };
    const at = PJ.cur >= 0 ? PJ.cur + 1 : PJ.cuts.length; PJ.cuts.splice(at, 0, c); PJ.cur = at; thumbs.set(c.id, img); }
  save(); renderCuts(); renderScript();
  const card = $(`.cut[data-id="${PJ.cuts[PJ.cur].id}"]`); card?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); card?.querySelector('textarea')?.focus({ preventScroll: true });
}
async function retake() { if (playing) return; const c = PJ.cuts[PJ.cur]; if (!c) return; c.st = clone(S); thumbs.set(c.id, await snap()); flash(); save(); renderCuts(); toast(`컷 ${PJ.cur + 1}${eul(PJ.cur + 1)} 다시 찍었어요`); }
$('#bSnap').onclick = capture; $('#bRetake').onclick = retake;
/* ───────── 컷 사이 이동 보기 ─────────
   앞에 찍은 컷의 배우 자리에서 지금 무대의 자리로 걸어가는 모습을 보여 준다(같은 배우 = 같은 id, 없으면 같은 이름).
   자세는 지금 무대 것 그대로, 데이터는 끝나면 원래 값으로 정확히 되돌린다(기록·저장 안 건드림). 속도 1.2m/s [가정: 무대 위 보통 걸음], 1~4초
   원인(사용성 시험: 대형이 정지 컷으로만 남아 전환을 볼 수 없었다) */
async function playMove() {
  if (playing) return; if (loadingN) return toast('배우를 불러오는 중이에요');
  const prev = PJ.cur > 0 ? PJ.cuts.slice(0, PJ.cur).reverse().find(c => c.st) : null;
  if (!prev) return toast('앞에 찍은 컷이 없어요 — 둘째 컷 이후를 골라서 누르세요');
  const P = prev.st.actors || [], T = S.actors.filter(d => !d.hide).map(d => { const m = P.find(o => o.id === d.id) || P.find(o => o.name === d.name); return m && { d, x0: m.x, z0: m.z, r0: m.ry || 0, x1: d.x, z1: d.z, r1: d.ry || 0, rRaw: d.ry }; }).filter(Boolean);
  const far = Math.max(0, ...T.map(t => Math.hypot(t.x1 - t.x0, t.z1 - t.z0))); if (!T.length || far < .05 && T.every(t => Math.abs(t.r1 - t.r0) < 2)) return toast('앞 컷과 자리가 같아요');
  playing = true; const dur = Math.min(4, Math.max(1, far / 1.2)) * 1000, ease = u => u < .5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2, dr = t => ((t.r1 - t.r0 + 540) % 360) - 180;
  const set = u => { for (const t of T) { t.d.x = t.x0 + (t.x1 - t.x0) * u; t.d.z = t.z0 + (t.z1 - t.z0) * u; t.d.ry = t.r0 + dr(t) * u; placeActor(actors.get(t.d.id)); } if (S.light === 'pin') applyLight(); };
  $('#bPlay').disabled = true; document.body.classList.add('playing'); set(0); await new Promise(r => setTimeout(r, 350));
  await new Promise(res => { const t0 = performance.now(); const step = () => { const u = Math.min(1, (performance.now() - t0) / dur); set(ease(u)); if (u < 1) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
  for (const t of T) { t.d.x = t.x1; t.d.z = t.z1; if (t.rRaw === undefined) delete t.d.ry; else t.d.ry = t.rRaw; placeActor(actors.get(t.d.id)); } if (S.light === 'pin') applyLight(); updSel();
  playing = false; $('#bPlay').disabled = false; document.body.classList.remove('playing'); markDirty();   /* 재생 중엔 저장을 미루고 화면 조작을 막는다. 원인(v7 검증 H6: 재생 중 시점 버튼이 중간 자리를 저장했다) */
}
$('#bPlay').onclick = playMove;

/* ───────── 컷 줄 ───────── */
function isDirty() { const c = PJ.cuts[PJ.cur]; return !!(c?.st && JSON.stringify(c.st) !== JSON.stringify(S)); }
/* 구도(카메라)만 바뀐 것과 무대를 고친 것을 나눠 보인다. 원인(사용성 시험: 받은 사람이 시점만 바꿔 봐도 «고친 내용 있음»이 떴다) */
function dirtyText() { const c = PJ.cuts[PJ.cur]; if (!isDirty()) return ''; return JSON.stringify({ ...c.st, cam: 0 }) === JSON.stringify({ ...S, cam: 0 }) ? '구도만 바뀜' : '고친 내용 있음'; }
function markDirty() { clearTimeout(markDirty.t); markDirty.t = setTimeout(() => { const c = PJ.cuts[PJ.cur]; const el = c && $(`.cut[data-id="${c.id}"] .th`); if (!el) return; let b = el.querySelector('.dirty'); const t = dirtyText(), d = !!t; if (d && !b) { b = document.createElement('span'); b.className = 'dirty'; el.append(b); } if (b) b.textContent = t; if (!d && b) b.remove(); $('#bRetake').hidden = !d; }, 150); }
function renderCuts() {
  const html = PJ.cuts.map((c, i) => { const img = thumbs.get(c.id);
    return `<div class="cut${i === PJ.cur ? ' cur' : ''}" data-id="${c.id}" data-i="${i}">
      <div class="th${img ? '' : ' empty'}" data-load="${i}" style="${img ? `background-image:url(${img})` : ''}"><span class="no">${i + 1}</span>${img ? '' : (c.st ? '그리는 중…' : '아직 안 찍음<br>무대를 잡고 📷 컷 찍기')}${i === PJ.cur && isDirty() ? `<span class="dirty">${dirtyText()}</span>` : ''}</div>
      <input data-cf="scene" placeholder="씬 (예: S#3 거실)" value="${esc(c.scene)}">
      <textarea data-cf="desc" placeholder="장면 내용 · 동작">${esc(c.desc)}</textarea>
      <textarea data-cf="line" placeholder="대사 · 소리">${esc(c.line)}</textarea>
      <textarea data-cf="cue" class="cue" placeholder="큐 · 메모 (조명·음향·소품·전환)">${esc(c.cue || '')}</textarea>
      <div class="ops"><button data-mv="-1" title="앞으로">◀</button><button data-mv="1" title="뒤로">▶</button><button data-addafter="${i}" title="같은 씬에 컷 하나 더">+컷</button><button data-del="${i}" title="컷 지우기">지우기</button></div></div>`; }).join('');
  $('#cuts').innerHTML = html + `<div class="addcut">${PJ.cuts.length ? '무대를 잡고<br>📷 컷 찍기' : '대본을 올리거나<br>📷 컷 찍기로 시작'}</div>`;
  $('#bRetake').hidden = !isDirty();
  $('#bSnap').textContent = PJ.cuts[PJ.cur] && !PJ.cuts[PJ.cur].st ? `📷 컷 ${PJ.cur + 1}에 찍기` : '📷 컷 찍기';
}
$('#cuts').addEventListener('input', e => { const t = e.target, card = t.closest('.cut'); if (!card || !t.dataset.cf) return; PJ.cuts[+card.dataset.i][t.dataset.cf] = t.value; saveSoon(); });
$('#cuts').addEventListener('click', async e => {
  const b = e.target.closest('[data-load],[data-mv],[data-del],[data-addafter]'); if (!b) return; const card = b.closest('.cut'), i = +card.dataset.i;
  if (b.dataset.load !== undefined) await loadCut(i);
  else if (b.dataset.mv) { const j = i + +b.dataset.mv; if (j < 0 || j >= PJ.cuts.length) return; [PJ.cuts[i], PJ.cuts[j]] = [PJ.cuts[j], PJ.cuts[i]]; if (PJ.cur === i) PJ.cur = j; else if (PJ.cur === j) PJ.cur = i; save(); renderCuts(); }
  else if (b.dataset.del !== undefined) { if (!confirm(`컷 ${i + 1}${eul(i + 1)} 지울까요?`)) return; thumbs.delete(PJ.cuts[i].id); PJ.cuts.splice(i, 1); if (i < PJ.cur) PJ.cur--; else if (i === PJ.cur) PJ.cur = -1; if (PJ.cur >= PJ.cuts.length) PJ.cur = PJ.cuts.length - 1;   /* 원인(검증 B5): 앞 컷을 지워도 cur 가 그대로라 남의 컷을 덮어썼다 */ save(); renderCuts(); renderScript(); }
  else if (b.dataset.addafter !== undefined) { const c = PJ.cuts[i]; PJ.cuts.splice(i + 1, 0, { id: uid(), scene: c.scene, sceneNo: c.sceneNo, desc: '', line: '', script: c.script, cast: c.cast, st: null }); PJ.cur = i + 1; save(); renderCuts(); renderScript(); }
});
async function loadCut(i) {
  const c = PJ.cuts[i]; if (c.st) pushHist(true); PJ.cur = i;   /* 기록을 먼저 — 원인(재검증 B6): cur 를 바꾼 뒤 기록해서 되돌리면 무대는 A·선택은 B였다 */
  if (c.st) { S = clone(c.st); if (sel && !dataOf(sel)) sel = null; await syncScene(); applyCam(); renderAll(); }
  else { renderCuts(); renderScript(); toast('빈 컷이에요 — 지금 무대(앞 컷 배우 그대로)를 고쳐 📷 찍으면 이 컷에 들어가요. 새로 하려면 «전체 클리어»'); }
  save();
}

/* ───────── 대본 칸 ───────── */
function renderScript() {
  const c = PJ.cuts[PJ.cur], box = $('#scriptBox');
  if (!c?.script) { box.hidden = true; return; }
  box.hidden = false; $('#scriptTitle').textContent = c.scene || '';
  const on = new Set(S.actors.map(a => a.name));
  $('#scriptCast').innerHTML = (c.cast || []).length ? (c.cast.map(n => `<button data-cast="${esc(n)}" ${on.has(n) ? 'disabled' : ''} title="${on.has(n) ? '이미 무대에 있어요' : '무대에 세우기'}">+ ${esc(n)}</button>`).join('') + (c.cast.some(n => !on.has(n)) ? '<button data-cast="*">모두 세우기</button>' : '')) : '';
  $('#scriptText').textContent = c.script;
}
// 등장인물을 무대에 «세우기만» 한다 — 자리·자세는 창작자가 정한다
$('#scriptCast').onclick = async e => {
  const b = e.target.closest('[data-cast]'); if (!b) return; const c = PJ.cuts[PJ.cur], on = new Set(S.actors.map(a => a.name));
  const names = b.dataset.cast === '*' ? c.cast.filter(n => !on.has(n)) : [b.dataset.cast];
  for (const n of names) await addActor((/(?:녀|엄마|어머니|할머니|누나|언니|아내|부인|딸|씨댁|이모|고모|여자|소녀|아가씨|할멈|마누라|선녀|각시)$/.test(n) || /^[가-힣]{2,3}$/.test(n) && /(?:희|숙|자|순|옥|미|녀|애|련|란|향|임|님이)$/.test(n) || /^[가-힣](?:영|연)$/.test(n)) ? 'f' : 'm', n,
    /(?:할머니|할아버지|할멈|영감|노인|노파|어르신)/.test(n) ? 'elder' : /(?:아이|꼬마|아기|소년|소녀|어린)/.test(n) ? 'child' : /(?:학생|청소년|중딩|고딩)/.test(n) ? 'teen' : 'adult');
  renderScript(); toast('자리와 자세는 직접 잡아 주세요 — 성별·나이는 이름으로 짐작했어요, 오른쪽에서 바꿀 수 있어요');
};

/* ───────── 대본 올리기 ───────── */
let imported = null;
$('#bScript').onclick = () => { $('#importer').hidden = false; };
$('#impCancel').onclick = () => { $('#importer').hidden = true; };
const drop = $('#drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) importFile(f); });
$('#scriptIn').onchange = e => { const f = e.target.files[0]; if (f) importFile(f); e.target.value = ''; };
async function importFile(f) {
  const msg = $('#impMsg'); msg.className = ''; msg.textContent = `«${f.name}» 읽는 중…`; $('#impList').innerHTML = ''; $('#impOk').disabled = true;
  try {
    const lines = await readScript(f); if (!lines.some(Boolean)) throw new Error('글자를 하나도 못 찾았어요. 스캔한 그림 PDF 는 글자가 없어서 못 읽어요');
    const { scenes, found } = splitScenes(lines);
    imported = { name: f.name, scenes: found ? scenes : chunk(lines), found }; msg.dataset.ok = found ? '1' : '';
    msg.innerHTML = found ? `씬 <b>${imported.scenes.filter(s => !s.pre).length}개</b>를 찾았어요. 잘못 나뉜 곳은 «앞 씬과 합치기»로 고치세요.` : `씬 머리(S#1 · 1장 · #1 같은 표시)를 못 찾아서 <b>빈 줄 기준으로 ${imported.scenes.length}덩어리</b>로 나눴어요. 합치기로 정리하세요.`;
    renderImport();
  } catch (err) { msg.className = 'err'; msg.dataset.ok = ''; msg.textContent = '못 읽었어요: ' + (err.message || err); imported = null; $('#impList').innerHTML = ''; $('#impOk').disabled = true; $('#impOk').textContent = '컷 만들기'; console.warn(err); }
}
function chunk(lines) { // 씬 표시가 없을 때: 빈 줄 2개 이상 또는 30줄마다
  const out = []; let cur = [], blank = 0;
  const push = () => { const t = cur.join('\n').trim(); if (t) out.push({ title: t.split('\n')[0].slice(0, 30), lines: cur, text: t, cast: [] }); cur = []; };
  for (const s of lines) { if (!s) { blank++; if (blank >= 2 && cur.length) push(); continue; } blank = 0; cur.push(s); if (cur.length >= 30) push(); }
  push(); return out;
}
function renderImport() {
  const L = imported.scenes;
  $('#impList').innerHTML = L.map((s, i) => `<div class="sc"><div class="n">${s.pre ? '–' : i + 1 - (L[0].pre ? 1 : 0)}</div><div><div class="t">${esc(s.title)}</div><div class="s">${esc(s.text.slice(0, 160))}</div>${s.cast?.length ? `<div class="c">인물: ${esc(s.cast.join(', '))}</div>` : ''}</div>
    <div>${i ? `<button data-merge="${i}">앞 씬과 합치기</button>` : ''}${s.pre ? `<button data-drop="${i}">빼기</button>` : ''}</div></div>`).join('');
  const np = L.filter(s => !s.pre).length, hasPre = L.length > np; $('#impOk').disabled = !L.length; $('#impOk').textContent = `컷 ${L.length}개 만들기${hasPre ? ' (머리말 포함)' : ''}`;
  if (imported.found && $('#impMsg').dataset.ok) $('#impMsg').innerHTML = `씬 <b>${np}개</b>를 찾았어요${hasPre ? '(씬 앞 머리말은 따로 한 칸)' : ''}. 잘못 나뉜 곳은 «앞 씬과 합치기»로 고치세요.`;
}
$('#impList').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const L = imported.scenes;
  if (b.dataset.merge) { const i = +b.dataset.merge, a = L[i - 1], c = L[i]; a.text = [a.text, c.title, c.text].filter(Boolean).join('\n'); if (a.pre && !c.pre) { a.pre = false; a.title = c.title; } a.cast = [...new Set([...(a.cast || []), ...(c.cast || [])])]; L.splice(i, 1); }
  if (b.dataset.drop) L.splice(+b.dataset.drop, 1);
  renderImport();
};
$('#impOk').onclick = () => {
  const L = imported.scenes, rep = $('#impReplace').checked;
  // 원인(검증 B1): 두 번째 대본도 sceneNo 를 1부터 매겨 그림 대본에서 씬이 섞였다 → 지금 있는 번호 뒤로 잇는다
  const n0 = rep ? 0 : Math.max(0, ...PJ.cuts.map(c => c.sceneNo || 0));
  const cuts = L.map((s, i) => ({ id: uid(), scene: s.title, sceneNo: n0 + i + 1, pre: s.pre || undefined, desc: firstAction(s.text), line: '', script: s.title + '\n' + s.text, cast: s.cast || [], st: null }));
  if (rep) { PJ.cuts = cuts; thumbs.clear(); PJ.cur = 0; } else { PJ.cuts.push(...cuts); PJ.cur = PJ.cuts.length - cuts.length; }
  if (!PJ.title) { PJ.title = imported.name.replace(/\.[^.]+$/, ''); $('#title').value = PJ.title; }
  save(); renderCuts(); renderScript(); $('#importer').hidden = true; toast(`씬 ${cuts.length}개를 컷 칸으로 만들었어요. 컷을 고르고 무대를 잡아 찍으세요`);
};
// 장면 내용 칸에는 첫 지문(괄호 줄 또는 대사가 아닌 줄)만 미리 넣는다 — 연출 판단은 넣지 않는다
function firstAction(t) { const L = t.split('\n').map(s => s.trim()).filter(Boolean); const a = L.find(s => /^[(（[].*[)）\]]$/.test(s)) || L.find(s => !/^[가-힣A-Za-z0-9 ]{1,10}\s*[:：]/.test(s)); return (a || '').replace(/^[(（[]([^()（）[\]]*)[)）\]]$/, '$1').slice(0, 80); }   /* 괄호는 짝일 때만 벗긴다(재검증 새7) */

/* ───────── 보드 ───────── */
$('#bBoard').onclick = () => { renderBoard(); $('#board').hidden = false; };
$('#bClose').onclick = () => { $('#board').hidden = true; };
$('#bCols').onchange = renderBoard; $('#bPrint').onclick = () => print();
$$('[data-bmode]').forEach(b => b.onclick = () => { bmode = b.dataset.bmode; renderBoard(); });
let bmode = 'board';
/* ───────── 그림 대본 (씬 번호 + 씬 위 사진 1~3장 + 대본 본문 → PDF) ─────────
   씬 = 대본에서 만든 컷의 sceneNo 묶음. 사진은 그 씬에서 찍은 컷 중 «빼기» 안 한 앞 3장. 대본 없이 찍은 컷은 «대본 밖 컷»으로 맨 뒤에 */
function docScenes() {
  const out = [], by = new Map();
  PJ.cuts.forEach((c, i) => { const k = c.sceneNo != null ? 'n' + c.sceneNo : c.scene ? 't' + c.scene : 'x';
    let g = by.get(k); if (!g) { g = { key: k, title: c.scene, script: c.script, cast: c.cast || [], cuts: [], loose: k === 'x' }; by.set(k, g); out.push(g); } g.cuts.push([c, i]); if (!g.script && c.script) g.script = c.script; });
  const L = out.filter(g => !g.loose).concat(out.filter(g => g.loose)); return L;
}
function docBody(g) {
  const lines = String(g.script || '').split('\n'); if (lines[0]?.trim() === (g.title || '').trim()) lines.shift();
  return lines.map(l => { const t = l.trim(); if (!t) return '<p class="gap"></p>';
    const m = t.match(/^([가-힣A-Za-z0-9·\s]{1,12}?)\s*[:：]\s*(.*)$/); if (m && !/^https?$/i.test(m[1])) return `<p class="dl"><b>${esc(m[1])}</b><span>${esc(m[2])}</span></p>`;
    const n = t.match(/^([가-힣]{2,6}\d?)\s+(\([^)]*\)\s*.*|\S.*)$/); if (n && (g.cast || []).includes(n[1])) return `<p class="dl"><b>${esc(n[1])}</b><span>${esc(n[2])}</span></p>`;   /* 콜론 없는 대사(«박첨지 (손을 들며) 나도요!») — 등장인물 이름일 때만(재검증 새9) */
    if (/^[(（[].*[)）\]]$/.test(t)) return `<p class="sd">${esc(t)}</p>`; return `<p>${esc(t)}</p>`; }).join('');
}
function renderDoc() {
  const G = docScenes(); let n = 0;
  $('#sheet').innerHTML = `<div class="doc"><div class="dcover"><h1>${esc(PJ.title || '제목 없는 대본')}</h1><div class="m">${esc(PJ.author || '')}${PJ.author ? ' · ' : ''}씬 ${G.filter(g => !g.loose && !g.cuts.every(([c]) => c.pre)).length}개 · ${new Date().toLocaleDateString('ko-KR')}</div></div>
    ${G.map(g => { const shot = g.cuts.filter(([c]) => thumbs.get(c.id)), use = shot.filter(([c]) => !c.noDoc).slice(0, 3), pre = g.cuts.every(([c]) => c.pre), no = g.loose || pre ? '' : ++n;
      const tt = String(g.title || '').replace(/^\s*(S\s*#\s*\d+|#\s*\d+|씬\s*\d+|scene\s*\d+)\s*[.:)·-]?\s*/i, '');   /* 제목에 이미 있는 씬 번호는 떼고 S# 뱃지만 쓴다(검증: «S#1 S#1.») */
      return `<section class="dsc">
        <h2><span class="no">${g.loose ? '＋' : pre ? '머리말' : 'S#' + no}</span><span class="tt">${esc(g.loose ? '대본 밖 컷' : (pre ? g.title : tt) || '')}</span></h2>
        ${use.length ? `<div class="dimg n${use.length}">${use.map(([c, i]) => `<figure data-nodoc="${c.id}" title="눌러서 빼기"><img src="${thumbs.get(c.id)}"><figcaption>컷 ${i + 1}${c.desc ? ' · ' + esc(c.desc) : ''}${c.line ? `<span class="fl">${esc(c.line)}</span>` : ''}${c.cue ? `<span class="fq">큐 ${esc(c.cue)}</span>` : ''}</figcaption></figure>`).join('')}</div>`
          : `<div class="dnone">이 씬은 아직 찍은 컷이 없어요 — 인쇄할 땐 안 나옵니다</div>`}
        ${shot.length > use.length ? `<div class="dmore">${shot.filter(x => !use.includes(x)).map(([c, i]) => `<button data-yesdoc="${c.id}" class="${c.noDoc ? 'off' : ''}"><img src="${thumbs.get(c.id)}">컷 ${i + 1} ${c.noDoc ? '넣기' : '(3장 넘음)'}</button>`).join('')}</div>` : ''}
        ${g.loose ? '' : `<div class="dtx">${docBody(g)}</div>`}
      </section>`; }).join('')}</div>`;
}
$('#sheet').addEventListener('click', e => {
  const f = e.target.closest('[data-nodoc],[data-yesdoc]'); if (!f) return; const id = f.dataset.nodoc || f.dataset.yesdoc, c = PJ.cuts.find(k => k.id === id); if (!c) return;
  if (f.dataset.nodoc) c.noDoc = true; else { const g = docScenes().find(g => g.cuts.some(([k]) => k === c)), shot = g.cuts.filter(([k]) => thumbs.get(k.id)).map(([k]) => k), on = shot.filter(k => !k.noDoc).slice(0, 3);
    /* 누른 컷을 확실히 넣는다. 원인(검증: «(3장 넘음)»을 눌러도 사진이 안 바뀌었다) */
    const want = on.length >= 3 ? [...on.slice(0, 2), c] : [...on, c]; shot.forEach(k => { if (want.includes(k)) delete k.noDoc; else k.noDoc = true; });
    if (on.length >= 3) { const o = PJ.cuts.indexOf(on[2]) + 1; toast(`씬마다 사진은 3장까지 — 컷 ${o}${eul(o)} 빼고 넣었어요`); } }
  save(); renderDoc();
});
function renderBoard() {
  $$('[data-bmode]').forEach(b => b.classList.toggle('on', b.dataset.bmode === bmode)); $('#board').dataset.mode = bmode; $('#bColsL').hidden = bmode !== 'board'; $('#bPng').hidden = bmode !== 'board';
  $('#bPrint').textContent = bmode === 'doc' ? '그림 대본 PDF 저장' : bmode === 'plan' ? '평면도 PDF 저장' : '인쇄 · PDF';
  if (bmode === 'doc') return renderDoc();
  if (bmode === 'plan') return renderPlan();
  const cols = +$('#bCols').value, date = new Date().toLocaleDateString('ko-KR');
  $('#sheet').innerHTML = `<div class="page"><header><h1>${esc(PJ.title || '제목 없는 콘티')}</h1><span class="m">${esc(PJ.author)}</span><div class="sp"></div><span class="m">컷 ${PJ.cuts.length}개 · ${date}</span></header>
    <div class="bgrid" style="grid-template-columns:repeat(${cols},1fr)">${PJ.cuts.map((c, i) => { const img = thumbs.get(c.id);
      return `<div class="bcard"><div class="im">${img ? `<img src="${img}" alt="">` : '아직 안 찍음'}</div><div class="hd"><b>컷 ${i + 1}</b><span>${esc(c.scene)}</span></div>${c.desc ? `<div class="ds">${esc(c.desc)}</div>` : ''}${c.line ? `<div class="ln">${esc(c.line)}</div>` : ''}${c.cue ? `<div class="cq"><b>큐</b> ${esc(c.cue)}</div>` : ''}</div>`; }).join('')}</div></div>`;
}
/* ───────── 평면도·위치표 (배우에게 나눠 주기 전, 컷마다 «누가 어디에» 글로) ─────────
   컷에 저장된 무대(st)만으로 그린다 — 3D 없이 바로. 위가 무대 뒤, 아래가 객석. 객석에서 보아 왼쪽 = 하수.
   원인(사용성 시험: 위치를 숫자·글로 읽을 수 없고 평면도는 «위에서» 사진을 찍어야만 했다) */
function playArea(st) { if (st.kind === 'room' && st.tape) { const tw = Math.min(st.tw, st.w), td = Math.min(st.td, st.d - .6); return { w: tw, z0: -.6, z1: -.6 - td }; } return { w: st.w, z0: 0, z1: -st.d }; }
function zoneOf(st, x, z) { const A = playArea(st), d = A.z0 - A.z1, f = (A.z0 - z) / d;
  if (Math.abs(x) > A.w / 2 + .05 || f < -.05 || f > 1.05) return Math.abs(x) > A.w / 2 ? (x < 0 ? '하수 밖' : '상수 밖') : f < 0 ? '무대 앞 밖' : '무대 뒤 밖';
  return `${x < -A.w / 6 ? '하수' : x > A.w / 6 ? '상수' : '중앙'} ${f < 1 / 3 ? '앞' : f < 2 / 3 ? '가운데' : '뒤'}`; }
function placeText(st, x, z) { const A = playArea(st), side = Math.abs(x) < .05 ? '가운데' : `${x < 0 ? '하수' : '상수'} ${Math.abs(x).toFixed(1)}m`; return `${side} · 앞에서 ${Math.max(0, A.z0 - z).toFixed(1)}m`; }
function faceText(ry) { const r = ((Math.round(ry || 0) + 540) % 360) - 180, L = [[0, '객석'], [45, '객석·상수'], [90, '상수'], [135, '뒤·상수'], [180, '뒤'], [-180, '뒤'], [-135, '뒤·하수'], [-90, '하수'], [-45, '객석·하수']];
  return L.reduce((b, l) => Math.abs(l[0] - r) < Math.abs(b[0] - r) ? l : b)[1]; }
function planSVG(cs) {
  const st = cs.stage, room = st.kind === 'room', W = st.w, D = st.d, ex = room ? .4 : WING + .2, X0 = -W / 2 - ex, VW = W + ex * 2, top = -.5, VH = D + 1.6, Y = z => z + D, F = .3;
  let g = `<rect x="${-W / 2}" y="0" width="${W}" height="${D}" fill="${room ? '#f4efe6' : '#eeeeee'}" stroke="#222" stroke-width=".04"/>`;
  if (!room) g += `<rect x="${-W / 2 - WING}" y="0" width="${WING}" height="${D}" fill="none" stroke="#aaa" stroke-width=".02" stroke-dasharray=".15 .1"/><rect x="${W / 2}" y="0" width="${WING}" height="${D}" fill="none" stroke="#aaa" stroke-width=".02" stroke-dasharray=".15 .1"/>`;
  const A = playArea(st); if (room && st.tape) g += `<rect x="${-A.w / 2}" y="${Y(A.z1)}" width="${A.w}" height="${A.z0 - A.z1}" fill="none" stroke="#e0a800" stroke-width=".05"/>`;
  for (let i = 1; i < 3; i++) { const x = -A.w / 2 + A.w * i / 3, y = Y(A.z0) - (A.z0 - A.z1) * i / 3; g += `<line x1="${x}" y1="${Y(A.z1)}" x2="${x}" y2="${Y(A.z0)}" stroke="#bbb" stroke-width=".02" stroke-dasharray=".12 .1"/><line x1="${-A.w / 2}" y1="${y}" x2="${A.w / 2}" y2="${y}" stroke="#bbb" stroke-width=".02" stroke-dasharray=".12 .1"/>`; }
  for (let i = -Math.floor(W / 2); i <= Math.floor(W / 2); i++) g += `<line x1="${i}" y1="${D}" x2="${i}" y2="${D + .12}" stroke="#555" stroke-width=".02"/>${i % 2 === 0 ? `<text x="${i}" y="${D + .34}" font-size=".2" text-anchor="middle" fill="#777">${Math.abs(i)}</text>` : ''}`;
  for (const p of cs.props || []) { if (p.hide || !PROPS[p.type]) continue; const q = pdef(p), w = Math.max(.08, q.w), d = Math.max(.08, q.d);
    g += `<g transform="translate(${p.x} ${Y(p.z)}) rotate(${-(p.ry || 0)})"><rect x="${-w / 2}" y="${-d / 2}" width="${w}" height="${d}" fill="${p.type === 'tape' ? 'none' : '#c9b896'}" stroke="#6b5a3a" stroke-width=".025"/></g><text x="${p.x}" y="${Y(p.z) + .07}" font-size=".19" text-anchor="middle" fill="#5a4a2a">${esc(p.label || q.n)}</text>`; }
  for (const s of cs.ink || []) { if (!s.w || s.w.length < 2) continue; const P = s.w.map(([x, z]) => [x, Y(z)]), [ax, ay] = P.at(-1), [bx, by] = P[Math.max(0, P.length - 4)], an = Math.atan2(ay - by, ax - bx), L = .3, c = s.c === '#ffffff' ? '#444' : s.c === '#ffd23a' ? '#d4a000' : s.c;
    g += `<polyline points="${P.map(p => p.join(',')).join(' ')}" fill="none" stroke="${c}" stroke-width=".06" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${ax},${ay} ${ax - L * Math.cos(an - .45)},${ay - L * Math.sin(an - .45)} ${ax - L * Math.cos(an + .45)},${ay - L * Math.sin(an + .45)}" fill="${c}"/>`; }
  (cs.actors || []).filter(a => !a.hide).forEach((a, i) => { const r = (a.ry || 0) * DEG, y = Y(a.z), dx = Math.sin(r) * .42, dy = Math.cos(r) * .42;
    g += `<line x1="${a.x}" y1="${y}" x2="${a.x + dx}" y2="${y + dy}" stroke="#111" stroke-width=".06" stroke-linecap="round"/><circle cx="${a.x}" cy="${y}" r=".24" fill="${a.sex === 'f' ? '#ffd9d2' : '#d6e4ff'}" stroke="#111" stroke-width=".04"/><text x="${a.x}" y="${y + .08}" font-size=".22" font-weight="700" text-anchor="middle">${i + 1}</text><text x="${a.x}" y="${y - .32}" font-size=".22" text-anchor="middle" font-weight="600">${esc(a.name)}</text>`; });
  g += `<text x="0" y="${D + .75}" font-size=".3" text-anchor="middle" fill="#333" font-weight="700">객 석</text><text x="${-W / 2}" y="${D + .75}" font-size=".24" fill="#555">← 하수</text><text x="${W / 2}" y="${D + .75}" font-size=".24" text-anchor="end" fill="#555">상수 →</text><text x="0" y="-.15" font-size=".22" text-anchor="middle" fill="#777">${room ? '안쪽 벽' : '무대 뒤'} · ${W}×${D}m</text>`;
  return `<svg viewBox="${X0} ${top} ${VW} ${VH}" xmlns="http://www.w3.org/2000/svg" font-family="Apple SD Gothic Neo,Noto Sans KR,sans-serif">${g}</svg>`;
}
function posTable(cs) { const st = cs.stage, A = (cs.actors || []).filter(a => !a.hide); if (!A.length) return '<p class="pnone">배우 없음</p>';
  return `<table class="ptab"><tr><th>#</th><th>배우</th><th>구역</th><th>자리</th><th>자세</th><th>보는 쪽</th></tr>${A.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.name)}</td><td>${zoneOf(st, a.x, a.z)}</td><td>${placeText(st, a.x, a.z)}</td><td>${esc((POSES[a.pose] || POSES.stand).n)}</td><td>${faceText(a.ry)}</td></tr>`).join('')}</table>`; }
function renderPlan() {
  const L = PJ.cuts.map((c, i) => [c, i]).filter(([c]) => c.st);
  $('#sheet').innerHTML = `<div class="page plan"><header><h1>${esc(PJ.title || '제목 없는 콘티')} — 평면도·위치표</h1><span class="m">${esc(PJ.author)}</span><div class="sp"></div><span class="m">컷 ${L.length}개 · ${new Date().toLocaleDateString('ko-KR')}</span></header>
    ${L.length ? L.map(([c, i]) => { const img = thumbs.get(c.id); return `<section class="pcut"><div class="hd"><b>컷 ${i + 1}</b><span>${esc(c.scene)}</span></div>
      <div class="pgrid"><div class="psvg">${planSVG(c.st)}</div><div class="pside">${img ? `<img src="${img}" alt="">` : ''}${posTable(c.st)}
      ${c.desc ? `<div class="ds">${esc(c.desc)}</div>` : ''}${c.line ? `<div class="ln">${esc(c.line)}</div>` : ''}${c.cue ? `<div class="cq"><b>큐</b> ${esc(c.cue)}</div>` : ''}</div></div></section>`; }).join('') : '<p class="pnone">찍은 컷이 없어요 — 📷 컷을 찍으면 컷마다 평면도와 위치표가 나와요</p>'}</div>`;
}
function wrap(x, text, maxW) {
  const out = []; for (const para of String(text || '').split('\n')) { let line = '';
    for (const w of para.split(' ')) { const t = line ? line + ' ' + w : w;
      if (x.measureText(t).width <= maxW) { line = t; continue; } if (line) out.push(line);
      if (x.measureText(w).width <= maxW) { line = w; continue; } line = ''; for (const ch of w) { if (x.measureText(line + ch).width > maxW) { out.push(line); line = ch; } else line += ch; } }
    out.push(line); } return out;
}
$('#bPng').onclick = async () => {
  const cols = +$('#bCols').value, W = 2400, pad = 60, gap = 36, cw = (W - pad * 2 - gap * (cols - 1)) / cols, ih = cw * 9 / 16, F = '"Apple SD Gothic Neo","Noto Sans KR",sans-serif';
  const c = document.createElement('canvas'), x = c.getContext('2d'); x.font = `26px ${F}`;
  const imgs = await Promise.all(PJ.cuts.map(k => new Promise(r => { const s = thumbs.get(k.id); if (!s) return r(null); const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = s; })));
  const blocks = PJ.cuts.map(k => { x.font = `26px ${F}`; const d = k.desc ? wrap(x, k.desc, cw) : [], lt = [k.line, k.cue ? '큐 ' + k.cue : ''].filter(Boolean).join('\n'), l = lt ? wrap(x, lt, cw - 18) : []; return { d, l, h: ih + 52 + (d.length + l.length) * 36 + (l.length ? 8 : 0) }; });
  const rows = []; for (let i = 0; i < blocks.length; i += cols) rows.push(Math.max(...blocks.slice(i, i + cols).map(b => b.h)));
  c.width = W; c.height = pad + 110 + rows.reduce((a, b) => a + b + gap, 0) + pad - gap;
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, c.height); x.fillStyle = '#111'; x.font = `700 48px ${F}`; x.textBaseline = 'alphabetic'; x.fillText(PJ.title || '제목 없는 콘티', pad, pad + 48);
  x.font = `26px ${F}`; x.fillStyle = '#555'; x.textAlign = 'right'; x.fillText(`${PJ.author ? PJ.author + ' · ' : ''}컷 ${PJ.cuts.length}개`, W - pad, pad + 48); x.textAlign = 'left';
  x.fillStyle = '#111'; x.fillRect(pad, pad + 70, W - pad * 2, 4);
  let y = pad + 110;
  rows.forEach((rh, r) => { for (let k = 0; k < cols; k++) { const i = r * cols + k; if (i >= PJ.cuts.length) break; const cx = pad + k * (cw + gap), b = blocks[i], cut = PJ.cuts[i];
      if (imgs[i]) x.drawImage(imgs[i], cx, y, cw, ih); else { x.fillStyle = '#e4e4e4'; x.fillRect(cx, y, cw, ih); x.fillStyle = '#999'; x.font = `26px ${F}`; x.fillText('아직 안 찍음', cx + 20, y + 44); }
      x.strokeStyle = '#222'; x.lineWidth = 2; x.strokeRect(cx, y, cw, ih);
      let ty = y + ih + 38; x.fillStyle = '#111'; x.font = `700 28px ${F}`; const lab = `컷 ${i + 1}`; x.fillText(lab, cx, ty); x.font = `26px ${F}`; x.fillStyle = '#444'; x.fillText(wrap(x, cut.scene, cw - x.measureText(lab).width - 60)[0] || '', cx + x.measureText(lab).width + 40, ty);
      ty += 14; x.fillStyle = '#111'; for (const s of b.d) { ty += 36; x.fillText(s, cx, ty); }
      if (b.l.length) { ty += 8; const top = ty + 10; x.fillStyle = '#333'; for (const s of b.l) { ty += 36; x.fillText(s, cx + 18, ty); } x.fillStyle = '#bbb'; x.fillRect(cx, top, 4, ty - top + 8); } }
    y += rh + gap; });
  c.toBlob(b => download(b, `${PJ.title || '무대콘티'}_스토리보드.png`), 'image/png');
};
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); }

/* ───────── 공유·저장 ───────── */
const packable = () => ({ v: 1, title: PJ.title, author: PJ.author, cur: PJ.cur, cuts: PJ.cuts, work: S });
async function pack(o) { const s = new Blob([JSON.stringify(o, (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const u = new Uint8Array(await new Response(s).arrayBuffer()); let b = ''; for (let i = 0; i < u.length; i += 8192) b += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function unpack(t) { const b = atob(t.replace(/-/g, '+').replace(/_/g, '/')), u = Uint8Array.from(b, c => c.charCodeAt(0)); const s = new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return JSON.parse(await new Response(s).text()); }
$('#bShare').onclick = e => { e.stopPropagation(); $('#shareMenu').hidden = !$('#shareMenu').hidden; };
document.addEventListener('click', () => $('#shareMenu').hidden = true);
$('#shareMenu').onclick = async e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  if (a === 'link') { const url = location.href.split('#')[0] + '#c=' + await pack(packable());
    try { await navigator.clipboard.writeText(url); toast(`공유 링크를 복사했어요 (${Math.round(url.length / 1000)}천 자) — 받는 사람도 그대로 열어 고칠 수 있어요`); } catch { prompt('이 링크를 복사해 보내세요', url); }
    if (url.length > 60000) toast('링크가 길어요. 메신저에서 잘리면 «파일로 저장»을 보내세요'); }
  if (a === 'save') download(new Blob([JSON.stringify(packable())], { type: 'application/json' }), `${PJ.title || '무대콘티'}.conti.json`);
  if (a === 'open') $('#fileIn').click();
  if (a === 'new') { if (!confirm('지금 콘티를 비우고 새로 시작할까요? (먼저 파일로 저장해 두면 안전해요)')) return; await loadProject({ v: 1, title: '', author: '', cuts: [], cur: -1, work: newState() }); }
};
$('#fileIn').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const o = JSON.parse(await f.text()); if (!o || typeof o !== 'object' || !Array.isArray(o.cuts) || (o.work && typeof o.work !== 'object')) throw new Error('형식');   /* 엉뚱한 JSON 이면 지금 작업을 지우지 않는다(배포 전 검증) */
    if (PJ.cuts.length && !confirm(`지금 콘티(컷 ${PJ.cuts.length}개)를 «${f.name}»으로 바꿀까요?`)) { e.target.value = ''; return; } await loadProject(o); toast(`«${f.name}»을 열었어요`); } catch (err) { toast('이 파일은 무대 콘티 파일이 아니에요'); } e.target.value = ''; };
async function loadProject(o) {
  PJ = { v: 1, title: o.title || '', author: o.author || '', cuts: (o.cuts || []).map(c => ({ desc: '', line: '', scene: '', script: '', cast: [], st: null, ...c, id: c.id || uid() })), cur: Math.min(o.cur ?? -1, (o.cuts || []).length - 1) };
  S = { ...newState(), ...(o.work || {}) }; S.stage = { ...newState().stage, ...S.stage }; S.cam = { ...newState().cam, ...S.cam };
  thumbs.clear(); hist.length = 0; sel = null; $('#title').value = PJ.title; $('#author').value = PJ.author;
  await syncScene(); applyCam(); renderAll(); save(); await rebuildThumbs();
}
// 컷 그림은 저장하지 않고 열 때 다시 그린다 → 공유 링크·파일이 작고, 받는 쪽 그림이 원본과 같은 무대에서 나온다
async function rebuildThumbs() {
  const keep = JSON.stringify(S), todo = PJ.cuts.filter(c => c.st && !thumbs.has(c.id)); if (!todo.length) return;
  for (const c of todo) { S = clone(c.st); await syncScene(); applyCam(); renderer.render(scene, cam); thumbs.set(c.id, await snap()); renderCuts(); }
  S = JSON.parse(keep); await syncScene(); applyCam(); renderAll();
}

/* ───────── 그 밖 ───────── */
$('#title').oninput = e => { PJ.title = e.target.value; saveSoon(); };
$('#author').oninput = e => { PJ.author = e.target.value; saveSoon(); };
$('#bUndo').onclick = undo;
$('#bHelp').onclick = () => $('#help').hidden = false; $('#helpClose').onclick = () => { $('#help').hidden = true; localStorage.setItem(KEY + '-help', '1'); };
const eul = n => '을을를을를를을을을를'[n % 10];   // 숫자 읽기 끝소리(영·일·이·삼…)에 맞춘 을/를
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200); }
addEventListener('keydown', e => {
  if (playing) return;
  if (e.target.closest('input,textarea,select')) return;
  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); return; }
  if (e.code === 'Escape') { setTool('none'); select(null); $('#importer').hidden = $('#help').hidden = $('#board').hidden = true; }
  if (!sel) return; const d = dataOf(sel); if (!d) return;
  if ((e.code === 'Delete' || e.code === 'Backspace' || e.code === 'KeyQ' || e.code === 'KeyE') && d.lock) { e.preventDefault(); return toast('잠긴 레이어예요 — 오른쪽 레이어에서 🔒를 풀면 바뀌어요'); }   /* 검증 A12: 잠가도 지우기·돌리기는 됐다 */
  if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); removeSel(); }
  if (e.code === 'KeyQ' || e.code === 'KeyE') { pushHist(); let r = (d.ry || 0) + (e.code === 'KeyQ' ? 15 : -15); r = ((r + 540) % 360) - 180; setField('ry', r).then(renderPanel); }
});
function renderAll() { renderStageUI(); renderPanel(); renderActorList(); renderCuts(); renderScript(); }

/* ───────── 걸어 다니는 카메라 (WASD) ─────────
   W/S 앞뒤 · A/D 옆걸음 (바닥과 나란히, 보는 방향 기준) · R/F 위아래 · ←→ 고개 돌리기 · ↑↓ 올려보기/내려보기 · Shift 빠르게(×3)
   카메라와 회전 중심(target)을 같이 옮겨 마우스 돌리기와 섞어 써도 튀지 않는다. 키는 e.code 로 읽는다(한글 입력 상태에서도 동작) */
const held = new Set(), WALK = { KeyW: 1, KeyS: 1, KeyA: 1, KeyD: 1, KeyR: 1, KeyF: 1, ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1 };
const walkBlocked = e => e.target.closest?.('input,textarea,select') || !$('#board').hidden || !$('#importer').hidden || !$('#help').hidden || e.metaKey || e.ctrlKey;
addEventListener('keydown', e => { if (WALK[e.code] && !walkBlocked(e)) { held.add(e.code); e.preventDefault(); } if (e.shiftKey) held.add('Shift'); }, true);
addEventListener('keyup', e => { held.delete(e.code); if (!e.shiftKey) held.delete('Shift'); });
addEventListener('blur', () => held.clear());
let lastT = performance.now(), walked = false;
function walkCam(dt) {
  const k = c => held.has(c) ? 1 : 0, f = k('KeyW') - k('KeyS'), r = k('KeyD') - k('KeyA'), u = k('KeyR') - k('KeyF'), yaw = k('ArrowLeft') - k('ArrowRight'), pit = k('ArrowUp') - k('ArrowDown');
  if (!(f || r || u || yaw || pit)) { if (walked) { walked = false; S.cam.p = cam.position.toArray().map(r3); S.cam.t = ctl.target.toArray().map(r3); saveSoon(); markDirty(); } return; }
  walked = true; const sp = 2.2 * (held.has('Shift') ? 3 : 1) * dt, fw = ctl.target.clone().sub(cam.position); fw.y = 0; if (fw.lengthSq() < 1e-6) fw.set(0, 0, -1); fw.normalize();
  const rt = V().crossVectors(fw, V(0, 1, 0)).normalize(), mv = fw.multiplyScalar(f * sp).addScaledVector(rt, r * sp).add(V(0, u * sp, 0));
  const lo = .25 - cam.position.y; if (mv.y < lo) mv.y = lo;   /* 바닥 아래로는 못 내려간다(눈높이 25cm 까지) */
  cam.position.add(mv); ctl.target.add(mv);
  if (yaw || pit) { const off = ctl.target.clone().sub(cam.position), sph = new THREE.Spherical().setFromVector3(off); sph.theta += yaw * 1.4 * dt; sph.phi = Math.min(Math.PI - .05, Math.max(.05, sph.phi - pit * 1.0 * dt)); ctl.target.copy(cam.position).add(V().setFromSpherical(sph)); }
  cam.lookAt(ctl.target);
}
function loop() { requestAnimationFrame(loop); const now = performance.now(), dt = Math.min(.1, (now - lastT) / 1000); lastT = now; walkCam(dt); ctl.update(); renderer.render(scene, cam); updLabels(); if (stroke?.w || S.ink.some(s => s.w)) drawInk(); }

/* ───────── 시작 ───────── */
(async function start() {
  resize(); loop();
  const h = location.hash.match(/#c=(.+)$/); let o = null, shared = false;
  if (h) { try { o = await unpack(h[1]); shared = true; const prev = localStorage.getItem(KEY); if (prev) localStorage.setItem(KEY + '-backup', prev); } catch (e) { toast('공유 링크가 깨져 있어요'); } history.replaceState(null, '', location.pathname); }
  if (!o) { try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {} }
  if (!o) o = { v: 1, title: '', author: '', cuts: [], cur: -1, work: demoState() };
  await loadProject(o);
  if (shared) toast('공유받은 콘티를 열었어요 — 내 이전 작업은 따로 보관했어요');
  if (!localStorage.getItem(KEY + '-help') && !shared) $('#help').hidden = false;
  window.__conti = { get S() { return S; }, get PJ() { return PJ; }, actors, props, thumbs, snap, syncScene, camPreset, cam, renderer, scene, loadCut, capture, pack, unpack, support, ctl, THREE };
})();
$('#physAll').onclick = () => runPhysics();
