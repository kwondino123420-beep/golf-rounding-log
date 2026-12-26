/* =====================================================================
 * '27 설 모바일 카탈로그 → 상품 파일 내려받기 (PC 크롬 콘솔용)
 * ---------------------------------------------------------------------
 * 1. PC 크롬에서 https://gs25mobile.com 을 엽니다. (/2027_1st/ 로 이동됨)
 * 2. F12 → [Console] 탭을 엽니다.
 *    처음이면 "allow pasting" 을 입력하고 Enter 해야 붙여넣기가 됩니다.
 * 3. 이 파일 내용을 통째로 복사해 붙여넣고 Enter.
 * 4. 1~2분 뒤 gs25_2027_1st_catalog.json 파일이 내려받아집니다.
 *    그 파일을 그대로 보내 주시면 사이트 상품으로 변환합니다.
 *
 * 카탈로그 사이트가 화면에 상품을 띄울 때 쓰는 주소를 그대로 읽기만 합니다.
 * 아무것도 바꾸거나 보내지 않습니다.
 * ===================================================================== */
(async () => {
  const API = 'https://api.gs25mobile.com/products';
  // list 0 = 사전예약(분류 1~5), list 1 = 통합 카탈로그(분류 1~27)
  const PLAN = { 0: [1, 2, 3, 4, 5], 1: Array.from({ length: 27 }, (_, i) => i + 1) };
  const items = [], seen = new Set(), log = [];
  for (const list of [0, 1]) {
    for (const classId of PLAN[list]) {
      let prevFirst = null, count = 0;
      for (let page = 0; page < 100; page++) {
        let arr;
        try {
          const r = await fetch(`${API}?list=${list}&classId=${classId}&page=${page}&limit=20`);
          arr = await r.json();
        } catch (e) { log.push(`list${list}/분류${classId}/page${page} 오류: ${e.message}`); break; }
        if (!Array.isArray(arr) || !arr.length) break;
        const first = JSON.stringify(arr[0]);
        if (first === prevFirst) break;            // 같은 페이지가 반복되면 끝
        prevFirst = first;
        for (const x of arr) {
          const k = `${list}|${x.code}|${classId}`;
          if (seen.has(k)) continue;
          seen.add(k); items.push({ ...x, _list: list, _class: classId }); count++;
        }
        if (arr.length < 20) break;
      }
      console.log(`${list === 0 ? '사전예약' : '통합'} 분류 ${classId}: ${count}개`);
    }
  }
  const blob = new Blob([JSON.stringify({ source: location.href, exportedAt: new Date().toISOString(), log, items })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'gs25_2027_1st_catalog.json';
  document.body.appendChild(a); a.click(); a.remove();
  alert(`완료: 상품 ${items.length}개를 gs25_2027_1st_catalog.json 으로 저장했습니다.` + (log.length ? `\n(오류 ${log.length}건 — 파일에 함께 기록됨)` : ''));
})();
