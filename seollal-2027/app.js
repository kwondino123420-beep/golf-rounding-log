/* =====================================================================
 * '27 설 명절 특판 온라인 주문접수
 *
 *  흐름 A (사전 결제 Y): 시작 → 영수증 첨부·자동 인식 → 상품 확인 → 발신인·수신인 → 확인 → 완료
 *  흐름 B (결제 전  N): 시작 → 주문인 정보 → 상품 선택 → 받는 분 → 확인 → 완료
 * ===================================================================== */
(function () {
  const C = window.CONFIG, ALL = window.PRODUCTS || [];
  const $ = (s, el = document) => el.querySelector(s);
  const app = $('#app');
  const qs = new URLSearchParams(location.search);
  const PREVIEW = qs.get('preview') === '1';            // 기간 제한 무시 (사전 점검용)
  const STORE = qs.get('store') || C.storeName || '';

  const FLOWS = {
    paid:  ['start', 'receipt', 'products', 'people', 'confirm', 'done'],
    order: ['start', 'sender', 'products', 'recipient', 'confirm', 'done'],
  };

  /* ---------------- 상태 ---------------- */
  const LS_SENDER = 'seollal27.sender', LS_BOOK = 'seollal27.book', SS_STATE = 'seollal27.state';
  const blankRecipient = () => ({ name: '', phone: '', zip: '', addr1: '', addr2: '', memo: '' });
  let stock = { updatedAt: '', soldOut: new Set(), low: new Set() };
  let S = loadState() || freshState();

  function freshState(keepSender) {
    return {
      mode: pickMode(),
      flow: null,
      step: 'start',
      sender: keepSender || readLS(LS_SENDER) || { store: STORE, name: '', phone: '', email: '' },
      recipient: blankRecipient(),
      cart: {},                 // id → qty
      ocrIds: [],               // 영수증에서 자동 인식된 상품
      receipt: null,            // {imageDataUrl, total, date, approval, card, text}
      receiptNo: '',            // 영수증 상단 번호 5자리 (사진을 못 찍는 점포용)
      q: '', cat: '전체',
      result: null,
    };
  }
  function loadState() {
    try { const s = JSON.parse(sessionStorage.getItem(SS_STATE)); if (s && s.step) return s; } catch (e) {}
    return null;
  }
  function save() {
    try {
      // 영수증 이미지가 크면 세션 저장에서 제외 (새로고침 시 재첨부)
      const copy = Object.assign({}, S, { receipt: S.receipt ? Object.assign({}, S.receipt, { imageDataUrl: S.receipt.imageDataUrl && S.receipt.imageDataUrl.length < 1.5e6 ? S.receipt.imageDataUrl : null, previewUrl: null }) : null });
      sessionStorage.setItem(SS_STATE, JSON.stringify(copy));
    } catch (e) {}
  }
  function readLS(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------------- 카탈로그 · 기간 ---------------- */
  function modeStatus(m) {
    const now = Date.now(), s = Date.parse(m.orderStart), e = Date.parse(m.orderEnd);
    if (now < s) return 'soon';
    if (now > e) return 'closed';
    return 'open';
  }
  function pickMode() {
    const want = qs.get('type');
    if (want && C.modes[want]) return want;
    const d = C.defaultMode || 'main';
    if (modeStatus(C.modes[d]) === 'open') return d;
    const open = Object.keys(C.modes).find(k => modeStatus(C.modes[k]) === 'open');
    return open || d;
  }
  const M = () => C.modes[S.mode];
  const canOrder = () => PREVIEW || modeStatus(M()) === 'open';

  function products() { return ALL.filter(p => (p.modes || ['main']).includes(S.mode)); }
  const byId = id => ALL.find(p => p.id === id);
  function basePrice(p) { return S.mode === 'pre' && p.prePrice ? p.prePrice : p.price; }
  // 사전예약과 통합 카탈로그는 같은 상품이라도 증정 조건이 다를 수 있음 (prePromo / preFreeShip)
  const promoOf = p => S.mode === 'pre' && p.prePromo !== undefined ? p.prePromo : p.promo;
  const shipOf = p => S.mode === 'pre' && p.preFreeShip !== undefined ? p.preFreeShip : p.freeShip;
  function unitPrice(p, qty) {
    const pr = promoOf(p); if (pr && pr.unitPrice && qty >= (pr.minQty || 1)) return pr.unitPrice;
    return basePrice(p);
  }
  // N+M 증정 (기존 추석 사이트 BENEFITS 의 bonus 와 같은 개념): promo.bonus = { buy: 4, free: 1 }
  const bonusOf = p => (promoOf(p) && promoOf(p).bonus) || null;
  const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // 한국 날짜
  const bonusLive = b => !!b && (!b.from || today() >= b.from);
  const bonusText = b => `${b.buy}+${b.free}`;
  /* 1주문 최소 수량: 행사 조건(minQty)이나 'N개 이상 구매 시 무료배송'(shipOf) 중 큰 값 */
  function minQty(p) {
    if (S.flow === 'paid') return 1;
    const sh = shipOf(p) || 0;
    return Math.max((promoOf(p) && promoOf(p).minQty) || 1, sh || 1);
  }
  const isOut = id => stock.soldOut.has(id);
  // 무료배송 조건 안내: freeShip 0 = 조건 없이 무료, N = N개 이상 무료, 없음 = 카탈로그에 무료배송 표시 없음
  function shipNotice(p, qty) {
    const n = shipOf(p);
    if (n == null) return '무료배송 상품이 아닙니다 (택배비가 따로 들 수 있음)';
    if (n <= 1) return '';
    if (S.flow !== 'paid') return `${n}개 미만은 무료배송이 안 되어, ${n}개부터 주문할 수 있습니다`;
    return qty && qty < n ? `${n}개 미만이라 무료배송이 안 됩니다 (택배비가 따로 들 수 있음)` : `${n}개 이상 구매 시에만 무료배송`;
  }

  // 교차증정(bonus.group)은 같은 묶음에 담은 수량을 합쳐서 계산
  const groupQty = g => Object.keys(S.cart).reduce((a, id) => {
    const p = byId(id), b = p && bonusOf(p); return b && b.group === g ? a + S.cart[id] : a; }, 0);

  function cartLines() {
    const left = {};   // 묶음별로 아직 나눠 주지 않은 증정 수량
    return Object.keys(S.cart).filter(id => S.cart[id] > 0 && byId(id)).map(id => {
      const p = byId(id), qty = S.cart[id], up = unitPrice(p, qty);
      const b = bonusOf(p), unit = b ? b.buy + b.free : 0;
      // 1주문 1수령인이라 '주문 수량 = 받는 분 수량' — 기존 사이트의 증정 기준 논란이 없음
      const total = b && b.group ? groupQty(b.group) : qty;
      let free = bonusLive(b) && S.flow !== 'paid' ? Math.floor(total / unit) * b.free : 0;
      if (b && b.group) {
        if (left[b.group] === undefined) left[b.group] = free;
        free = Math.min(qty, left[b.group]); left[b.group] -= free;
      }
      const toNext = bonusLive(b) ? (unit - (total % unit)) % unit : 0;
      return { id, p, qty, up, free, paidQty: qty - free, toNext, bonus: b,
        amount: up * (qty - free), saved: up * free, promo: up !== basePrice(p) || free > 0 };
    });
  }
  const cartTotal = () => cartLines().reduce((a, l) => a + l.amount, 0);
  const cartCount = () => cartLines().reduce((a, l) => a + l.qty, 0);

  /* ---------------- 품절 (파일 + 시트) ---------------- */
  function applyStock(src) {
    if (!src) return;
    (src.soldOut || []).forEach(id => stock.soldOut.add(String(id).trim()));
    (src.low || []).forEach(id => stock.low.add(String(id).trim()));
    if (src.updatedAt && (!stock.updatedAt || src.updatedAt > stock.updatedAt)) stock.updatedAt = src.updatedAt;
  }
  applyStock(window.STOCK);
  async function refreshStock() {
    if (!C.endpoint) return;
    try {
      const r = await fetch(C.endpoint + '?action=stock&t=' + Date.now());
      const j = await r.json();
      if (j && j.ok) { applyStock(j); render(); }
    } catch (e) { /* 시트 연결 실패 시 파일 값만 사용 */ }
  }

  /* ---------------- 유틸 ---------------- */
  const won = n => (Number(n) || 0).toLocaleString('ko-KR') + '원';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 주문 기간은 휴대폰 시간대와 상관없이 한국 시간으로 보여 줌
  const fmtDate = iso => { const d = new Date(Date.parse(iso) + 9 * 3600e3); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${'일월화수목금토'[d.getUTCDay()]}) ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
  const phoneFmt = v => { const d = String(v).replace(/\D/g, '').slice(0, 11); return d.length < 4 ? d : d.length < 8 ? d.slice(0, 3) + '-' + d.slice(3) : d.slice(0, 3) + '-' + d.slice(3, d.length - 4) + '-' + d.slice(-4); };
  const validPhone = v => /^01[016789]-?\d{3,4}-?\d{4}$/.test(String(v).trim());
  const validEmail = v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const phoneInput = (name, v) => `<input class="in" name="${name}" value="${esc(v)}" type="tel" inputmode="numeric" maxlength="13" data-phone placeholder="숫자만 입력 (01012345678)">`;
  // 전화번호 칸에는 숫자만 받고 하이픈은 자동으로 넣음
  document.addEventListener('input', e => { const t = e.target; if (t.matches && t.matches('[data-phone]')) t.value = phoneFmt(t.value); });
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }

  function go(step) { S.step = step; save(); render(); window.scrollTo(0, 0); }
  function nextStep() { const f = FLOWS[S.flow]; go(f[f.indexOf(S.step) + 1]); }
  function prevStep() { const f = FLOWS[S.flow]; const i = f.indexOf(S.step); go(i > 0 ? f[i - 1] : 'start'); }

  /* ================================================================
   * 렌더
   * ================================================================ */
  function render() {
    const mb = $('#modeBadge');
    mb.textContent = M().label; mb.className = 'mode-badge ' + S.mode;
    const steps = $('#steps');
    if (S.flow && S.step !== 'start') {
      const f = FLOWS[S.flow], i = f.indexOf(S.step);
      steps.innerHTML = f.slice(1).map((_, k) => `<i class="${k < i ? 'on' : ''}"></i>`).join('');
    } else steps.innerHTML = '';
    document.querySelectorAll('.bar').forEach(b => b.remove());
    ({ start: vStart, receipt: vReceipt, sender: vSender, products: vProducts, recipient: vRecipient, people: vPeople, confirm: vConfirm, done: vDone }[S.step] || vStart)();
  }

  function bottomBar(inner) {
    const b = document.createElement('div');
    b.className = 'bar'; b.innerHTML = `<div class="bar-in">${inner}</div>`;
    document.body.appendChild(b);
    return b;
  }

  /* ---------- 0. 시작: 카탈로그 구분 + 사전 결제 여부 ---------- */
  function vStart() {
    const tabs = Object.values(C.modes).map(m => {
      const st = modeStatus(m);
      const stTxt = { open: '주문 가능', soon: '오픈 예정', closed: '마감' }[st];
      return `<button class="tab ${m.key} ${S.mode === m.key ? 'on' : ''}" data-mode="${m.key}">
        <b>${esc(m.label)}</b><small>${esc(m.title)}</small><span class="st ${st}">${stTxt}</span></button>`;
    }).join('');
    const m = M(), st = modeStatus(m);
    const cards = (m.cards || []).map(c => `<span class="chip ${S.mode === 'pre' ? 'gold' : ''}">${esc(c.name)} · ${esc(c.benefit)}</span>`).join('');
    let gate = '';
    if (!PREVIEW && st === 'soon') gate = `<div class="notice info"><b>오픈 예정</b><span>${esc(m.label)} 주문은 ${fmtDate(m.orderStart)}부터 받습니다.</span></div>`;
    if (!PREVIEW && st === 'closed') gate = `<div class="notice warn"><b>주문 마감</b><span>${esc(m.label)} 주문 기간이 끝났습니다. 이미 결제하신 분은 영수증으로 배송 정보만 등록할 수 있습니다.</span></div>`;
    if (PREVIEW) gate = `<div class="notice gold"><b>미리보기</b><span>주문 기간 제한 없이 화면을 점검하는 모드입니다.</span></div>`;

    app.innerHTML = `
      <h1>${esc(C.season)} 선물,<br>여기서 바로 주문하세요</h1>
      <p class="sub">${esc(STORE)} 특판 · ${esc(C.team)}</p>

      <div class="tabs" role="tablist" aria-label="카탈로그 선택">${tabs}</div>

      <div class="card">
        <div class="sec-t"><h2>${esc(m.title)}</h2><a href="${esc(m.catalogUrl)}" target="_blank" rel="noopener" class="btn sm ghost">카탈로그 보기</a></div>
        <dl class="period">
          <dt>주문 기간</dt><dd>${fmtDate(m.orderStart)} ~ ${fmtDate(m.orderEnd)}</dd>
          <dt>배송</dt><dd>${esc(m.shipNote || '')}</dd>
        </dl>
        ${cards ? `<div class="cards-list" aria-label="제휴 카드사">${cards}</div>` : ''}
        ${m.notice ? `<p class="muted" style="margin:10px 0 0;font-size:14px">${esc(m.notice)}</p>` : ''}
      </div>

      ${gate}

      <div class="notice gold"><b>꼭 확인</b><ul>
        <li><b>1주문 = 받는 분 1명</b>입니다. 여러 곳에 보내시면 받는 분마다 주문을 나눠 주세요.</li>
        <li><b>“N개↑ 무료배송” 상품은 N개 미만이면 무료배송이 안 됩니다.</b> 주문하실 때는 N개부터 담깁니다.</li>
        <li>주류 등 한정 수량 상품은 조기 품절될 수 있습니다.${stock.updatedAt ? ` <small>(품절 현황 ${esc(stock.updatedAt)} 기준)</small>` : ''}</li>
      </ul></div>

      <p class="ask">상품 결제를 이미 하셨나요?</p>
      <div class="yn">
        <button class="y" data-flow="paid"><span class="ic">Y</span><span><b>네, 결제했어요</b><small>영수증 번호를 입력합니다. 사진을 올리면 상품이 자동 입력됩니다</small></span></button>
        <button class="n" data-flow="order" ${canOrder() ? '' : 'disabled'}><span class="ic">N</span><span><b>아니요, 주문부터 할게요</b><small>주문인 정보 입력 후 상품을 고릅니다</small></span></button>
      </div>
      <p class="foot">문의 ${esc(C.contact || '담당 OFC')} · 입력하신 정보는 주문 처리에만 사용됩니다.</p>`;

    app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
      if (S.mode !== b.dataset.mode && cartCount() && !confirm('카탈로그를 바꾸면 담은 상품이 비워집니다. 바꿀까요?')) return;
      if (S.mode !== b.dataset.mode) { S.cart = {}; S.ocrIds = []; }
      S.mode = b.dataset.mode; save(); render();
    });
    app.querySelectorAll('[data-flow]').forEach(b => b.onclick = () => {
      if (S.flow !== b.dataset.flow) { S.cart = {}; S.ocrIds = []; S.receipt = null; }
      S.flow = b.dataset.flow; nextStep();
    });
  }

  /* ---------- A1. 영수증 첨부 · 자동 인식 ---------- */
  function vReceipt() {
    const r = S.receipt;
    app.innerHTML = `
      <h1>영수증을 확인할게요</h1>
      <p class="sub">영수증 번호는 꼭 입력해 주세요. 사진은 찍을 수 있을 때만 올리시면 됩니다.</p>
      <div class="card"><label class="f" style="margin:0"><span>영수증 번호 상단 5자리<em>*</em></span>
        <input class="in rno" id="rno" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="숫자 5자리" value="${esc(S.receiptNo)}"></label>
        <small class="muted">영수증은 버리지 말고 담당자에게 전해 주세요. 사진 촬영이 안 되는 점포는 번호만 입력하면 됩니다.</small></div>
      <h2 style="margin-top:18px">영수증 사진 <small class="muted">(선택)</small></h2>
      ${r ? receiptCard(r) : `
      <div id="drop">
        <label class="drop">
          <input type="file" accept="image/*" capture="environment" id="file">
          <span class="big">📷</span><b>카메라로 영수증 찍기</b>
          <small class="muted">영수증 전체가 나오게, 평평하고 밝은 곳에서 찍어 주세요</small>
        </label>
        <label class="btn ghost pick">앨범에서 사진 고르기<input type="file" accept="image/*" id="filePick" hidden></label>
      </div>`}
      <div id="ocrState"></div>
      <div class="notice info" style="margin-top:14px"><b>안내</b><span>인식은 휴대폰 안에서 처리됩니다. 인식이 틀려도 다음 화면에서 고칠 수 있습니다.</span></div>
      <div class="actions"><button class="btn ghost" id="back">이전</button>
        <button class="btn pri" id="next">${r ? '상품 확인하기' : '사진 없이 상품 담기'}</button></div>`;
    $('#rno').oninput = e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 5); S.receiptNo = e.target.value; save(); };
    $('#back').onclick = prevStep;
    $('#next').onclick = () => {
      if (!/^\d{5}$/.test(S.receiptNo || '')) { $('#rno').focus(); return toast('영수증 번호 5자리를 입력해 주세요.'); }
      nextStep();
    };
    ['#file', '#filePick'].forEach(sel => {
      const f = $(sel);
      if (f) f.onchange = () => f.files[0] && runOcr(f.files[0]);
    });
    const again = $('#again');
    if (again) again.onclick = () => { S.receipt = null; S.cart = {}; S.ocrIds = []; save(); render(); };
  }

  function receiptCard(r) {
    const sum = cartTotal();
    const match = r.total ? (r.total === sum ? `<span class="match ok">일치</span>` : `<span class="match ng">차이 ${won(Math.abs(r.total - sum))}</span>`) : '';
    return `<div class="card"><div class="rprev">
      ${r.previewUrl || r.imageDataUrl ? `<img src="${r.previewUrl || r.imageDataUrl}" alt="첨부한 영수증">` : '<div></div>'}
      <div><dl class="kv">
        <dt>인식 상품</dt><dd>${S.ocrIds.length}종 ${cartCount()}개</dd>
        <dt>영수증 합계</dt><dd>${r.total ? won(r.total) : '<span class="muted">읽지 못함</span>'} ${match}</dd>
        <dt>결제일시</dt><dd>${esc(r.date || '-')}</dd>
        <dt>승인번호</dt><dd>${esc(r.approval || '-')}</dd>
      </dl>
      <button class="link" id="again" style="margin-top:8px">다른 사진으로 다시</button></div></div>
      ${r.text ? `<details class="raw" style="margin-top:10px"><summary>읽은 글자 보기</summary><pre>${esc(r.text)}</pre></details>` : ''}
      ${!S.ocrIds.length ? `<div class="notice warn" style="margin:12px 0 0"><span>상품을 자동으로 찾지 못했습니다. 다음 화면에서 영수증을 보며 직접 담아 주세요.</span></div>` : ''}
    </div>`;
  }

  async function runOcr(file) {
    const st = $('#ocrState');
    const drop = $('#drop'); if (drop) drop.style.display = 'none';
    st.innerHTML = `<div class="card"><b id="ocrMsg">사진 준비 중…</b><div class="prog"><i id="ocrBar"></i></div><small class="muted">처음에는 한국어 인식 데이터를 받느라 20~30초 걸릴 수 있습니다.</small>
      <div style="margin-top:10px"><button class="link" id="skipOcr">인식 건너뛰고 직접 입력</button></div></div>`;
    let skipped = false;
    $('#skipOcr').onclick = async () => {
      skipped = true;
      const c = await Receipt.compressOnly(file);
      S.receipt = { imageDataUrl: c.imageDataUrl, previewUrl: c.previewUrl, text: '', total: null, date: null, approval: null, card: null };
      S.ocrIds = []; save(); render();
    };
    try {
      const r = await Receipt.recognize(file, (p, msg) => {
        const bar = $('#ocrBar'), m = $('#ocrMsg');
        if (bar) bar.style.width = Math.round(p * 100) + '%';
        if (m) m.textContent = msg;
      });
      if (skipped) return;
      const parsed = Receipt.parseReceipt(r.text, products(), id => {
        const p = byId(id); return [...new Set([basePrice(p), p.price, p.prePrice, p.promo && p.promo.unitPrice, p.prePromo && p.prePromo.unitPrice].filter(Boolean))];
      });
      S.cart = {}; S.ocrIds = [];
      parsed.items.forEach(it => { S.cart[it.id] = it.qty; S.ocrIds.push(it.id); });
      S.receipt = { imageDataUrl: r.imageDataUrl, previewUrl: r.previewUrl, text: r.text, total: parsed.total, date: parsed.date, approval: parsed.approval, card: parsed.card };
      save(); render();
      toast(parsed.items.length ? `상품 ${parsed.items.length}종을 찾았습니다. 꼭 확인해 주세요.` : '상품을 찾지 못했습니다. 직접 담아 주세요.');
    } catch (e) {
      if (skipped) return;
      const c = await Receipt.compressOnly(file).catch(() => null);
      S.receipt = c ? { imageDataUrl: c.imageDataUrl, previewUrl: c.previewUrl, text: '', total: null } : null;
      save(); render();
      toast('자동 인식에 실패했습니다. 다음 화면에서 직접 담아 주세요.');
    }
  }

  /* ---------- B1. 주문인 정보 ---------- */
  function senderFields(title) {
    const s = S.sender;
    return `<div class="card"><h2>${title}</h2>
      <label class="f"><span>점포명</span><input class="in" name="store" value="${esc(s.store)}" placeholder="예: LG 트윈타워점"></label>
      <label class="f"><span>이름<em>*</em></span><input class="in" name="name" value="${esc(s.name)}" autocomplete="name"></label>
      <label class="f"><span>연락처<em>*</em></span>${phoneInput('phone', s.phone)}</label>
      <label class="f"><span>이메일 <small class="muted">(주문 내역서 받을 곳)</small></span><input class="in" name="email" value="${esc(s.email)}" inputmode="email" autocomplete="email"></label>
      <small class="muted">다음 주문을 위해 이 기기에만 저장됩니다.</small></div>`;
  }
  function readSender(scope) {
    const g = n => (scope.querySelector(`[name=${n}]`) || {}).value || '';
    S.sender = { store: g('store').trim(), name: g('name').trim(), phone: phoneFmt(g('phone')), email: g('email').trim() };
    const errs = [];
    if (!S.sender.name) errs.push(['name', '이름을 입력해 주세요.']);
    if (!validPhone(S.sender.phone)) errs.push(['phone', '휴대폰 번호를 확인해 주세요.']);
    if (!validEmail(S.sender.email)) errs.push(['email', '이메일 형식을 확인해 주세요.']);
    return errs;
  }
  function showErrs(scope, errs) {
    scope.querySelectorAll('.err-msg').forEach(e => e.remove());
    scope.querySelectorAll('.in.err').forEach(e => e.classList.remove('err'));
    errs.forEach(([n, m]) => {
      const el = scope.querySelector(`[name=${n}]`); if (!el) return;
      el.classList.add('err');
      el.insertAdjacentHTML('afterend', `<div class="err-msg">${m}</div>`);
    });
    if (errs.length) { const f = scope.querySelector('.in.err'); f && f.focus(); }
    return !errs.length;
  }
  function vSender() {
    app.innerHTML = `<h1>주문인 정보</h1><p class="sub">주문하시는 분 정보를 입력해 주세요.</p>
      <form id="f" novalidate>${senderFields('보내는 분 (주문인)')}</form>
      <div class="actions"><button class="btn ghost" id="back">이전</button><button class="btn pri" id="next">상품 고르기</button></div>`;
    $('#back').onclick = prevStep;
    $('#next').onclick = () => {
      if (!showErrs(app, readSender(app))) return;
      writeLS(LS_SENDER, S.sender); nextStep();
    };
  }

  /* ---------- 2. 상품 선택 / 영수증 인식 결과 확인 ---------- */
  function vProducts() {
    const paid = S.flow === 'paid';
    if (!paid && !canOrder()) { go('start'); return; }
    const list = products();
    const cats = ['전체', ...new Set(list.map(p => p.cat))];
    const listHtml = qq => {
      // 검색어가 있으면 분류와 상관없이 전체에서 찾음. 상품이 많을 때 '전체'는 앞부분만 보여 줌
      const sh = list.filter(p => qq ? (p.name + ' ' + (p.spec || '') + ' ' + p.cat + ' ' + p.id).toLowerCase().includes(qq) : (S.cat === '전체' || p.cat === S.cat));
      const CAP = 60, cut = !qq && S.cat === '전체' && sh.length > CAP * 2;
      return (sh.length ? (cut ? sh.slice(0, CAP) : sh).map(pCard).join('') : '<p class="empty">검색 결과가 없습니다.</p>')
        + (cut ? `<p class="empty">전체 ${sh.length}개 중 ${CAP}개만 보입니다. 위에서 분류를 고르거나 검색해 주세요.</p>` : '');
    };

    const ocrBlock = paid ? `
      <div class="card"><div class="sec-t"><h2>${S.receipt ? '영수증 인식 결과' : '결제하신 상품'}</h2>${S.receipt ? '<button class="btn sm ghost" id="viewR">영수증 보기</button>' : ''}</div>
        ${S.ocrIds.length || cartCount() ? `<div id="cartRows">${cartRows(true)}</div>` : '<p class="muted" style="margin:0">아직 담긴 상품이 없습니다. 아래 목록에서 영수증과 같은 상품을 담아 주세요.</p>'}
        <div class="total"><span>담은 금액</span><b>${won(cartTotal())}</b></div>
        ${S.receipt && S.receipt.total ? `<p style="margin:6px 0 0;font-size:14px">영수증 합계 ${won(S.receipt.total)} · ${S.receipt.total === cartTotal() ? '<span class="match ok">일치</span>' : `<span class="match ng">차이 ${won(Math.abs(S.receipt.total - cartTotal()))} — 수량을 확인해 주세요</span>`}</p>` : ''}
      </div>
      <h2 style="margin-top:18px">빠진 상품 추가</h2>` : `<h1>상품 고르기</h1><p class="sub">${esc(M().title)} · ${list.length}개 상품</p>`;

    app.innerHTML = `${ocrBlock}
      <div class="tools">
        <div class="search"><input class="in" id="q" type="search" placeholder="상품명 검색" value="${esc(S.q)}" aria-label="상품 검색"></div>
        <div class="cats">${cats.map(c => `<button class="${S.cat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </div>
      <div class="plist">${listHtml((S.q || '').trim().toLowerCase())}</div>
      ${stock.updatedAt ? `<p class="foot">품절 현황 ${esc(stock.updatedAt)} 기준</p>` : ''}`;

    // 한글 입력(조합 중) 이 끊기지 않도록 검색창은 그대로 두고 목록만 다시 그림
    const qi = $('#q');
    qi.oninput = () => {
      S.q = qi.value; save();
      const box = app.querySelector('.plist');
      box.innerHTML = listHtml(S.q.trim().toLowerCase());
      bindQty(box);
    };
    app.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { S.cat = b.dataset.cat; S.q = ''; save(); render(); });
    bindQty(app);
    const vr = $('#viewR'); if (vr) vr.onclick = () => openSheet('첨부한 영수증', `<img src="${S.receipt.previewUrl || S.receipt.imageDataUrl}" alt="영수증" style="width:100%;border-radius:12px">`);

    const n = cartCount();
    const bar = bottomBar(`<div class="sum"><button id="openCart"><b>${won(cartTotal())}</b><small>${n ? `${cartLines().length}종 ${n}개 · 담은 상품 보기` : '상품을 담아 주세요'}</small></button></div>
      <button class="btn ghost" id="back">이전</button><button class="btn pri" id="next" ${n ? '' : 'disabled'}>다음</button>`);
    $('#back', bar).onclick = prevStep;
    $('#openCart', bar).onclick = () => n && openCart();
    $('#next', bar).onclick = () => {
      const out = cartLines().filter(l => isOut(l.id));
      if (out.length && !paid) { toast('품절된 상품을 빼 주세요: ' + out.map(l => l.p.name).join(', ')); return openCart(); }
      const under = cartLines().filter(l => l.qty < minQty(l.p));
      if (under.length) { toast(`${under[0].p.name}: ${minQty(under[0].p)}개 이상 주문 상품입니다.`); return; }
      nextStep();
    };
  }

  function pCard(p) {
    const qty = S.cart[p.id] || 0, out = isOut(p.id), paid = S.flow === 'paid';
    const bp = basePrice(p), pm = promoOf(p);
    const badges = [
      S.ocrIds.includes(p.id) ? '<span class="bd ocr">영수증 인식</span>' : '',
      pm ? `<span class="bd promo">${bonusOf(p) ? bonusText(bonusOf(p)) : pm.minQty ? pm.minQty + '개 이상' : '행사'}</span>` : '',
      shipOf(p) != null ? `<span class="bd">${shipOf(p) > 1 ? shipOf(p) + '개↑ 무료배송' : '무료배송'}</span>` : '<span class="bd">무료배송 아님</span>',
      p.limited ? '<span class="bd lim">한정 수량</span>' : '',
      !out && stock.low.has(p.id) ? '<span class="bd low">잔여 소량</span>' : '',
    ].join('');
    const was = S.mode === 'pre' && p.prePrice && p.prePrice !== p.price ? p.price : p.listPrice && p.listPrice > bp ? p.listPrice : 0;
    const priceHtml = p.priceNote ? esc(p.priceNote) : was ? `<s>${won(was)}</s>${won(bp)}` : won(bp);
    const line = qty ? cartLines().find(l => l.id === p.id) : null;
    let ctrl;
    if (out && !(paid && qty)) ctrl = '<span class="out-tag">품절</span>';
    else if (!qty) ctrl = `<button class="btn sm blue" data-add="${p.id}">담기</button>`;
    else ctrl = qtyCtrl(p.id, qty);
    return `<div class="p ${qty ? 'in-cart' : ''} ${out ? 'out' : ''}">
      <div class="pm">${p.img ? `<img class="th" src="${esc(p.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<div><div class="nm">${esc(p.name)}</div><div class="sp">${esc(p.cat)}${p.spec ? ' · ' + esc(p.spec) : ''}${p.keep ? ' · ' + esc(p.keep) : ''}</div>
        <div class="pr">${priceHtml}</div>${badges ? `<div class="badges">${badges}</div>` : ''}</div></div>
      <div>${ctrl}</div>
      ${shipNotice(p, qty) && (shipOf(p) != null || qty) ? `<div class="ship-line">🚚 ${shipNotice(p, qty)}</div>` : ''}
      ${pm ? `<div class="promo-line">${esc(pm.label)}${!paid && minQty(p) > 1 ? ` · 한 주문 최소 ${minQty(p)}개` : ''}${line && line.free ? ` · <b>지금 ${line.free}개 무료</b>` : ''}${line && line.bonus && line.toNext && !paid ? ` · ${line.toNext}개 더 담으면 ${line.bonus.free}개 무료` : ''}</div>` : ''}
      ${out && paid && qty ? '<div class="promo-line">현재 품절 상품입니다. 결제 완료 건은 담당자가 재고를 확인해 연락드립니다.</div>' : ''}
    </div>`;
  }
  function qtyCtrl(id, qty) {
    return `<div class="qty"><button data-dec="${id}" aria-label="빼기">−</button><input type="number" inputmode="numeric" min="0" value="${qty}" data-qty="${id}" aria-label="수량"><button data-inc="${id}" aria-label="더하기">+</button></div>`;
  }
  function setQty(id, v, silent) {
    const p = byId(id), min = minQty(p);
    v = Math.max(0, Math.min(999, Math.floor(Number(v) || 0)));
    if (v > 0 && isOut(id) && S.flow !== 'paid') { toast('품절된 상품입니다.'); v = 0; }
    if (v > 0 && v < min) { if (!silent) toast(`이 상품은 한 주문에 ${min}개 이상 주문해야 합니다. ${min}개로 맞춥니다.`); v = min; }
    if (v) S.cart[id] = v; else delete S.cart[id];
    save();
  }
  function bindQty(scope, after) {
    const done = after || render;
    scope.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      const p = byId(b.dataset.add), min = minQty(p);
      setQty(p.id, min, true);
      if (min > 1) toast(`${min}개부터 담았습니다. (한 주문 최소 ${min}개)`);
      done();
    });
    scope.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => { setQty(b.dataset.inc, (S.cart[b.dataset.inc] || 0) + 1); done(); });
    scope.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => {
      const id = b.dataset.dec, p = byId(id), cur = S.cart[id] || 0, min = minQty(p);
      if (cur - 1 < min) {
        if (min > 1 && !confirm(`${min}개 미만은 주문할 수 없는 행사 상품입니다. 장바구니에서 뺄까요?`)) return;
        setQty(id, 0);
      } else setQty(id, cur - 1);
      done();
    });
    scope.querySelectorAll('[data-qty]').forEach(i => i.onchange = () => { setQty(i.dataset.qty, i.value); done(); });
    scope.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { setQty(b.dataset.rm, 0); done(); });
  }
  function cartRows(editable) {
    return cartLines().map(l => `<div class="ci">
      <div><div class="nm">${esc(l.p.name)} ${S.ocrIds.includes(l.id) ? '<span class="bd ocr">인식</span>' : ''} ${isOut(l.id) ? '<span class="bd promo">품절</span>' : ''}</div>
        <div class="meta">${won(l.up)} × ${l.qty}${l.free ? ` · ${bonusText(l.bonus)} 증정 ${l.free}개 무료 (결제 ${l.paidQty}개)` : l.promo ? ' · 행사가' : ''}</div></div>
      <div class="amt">${l.p.priceNote ? esc(l.p.priceNote) : won(l.amount)}</div>
      ${editable ? `<div class="ctrl">${qtyCtrl(l.id, l.qty)}<button class="rm" data-rm="${l.id}">삭제</button></div>` : ''}
      ${shipNotice(l.p, l.qty) ? `<div class="ship-line">🚚 ${shipNotice(l.p, l.qty)}</div>` : ''}
    </div>`).join('') || '<p class="muted">담은 상품이 없습니다.</p>';
  }
  function openCart() {
    const draw = () => {
      $('#sheetContent').innerHTML = `${cartRows(true)}<div class="total"><span>합계</span><b>${won(cartTotal())}</b></div>
        <button class="btn pri block" style="margin-top:14px" data-close>계속 고르기</button>`;
      bindQty($('#sheetContent'), () => { draw(); render(); });
      $('#sheetContent').querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheet);
      if (!cartCount()) closeSheet();
    };
    openSheet('담은 상품', ''); draw();
  }

  /* ---------- 3. 받는 분 (1주문 1수령인) ---------- */
  function recipientFields(title) {
    const r = S.recipient, book = readLS(LS_BOOK) || [];
    return `<div class="card"><h2>${title}</h2>
      <div class="notice gold" style="margin-bottom:12px"><b>1주문 1수령인</b><span>이 주문의 상품은 모두 아래 한 분께 배송됩니다. 다른 분께도 보내시려면 접수 후 <b>“다른 분께 보내기”</b>로 주문을 하나 더 만드세요.</span></div>
      ${book.length ? `<small class="muted">최근 받는 분</small><div class="book">${book.map((b, i) => `<button type="button" data-book="${i}"><b>${esc(b.name)}</b>${esc((b.addr1 || '').slice(0, 14))}…</button>`).join('')}</div>` : ''}
      <label class="f"><span>받는 분 이름<em>*</em></span><input class="in" name="rname" value="${esc(r.name)}"></label>
      <label class="f"><span>받는 분 연락처<em>*</em></span>${phoneInput('rphone', r.phone)}</label>
      <label class="f"><span>주소<em>*</em></span>
        <div class="row"><input class="in" name="zip" value="${esc(r.zip)}" placeholder="우편번호" readonly style="max-width:120px"><button type="button" class="btn ghost" id="findAddr">주소 검색</button></div>
        <input class="in" name="addr1" value="${esc(r.addr1)}" placeholder="기본 주소 (주소 검색 또는 직접 입력)" style="margin-top:8px">
        <input class="in" name="addr2" value="${esc(r.addr2)}" placeholder="상세 주소 (동·호수)" style="margin-top:8px"></label>
      <label class="f"><span>배송 메모</span><input class="in" name="memo" value="${esc(r.memo)}" placeholder="예: 경비실에 맡겨 주세요"></label></div>`;
  }
  function readRecipient(scope) {
    const g = n => ((scope.querySelector(`[name=${n}]`) || {}).value || '').trim();
    S.recipient = { name: g('rname'), phone: phoneFmt(g('rphone')), zip: g('zip'), addr1: g('addr1'), addr2: g('addr2'), memo: g('memo') };
    const e = [];
    if (!S.recipient.name) e.push(['rname', '받는 분 이름을 입력해 주세요.']);
    if (!validPhone(S.recipient.phone)) e.push(['rphone', '받는 분 휴대폰 번호를 확인해 주세요.']);
    if (!S.recipient.addr1) e.push(['addr1', '주소를 입력해 주세요.']);
    if (!S.recipient.addr2) e.push(['addr2', '상세 주소를 입력해 주세요. 없으면 “없음”이라고 적어 주세요.']);
    return e;
  }
  function bindRecipient(scope) {
    scope.querySelectorAll('[data-book]').forEach(b => b.onclick = () => {
      const book = readLS(LS_BOOK) || []; const r = book[+b.dataset.book]; if (!r) return;
      Object.entries({ rname: r.name, rphone: r.phone, zip: r.zip, addr1: r.addr1, addr2: r.addr2, memo: r.memo || '' })
        .forEach(([k, v]) => { const el = scope.querySelector(`[name=${k}]`); if (el) el.value = v || ''; });
      toast(`${r.name} 님 정보를 불러왔습니다.`);
    });
    $('#findAddr').onclick = () => openPostcode(scope);
  }
  function saveBook() {
    const r = S.recipient; let book = readLS(LS_BOOK) || [];
    book = [r, ...book.filter(b => !(b.name === r.name && b.addr1 === r.addr1 && b.addr2 === r.addr2))].slice(0, 8);
    writeLS(LS_BOOK, book);
  }
  function vRecipient() {
    app.innerHTML = `<h1>받는 분</h1><p class="sub">선물을 받으실 분 한 분의 정보를 입력해 주세요.</p>
      <form id="f" novalidate>${recipientFields('받는 분 (수령인)')}</form>
      <div class="actions"><button class="btn ghost" id="back">이전</button><button class="btn pri" id="next">주문 확인</button></div>`;
    bindRecipient(app);
    $('#back').onclick = () => { readRecipient(app); prevStep(); };
    $('#next').onclick = () => { if (!showErrs(app, readRecipient(app))) return; save(); nextStep(); };
  }

  /* ---------- A2. 발신인 + 수신인 (결제 완료 고객) ---------- */
  function vPeople() {
    app.innerHTML = `<h1>보내는 분 · 받는 분</h1><p class="sub">결제하신 상품을 보낼 정보를 입력해 주세요.</p>
      <form id="f" novalidate>${senderFields('보내는 분 (발신인)')}${recipientFields('받는 분 (수신인)')}</form>
      <div class="actions"><button class="btn ghost" id="back">이전</button><button class="btn pri" id="next">주문 확인</button></div>`;
    bindRecipient(app);
    $('#back').onclick = () => { readSender(app); readRecipient(app); prevStep(); };
    $('#next').onclick = () => {
      const errs = readSender(app).concat(readRecipient(app));
      if (!showErrs(app, errs)) return;
      writeLS(LS_SENDER, S.sender); save(); nextStep();
    };
  }

  /* 주소 검색 (다음 우편번호 서비스) — 실패하면 직접 입력 */
  function openPostcode(scope) {
    const fill = d => {
      scope.querySelector('[name=zip]').value = d.zonecode;
      scope.querySelector('[name=addr1]').value = d.roadAddress || d.jibunAddress || d.address;
      closeSheet(); scope.querySelector('[name=addr2]').focus();
    };
    const run = () => {
      openSheet('주소 검색', '<div id="postcodeWrap"></div>');
      new window.daum.Postcode({ oncomplete: fill, width: '100%', height: '100%' }).embed($('#postcodeWrap'));
    };
    if (window.daum && window.daum.Postcode) return run();
    const s = document.createElement('script');
    s.src = 'https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
    s.onload = run;
    s.onerror = () => { toast('주소 검색을 불러오지 못했습니다. 주소를 직접 입력해 주세요.'); const a = scope.querySelector('[name=zip]'); a.readOnly = false; scope.querySelector('[name=addr1]').focus(); };
    document.head.appendChild(s);
  }

  /* ---------- 4. 최종 확인 ---------- */
  function vConfirm() {
    const paid = S.flow === 'paid', s = S.sender, r = S.recipient;
    const outPaid = paid ? cartLines().filter(l => isOut(l.id)) : [];
    app.innerHTML = `<h1>주문 내용이 맞습니까?</h1>
      <p class="sub">받는 분 · 주소 · 수량을 한 번 더 확인해 주세요. 제출 후에는 이 내용으로 처리됩니다.</p>
      <div class="notice warn" style="display:block"><b>⚠️ 접수 후에는 수정·취소가 안 될 수 있습니다</b><br>접수된 주문은 담당 직원이 발주에 직접 입력합니다. 입력 시점을 미리 알 수 없고, 담당자 부재 시간에는 연락이 닿아도 처리가 어렵습니다. 수정·취소가 필요하면 즉시 ${C.contact ? `<b>${esc(C.contact)}</b> 로 ` : '주문 점포로 '}문의해 주세요.</div>
      ${!C.endpoint ? '<div class="demo">미리보기 모드: 주문 저장 주소가 아직 설정되지 않아 시트에 쌓이지 않습니다.</div>' : ''}
      <div class="card"><div class="sec-t"><h2>상품</h2><span class="chip ${S.mode === 'pre' ? 'gold' : ''}">${esc(M().label)}</span></div>
        ${cartRows(false)}<div class="total"><span>합계</span><b>${won(cartTotal())}</b></div>
        ${paid && S.receipt && S.receipt.total && S.receipt.total !== cartTotal() ? `<div class="notice warn" style="margin:10px 0 0"><span>영수증 합계(${won(S.receipt.total)})와 다릅니다. 이대로 제출하면 담당자가 영수증을 보고 확인합니다.</span></div>` : ''}
        ${outPaid.length ? `<div class="notice warn" style="margin:10px 0 0"><span>현재 품절: ${outPaid.map(l => esc(l.p.name)).join(', ')} — 담당자가 재고 확인 후 연락드립니다.</span></div>` : ''}
      </div>
      <div class="card"><h2>결제</h2><span class="status ${paid ? 'paid' : 'unpaid'}">${paid ? `결제 완료 · 영수증 번호 ${esc(S.receiptNo)}` : '결제 전'}</span>
        <p class="muted" style="margin:8px 0 0;font-size:14px">${paid ? (S.receipt ? '영수증 사진이 함께 접수됩니다.' : '사진 없이 접수합니다. 영수증은 담당자에게 전해 주세요.') : '접수 후 담당 점포에서 결제를 안내해 드립니다.'}</p></div>
      <div class="card"><h2>보내는 분</h2><dl class="kv"><dt>이름</dt><dd>${esc(s.name)}</dd><dt>연락처</dt><dd>${esc(s.phone)}</dd>${s.store ? `<dt>점포</dt><dd>${esc(s.store)}</dd>` : ''}${s.email ? `<dt>이메일</dt><dd>${esc(s.email)}</dd>` : ''}</dl></div>
      <div class="card"><h2>받는 분 <small class="muted">(1주문 1수령인)</small></h2><dl class="kv"><dt>이름</dt><dd>${esc(r.name)}</dd><dt>연락처</dt><dd>${esc(r.phone)}</dd><dt>주소</dt><dd>${r.zip ? '(' + esc(r.zip) + ') ' : ''}${esc(r.addr1)} ${esc(r.addr2)}</dd>${r.memo ? `<dt>메모</dt><dd>${esc(r.memo)}</dd>` : ''}</dl></div>
      <label style="display:flex;gap:10px;align-items:flex-start;margin:6px 2px 14px;font-size:15px"><input type="checkbox" id="agree" style="width:20px;height:20px;margin-top:2px"><span>위 주문 내용(상품·수량·받는 분·주소)을 확인했고, 접수 후 <b>담당자 부재 또는 발주 입력 완료</b> 시 수정·취소가 불가할 수 있음과 배송을 위한 개인정보 수집·이용에 동의합니다.</span></label>
      <div class="actions"><button class="btn ghost" id="back">수정</button><button class="btn pri" id="submit" disabled>주문 접수</button></div>`;
    $('#agree').onchange = e => ($('#submit').disabled = !e.target.checked);
    $('#back').onclick = prevStep;
    $('#submit').onclick = submit;
  }

  /* ---------- 제출 ---------- */
  function makeId() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `S27${S.mode === 'pre' ? 'P' : 'M'}-${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-${rnd}`;
  }
  async function submit() {
    const btn = $('#submit');
    btn.disabled = true; btn.textContent = '접수 중…';
    await refreshStockQuiet();
    if (S.flow === 'order') {
      const out = cartLines().filter(l => isOut(l.id));
      if (out.length) {
        out.forEach(l => delete S.cart[l.id]); save();
        alert('방금 품절된 상품이 있어 주문에서 뺐습니다:\n' + out.map(l => '· ' + l.p.name).join('\n') + '\n\n다시 확인해 주세요.');
        return go(cartCount() ? 'confirm' : 'products');
      }
    }
    const lines = cartLines();
    const order = {
      orderId: S.result && S.result.pendingId || makeId(),
      createdAt: new Date().toISOString(),
      catalog: S.mode, catalogLabel: M().label,
      paid: S.flow === 'paid',
      receiptNo: S.flow === 'paid' ? S.receiptNo : '',
      sender: S.sender, recipient: S.recipient,
      items: lines.map(l => ({ id: l.id, name: l.p.name, spec: l.p.spec || '', qty: l.qty, freeQty: l.free, paidQty: l.paidQty, unitPrice: l.up, amount: l.amount, saved: l.saved, promo: l.promo ? (promoOf(l.p) && promoOf(l.p).label) : '', soldOutAtSubmit: isOut(l.id), fromReceipt: S.ocrIds.includes(l.id) })),
      total: cartTotal(),
      saved: lines.reduce((a, l) => a + l.saved, 0),
      receipt: S.flow === 'paid' && S.receipt ? { total: S.receipt.total, date: S.receipt.date, approval: S.receipt.approval, card: S.receipt.card, ocrText: (S.receipt.text || '').slice(0, 4000), image: S.receipt.imageDataUrl } : null,
      ua: navigator.userAgent.slice(0, 160),
    };
    S.result = { pendingId: order.orderId }; save();
    let ok = true, msg = '';
    if (C.endpoint) {
      try {
        const res = await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(order) });
        const j = await res.json().catch(() => ({ ok: res.ok }));
        ok = !!j.ok; msg = j.error || '';
      } catch (e) { ok = false; msg = '네트워크 오류'; }
    }
    if (!ok) {
      btn.disabled = false; btn.textContent = '다시 접수';
      alert('접수하지 못했습니다' + (msg ? ` (${msg})` : '') + '.\n입력한 내용은 그대로 있으니 잠시 후 다시 눌러 주세요.');
      return;
    }
    saveBook();
    delete order.receipt?.image;
    S.result = { order, demo: !C.endpoint };
    go('done');
  }
  async function refreshStockQuiet() { try { await refreshStock(); } catch (e) {} }

  /* ---------- 5. 완료 · 주문 내역서 ---------- */
  function vDone() {
    const o = S.result && S.result.order;
    if (!o) return go('start');
    const r = o.recipient, s = o.sender;
    app.innerHTML = `<div class="done-hero"><div class="ck">✓</div><h1>주문이 접수되었습니다</h1>
      <p class="sub">${o.paid ? '접수되었습니다. 담당자가 영수증을 확인한 뒤 발송합니다. 영수증을 담당자에게 전해 주세요.' : '담당 점포에서 결제를 안내해 드립니다.'}</p></div>
      ${S.result.demo ? '<div class="demo">미리보기 모드라 시트에는 저장되지 않았습니다.</div>' : ''}
      <div class="card slip" id="slip"><h3>주문 내역서</h3>
        <p style="margin:0 0 10px"><span class="oid">${esc(o.orderId)}</span> · ${esc(o.catalogLabel)} · <span class="status ${o.paid ? 'paid' : 'unpaid'}">${o.paid ? '결제 완료' : '결제 전'}</span>${o.receiptNo ? ` · 영수증 ${esc(o.receiptNo)}` : ''}</p>
        ${o.items.map(i => `<div class="ci"><div><div class="nm">${esc(i.name)}</div><div class="meta">${won(i.unitPrice)} × ${i.qty}${i.freeQty ? ` · ${i.freeQty}개 증정` : i.promo ? ' · 행사가' : ''}</div></div><div class="amt">${won(i.amount)}</div></div>`).join('')}
        <div class="total"><span>합계</span><b>${won(o.total)}</b></div>
        <dl class="kv" style="margin-top:14px"><dt>보내는 분</dt><dd>${esc(s.name)} (${esc(s.phone)})</dd><dt>받는 분</dt><dd>${esc(r.name)} (${esc(r.phone)})</dd><dt>주소</dt><dd>${esc(r.addr1)} ${esc(r.addr2)}</dd><dt>접수</dt><dd>${fmtDate(o.createdAt)}</dd></dl>
        <p class="muted" style="font-size:13px;margin:10px 0 0">이 화면을 캡처해 두시면 주문 확인에 쓰실 수 있습니다.${s.email && !S.result.demo ? ' 같은 내용이 이메일로도 발송됩니다.' : ''}</p></div>
      <div class="actions" style="margin-bottom:10px"><button class="btn ghost" id="saveImg">내역서 이미지 저장</button><button class="btn ghost" id="share">공유하기</button></div>
      <button class="btn blue block" id="another">다른 분께 보내기 (주문 추가)</button>
      <p class="muted" style="font-size:13px;text-align:center;margin:6px 0 14px">1주문 1수령인이라, 받는 분이 다르면 주문을 하나 더 만듭니다. 보내는 분 정보는 그대로 둡니다.</p>
      <div class="actions"><button class="btn ghost" id="copy">내역 복사</button><button class="btn ghost" id="csv">엑셀(CSV)</button><button class="btn ghost" id="home">처음으로</button></div>`;
    $('#copy').onclick = () => {
      const t = [`[${C.season} 특판 주문 내역서] ${o.orderId}`, `${o.catalogLabel} · ${o.paid ? '결제 완료' : '결제 전'}${o.receiptNo ? ' · 영수증 ' + o.receiptNo : ''}`,
        ...o.items.map(i => `- ${i.name} × ${i.qty} = ${won(i.amount)}`), `합계 ${won(o.total)}`,
        `보내는 분 ${s.name} ${s.phone}`, `받는 분 ${r.name} ${r.phone}`, `${r.addr1} ${r.addr2}`].join('\n');
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('복사했습니다.'), () => prompt('아래 내용을 복사하세요', t));
    };
    const imgName = `주문내역서_${o.orderId}.png`;
    const saveImg = url => { const a = document.createElement('a'); a.href = url; a.download = imgName; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 300); toast('주문 내역서 이미지를 저장했습니다.'); };
    $('#saveImg').onclick = () => saveImg(orderImage(o));
    $('#share').onclick = async () => {
      const url = orderImage(o);
      try {
        const file = new File([await (await fetch(url)).blob()], imgName, { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], title: '주문 내역서 ' + o.orderId });
      } catch (e) { return; }
      saveImg(url);
    };
    $('#csv').onclick = () => {
      const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      const head = ['주문일시', '주문번호', '카탈로그', '결제', '점포', '보내는분', '보내는분연락처', '받는분', '받는분연락처', '주소', '배송메모', '상품코드', '상품명', '단가', '수량', '증정수량', '결제수량', '금액', '행사', '영수증번호'];
      const rows = o.items.map(i => [fmtDate(o.createdAt), o.orderId, o.catalogLabel, o.paid ? '결제완료' : '결제전', s.store || STORE, s.name, s.phone, r.name, r.phone, `${r.zip ? '(' + r.zip + ') ' : ''}${r.addr1} ${r.addr2}`.trim(), r.memo || '', i.id, i.name, i.unitPrice, i.qty, i.freeQty || 0, i.paidQty || i.qty, i.amount, i.promo || '', o.receiptNo || '']);
      const blob = new Blob(['\ufeff' + [head, ...rows].map(x => x.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.orderId + '.csv'; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    };
    $('#another').onclick = () => {
      const flow = S.flow, mode = S.mode, sender = S.sender;
      S = freshState(sender); S.mode = mode; S.flow = flow;
      go(flow === 'paid' ? 'receipt' : 'products');
      toast('보내는 분 정보는 그대로 두었습니다. 다음 받는 분의 주문을 만들어 주세요.');
    };
    $('#home').onclick = () => { const m = S.mode; S = freshState(); S.mode = m; go('start'); };
  }

  /* ---------------- 주문 내역서 이미지 (Canvas, 외부 라이브러리 없음) ---------------- */
  function orderImage(o) {
    const W = 760, PAD = 40, SC = 2, F = '"Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    const ops = []; let y = 0;
    const wrap = (t, maxW) => { const out = []; let line = ''; for (const ch of String(t)) { if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; } else line += ch; } out.push(line); return out; };
    const text = (t, o2 = {}) => { const { size = 15, weight = 400, color = '#1c1f23', x = PAD, gap = 6 } = o2; ctx.font = `${weight} ${size}px ${F}`;
      for (const l of wrap(t, W - x - PAD)) { y += size; ops.push({ t: l, x, y, size, weight, color }); y += gap; } };
    const rule = (c = '#e3e6ea', h = 1) => { y += 10; ops.push({ r: [PAD, y, W - PAD * 2, h], c }); y += h + 12; };
    const pair = (l, v, color, big) => { y += big ? 24 : 19; ops.push({ t: l, x: PAD, y, size: big ? 18 : 15, weight: big ? 700 : 400, color: color || '#4b5563' }); ops.push({ t: v, x: W - PAD, y, size: big ? 24 : 15, weight: big ? 800 : 600, color: color || '#1c1f23', align: 'right' }); };
    ops.push({ r: [0, 0, W, 118], c: '#0B2A6B' }); y = 30;
    text(`${o.sender.store || STORE || 'GS25'} · ${C.team}`, { size: 18, weight: 700, color: '#fff', gap: 8 });
    text(`${C.season} 선물세트 주문 내역서`, { size: 27, weight: 800, color: '#fff', gap: 4 });
    y = 144;
    text(`주문번호  ${o.orderId}${o.receiptNo ? '  ·  영수증 ' + o.receiptNo : ''}`, { color: '#6b7280', gap: 4 });
    text(`접수  ${fmtDate(o.createdAt)} · ${o.catalogLabel} · ${o.paid ? '결제 완료' : '결제 전'}`, { color: '#6b7280', gap: 4 });
    rule();
    text('보내는 분', { weight: 700, color: '#0B2A6B', gap: 8 });
    text(`${o.sender.name}   ${o.sender.phone}`, { size: 17, weight: 700 });
    rule();
    text('받는 분 (1주문 1수령인)', { weight: 700, color: '#0B2A6B', gap: 8 });
    text(`${o.recipient.name}   ${o.recipient.phone}`, { size: 17, weight: 700 });
    text(`${o.recipient.zip ? '(' + o.recipient.zip + ') ' : ''}${o.recipient.addr1} ${o.recipient.addr2}`.trim(), { color: '#4b5563' });
    if (o.recipient.memo) text('메모: ' + o.recipient.memo, { size: 14, color: '#6b7280' });
    rule();
    text('상품', { weight: 700, color: '#0B2A6B', gap: 10 });
    o.items.forEach(i => {
      text(`· ${i.name}  ${i.qty}개   ${won(i.amount)}`, { x: PAD + 8, gap: 4 });
      if (i.freeQty) text(`  └ 증정 ${i.freeQty}개 무료, ${i.paidQty}개 결제`, { size: 14, color: '#0b6b3a', x: PAD + 8, gap: 4 });
    });
    rule('#1c1f23', 2);
    if (o.saved) pair('증정 할인', '− ' + won(o.saved), '#0b6b3a');
    pair(o.paid ? '결제 금액' : '예상 결제가', won(o.total), null, true); ops[ops.length - 1].color = '#C8102E';
    y += 22;
    text('본 내역서는 접수 확인용입니다. 접수 후에는 수정·취소가 안 될 수 있습니다.', { size: 13, color: '#9aa3ad' });
    y += 20;
    cv.width = W * SC; cv.height = Math.ceil(y) * SC; ctx.scale(SC, SC);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, y);
    for (const op of ops) {
      if (op.r) { ctx.fillStyle = op.c; ctx.fillRect(...op.r); continue; }
      ctx.font = `${op.weight} ${op.size}px ${F}`; ctx.fillStyle = op.color; ctx.textAlign = op.align || 'left'; ctx.fillText(op.t, op.x, op.y);
    }
    return cv.toDataURL('image/png');
  }

  /* ---------------- 시트 ---------------- */
  function openSheet(title, html) {
    $('#sheetTitle').textContent = title; $('#sheetContent').innerHTML = html;
    $('#sheet').hidden = false; document.body.style.overflow = 'hidden';
    $('#sheet').querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheet);
  }
  function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

  /* ---------------- 시작 ---------------- */
  if (S.step === 'done' && !(S.result && S.result.order)) S.step = 'start';
  if (S.flow === 'paid' && ['products', 'people', 'confirm'].includes(S.step) && !(S.receipt && S.receipt.imageDataUrl)) S.step = 'receipt';
  render();
  refreshStock();
})();
