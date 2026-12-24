// 의상·머리·손 소도구. 표정은 다루지 않는다(연출가 12-24 «표정은 어쩔 수 없으니까»).
// 붙이는 원리: 쉬는 자세(모델 좌표)에서 놓을 자리를 정하고 → 그 뼈의 쉬는 자세 기준 좌표로 바꿔 뼈에 붙인다. 그러면 자세를 바꿔도 따라간다.
import * as THREE from 'three';
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: .7, ...o });
const mesh = (g, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; };

export const COSTUMES = { act: '셔츠·바지', han: '한복' };   // 풍물복은 연출가 12-24 «빼고» → 옛 저장본의 pung 은 한복으로 읽는다
export const HEADS = { '': '없음', gat: '갓', goggal: '고깔', hat: '모자', band: '머리띠', mask: '탈(얼굴)' };
export const WEARS = { '': '없음', cape: '망토', skirt: '긴 치마', apron: '앞치마' };
export const HANDS = { '': '빈손', fanC: '부채(접음)', fanO: '부채(펼침)', sword: '칼', stick: '막대·봉', flower: '꽃', phone: '휴대폰', book: '책', cup: '잔', mic: '마이크', flag: '깃발', cane: '지팡이', bag: '가방', umbrella: '우산', lantern: '초롱' };
const GRAV = new Set(['cane', 'bag', 'umbrella', 'lantern']);   // 손 방향과 상관없이 아래로 늘어지는 것
export const WCOLS = ['#7a1f1f', '#1f3a6b', '#2f5a3a', '#d9b23a', '#e8e2d4', '#222226', '#7a4fa0', '#c86b8a'];

// 모델: 한복 남(m_han, Meshy 생성·리깅 12-24)·여(f_stand·앉은 f_seat, 극장 미리보기). m_stand 는 옛 저장 호환용으로만 둔다
// 여자 한복(f_stand)은 다리 뼈가 없다(통치마) → 바닥 앉기·무릎 꿇기는 극장 미리보기의 «바닥에 앉은 한복» 모델(f_seat)로 바꿔 끼운다. 원인(검증 A1·A3)
export function kindFor(d) { const f = d.sex === 'f', han = d.cos === 'han' || d.cos === 'pung'; if (han && f && /^(floor|kneel|squat|onekneel|chair)$/.test(d.pose)) return 'f_seat'; return han ? (f ? 'f_stand' : 'm_han')   /* 남자 한복 = Meshy 바지저고리(12-24). 옛 m_stand 는 풍물 띠가 남아 «풍물복»으로 읽혔다 */ : (f ? 'f_act' : 'm_act'); }
export const KH = { m_act: 1.7, f_act: 1.65, m_stand: 1.7, m_han: 1.74, f_stand: 1.65, f_pung: 1.65, f_seat: 1.65 };
export const LEGLESS = new Set(['f_stand', 'f_seat']);
const PN = { m_act: [1, 0, 0], f_act: [1, 0, 0], m_stand: [1, 0, 0], m_han: [1, 0, 0], f_stand: [.25, .6, .75], f_pung: [1, 0, 0], f_seat: [.25, .6, .75] };   // 쉬는 자세 오른손바닥이 보는 쪽(극장 미리보기 KIND.pn)

// 쉬는 자세의 몸 치수: 정수리 높이, 머리·허리 둘레 상자
export function metrics(scene, pos) {
  scene.updateMatrixWorld(true); const v = V(), P = [];
  let top = -1e9; scene.traverse(m => { if (!m.isSkinnedMesh) return; const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i += 2) { v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld); P.push(v.x, v.y, v.z); if (v.y > top) top = v.y; } });
  // xr: 몸 가운데에서 이만큼 안쪽만 잰다. 원인(실측: 긴 치마가 통처럼 부풀었다): 허리 높이에 늘어뜨린 팔이 들어와 허리 폭이 2배로 재졌다
  const cx0 = pos.hips.x, box = (lo, hi, xr = 9) => { const b = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }; for (let i = 0; i < P.length; i += 3) { const y = P[i + 1]; if (y < lo || y > hi || Math.abs(P[i] - cx0) > xr) continue; b.x0 = Math.min(b.x0, P[i]); b.x1 = Math.max(b.x1, P[i]); b.z0 = Math.min(b.z0, P[i + 2]); b.z1 = Math.max(b.z1, P[i + 2]); }
    return { cx: (b.x0 + b.x1) / 2, cz: (b.z0 + b.z1) / 2, hw: (b.x1 - b.x0) / 2, hd: (b.z1 - b.z0) / 2, front: b.z1, back: b.z0 }; };
  const hy = pos.hips.y;
  return { top, head: box(top - .2, top), waist: box(hy - .02, hy + .14, .17), hip: box(hy - .16, hy - .04, .22), chest: box(hy + .3, hy + .4, .2) };
}

// 손에 쥐는 자리: 손목→손끝(X), 엄지 쪽(Y, 쉬는 자세에서 앞을 보게), 그 둘에 수직(Z). 원인(극장 미리보기 r29): 막대는 주먹을 «가로질러» 쥔다
export function grip(lk, s) {
  const P = lk.pos, h = P['hand' + s], d = P['fing' + s].clone().sub(h).normalize(), pn = PN[lk.kind] || [1, 0, 0];
  const n = V(pn[0] * (s === 'R' ? 1 : -1), pn[1], pn[2]).normalize(); n.addScaledVector(d, -n.dot(d)).normalize();
  const t = V().crossVectors(d, n); if (t.z < 0) t.negate(); const z = V().crossVectors(d, t);
  return { p: h.clone().addScaledVector(d, .075).addScaledVector(n, .025), q: Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(d, t, z)), zs: Math.sign(n.dot(z)) || 1 };
}
function handProp(id, zs) {
  const g = new THREE.Group(), wood = M('#7a5a3a'), dark = M('#1c1c1e', { roughness: .4 });
  if (id === 'fanC') g.add(mesh(new THREE.BoxGeometry(.03, .3, .014), M('#c9a46a'), 0, .13, 0));
  if (id === 'fanO') { const f = new THREE.Mesh(new THREE.CircleGeometry(.34, 28, Math.PI / 2 - .45 * Math.PI, .9 * Math.PI), M('#d8504a', { side: THREE.DoubleSide })); const r = new THREE.Mesh(new THREE.RingGeometry(.2, .3, 28, 1, Math.PI / 2 - .45 * Math.PI, .9 * Math.PI), M('#f2d06b', { side: THREE.DoubleSide })); r.position.z = .002; g.add(f, r); }
  if (id === 'sword') g.add(mesh(new THREE.BoxGeometry(.035, .75, .006), M('#cfd3d8', { metalness: .6, roughness: .3 }), 0, .45, 0), mesh(new THREE.BoxGeometry(.13, .02, .03), dark, 0, .07, 0), mesh(new THREE.CylinderGeometry(.016, .016, .14, 10), wood, 0, 0, 0));
  if (id === 'stick') g.add(mesh(new THREE.CylinderGeometry(.016, .016, 1.2, 10), wood, 0, .15, 0));
  if (id === 'flower') g.add(mesh(new THREE.CylinderGeometry(.005, .005, .3, 6), M('#3f7a3a'), 0, .14, 0), mesh(new THREE.SphereGeometry(.045, 14, 10), M('#e0405a'), 0, .3, 0));
  if (id === 'phone') g.add(mesh(new THREE.BoxGeometry(.14, .07, .01), dark, 0, 0, zs * .02));
  if (id === 'book') g.add(mesh(new THREE.BoxGeometry(.2, .15, .035), M('#8a2f24'), 0, 0, zs * .035));
  if (id === 'cup') g.add(mesh(new THREE.CylinderGeometry(.04, .034, .1, 16), M('#eeeeea'), 0, .03, 0));
  if (id === 'mic') g.add(mesh(new THREE.CylinderGeometry(.018, .013, .18, 12), dark, 0, .04, 0), mesh(new THREE.SphereGeometry(.028, 12, 10), M('#555'), 0, .15, 0));
  if (id === 'flag') g.add(mesh(new THREE.CylinderGeometry(.01, .01, 1.1, 8), wood, 0, .35, 0), mesh(new THREE.PlaneGeometry(.5, .34), M('#c0392b', { side: THREE.DoubleSide }), .25, .72, 0));
  return g;
}

export function buildAcc(a, d, lk) {
  for (const o of a.acc || []) o.parent?.remove(o); a.acc = [];
  const B = a.body.B, P = lk.pos, m = lk.m, H = m.head;
  const put = (bone, obj, wp, wq = Q()) => { if (!B[bone]) return; const iq = lk.rest[bone].clone().invert();
    obj.position.copy(wp.clone().sub(P[bone]).applyQuaternion(iq)); obj.quaternion.copy(iq.multiply(wq));
    obj.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); B[bone].add(obj); a.acc.push(obj); };
  const hc = d.hc || null, top = V(H.cx, m.top, H.cz);
  if (d.head === 'gat') { const g = new THREE.Group(), k = M('#111', { transparent: true, opacity: .86, roughness: .5 }); g.add(mesh(new THREE.CylinderGeometry(.08, .092, .15, 24), k, 0, .03, 0), mesh(new THREE.CylinderGeometry(Math.max(.22, H.hw * 2.3), Math.max(.22, H.hw * 2.3), .006, 40), k, 0, -.045, 0)); put('head', g, top.clone().add(V(0, -.03, 0))); }
  if (d.head === 'goggal') { const g = new THREE.Group(); g.add(mesh(new THREE.ConeGeometry(Math.max(.11, H.hw + .02), .36, 24), M('#f4f2ea'), 0, .14, 0)); [['#d83a3a', -.07], ['#e8c23a', 0], ['#3a6ad8', .07]].forEach(([c, x]) => g.add(mesh(new THREE.SphereGeometry(.045, 12, 10), M(c), x, -.02, H.hd * .8))); put('head', g, top.clone().add(V(0, -.06, 0))); }
  if (d.head === 'hat') { const g = new THREE.Group(), c = M(hc || '#2a2a2c'); g.add(mesh(new THREE.CylinderGeometry(.18, .18, .01, 32), c, 0, -.045, 0), mesh(new THREE.CylinderGeometry(.098, .105, .12, 24), c, 0, .015, 0), mesh(new THREE.CylinderGeometry(.106, .106, .025, 24), M('#7a1f1f'), 0, -.03, 0)); put('head', g, top.clone()); }
  if (d.head === 'band') { const t = new THREE.Mesh(new THREE.TorusGeometry(Math.max(H.hw, H.hd) + .012, .016, 8, 32), M(hc || '#c0392b')); t.rotation.x = Math.PI / 2; const g = new THREE.Group(); g.add(t); put('head', g, top.clone().add(V(0, -.075, 0))); }
  if (d.head === 'mask') { const g = new THREE.Group(), f = new THREE.Mesh(new THREE.SphereGeometry(.1, 20, 16), M(hc || '#efe3c8')); f.scale.set(.95, 1.22, .45); g.add(f);
    for (const x of [-.036, .036]) g.add(mesh(new THREE.SphereGeometry(.014, 10, 8), M('#111'), x, .028, .042));
    g.add(mesh(new THREE.BoxGeometry(.055, .012, .01), M('#b8322a'), 0, -.05, .04)); for (const x of [-.055, .055]) g.add(mesh(new THREE.CircleGeometry(.016, 12), M('#d9534f'), x, -.012, .043));
    put('head', g, V(H.cx, m.top - .135, H.front - .03)); }
  const wc = d.wc || WCOLS[0]; if (d.wear) buildWear(a, d, lk, wc);
  for (const s of 'RL') { const id = d['p' + s]; if (!id || GRAV.has(id) || !B['hand' + s]) continue; const gr = grip(lk, s); put('hand' + s, handProp(id, gr.zs), gr.p, gr.q); }
}

// 아래로 늘어지는 소도구(지팡이·가방·우산·초롱): 자세를 잡은 뒤 손 자리를 재서 배우 기준 좌표에 세운다. floorY = 배우 발바닥 높이
export function buildGrav(a, d, lk, floorY) {
  if (a.grav) { a.g.remove(a.grav); a.grav = null; }
  const g = new THREE.Group(); let any = false;
  for (const s of 'RL') { const id = d['p' + s]; if (!GRAV.has(id) || !a.body.B['hand' + s]) continue; any = true;
    const gr = grip(lk, s), loc = gr.p.clone().sub(lk.pos['hand' + s]).applyQuaternion(lk.rest['hand' + s].clone().invert()), w = a.body.B['hand' + s].localToWorld(loc);
    const wood = M('#6a4a2a'), wc = d.wc || WCOLS[1];
    if (id === 'cane') { const L = Math.max(.2, w.y - floorY); g.add(mesh(new THREE.CylinderGeometry(.013, .011, L, 8), wood, w.x, floorY + L / 2, w.z), mesh(new THREE.SphereGeometry(.025, 10, 8), wood, w.x, w.y + .01, w.z)); }
    if (id === 'bag') g.add(mesh(new THREE.CylinderGeometry(.005, .005, .14, 6), M('#222'), w.x, w.y - .07, w.z), mesh(new THREE.BoxGeometry(.3, .24, .1), M('#5a3a24'), w.x, w.y - .26, w.z));
    if (id === 'umbrella') { g.add(mesh(new THREE.CylinderGeometry(.01, .01, .95, 8), M('#222'), w.x, w.y + .42, w.z)); const c = new THREE.Mesh(new THREE.ConeGeometry(.58, .24, 16, 1, true), M(wc, { side: THREE.DoubleSide })); c.position.set(w.x, w.y + .82, w.z); g.add(c); }
    if (id === 'lantern') g.add(mesh(new THREE.CylinderGeometry(.004, .004, .12, 6), M('#222'), w.x, w.y - .06, w.z), mesh(new THREE.CylinderGeometry(.08, .08, .2, 16), M('#e86a2a', { emissive: '#ff8a3a', emissiveIntensity: .9 }), w.x, w.y - .22, w.z));
  }
  if (!any) return; g.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); a.grav = g; a.g.add(g);
}

/* ───────── 덧입기: 뼈에 묶인 천 ─────────
   원인(연출가 12-24 «퀄리티가 너무 떨어진다»): 예전엔 원통·판을 뼈 하나에 붙여서 걷거나 앉으면 다리가 천을 뚫었다.
   이제 천 그물(둘레 u × 길이 v)을 몸 메시와 같은 뼈대에 스키닝한다 — 허리=hips, 허벅지 높이=thigh, 무릎 아래=shin 으로 높이마다 나눠 묶고,
   좌우는 몸 가운데에서 떨어진 정도로 오른다리·왼다리에 나눈다(캐릭터 오른쪽 = −x). 주름은 sin 굴곡 + 골짜기 어둡게(정점 색) */
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function clothGeo(nu, nv, at, wt) {
  const pos = [], col = [], si = [], sw = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const r = at(i / nu, j / nv); pos.push(r.x, r.y, r.z); col.push(r.sh, r.sh, r.sh); const w = wt(r, i / nu, j / nv); si.push(...w.i); sw.push(...w.w); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, e = c + 1; idx.push(a, c, b, b, c, e); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function buildWear(a, d, lk, wc) {
  const part = a.body.parts.reduce((x, y) => (y.geometry.attributes.position.count > x.geometry.attributes.position.count ? y : x)), sk = part.skeleton, B = a.body.B;
  const hipI = Math.max(0, sk.bones.indexOf(B.hips)), bi = n => B[n] ? Math.max(0, sk.bones.indexOf(B[n])) : hipI, P = lk.pos,   /* 다리 뼈 없는 모델은 엉덩이뼈로 */ m = lk.m, W = m.waist, Hp = m.hip, C = m.chest;
  let src = null; lk.scene.traverse(o => { if (o.isSkinnedMesh && o.name === part.name) src = o; }); lk.scene.updateMatrixWorld(true);
  const inv = src ? src.matrixWorld.clone().invert() : new THREE.Matrix4(), cx = P.hips.x, hy = P.hips.y, ky = P.shinR && P.shinL ? (P.shinR.y + P.shinL.y) / 2 : hy * .55, sy = (P.upperarmR.y + P.upperarmL.y) / 2;
  // 무게 4칸: [hips, thighR, thighL, shinR | shinL] — 높이로 몸통→허벅지→정강이, 좌우는 s
  const legW = (r, front = 1) => { const s = Math.max(-1, Math.min(1, (r.x - cx) / Math.max(.12, Hp.hw + .05))), wr = (1 - s) / 2, wl = (1 + s) / 2;
    const t1 = sm(hy + .02, hy - .28, r.y) * (.55 + .45 * front), t2 = sm(ky + .06, ky - .22, r.y) * front * front;   /* 뒷자락은 정강이에 거의 안 묶는다. 원인(실측: 무릎 꿇으면 뒷자락이 정강이 따라 바닥에 부채처럼 펼쳐졌다) */
    if (t2 <= 0) return { i: [bi('hips'), bi('thighR'), bi('thighL'), 0], w: [1 - t1, wr * t1, wl * t1, 0] };
    return { i: [bi('thighR'), bi('thighL'), bi('shinR'), bi('shinL')], w: [wr * (1 - t2), wl * (1 - t2), wr * t2, wl * t2] }; };
  const ring = (u, rx, rz, cz, amp, n) => { const th = u * Math.PI * 2, f = 1 + amp * Math.sin(th * n) / Math.max(rx, rz); return { x: cx + Math.sin(th) * rx * f, z: cz + Math.cos(th) * rz * f, sh: .78 + .22 * (.5 + .5 * Math.sin(th * n)) }; };
  const mat = new THREE.MeshStandardMaterial({ color: wc, roughness: .88, side: THREE.DoubleSide, vertexColors: true });
  const geos = [];
  if (d.wear === 'skirt') {   // 허리(배꼽 위) → 엉덩이 맞춤 → 발목까지 퍼지는 주름치마 + 허리띠
    const y0 = hy + .11, y1 = .035, hx = Hp.hw + .03, hz = Hp.hd + .035;
    geos.push(clothGeo(96, 36, (u, v) => { const y = y0 + (y1 - y0) * v, k = sm(0, .22, v), fl = Math.pow(Math.max(0, v - .18) / .82, 1.15);
      const rx = (W.hw + .02) * (1 - k) + hx * k + fl * Math.max(.16, .4 - hx), rz = (W.hd + .025) * (1 - k) + hz * k + fl * Math.max(.14, .34 - hz), r = ring(u, rx, rz, (W.cz + Hp.cz) / 2 + fl * .02, .006 + .02 * v, 24);
      return { ...r, y: y + Math.sin(u * Math.PI * 48) * .006 * v }; }, (r, u) => legW(r, sm(-.35, .35, Math.cos(u * Math.PI * 2)) * .8 + .2)));
    geos.push(clothGeo(64, 2, (u, v) => ({ ...ring(u, W.hw + .028, W.hd + .032, W.cz, 0, 1), y: y0 + .02 - v * .055, sh: .55 }), () => ({ i: [bi('hips'), 0, 0, 0], w: [1, 0, 0, 0] })));
  }
  if (d.wear === 'apron') {   // 앞만 덮는 굽은 천(허리→무릎 아래) + 허리 끈 한 바퀴 + 뒤로 늘어진 끈 두 가닥
    const y0 = hy + .06, y1 = ky - .12, rx = Hp.hw + .045, rz = Hp.hd + .05;
    geos.push(clothGeo(40, 24, (u, v) => { const th = (u - .5) * Math.PI * .95, y = y0 + (y1 - y0) * v, fl = 1 + .1 * v, f = 1 + .008 * Math.sin(th * 14) * v / rx;
      return { x: cx + Math.sin(th) * rx * fl * f, z: Hp.cz + Math.cos(th) * rz * fl * f + .01 * v, y, sh: .82 + .18 * (.5 + .5 * Math.sin(th * 14)) * v + (1 - v) * .18 }; }, r => legW(r, 1)));
    geos.push(clothGeo(64, 1, (u, v) => ({ ...ring(u, W.hw + .03, W.hd + .035, W.cz, 0, 1), y: y0 + .03 - v * .035, sh: .9 }), () => ({ i: [bi('hips'), 0, 0, 0], w: [1, 0, 0, 0] })));
    for (const dx of [-.035, .035]) geos.push(clothGeo(2, 8, (u, v) => ({ x: cx + dx + (u - .5) * .03 + dx * v * .6, z: W.back - .035, y: y0 + .01 - v * .32, sh: .9 }), r => legW(r, 0)));
  }
  if (d.wear === 'cape') {   // 어깨를 덮고 등 뒤로 종아리까지: 위는 가슴뼈, 어깨 옆은 위팔, 아래로 갈수록 엉덩이뼈
    const y0 = sy + .07, y1 = Math.max(.3, ky - .2), sw = Math.abs(P.upperarmR.x - P.upperarmL.x) / 2 + .07;
    geos.push(clothGeo(80, 40, (u, v) => { const th = Math.PI + (u - .5) * Math.PI * 1.45, y = y0 + (y1 - y0) * v, sh0 = sm(0, .12, v), fl = Math.pow(v, 1.1);
      const rx = (C.hw * .6 + .05) * (1 - sh0) + sw * sh0 + fl * .1, rz = (C.hd + .06) * (1 - sh0) + (C.hd + .1) * sh0 + fl * .22, r = ring(th / (Math.PI * 2), rx, rz, C.cz - fl * .04, .004 + .03 * v, 9);
      return { ...r, y: y - (1 - sh0) * .0 - Math.cos(th) * .0 + Math.sin(th * 18) * .006 * v }; },
      (r, u, v) => { const side = Math.abs(u - .5) * 2, ua = sm(.45, .95, side) * (1 - sm(.05, .3, v)) * .6, lo = sm(.25, .75, v) * .7, arm = r.x < cx ? 'upperarmR' : 'upperarmL';
        return { i: [bi('chest'), bi(arm), bi('hips'), bi('spine')], w: [(1 - ua) * (1 - lo), ua * (1 - lo), lo * .8, lo * .2] }; }));
    geos.push(clothGeo(32, 2, (u, v) => { const th = Math.PI + (u - .5) * Math.PI * 1.1;   /* 깃은 목 뒤 반 바퀴만. 원인(실측: 팔 든 자세에서 앞쪽 깃이 가슴 앞에 빨간 막대로 떴다) */ return { x: cx + Math.sin(th) * (C.hw * .55 + .06 - v * .01), z: C.cz + Math.cos(th) * (C.hd * .75 + .03), y: y0 + .05 - v * .06, sh: .7 }; }, () => ({ i: [bi('chest'), 0, 0, 0], w: [1, 0, 0, 0] })));
  }
  for (const g of geos) { const pa = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(inv); pa.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals();
    const o = new THREE.SkinnedMesh(g, mat); o.position.copy(part.position); o.quaternion.copy(part.quaternion); o.scale.copy(part.scale); o.bind(sk, part.bindMatrix);
    o.castShadow = o.receiveShadow = true; o.frustumCulled = false; part.parent.add(o); a.acc.push(o); }
}
