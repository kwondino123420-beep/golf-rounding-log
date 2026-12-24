#!/usr/bin/env node
/**
 * 카탈로그 내보내기 파일(gs25_2027_1st_catalog.json) → data/products.js
 *   node tools/catalog-to-products.mjs gs25_2027_1st_catalog.json [--out data/products.js]
 *
 * - 통합 카탈로그(list 1)를 기준으로 상품을 만들고, 사전예약(list 0)에 같은 코드가 있으면
 *   사전예약가(prePrice)와 판매구분(modes)을 붙입니다. 사전예약에만 있는 상품은 modes ['pre'].
 * - 혜택 아이콘 번호(attached / attached_e)를 아래 BENEFITS 표로 행사 조건으로 바꿉니다.
 *   (아이콘 57종은 gs25mobile.com/2027_1st/icons/benefit_N.png 를 보고 옮겨 적은 것)
 * - "▶" 가 들어간 가격("69,900 ▶ 59,900")은 정상가(listPrice)와 판매가로 나눕니다.
 * - 주류 분류와 "한정수량" 아이콘 상품은 limited: true (매일 품절 업데이트 대상).
 * - 상품 설명에 "10개 이상 구매 시" 같은 문구가 있으면 promo.minQty 로 잡습니다.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const src = args.find(a => !a.startsWith('--'));
const out = (args.includes('--out') && args[args.indexOf('--out') + 1]) || 'data/products.js';
if (!src) { console.error('사용법: node tools/catalog-to-products.mjs <내보낸 json> [--out data/products.js]'); process.exit(1); }

const BONUS_FROM = '2027-01-20';   // "1월 20일부터" 아이콘
export const BENEFITS = {
  1: { kind: 'info', label: '냉장' }, 2: { kind: 'ship', min: 0 }, 3: { kind: 'bonus', buy: 5, free: 1, from: BONUS_FROM },
  4: { kind: 'info', label: '냉동' }, 5: { kind: 'bonus', buy: 10, free: 1 }, 6: { kind: 'bonus', buy: 8, free: 1 },
  7: { kind: 'bonus', buy: 5, free: 1 }, 8: { kind: 'bonus', buy: 4, free: 1 }, 9: { kind: 'bonus', buy: 3, free: 1, from: BONUS_FROM },
  10: { kind: 'bonus', buy: 3, free: 1 }, 11: { kind: 'bonus', buy: 7, free: 1 }, 12: { kind: 'bonus', buy: 9, free: 1 },
  13: { kind: 'bonus', buy: 7, free: 1, from: BONUS_FROM }, 14: { kind: 'bonus', buy: 9, free: 1, from: BONUS_FROM },
  15: { kind: 'info', label: '상온' }, 16: { kind: 'bonus', buy: 8, free: 1, from: BONUS_FROM }, 17: { kind: 'bonus', buy: 6, free: 1 },
  18: { kind: 'bonus', buy: 2, free: 1 }, 19: { kind: 'bonus', buy: 2, free: 1, from: BONUS_FROM }, 20: { kind: 'bonus', buy: 4, free: 1, from: BONUS_FROM },
  21: { kind: 'ship', min: 90 }, 22: { kind: 'discount', rate: 50 }, 23: { kind: 'ship', min: 30 }, 24: { kind: 'ship', min: 20 },
  25: { kind: 'ship', min: 21 }, 26: { kind: 'ship', min: 28 }, 27: { kind: 'discount', rate: 33 }, 28: { kind: 'ship', min: 70 },
  29: { kind: 'ship', min: 96 }, 30: { kind: 'ship', min: 5 }, 31: { kind: 'ship', min: 6 }, 32: { kind: 'ship', min: 4 },
  33: { kind: 'bonus', buy: 1, free: 1, from: BONUS_FROM }, 34: { kind: 'ship', min: 2 }, 35: { kind: 'ship', min: 12 },
  36: { kind: 'ship', min: 8 }, 37: { kind: 'ship', min: 7 }, 38: { kind: 'ship', min: 3 }, 39: { kind: 'limit' },
  40: { kind: 'discount', rate: 60 }, 41: { kind: 'discount', rate: 40 }, 42: { kind: 'discount', rate: 30 }, 43: { kind: 'discount', rate: 36 },
  44: { kind: 'bundle', qty: 2, price: 20000 }, 45: { kind: 'bonus', buy: 1, free: 1 }, 46: { kind: 'bonus', buy: 3, free: 1 },
  47: { kind: 'bonus', buy: 1, free: 1 }, 48: { kind: 'discount', rate: 50 }, 49: { kind: 'ship', min: 0 }, 50: { kind: 'limit' },
  51: { kind: 'bonus', buy: 10, free: 1 }, 52: { kind: 'bonus', buy: 7, free: 3 }, 53: { kind: 'bonus', buy: 3, free: 2 },
  54: { kind: 'bonus', buy: 3, free: 2 }, 55: { kind: 'ship', min: 3 }, 56: { kind: 'info', label: 'QR 행사' },
  57: { kind: 'bonus', buy: 10, free: 1, from: BONUS_FROM },
};

const CATS = {
  0: { 1: '정육/갈비', 2: '수산/과일/양곡', 3: '버섯/양곡/햄/간편식', 4: '통조림/식용유/김', 5: '위생/생활용품' },
  1: { 1: '정육/갈비', 2: '굴비/전복/멸치/김', 3: '과일/곶감/건과', 4: '수삼/더덕/버섯/양곡/꿀', 5: '햄/어묵/김치/간편식',
    6: '화과자/떡/한과', 7: '안주/스낵', 8: '통조림/식용유/참기름/김/즉석밥', 9: '위생/생활용품', 10: '양주/와인',
    11: '전통주/사케', 12: '음료', 13: '농협홍삼 한삼인', 14: '정관장', 15: '명절 건강 선물세트', 16: '맞춤형 건강기능식품',
    17: '뷰티', 18: '명품 화장품', 19: '골드&실버', 20: '오아/보아르', 21: '미닉스/루메나/실링팬', 22: '삼성가전',
    23: '안마용품', 24: '샤크닌자/로보락', 25: '생활&주방용품', 26: '레고', 27: '취미&여행용품' },
};
const LIQUOR = new Set(['양주/와인', '전통주/사케']);

const num = v => { const d = String(v ?? '').replace(/[^\d]/g, ''); return d ? Number(d) : 0; };
function parsePrice(v) {
  if (typeof v === 'number') return { price: v };
  const s = String(v ?? '').trim();
  if (s.includes('▶')) { const [a, b] = s.split('▶'); return { price: num(b), listPrice: num(a) }; }
  if (/\d/.test(s) && !/[가-힣]/.test(s.replace(/원/g, ''))) return { price: num(s) };
  return { price: 0, priceNote: s || '가격 문의' };       // 시세반영 등
}
const codes = s => String(s ?? '').split(',').map(x => x.trim()).filter(Boolean);
const clean = s => String(s ?? '').replace(/\r/g, '').trim();

const raw = JSON.parse(fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, ''));
const items = Array.isArray(raw) ? raw : raw.items;
if (!Array.isArray(items) || !items.length) { console.error('상품이 없습니다. 내보내기 파일을 확인해 주세요.'); process.exit(1); }

const pre = new Map(), main = new Map(), unknown = new Set();
for (const x of items) {
  if (!x || !x.code) continue;
  const list = Number(x._list), target = list === 0 ? pre : main;
  if (!target.has(x.code)) target.set(x.code, x);
}

function build(x, list) {
  const pp = parsePrice(x.price);
  const bcodes = codes(list === 0 ? (x.attached_e ?? x.attached) : x.attached);
  const bs = bcodes.map(c => { if (!BENEFITS[c]) unknown.add(c); return BENEFITS[c]; }).filter(Boolean);
  const cat = (CATS[list] || {})[x._class] || '기타';
  const desc = clean(x.description);
  const p = { id: String(x.code), cat, name: clean(x.name).replace(/\s*\n\s*/g, ' '), spec: desc.split('\n')[0].slice(0, 60), price: pp.price, modes: [list === 0 ? 'pre' : 'main'] };
  if (pp.priceNote) p.priceNote = pp.priceNote;
  const disc = bs.find(b => b.kind === 'discount');
  if (pp.listPrice && pp.listPrice > pp.price) p.listPrice = pp.listPrice;
  else if (disc && pp.price) p.listPrice = Math.round(pp.price / (disc.rate === 33 ? 2 / 3 : 1 - disc.rate / 100));
  const bonus = bs.find(b => b.kind === 'bonus');
  const bundle = bs.find(b => b.kind === 'bundle');
  const m = desc.match(/(\d+)\s*개\s*이상\s*(구매|구입|주문)/);
  const labels = [];
  if (bonus) labels.push(`${bonus.buy}+${bonus.free} 증정${bonus.from ? ' (1월 20일부터)' : ''}`);
  if (bundle) labels.push(`${bundle.qty}개 ${bundle.price.toLocaleString('ko-KR')}원`);
  if (m) labels.push(desc.slice(m.index, m.index + 40).split('\n')[0]);
  if (bonus || bundle || m) {
    p.promo = { label: labels.join(' · ') };
    if (bonus) p.promo.bonus = { buy: bonus.buy, free: bonus.free, ...(bonus.from ? { from: bonus.from } : {}) };
    if (m) p.promo.minQty = Number(m[1]);
    const d = desc.match(/개당\s*([\d,]+)\s*(천)?\s*원\s*할인/);
    if (m && d && pp.price) { const off = num(d[1]) * (d[2] ? 1000 : 1); if (off < pp.price) p.promo.unitPrice = pp.price - off; }
  }
  const ship = bs.find(b => b.kind === 'ship');
  if (ship) p.freeShip = ship.min;
  const info = bs.filter(b => b.kind === 'info' && b.label !== 'QR 행사').map(b => b.label);
  if (info.length) p.keep = info.join('·');
  if (bs.some(b => b.kind === 'limit') || LIQUOR.has(cat)) p.limited = true;
  if (x.picture) p.img = `https://gs25mobile.com/2027_1st/goods/${x.picture}`;

  return p;
}

const products = [];
for (const [code, x] of main) {
  const p = build(x, 1);
  if (pre.has(code)) {
    const q = build(pre.get(code), 0);
    p.modes = ['pre', 'main'];
    if (q.price && q.price !== p.price) p.prePrice = q.price;
    // 사전예약 혜택(attached_e)이 통합과 다르면 사전예약 화면에서 쓸 조건을 따로 둠
    if (JSON.stringify(q.promo || null) !== JSON.stringify(p.promo || null)) p.prePromo = q.promo || null;
    if (q.freeShip !== p.freeShip) p.preFreeShip = q.freeShip ?? null;
    if (q.limited) p.limited = true;
  }
  products.push(p);
}
for (const [code, x] of pre) if (!main.has(code)) products.push(build(x, 0));

/* 교차증정: 묶음 안의 상품을 섞어 담아도 합계 수량으로 증정합니다.
 * 상품 API 에는 없고 E-Book 지면 배너에만 있는 조건이라 여기에 적습니다. 카탈로그가 바뀌면 지면을 확인하세요. */
const CROSS = [
  { group: '한우 교차', codes: ['08-05', '08-06', '08-07', '08-08'],
    main: { buy: 5, free: 1, from: BONUS_FROM }, pre: { buy: 2, free: 1 } },
];
for (const c of CROSS) for (const p of products.filter(p => c.codes.includes(p.id))) {
  const make = b => ({ label: `${b.buy}+${b.free} 교차증정${b.from ? ' (1월 20일부터)' : ''}`, bonus: { ...b, group: c.group } });
  if (p.modes.includes('main')) p.promo = make(c.main);
  if (p.modes.includes('pre')) p.prePromo = make(c.pre);
}

const head = `/* =====================================================================
 * 상품 목록 — '27 설 통합 카탈로그 (+ 사전예약)
 * 자동 생성: node tools/catalog-to-products.mjs ${src.split(/[\\/]/).pop()}
 * 생성 시각: ${new Date().toISOString()}  ·  ${products.length}개 (통합 ${main.size} / 사전예약 ${pre.size})
 * 필드 설명은 tools/catalog-to-products.mjs 와 README 참고. 직접 고치지 말고 다시 생성하세요.
 * ===================================================================== */
`;
fs.writeFileSync(out, head + 'window.PRODUCTS = ' + JSON.stringify(products, null, 0).replace(/\},\{/g, '},\n{') + ';\n');
console.log(`${out} 저장: ${products.length}개 (통합 ${main.size}, 사전예약 ${pre.size}, 둘 다 ${[...main.keys()].filter(k => pre.has(k)).length})`);
console.log(`  행사: N+M ${products.filter(p => p.promo && p.promo.bonus).length} · 최소수량 ${products.filter(p => p.promo && p.promo.minQty).length} · 한정 ${products.filter(p => p.limited).length} · 가격문의 ${products.filter(p => p.priceNote).length}`);
if (unknown.size) console.log('  ⚠ 표에 없는 혜택 아이콘 번호:', [...unknown].join(', '), '— BENEFITS 에 추가 필요');
