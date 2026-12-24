// 대본 파일 → 문단 → 씬 나누기. 모두 브라우저 안에서 처리한다(파일이 서버로 가지 않음).
// 지원: .hwp(한글 5.x) · .hwpx · .docx · .pdf · .txt
const td16 = new TextDecoder('utf-16le'), td8 = new TextDecoder('utf-8');

// 원인(실측 .hwp): 한글 본문 스트림 끝에 압축 밖 군더더기가 붙어 있으면 크롬은 «Junk after end»로 스트림을 깨뜨린다
// → 풀린 데까지 받고, 아무것도 못 받았을 때만 실패로 본다
async function inflateRaw(u8) {
  const rd = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = []; let n = 0;
  try { for (;;) { const { value, done } = await rd.read(); if (done) break; parts.push(value); n += value.length; } }
  catch (e) { if (!n) throw new Error('압축을 풀지 못했어요'); }
  const out = new Uint8Array(n); let p = 0; for (const v of parts) { out.set(v, p); p += v.length; } return out;
}

/* ── zip (docx·hwpx) : 중앙 디렉터리만 읽는다 ── */
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip 형식이 아니에요');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true),
      nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true),
      lo = dv.getUint32(p + 42, true), name = td8.decode(u8.subarray(p + 46, p + 46 + nl));
    files[name] = async () => {
      const ln = dv.getUint16(lo + 26, true), lx = dv.getUint16(lo + 28, true), d = u8.subarray(lo + 30 + ln + lx, lo + 30 + ln + lx + csize);
      return method === 0 ? d : await inflateRaw(d);
    };
    p += 46 + nl + xl + cl;
  }
  return files;
}

// XML 문단: 표 안 문단이 바깥 문단에 겹쳐 나오지 않게, 글자 요소마다 «가장 가까운 문단»에만 붙인다
function xmlParas(xml, pTag, tTag, extra) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml'), out = [];
  for (const p of doc.getElementsByTagNameNS('*', pTag)) {
    let s = '';
    const walk = n => { for (const c of n.childNodes) { if (c.nodeType !== 1) continue; if (c.localName === pTag) continue;
      if (c.localName === tTag) s += c.textContent; else if (extra?.[c.localName]) s += extra[c.localName]; else walk(c); } };
    walk(p); out.push(s);
  }
  return out;
}

async function docx(buf) {
  const z = await unzip(buf); if (!z['word/document.xml']) throw new Error('docx 본문을 못 찾았어요');
  return xmlParas(td8.decode(await z['word/document.xml']()), 'p', 't', { tab: '\t', br: '\n' });
}

async function hwpx(buf) {
  const z = await unzip(buf), secs = Object.keys(z).filter(k => /^Contents\/section\d+\.xml$/i.test(k)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)));
  if (!secs.length) throw new Error('hwpx 본문을 못 찾았어요');
  const out = []; for (const k of secs) out.push(...xmlParas(td8.decode(await z[k]()), 'p', 't', { tab: '\t', lineBreak: '\n' }));
  return out;
}

/* ── 복합 문서(CFB) 읽기 : 한글 5.x ── */
function cfb(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  if (dv.getUint32(0, true) !== 0xE011CFD0) throw new Error('한글 5.x(.hwp) 파일이 아니에요. 아주 옛 한글(3.0) 파일은 한글에서 다시 저장해 주세요');
  const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true), cutoff = dv.getUint32(56, true);
  const off = s => (s + 1) * ss;
  const difat = []; for (let i = 0; i < 109; i++) { const v = dv.getUint32(76 + i * 4, true); if (v < 0xFFFFFFFA) difat.push(v); }
  let ds = dv.getUint32(68, true), dn = dv.getUint32(72, true);
  while (dn-- > 0 && ds < 0xFFFFFFFA) { for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getUint32(off(ds) + i * 4, true); if (v < 0xFFFFFFFA) difat.push(v); } ds = dv.getUint32(off(ds) + ss - 4, true); }
  const fat = []; for (const s of difat) for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(off(s) + i * 4, true));
  const chain = (s, f) => { const r = []; let g = 0; while (s < 0xFFFFFFFA && g++ < 1e6) { r.push(s); s = f[s]; } return r; };
  const read = (s, size) => { const out = new Uint8Array(size); let p = 0; for (const c of chain(s, fat)) { const n = Math.min(ss, size - p); if (n <= 0) break; out.set(u8.subarray(off(c), off(c) + n), p); p += n; } return out; };
  const dirRaw = read(dv.getUint32(48, true), chain(dv.getUint32(48, true), fat).length * ss), ddv = new DataView(dirRaw.buffer);
  const ents = []; for (let o = 0; o + 128 <= dirRaw.length; o += 128) { const nl = ddv.getUint16(o + 64, true);
    ents.push({ name: td16.decode(dirRaw.subarray(o, o + Math.max(0, nl - 2))), type: dirRaw[o + 66], l: ddv.getUint32(o + 68, true), r: ddv.getUint32(o + 72, true), c: ddv.getUint32(o + 76, true), start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) }); }
  const root = ents[0], miniStream = read(root.start, root.size);
  const minifat = []; { const mf = read(dv.getUint32(60, true), dv.getUint32(64, true) * ss), mdv = new DataView(mf.buffer); for (let i = 0; i < mf.length / 4; i++) minifat.push(mdv.getUint32(i * 4, true)); }
  const readMini = (s, size) => { const out = new Uint8Array(size); let p = 0; for (const c of chain(s, minifat)) { const n = Math.min(mss, size - p); if (n <= 0) break; out.set(miniStream.subarray(c * mss, c * mss + n), p); p += n; } return out; };
  const kids = i => { const r = [], go = j => { if (j >= ents.length || j === 0xFFFFFFFF) return; const e = ents[j]; go(e.l); r.push(e); go(e.r); }; go(ents[i].c); return r; };
  const find = (path) => { let i = 0; for (const part of path.split('/')) { const k = kids(i).find(e => e.name === part); if (!k) return null; i = ents.indexOf(k); } return ents[i]; };
  const data = e => e.size < cutoff ? readMini(e.start, e.size) : read(e.start, e.size);
  return { find, kids: path => { const e = find(path); return e ? kids(ents.indexOf(e)) : []; }, data };
}

async function hwp(buf) {
  const c = cfb(buf), fh = c.find('FileHeader'); if (!fh) throw new Error('한글 파일 머리를 못 찾았어요');
  const h = new DataView(c.data(fh).buffer), prop = h.getUint32(36, true);
  if (prop & 2) throw new Error('암호가 걸린 한글 파일이에요. 암호를 풀고 다시 저장해 주세요');
  if (prop & 4) throw new Error('배포용 한글 파일은 글자를 꺼낼 수 없어요. 한글에서 «다른 이름으로 저장»으로 일반 문서로 바꿔 주세요');
  const secs = c.kids('BodyText').filter(e => /^Section\d+$/.test(e.name)).sort((a, b) => parseInt(a.name.slice(7)) - parseInt(b.name.slice(7)));
  const out = [];
  for (const e of secs) {
    let d = c.data(e); if (prop & 1) d = await inflateRaw(d);
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); let p = 0;
    while (p + 4 <= d.length) {
      const hd = dv.getUint32(p, true); p += 4; const tag = hd & 0x3FF; let size = hd >>> 20; if (size === 0xFFF) { size = dv.getUint32(p, true); p += 4; }
      if (tag === 67) { // HWPTAG_PARA_TEXT
        let s = ''; for (let i = 0; i + 1 < size; i += 2) { const ch = dv.getUint16(p + i, true);
          if (ch >= 32) s += String.fromCharCode(ch);
          else if (ch === 10) s += '\n'; else if (ch === 9) { s += '\t'; i += 14; } else if (ch === 30 || ch === 31) s += ' ';
          else if (ch === 0 || ch === 13 || (ch >= 24 && ch <= 29)) {} else i += 14; } // 확장·인라인 조종 문자는 8글자(16바이트)
        out.push(s);
      }
      p += size;
    }
  }
  return out;
}

async function pdf(buf) {
  const lib = await import('./vendor/pdfjs/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const doc = await lib.getDocument({ data: new Uint8Array(buf) }).promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent(); let line = '', y = null, lastX = null;
    for (const it of tc.items) { if (!('str' in it)) continue; const iy = Math.round(it.transform[5]), ix = it.transform[4];
      if (y !== null && Math.abs(iy - y) > 2) { out.push(line); line = ''; lastX = null; }
      if (lastX !== null && ix - lastX > 2 && !line.endsWith(' ') && !it.str.startsWith(' ')) line += ' ';
      line += it.str; y = iy; lastX = ix + (it.width || 0); if (it.hasEOL) { out.push(line); line = ''; y = null; lastX = null; } }
    if (line) out.push(line);
  }
  return out;
}

export async function readScript(file) {
  const buf = await file.arrayBuffer(), ext = (file.name.split('.').pop() || '').toLowerCase();
  let paras;
  if (ext === 'hwp') paras = await hwp(buf);
  else if (ext === 'hwpx') paras = await hwpx(buf);
  else if (ext === 'docx') paras = await docx(buf);
  else if (ext === 'pdf') paras = await pdf(buf);
  else if (ext === 'txt' || ext === 'md') paras = td8.decode(buf).split(/\r?\n/);
  else if (ext === 'doc') throw new Error('옛 워드(.doc)는 못 읽어요. 워드에서 .docx 로 저장해 주세요');
  else throw new Error('hwp · hwpx · docx · pdf · txt 파일만 읽을 수 있어요');
  // 원인(실측 PDF): 크롬으로 인쇄한 PDF 는 띄어쓰기가 U+0001 로 나온다 → 조종 문자는 모두 빈칸으로
  const lines = paras.flatMap(p => p.split('\n')).map(s => s.replace(/[\u0000-\u0008\u000b-\u001f\u00a0]/g, ' ').replace(/ {2,}/g, ' ').trim());
  return lines;
}

/* ── 씬 나누기 ──
   씬 머리로 보는 줄: «S#3», «#3», «씬 3», «장면 3», «3장», «제3장», «1막 2장», «3-1.», «EP3», «프롤로그·에필로그·막간», «INT./EXT.»
   숫자만 앞에 붙은 «3. 거실 - 밤» 꼴은 그런 줄이 2개 이상일 때만 머리로 본다(번호 목록 오인 방지) */
const HEAD = [
  /^\s*(?:S|s|씬|신|scene|SCENE|Scene)\s*#?\s*\d+/,
  /^\s*#\s*\d+/,
  /^\s*(?:제\s*)?\d+\s*(?:막|장|경|마당|과장|거리|씬|신)(?:\s|$|[.:·\-—)\]])/,
  /^\s*(?:장면|씬|신)\s*\d+/,
  /^\s*(?:EP|ep|Ep)\s*\.?\s*\d+(?:\s*[-–]\s*\d+)*/,
  /^\s*\d+\s*[-–]\s*\d+(?:\s*[-–]\s*\d+)*\s*[.)]?\s+\S/,
  /^\s*[\[(<〈【]?\s*(?:프롤로그|에필로그|막간|서막|종막|오프닝|엔딩|커튼콜)\s*[\])>〉】]?\s*(?:$|[.:·\-—\s])/i,
  /^\s*(?:INT|EXT|I\/E)[.\s]/,
  /^\s*(?:첫|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열|마지막)\s*째\s*(?:마당|거리|과장|장|막)(?:\s|$|[.:·\-—)\]])/,   /* 검증: «첫째 마당»을 못 찾았다 */
];
const NUMDOT = /^\s*\d{1,3}\s*[.)]\s+\S/;

export function splitScenes(lines) {
  const isHead = (s, numdot) => s.length > 0 && s.length <= 50 && (HEAD.some(r => r.test(s)) || (numdot && NUMDOT.test(s)));
  // «1. 의자 / 2. 책상» 같은 번호 목록 오인 방지: 번호 줄 사이에 평균 3줄 이상 본문이 있어야 씬 머리로 본다(검증: 준비물 목록이 씬으로 나뉘었다)
  const nd = lines.map((s, i) => s.length <= 50 && NUMDOT.test(s) ? i : -1).filter(i => i >= 0), gap = nd.length >= 2 ? (nd.at(-1) - nd[0]) / (nd.length - 1) : 0;
  const numdot = nd.length >= 2 && gap >= 4 && !lines.some(s => HEAD.some(r => r.test(s)) && s.length <= 50);
  const scenes = []; let cur = null;
  for (const s of lines) {
    if (isHead(s, numdot)) { cur = { title: s.trim(), lines: [] }; scenes.push(cur); continue; }
    if (!cur) { if (!s) continue; cur = { title: '시작 전 (머리말)', lines: [], pre: true }; scenes.push(cur); }
    cur.lines.push(s);
  }
  const sp = speakers(lines);
  for (const sc of scenes) { while (sc.lines.length && !sc.lines[0]) sc.lines.shift(); while (sc.lines.length && !sc.lines.at(-1)) sc.lines.pop(); sc.text = sc.lines.join('\n').replace(/\n{2,}/g, '\n'); sc.cast = castOf(sc.lines, sp); }
  // 머리말이 짧으면(제목·작가 정도) 버리지 않고 표시만, 씬 머리를 하나도 못 찾았으면 빈 줄 덩어리로 나눈다
  const found = scenes.some(s => !s.pre);
  return { scenes: scenes.filter(s => s.text || !s.pre), found };
}

// 등장인물: «이름: 대사» · «이름 (지문) 대사» 꼴의 이름을 많이 말한 순으로 (장소·조명 같은 머리말은 뺀다)
// 콜론 없이 «박첨지 장날이다!» 처럼 이름 뒤에 바로 대사를 쓰는 대본: 문서 전체에서 줄 머리에 3번 이상 나오는 짧은 낱말을 인물로 본다
const NOTNAME = /^(?:그리고|그러나|이때|다시|모두|함께|잠시|그때|무대|조명|음악|음향|효과|암전|화면|영상|자막|객석|관객들|일동|다들|여기|저기|이제|지금|오늘|정말|아니|그래|네|예|어|아|오|음)$/;
function speakers(lines) {
  const c = new Map(); for (const s of lines) { const m = s.match(/^([가-힣]{2,6}\d?)\s+\S/); if (m && !NOTNAME.test(m[1]) && !/(?:가|는|은|를|을|도|와|과|의|에게|한테|이랑|랑)$/.test(m[1])) c.set(m[1], (c.get(m[1]) || 0) + 1); }   /* 조사로 끝나면 이름이 아니라 지문(«철수가 웃는다») */
  return new Set([...c].filter(([, n]) => n >= 3).map(([k]) => k));
}
export function castOf(lines, sp = new Set()) {
  const cnt = new Map();
  for (const s of lines) { const w = s.match(/^([가-힣]{2,6}\d?)\s+\S/)?.[1]; if (w && sp.has(w) && !/^\S+\s*[:：]/.test(s)) cnt.set(w, (cnt.get(w) || 0) + 1); }
  for (const s of lines) { const m = s.match(/^\s*([가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,9}?)\s*(?::|：|\t)\s*\S/) || s.match(/^\s*([가-힣]{2,5})\s+\([^)]*\)\s*\S/);
    if (!m || /^\s*[A-Za-z]+:\/\//.test(s)) continue; const n = m[1].trim(); if (/^(?:S|씬|장면|EP|INT|EXT|무대|조명|음악|음향|효과|지문|시간|장소|때|곳|NA|N\.A)$/i.test(n)) continue; cnt.set(n, (cnt.get(n) || 0) + 1); }
  return [...cnt].filter(([, c]) => c >= 1).sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 12);
}
