/**
 * '27 설 명절 특판 — 주문 접수 백엔드 (Google Apps Script)
 *
 * 하는 일
 *  - POST  : 주문을 '주문' 시트(주문 1건 = 1행)와 '주문상세' 시트(상품 1개 = 1행)에 쌓음
 *            영수증 사진은 드라이브 폴더에 저장하고 링크를 남김
 *            담당자에게 신규 주문 메일, 고객 이메일이 있으면 주문 내역서 메일 발송
 *  - POST action=pending/attach : 영수증 매칭 도구용 (STAFF_KEY 필요)
 *  - GET ?action=stock : '재고' 시트의 품절·소량 현황을 돌려줌 → 사이트가 배포 없이 바로 반영
 *
 * 설치
 *  1) 새 구글 시트 → 확장 프로그램 → Apps Script → 이 파일 내용 붙여넣기
 *  2) 아래 SETTINGS 수정 → 저장 → setup() 한 번 실행(권한 허용)
 *  3) 배포 → 새 배포 → 유형 "웹 앱", 실행: 나, 액세스: 모든 사용자 → 웹 앱 URL 복사
 *  4) data/config.js 의 endpoint 에 그 URL 붙여넣기
 */
const SETTINGS = {
  NOTIFY_EMAIL: '',                 // 신규 주문 알림 받을 메일 (쉼표로 여러 명)
  RECEIPT_FOLDER_NAME: "'27 설 특판 영수증",
  SEASON: "'27 설 명절",
  STAFF_KEY: '',                    // 영수증 매칭 도구(match.html)용 비밀번호. 비워 두면 도구에서 시트를 읽을 수 없음. 12자 이상 권장
};

const SH_ORDER = '주문', SH_ITEM = '주문상세', SH_STOCK = '재고';

function setup() {
  const ss = SpreadsheetApp.getActive();
  ensure_(ss, SH_ORDER, ['주문번호', '접수시각', '카탈로그', '결제', '보내는분', '보내는분 연락처', '점포', '이메일',
    '받는분', '받는분 연락처', '우편번호', '주소', '상세주소', '배송메모', '상품요약', '총수량', '합계',
    '영수증합계', '합계일치', '결제일시', '승인번호', '카드', '영수증사진', '품절포함', '처리상태', '비고', '영수증번호']);
  ensure_(ss, SH_ITEM, ['주문번호', '접수시각', '카탈로그', '결제', '상품코드', '상품명', '구성', '수량', '증정수량', '결제수량', '단가', '금액', '행사', '영수증인식', '접수시품절', '받는분', '주소']);
  const st = ensure_(ss, SH_STOCK, ['상품코드', '상태(품절/소량/정상)', '상품명(참고)', '메모']);
  st.getRange('F1').setValue('업데이트 시각'); st.getRange('G1').setValue(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'));
  folder_();
}

function ensure_(ss, name, header) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) { sh.appendRow(header); sh.setFrozenRows(1); sh.getRange(1, 1, 1, header.length).setFontWeight('bold'); }
  return sh;
}

function folder_() {
  const it = DriveApp.getFoldersByName(SETTINGS.RECEIPT_FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(SETTINGS.RECEIPT_FOLDER_NAME);
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------------- 품절 현황 ---------------- */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  if (action !== 'stock') return json_({ ok: true, service: 'seollal27' });
  const sh = SpreadsheetApp.getActive().getSheetByName(SH_STOCK);
  if (!sh) return json_({ ok: true, soldOut: [], low: [] });
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues() : [];
  const soldOut = [], low = [];
  rows.forEach(([id, st]) => {
    id = String(id).trim(); st = String(st).trim();
    if (!id) return;
    if (/품절/.test(st)) soldOut.push(id);
    else if (/소량/.test(st)) low.push(id);
  });
  return json_({ ok: true, soldOut, low, updatedAt: String(sh.getRange('G1').getDisplayValue() || '') });
}

/* ---------------- 주문 접수 ---------------- */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const o = JSON.parse(e.postData.contents);
    if (o.action === 'pending' || o.action === 'attach') return json_(staff_(o));
    if (!o.orderId || !o.items || !o.items.length) return json_({ ok: false, error: '주문 내용이 비었습니다' });
    const ss = SpreadsheetApp.getActive();
    const sh = ss.getSheetByName(SH_ORDER) || (setup(), ss.getSheetByName(SH_ORDER));

    // 같은 주문번호 재전송(버튼 두 번 등)은 한 번만 저장
    const last = sh.getLastRow();
    if (last > 1) {
      const hit = sh.getRange(2, 1, last - 1, 1).createTextFinder(o.orderId).matchEntireCell(true).findNext();
      if (hit) return json_({ ok: true, orderId: o.orderId, duplicate: true });
    }

    const when = Utilities.formatDate(new Date(o.createdAt || Date.now()), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    const s = o.sender || {}, r = o.recipient || {}, rc = o.receipt || {};
    let imgUrl = '';
    if (rc.image && /^data:image\//.test(rc.image)) {
      const [meta, b64] = rc.image.split(',');
      const mime = meta.slice(5, meta.indexOf(';'));
      const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, `${o.orderId}_${s.name || ''}.jpg`);
      imgUrl = folder_().createFile(blob).getUrl();
    }
    const qty = o.items.reduce((a, i) => a + Number(i.qty || 0), 0);
    const summary = o.items.map(i => `${i.name} ×${i.qty}`).join(' / ');
    const anyOut = o.items.some(i => i.soldOutAtSubmit);
    sh.appendRow([o.orderId, when, o.catalogLabel || o.catalog, o.paid ? '결제완료' : '결제전',
      s.name, s.phone, s.store, s.email, r.name, r.phone, r.zip, r.addr1, r.addr2, r.memo,
      summary, qty, o.total, rc.total || '', rc.total ? (Number(rc.total) === Number(o.total) ? '일치' : '불일치') : '',
      rc.date || '', rc.approval || '', rc.card || '', imgUrl, anyOut ? 'Y' : '', '접수', '',
      o.receiptNo ? "'" + o.receiptNo : ''].map(safe_));

    const it = ss.getSheetByName(SH_ITEM);
    const rows = o.items.map(i => [o.orderId, when, o.catalogLabel || o.catalog, o.paid ? '결제완료' : '결제전',
      i.id, i.name, i.spec, i.qty, i.freeQty || 0, i.paidQty || i.qty, i.unitPrice, i.amount, i.promo || '', i.fromReceipt ? 'Y' : '', i.soldOutAtSubmit ? 'Y' : '', r.name, `${r.addr1} ${r.addr2}`].map(safe_));
    it.getRange(it.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);

    notify_(o, when, imgUrl);
    return json_({ ok: true, orderId: o.orderId });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/* 고객이 적은 글자가 시트에서 수식으로 실행되지 않게 함 */
function safe_(v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }

/* ---------------- 영수증 매칭 도구 (담당자 전용) ---------------- */
function staff_(o) {
  if (!SETTINGS.STAFF_KEY || o.key !== SETTINGS.STAFF_KEY) return { ok: false, error: '담당자 비밀번호가 다릅니다' };
  const sh = SpreadsheetApp.getActive().getSheetByName(SH_ORDER);
  if (!sh || sh.getLastRow() < 2) return { ok: true, orders: [] };
  const v = sh.getDataRange().getDisplayValues();
  const col = n => v[0].indexOf(n);
  if (o.action === 'pending') {
    const orders = v.slice(1).filter(r => r[col('영수증번호')]).map(r => ({
      orderId: r[col('주문번호')], receiptNo: r[col('영수증번호')], name: r[col('보내는분')], store: r[col('점포')],
      total: Number(String(r[col('합계')]).replace(/\D/g, '')), hasPhoto: !!r[col('영수증사진')] }));
    return { ok: true, orders };
  }
  const row = v.findIndex((r, i) => i && r[col('주문번호')] === o.orderId);
  if (row < 0) return { ok: false, error: '주문을 찾지 못했습니다' };
  if (!/^data:image\/jpeg;base64,/.test(o.image || '')) return { ok: false, error: '사진 형식이 아닙니다' };
  const name = `${v[row][col('영수증번호')]}_${o.orderId}.jpg`;
  const url = folder_().createFile(Utilities.newBlob(Utilities.base64Decode(o.image.split(',')[1]), 'image/jpeg', name)).getUrl();
  const cell = sh.getRange(row + 1, col('영수증사진') + 1);
  cell.setValue([cell.getValue(), url].filter(String).join('\n'));
  return { ok: true, url };
}

function won_(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }

function notify_(o, when, imgUrl) {
  const s = o.sender || {}, r = o.recipient || {};
  const lines = o.items.map(i => `- ${i.name} × ${i.qty} = ${won_(i.amount)}${i.promo ? ' (행사)' : ''}${i.soldOutAtSubmit ? ' [품절 확인 필요]' : ''}`).join('\n');
  const body = `[${SETTINGS.SEASON} 특판] ${o.orderId}\n${o.catalogLabel} · ${o.paid ? '결제 완료(영수증 첨부)' : '결제 전'}\n접수 ${when}\n\n${lines}\n합계 ${won_(o.total)}\n\n보내는 분: ${s.name} ${s.phone} ${s.store || ''}\n받는 분: ${r.name} ${r.phone}\n주소: (${r.zip || ''}) ${r.addr1} ${r.addr2}\n메모: ${r.memo || '-'}${imgUrl ? `\n영수증: ${imgUrl}` : ''}`;
  try {
    if (SETTINGS.NOTIFY_EMAIL) MailApp.sendEmail(SETTINGS.NOTIFY_EMAIL, `[신규 주문] ${o.orderId} ${s.name} → ${r.name} ${won_(o.total)}`, body);
    if (s.email) MailApp.sendEmail(s.email, `[${SETTINGS.SEASON} 특판] 주문 내역서 ${o.orderId}`,
      `${s.name} 님, 주문이 접수되었습니다.\n\n${lines}\n합계 ${won_(o.total)}\n\n받는 분: ${r.name}\n주소: ${r.addr1} ${r.addr2}\n\n${o.paid ? '영수증 확인 후 발송됩니다.' : '담당 점포에서 결제를 안내해 드립니다.'}`);
  } catch (e) { /* 메일 한도 초과 등은 주문 저장에 영향 없음 */ }
}
