/* =====================================================================
 * 영수증 매칭 (담당자 전용)
 *  모아 둔 영수증 사진을 올리면 글자를 읽어, 주문서의 '영수증 번호 5자리'와 맞춥니다.
 *  파일 앞부분의 matchReceipt 는 화면 없이도 시험할 수 있게 분리했습니다.
 * ===================================================================== */
(function (root) {
  // orders: [{orderId, receiptNo, total}], text: 사진에서 읽은 글자
  function matchReceipt(text, orders) {
    const lines = String(text || '').split(/\r?\n/).filter(s => s.trim());
    const amounts = (String(text || '').match(/\d[\d,]*/g) || []).map(x => Number(x.replace(/,/g, '')));
    const hits = orders.map(o => {
      let score = 0;
      lines.forEach((line, i) => {
        // 금액(쉼표)과 날짜는 번호 후보에서 뺌
        const clean = line.replace(/\d{1,3}(,\d{3})+/g, ' ').replace(/20\d{2}[-./]\d{1,2}[-./]\d{1,2}/g, ' ');
        (clean.match(/\d+/g) || []).forEach(run => {
          // 5자리 그대로면 가장 확실, 더 긴 번호의 앞 5자리면 그다음. 영수증 윗부분일수록 가산
          const base = run === o.receiptNo ? 3 : run.length > 5 && run.startsWith(o.receiptNo) ? 2 : 0;
          if (base) score = Math.max(score, base + (i < lines.length * 0.4 ? 0.5 : 0));
        });
      });
      if (score && o.total && amounts.includes(o.total)) score += 2;
      return { order: o, score };
    }).filter(h => h.score).sort((a, b) => b.score - a.score);
    const sure = hits.length && (hits.length === 1 || hits[0].score > hits[1].score);
    return { orderId: sure ? hits[0].order.orderId : '', candidates: hits.map(h => h.order.orderId) };
  }

  function parseCsv(s) {
    const rows = []; let row = [], v = '', q = false;
    s = String(s).replace(/^\ufeff/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(v); v = ''; }
      else if (c === '\n') { row.push(v); rows.push(row); row = []; v = ''; }
      else if (c !== '\r') v += c;
    }
    if (v || row.length) { row.push(v); rows.push(row); }
    return rows;
  }
  // 시트 '주문' 탭을 CSV 로 내려받은 것, 또는 내역서의 CSV 를 읽음
  function ordersFromCsv(text) {
    const [head, ...rows] = parseCsv(text);
    const col = n => (head || []).findIndex(h => h.trim() === n);
    const id = col('주문번호'), no = col('영수증번호');
    if (id < 0 || no < 0) throw new Error('주문번호 · 영수증번호 열이 없습니다.');
    const seen = new Map();
    rows.forEach(r => {
      const receiptNo = String(r[no] || '').replace(/\D/g, '');
      if (!r[id] || !receiptNo || seen.has(r[id])) return;
      seen.set(r[id], { orderId: r[id], receiptNo: receiptNo.padStart(5, '0'), name: r[col('보내는분')] || '', store: r[col('점포')] || '',
        total: Number(String(r[col('합계')] || '').replace(/\D/g, '')) });
    });
    return [...seen.values()];
  }

  /* ---------- 압축 파일 (무압축 ZIP, 외부 라이브러리 없음) ---------- */
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(files) {   // [{name, data: Uint8Array}]
    const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
    const le = a => { const out = []; a.forEach(([v, n]) => { for (let i = 0; i < n; i++) out.push((v >>> (8 * i)) & 255); }); return new Uint8Array(out); };
    files.forEach(f => {
      const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
      const com = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x21, 2], [crc, 4], [n, 4], [n, 4], [name.length, 2], [0, 2]];
      parts.push(le([[0x04034b50, 4], ...com]), name, f.data);
      dir.push(le([[0x02014b50, 4], [20, 2], ...com, [0, 2], [0, 2], [0, 2], [0, 4], [off, 4]]), name);
      off += 30 + name.length + n;
    });
    const size = dir.reduce((a, b) => a + b.length, 0);
    return new Blob([...parts, ...dir, le([[0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [size, 4], [off, 4], [0, 2]])], { type: 'application/zip' });
  }

  root.Match = { matchReceipt, parseCsv, ordersFromCsv, zip };
  if (typeof module !== 'undefined') module.exports = root.Match;
  if (!root.document) return;

  /* ================= 화면 ================= */
  const C = root.CONFIG || {};
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let orders = [], photos = [];   // photos: {image, orderId, text, saved}

  const post = async body => (await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })).json();
  const msg = (t, el = '#msg') => { $(el).textContent = t; };

  function setOrders(list) {
    orders = list;
    msg(orders.length ? `영수증 번호가 있는 주문 ${orders.length}건을 불러왔습니다.` : '영수증 번호가 있는 주문이 없습니다.');
    photos.forEach(p => { if (!p.saved) Object.assign(p, matchReceipt(p.text, orders)); });
    draw();
  }
  const label = o => `${o.receiptNo} · ${o.name} ${o.store} · ${(o.total || 0).toLocaleString('ko-KR')}원 · ${o.orderId}`;
  function draw() {
    $('#list').innerHTML = photos.map((p, i) => `<div class="card mrow">
      <a href="${p.url}" target="_blank" rel="noopener"><img src="${p.url}" alt="영수증 ${i + 1}"></a>
      <div><span class="status ${p.orderId ? 'paid' : 'unpaid'}">${p.saved ? '저장됨' : p.orderId ? '매칭됨' : '직접 골라 주세요'}</span>
        <select class="in" data-i="${i}" ${p.saved ? 'disabled' : ''}><option value="">(주문 선택)</option>${orders.map(o =>
          `<option value="${esc(o.orderId)}" ${o.orderId === p.orderId ? 'selected' : ''}>${esc(label(o))}</option>`).join('')}</select></div></div>`).join('');
    document.querySelectorAll('select[data-i]').forEach(s => s.onchange = () => { photos[+s.dataset.i].orderId = s.value; draw(); });
    const matched = new Set(photos.filter(p => p.orderId).map(p => p.orderId));
    const missing = orders.filter(o => !matched.has(o.orderId) && !o.hasPhoto);
    $('#missing').innerHTML = orders.length && photos.length && missing.length
      ? `<div class="notice warn" style="display:block"><b>사진이 아직 없는 주문 ${missing.length}건</b><br>${missing.map(o => esc(label(o))).join('<br>')}</div>` : '';
    const n = photos.filter(p => p.orderId && !p.saved).length;
    $('#zip').disabled = !photos.some(p => p.orderId);
    $('#upload').disabled = !n || !C.endpoint || !$('#key').value;
  }

  $('#csv').onchange = async e => {
    try { setOrders(ordersFromCsv(await e.target.files[0].text())); } catch (err) { msg(err.message); }
  };
  $('#load').onclick = async () => {
    if (!C.endpoint) return msg('주문 저장 주소(endpoint)가 설정되지 않았습니다. 아래 CSV 로 불러오세요.');
    try { const j = await post({ action: 'pending', key: $('#key').value }); if (!j.ok) return msg(j.error); setOrders(j.orders); }
    catch (e) { msg('시트에 연결하지 못했습니다.'); }
  };
  $('#photos').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (let i = 0; i < files.length; i++) {
      msg(`사진 읽는 중 ${i + 1} / ${files.length}…`, '#prog');
      let p;
      try { const r = await root.Receipt.recognize(files[i]); p = { image: r.imageDataUrl, url: r.previewUrl, text: r.text }; }
      catch (err) { try { const c = await root.Receipt.compressOnly(files[i]); p = { image: c.imageDataUrl, url: c.previewUrl, text: '' }; } catch (e2) { continue; } }
      photos.push(Object.assign(p, matchReceipt(p.text, orders)));
      draw();
    }
    msg(`사진 ${photos.length}장 · 자동 매칭 ${photos.filter(p => p.orderId).length}장`, '#prog');
  };
  $('#upload').onclick = async () => {
    $('#upload').disabled = true;
    for (const p of photos.filter(x => x.orderId && !x.saved)) {
      try { const j = await post({ action: 'attach', key: $('#key').value, orderId: p.orderId, image: p.image }); if (!j.ok) { msg(j.error, '#prog'); break; } p.saved = true; }
      catch (e) { msg('저장 중 연결이 끊겼습니다. 다시 눌러 주세요.', '#prog'); break; }
      draw();
    }
    draw();
  };
  $('#zip').onclick = () => {
    const used = {}, files = [], rows = [['파일명', '영수증번호', '주문번호', '보내는분', '점포', '합계']];
    photos.filter(p => p.orderId).forEach(p => {
      const o = orders.find(x => x.orderId === p.orderId);
      used[o.orderId] = (used[o.orderId] || 0) + 1;
      const name = `${o.receiptNo}_${o.orderId}${used[o.orderId] > 1 ? '_' + used[o.orderId] : ''}.jpg`;
      files.push({ name, data: Uint8Array.from(atob(p.image.split(',')[1]), c => c.charCodeAt(0)) });
      rows.push([name, o.receiptNo, o.orderId, o.name, o.store, o.total]);
    });
    const csv = '\ufeff' + rows.map(r => r.map(v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`).join(',')).join('\r\n');
    files.push({ name: '매칭결과.csv', data: new TextEncoder().encode(csv) });
    const a = document.createElement('a'); a.href = URL.createObjectURL(zip(files)); a.download = '영수증_매칭.zip';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };
  $('#key').oninput = draw;
})(typeof window !== 'undefined' ? window : globalThis);
