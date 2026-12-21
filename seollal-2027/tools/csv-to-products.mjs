#!/usr/bin/env node
/**
 * 카탈로그 상품 CSV → data/products.js
 *   node tools/csv-to-products.mjs data/products.csv
 *
 * CSV 열 (첫 줄은 제목):
 *   상품코드,분류,상품명,구성,판매가,사전예약가,판매구분,행사최소수량,행사단가,행사문구,한정수량,영수증표기
 *   - 판매구분: 사전예약/본판매/공통
 *   - 한정수량: Y 이면 매일 품절 업데이트 대상
 *   - 영수증표기: 영수증에 다르게 찍히는 이름 (여러 개면 | 로 구분)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2] || 'data/products.csv';
const text = fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, '');

function parseCsv(t) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

const [head, ...rows] = parseCsv(text);
const col = n => head.findIndex(h => h.trim() === n);
const num = v => { const n = Number(String(v || '').replace(/[^\d]/g, '')); return n || undefined; };
const ids = new Set();
const out = rows.map((r, i) => {
  const g = n => (r[col(n)] || '').trim();
  const id = g('상품코드');
  if (!id) throw new Error(`${i + 2}행: 상품코드가 비었습니다`);
  if (ids.has(id)) throw new Error(`${i + 2}행: 상품코드 ${id} 중복`);
  ids.add(id);
  const kind = g('판매구분');
  const p = { id, cat: g('분류'), name: g('상품명'), spec: g('구성'), price: num(g('판매가')),
    modes: /사전/.test(kind) ? ['pre'] : /본/.test(kind) ? ['main'] : ['pre', 'main'] };
  if (!p.price) throw new Error(`${i + 2}행: 판매가가 비었습니다`);
  const pre = num(g('사전예약가')); if (pre) p.prePrice = pre;
  const mq = num(g('행사최소수량'));
  if (mq || g('행사문구')) { p.promo = { minQty: mq || 1, label: g('행사문구') || `${mq}개 이상 구매 시 행사` }; const up = num(g('행사단가')); if (up) p.promo.unitPrice = up; }
  if (/^y/i.test(g('한정수량'))) p.limited = true;
  if (g('영수증표기')) p.aliases = g('영수증표기').split('|').map(s => s.trim()).filter(Boolean);
  return p;
});

const dest = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'products.js');
fs.writeFileSync(dest, `/* 통합 카탈로그 상품 목록 — ${path.basename(src)} 에서 생성 */\nwindow.PRODUCTS = ${JSON.stringify(out, null, 1)};\n`);
console.log(`${out.length}개 상품을 data/products.js 로 저장`);
