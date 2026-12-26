/* =====================================================================
 * 영수증 인식 (사전 결제 고객용)
 * ---------------------------------------------------------------------
 * 1) 사진을 줄이고 흑백으로 바꿔 인식률을 높인 뒤
 * 2) Tesseract.js (한국어+영어, 브라우저 안에서 실행 — 서버 전송 없음)로 글자를 읽고
 * 3) 읽은 줄을 상품 목록과 맞춰 상품·수량을 자동 입력합니다.
 * 인식 결과는 항상 고객이 확인·수정한 뒤 제출됩니다.
 * ===================================================================== */
(function (root) {
  // 인식 엔진과 한국어 데이터는 사이트에 함께 올림 (외부 서버가 막힌 사내망·데이터 환경에서도 동작)
  const TESS_DIR = 'vendor/tesseract';
  const tessPath = f => new URL(TESS_DIR + (f ? '/' + f : ''), document.baseURI).href;

  /* ---------- 문자열 정규화 · 유사도 ---------- */
  function norm(s) {
    return String(s || '')
      .replace(/\[[^\]]*\]/g, '')          // [샘플] 같은 머리표 제거
      .replace(/\([^)]*\)/g, '')
      .toLowerCase()
      .replace(/[^0-9a-z가-힣]/g, '');
  }
  function textPart(s) { return norm(s).replace(/[0-9]/g, ''); }
  function bigrams(s) {
    const out = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  }
  function dice(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const A = bigrams(a), B = bigrams(b);
    if (!A.length || !B.length) return 0;
    const m = new Map();
    A.forEach(x => m.set(x, (m.get(x) || 0) + 1));
    let hit = 0;
    B.forEach(x => { const c = m.get(x); if (c) { hit++; m.set(x, c - 1); } });
    return (2 * hit) / (A.length + B.length);
  }
  // 영수증 상품명은 잘려서 찍히는 일이 많아, 줄 글자가 상품명에 얼마나 포함되는지도 봅니다.
  function similarity(lineText, key) {
    if (lineText.length < 3 || key.length < 2) return 0;
    if (key.includes(lineText) || lineText.includes(key)) return Math.max(0.9, dice(lineText, key));
    const A = bigrams(lineText), K = new Set(bigrams(key));
    const cover = A.filter(x => K.has(x)).length / A.length; // 줄 글자가 상품명에 속하는 비율
    return Math.max(dice(lineText, key), cover * 0.85);
  }

  function nums(line) {
    return (String(line).match(/\d[\d,]*/g) || [])
      .map(x => Number(x.replace(/,/g, '')))
      .filter(n => Number.isFinite(n));
  }

  /* ---------- 영수증 텍스트 → 상품·수량 ---------- */
  // products: [{id,name,aliases}], unitPrices(id) → 가능한 단가 배열
  function parseReceipt(text, products, unitPrices) {
    const lines = String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const keys = products.map(p => ({
      p,
      keys: [p.name, ...(p.aliases || [])].map(textPart).filter(k => k.length >= 2),
    }));
    const found = new Map();   // id → {qty, score, line}
    const used = new Set();

    lines.forEach((line, i) => {
      const lt = textPart(line);
      if (lt.length < 3) return;
      if (/합계|총액|결제|받을|부가세|과세|면세|카드|승인|거스름|현금|포인트|할인합계/.test(line)) return;
      // 30호/50호처럼 숫자만 다른 상품이 많아, 영수증에 찍힌 단가와 전체 글자(숫자 포함)로 가려냄
      const near = nums(line).concat(i + 1 < lines.length ? nums(lines[i + 1]) : []);
      const full = norm(line.replace(/\d[\d,]{3,}/g, ''));   // 금액을 뺀 상품명 부분
      let best = null;
      keys.forEach(({ p, keys }) => {
        const s = Math.max(0, ...keys.map(k => similarity(lt, k)));
        if (s < 0.5) return;
        const rank = s + (unitPrices(p.id).some(up => near.includes(up)) ? 0.3 : 0) + 0.2 * dice(full, norm(p.name));
        if (!best || rank > best.rank) best = { p, s, rank };
      });
      if (!best) return;

      // 수량 추정: 이 줄 + 다음 줄 숫자에서 "단가 × 수량 = 금액" 조합을 찾음
      const pool = nums(line).concat(i + 1 < lines.length && !used.has(i + 1) ? nums(lines[i + 1]) : []);
      const prices = unitPrices(best.p.id);
      let qty = null;
      for (const up of prices) {
        for (const q of pool) {
          if (q >= 1 && q <= 999 && pool.includes(up * q) && up * q !== q) { qty = q; break; }
        }
        if (qty) break;
        // 단가 없이 금액만 찍힌 경우: 금액 ÷ 단가
        for (const n of pool) {
          if (n >= up && n % up === 0 && n / up <= 999) { qty = n / up; break; }
        }
        if (qty) break;
      }
      if (!qty) {
        const small = pool.filter(n => n >= 1 && n <= 999 && !prices.includes(n));
        qty = small.length ? small[small.length - 1] : 1;
      }
      used.add(i);
      const prev = found.get(best.p.id);
      if (prev) { prev.qty += qty; prev.score = Math.max(prev.score, best.s); prev.lines.push(line); }
      else found.set(best.p.id, { id: best.p.id, qty, score: best.s, lines: [line] });
    });

    // 결제 정보
    let total = null, date = null, approval = null, card = null;
    lines.forEach(line => {
      if (/(합\s*계|총\s*액|결제\s*금액|받을\s*금액|판매\s*금액|총\s*구매)/.test(line)) {
        const n = nums(line).filter(x => x >= 100);
        if (n.length) total = Math.max(total || 0, ...n);
      }
      const d = line.match(/(20\d{2})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})[일\s]*(\d{1,2}:\d{2}(:\d{2})?)?/);
      if (d && !date) date = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}${d[4] ? ' ' + d[4] : ''}`;
      const a = line.match(/승인\s*(번호|NO)?[^\d]{0,4}(\d{6,12})/i);
      if (a && !approval) approval = a[2];
      if (!card && /카드/.test(line) && !/할인/.test(line)) card = line.replace(/\s+/g, ' ').slice(0, 40);
    });

    return { items: [...found.values()], total, date, approval, card, lines };
  }

  /* ---------- 이미지 전처리 ---------- */
  function loadImage(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => res({ img, url });
      img.onerror = rej;
      img.src = url;
    });
  }
  function toCanvas(img, maxSide, gray) {
    const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    if (gray) {
      const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
      for (let i = 0; i < a.length; i += 4) {
        let v = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
        v = v > 150 ? 255 : v < 90 ? 0 : (v - 90) * 4.25;   // 대비 강화
        a[i] = a[i + 1] = a[i + 2] = v;
      }
      g.putImageData(d, 0, 0);
    }
    return c;
  }

  let tessPromise = null;
  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    if (!tessPromise) {
      tessPromise = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = tessPath('tesseract.min.js');
        s.onload = () => res(root.Tesseract);
        s.onerror = () => { tessPromise = null; rej(new Error('인식 엔진을 불러오지 못했습니다.')); };
        document.head.appendChild(s);
      });
    }
    return tessPromise;
  }

  // onProgress(0~1, 문구)
  async function recognize(file, onProgress) {
    const { img, url } = await loadImage(file);
    const ocrCanvas = toCanvas(img, 1800, true);
    const keep = toCanvas(img, 1280, false).toDataURL('image/jpeg', 0.72); // 담당자 확인용 사본
    onProgress && onProgress(0.05, '인식 엔진 준비 중…');
    const T = await loadTesseract();
    const r = await T.recognize(ocrCanvas, 'kor+eng', {
      workerPath: tessPath('worker.min.js'), corePath: tessPath(), langPath: tessPath(),
      logger: m => {
        if (!onProgress) return;
        if (m.status === 'recognizing text') onProgress(0.3 + m.progress * 0.7, '글자 읽는 중…');
        else if (/load|initializ/.test(m.status)) onProgress(0.05 + (m.progress || 0) * 0.25, '한국어 인식 데이터 내려받는 중… (처음 한 번)');
      },
    });
    return { text: r.data.text, imageDataUrl: keep, previewUrl: url };
  }

  async function compressOnly(file) {
    const { img, url } = await loadImage(file);
    return { imageDataUrl: toCanvas(img, 1280, false).toDataURL('image/jpeg', 0.72), previewUrl: url };
  }

  root.Receipt = { recognize, compressOnly, parseReceipt, _norm: norm };
  if (typeof module !== 'undefined') module.exports = root.Receipt;
})(typeof window !== 'undefined' ? window : globalThis);
