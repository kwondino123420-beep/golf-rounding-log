/* =====================================================================
 * 상품 목록 — 통합 카탈로그 기준
 * ---------------------------------------------------------------------
 * ⚠️ 아래는 화면 동작 확인용 [샘플] 데이터입니다.
 *    실제 '27 설 통합 카탈로그 상품으로 교체해야 합니다.
 *    (products.csv 템플릿에 채워 주시면 tools/csv-to-products.mjs 로 변환)
 *
 * 필드
 *   id        상품코드 (품절 처리·영수증 매칭의 기준, 중복 금지)
 *   cat       분류 (한우 / 과일 / 수산 / 건강 / 가공·생활 / 주류 …)
 *   name      상품명 (카탈로그 표기 그대로)
 *   spec      구성·중량
 *   price     본 판매가
 *   prePrice  사전예약가 (없으면 price 사용)
 *   modes     판매 카탈로그: ['pre','main'] / ['main'] / ['pre']
 *   promo     조건부 행사 { minQty: 10, label: '10개 이상 구매 시 …', unitPrice: 행사 단가(선택) }
 *             minQty 가 있으면 수량 입력이 minQty 부터 시작하고 그 아래로 못 내립니다.
 *             N+M 증정은 promo.bonus = { buy: 4, free: 1 } (기존 추석 사이트 BENEFITS 의 bonus 와 동일)
 *   listPrice 정상가 (할인 상품일 때 취소선으로 표시, 선택)
 *   freeShip  무료배송 조건 수량 (0 = 무조건 무료배송, 선택)
 *   limited   한정 수량 상품 (주류 등) — 매일 품절 업데이트 대상
 *   aliases   영수증에 찍히는 다른 표기 (OCR 매칭용, 선택)
 * ===================================================================== */
window.PRODUCTS = [
  { id: 'S-H01', cat: '한우', name: '[샘플] 1++ 한우 명품 구이세트', spec: '등심·채끝 1.2kg', price: 259000, prePrice: 233000, modes: ['pre','main'] },
  { id: 'S-H02', cat: '한우', name: '[샘플] 한우 정육 실속세트', spec: '불고기·국거리 1.5kg', price: 139000, prePrice: 125000, modes: ['pre','main'] },
  { id: 'S-H03', cat: '한우', name: '[샘플] 한우 갈비 선물세트', spec: '찜갈비 2kg', price: 189000, modes: ['main'] },

  { id: 'S-F01', cat: '과일', name: '[샘플] 사과·배 혼합세트', spec: '사과 6입·배 4입', price: 59900, prePrice: 53900, modes: ['pre','main'] },
  { id: 'S-F02', cat: '과일', name: '[샘플] 샤인머스캣 프리미엄', spec: '2kg 3수', price: 69900, modes: ['main'] },
  { id: 'S-F03', cat: '과일', name: '[샘플] 제주 한라봉 세트', spec: '3kg', price: 45900, modes: ['main'],
    promo: { minQty: 10, label: '10개 이상 구매 시 개당 4,000원 할인', unitPrice: 41900 } },

  { id: 'S-S01', cat: '수산', name: '[샘플] 영광 굴비 세트', spec: '20미 1.6kg', price: 99000, prePrice: 89000, modes: ['pre','main'] },
  { id: 'S-S02', cat: '수산', name: '[샘플] 완도 전복 세트', spec: '1kg 10~12미', price: 79000, modes: ['main'] },

  { id: 'S-K01', cat: '건강', name: '[샘플] 홍삼정 에브리타임', spec: '10ml×30포', price: 89000, modes: ['pre','main'] },
  { id: 'S-K02', cat: '건강', name: '[샘플] 프리미엄 견과 선물세트', spec: '8종', price: 29900, modes: ['main'],
    promo: { minQty: 10, label: '10개 이상 구매 시 1+1 증정 (확인 필요)' } },

  { id: 'S-G01', cat: '가공·생활', name: '[샘플] 스팸 복합 선물세트', spec: '8호', price: 39800, modes: ['main'],
    promo: { minQty: 10, label: '10개 이상 구매 시 개당 3,000원 할인', unitPrice: 36800 } },
  { id: 'S-G02', cat: '가공·생활', name: '[샘플] 참기름·들기름 세트', spec: '2종', price: 24900, modes: ['main'],
    promo: { bonus: { buy: 4, free: 1 }, label: '4+1 증정 (5개 담으면 1개 무료)' } },
  { id: 'S-G03', cat: '가공·생활', name: '[샘플] 샴푸 생활 선물세트', spec: '6종', price: 19900, modes: ['main'] },

  { id: 'S-L01', cat: '주류', name: '[샘플] 싱글몰트 위스키 12년', spec: '700ml', price: 89000, modes: ['main'], limited: true },
  { id: 'S-L02', cat: '주류', name: '[샘플] 프리미엄 와인 2본 세트', spec: '750ml×2', price: 59000, modes: ['main'], limited: true },
  { id: 'S-L03', cat: '주류', name: '[샘플] 전통 약주 선물세트', spec: '375ml×2', price: 35000, modes: ['main'], limited: true },
];
