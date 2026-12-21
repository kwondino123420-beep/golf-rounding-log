#!/usr/bin/env node
/**
 * 매일 받는 품절 목록 → data/stock.js 갱신
 *
 *   node tools/soldout.mjs --out "발렌타인 17년, 와인 2본 세트" --low "S-L01"
 *   node tools/soldout.mjs --out-file today.txt          (한 줄에 하나: 상품코드 또는 상품명)
 *   node tools/soldout.mjs --reset                       (품절·소량 비우기)
 *
 * 상품명은 띄어쓰기·괄호가 달라도 가장 비슷한 상품으로 찾고, 애매하면 멈추고 알려 줍니다.
 * --add 를 붙이면 기존 품절 목록에 더하고, 없으면 오늘 목록으로 바꿉니다.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const load = f => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx); return ctx.window; };
const PRODUCTS = load('products.js').PRODUCTS;
const STOCK = load('stock.js').STOCK || { soldOut: [], low: [] };

const args = process.argv.slice(2);
const get = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const list = (v, file) => [
  ...(v ? v.split(/[,\n]/) : []),
  ...(file ? fs.readFileSync(file, 'utf8').split(/\n/) : []),
].map(s => s.trim()).filter(Boolean);

const norm = s => String(s).replace(/\[[^\]]*\]/g, '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
const bi = s => { const o = []; for (let i = 0; i < s.length - 1; i++) o.push(s.slice(i, i + 2)); return o; };
const dice = (a, b) => { const A = bi(a), B = bi(b); if (!A.length || !B.length) return a === b ? 1 : 0; const m = new Map(); A.forEach(x => m.set(x, (m.get(x) || 0) + 1)); let h = 0; B.forEach(x => { const c = m.get(x); if (c) { h++; m.set(x, c - 1); } }); return 2 * h / (A.length + B.length); };

function resolve(q) {
  const byCode = PRODUCTS.find(p => p.id.toLowerCase() === q.toLowerCase());
  if (byCode) return byCode;
  const n = norm(q);
  const scored = PRODUCTS.map(p => ({ p, s: norm(p.name).includes(n) || n.includes(norm(p.name)) ? 0.95 : dice(n, norm(p.name)) }))
    .sort((a, b) => b.s - a.s);
  const [a, b] = scored;
  if (!a || a.s < 0.5) throw new Error(`"${q}" — 맞는 상품을 찾지 못했습니다.`);
  if (b && a.s - b.s < 0.08) throw new Error(`"${q}" — 후보가 여럿입니다: ${a.p.id} ${a.p.name} / ${b.p.id} ${b.p.name}`);
  return a.p;
}

const reset = args.includes('--reset'), add = args.includes('--add');
const outQ = list(get('--out'), get('--out-file')), lowQ = list(get('--low'), get('--low-file'));
const errors = [];
const pick = qs => qs.map(q => { try { return resolve(q); } catch (e) { errors.push(e.message); return null; } }).filter(Boolean);
const outP = pick(outQ), lowP = pick(lowQ);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }

const soldOut = new Set(reset ? [] : add ? STOCK.soldOut : []);
outP.forEach(p => soldOut.add(p.id));
const low = new Set(reset ? [] : add ? STOCK.low : []);
lowP.forEach(p => low.add(p.id));
soldOut.forEach(id => low.delete(id));

const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const name = id => (PRODUCTS.find(p => p.id === id) || {}).name || '';
const body = `/* 품절 · 한정 수량 현황 — tools/soldout.mjs 로 생성 (${now} KST) */
window.STOCK = {
  updatedAt: '${now}',
  soldOut: [
${[...soldOut].map(id => `    '${id}',   // ${name(id)}`).join('\n')}
  ],
  low: [
${[...low].map(id => `    '${id}',   // ${name(id)}`).join('\n')}
  ],
};
`;
fs.writeFileSync(path.join(dir, 'stock.js'), body);
console.log(`품절 ${soldOut.size}건, 소량 ${low.size}건 반영 (${now})`);
[...soldOut].forEach(id => console.log('  품절', id, name(id)));
[...low].forEach(id => console.log('  소량', id, name(id)));
