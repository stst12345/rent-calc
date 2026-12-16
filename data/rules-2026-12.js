/* 전세·월세 계산기 — 법정 기준 데이터 (2026년 12월 16일 기준)
 *
 * 근거
 *  · 한국은행 기준금리 3.25% — 2026.11.26 금융통화위원회 인상(3.00% → 3.25%), 2026.12 기준 유지
 *    출처: 한국은행 「기준금리 추이」 https://www.bok.or.kr/portal/singl/baseRate/list.do?menuNo=200761
 *  · 전월세전환율 상한 = 연 1할(10%)과 「한국은행 기준금리 + 연 2%」 중 낮은 비율
 *    근거: 주택임대차보호법 제7조의2, 같은 법 시행령 제9조(시행 2026.7.1., 대통령령 제36423호)
 *  · 계약갱신 시 차임·보증금 증액 상한 = 약정 금액의 20분의 1(5%), 증액 후 1년 내 재증액 금지
 *    근거: 주택임대차보호법 제6조의3 제3항, 제7조 제2항
 *  · 주택 중개보수 상한요율 — 공인중개사법 시행규칙 [별표 1](2021.10.19. 신설), 시·도 조례 공통
 *  · 전세보증금반환보증 — HUG·HF: 주택가격(공시가격×140%)의 90% − 선순위채권,
 *    SGI서울보증: 공시가격×130%의 90%. 보증금 한도 수도권 7억원 / 그 외 5억원(HUG·HF)
 *    출처: HUG 전세보증금반환보증 상품안내(2026.10.30. 사전심사 시행), HF·SGI 상품안내
 */
window.RENT_RULES = {
  asOf: "2026-12-16",
  baseRate: 3.25,
  baseRateDate: "2026-11-26",
  conversion: {
    addPct: 2.0,      // 시행령 제9조 제2항
    flatCapPct: 10.0  // 시행령 제9조 제1항
  },
  renewal: {
    capPct: 5.0       // 주임법 제7조 제2항(20분의 1)
  },
  broker: {
    vatPct: 10,
    sale: [
      { max: 50000000,   rate: 0.6, cap: 250000 },
      { max: 200000000,  rate: 0.5, cap: 800000 },
      { max: 900000000,  rate: 0.4, cap: null },
      { max: 1200000000, rate: 0.5, cap: null },
      { max: 1500000000, rate: 0.6, cap: null },
      { max: Infinity,   rate: 0.7, cap: null }
    ],
    lease: [
      { max: 50000000,   rate: 0.5, cap: 200000 },
      { max: 100000000,  rate: 0.4, cap: 300000 },
      { max: 600000000,  rate: 0.3, cap: null },
      { max: 1200000000, rate: 0.4, cap: null },
      { max: 1500000000, rate: 0.5, cap: null },
      { max: Infinity,   rate: 0.6, cap: null }
    ],
    // 거래가액 산정: 월세는 보증금 + (월세 × 100), 그 금액이 5천만원 미만이면 보증금 + (월세 × 70)
    monthlyMultiplier: 100,
    monthlyMultiplierSmall: 70,
    smallThreshold: 50000000
  },
  guarantee: {
    hug: {
      priceRatio: 1.4,           // 공시가격 × 140% = 주택가격
      ltvPct: 90,                // 담보인정비율 90%
      seniorOfCollateralPct: 60, // 선순위채권 ≤ 주택가액(주택가격×90%)의 60%
      multiSeniorPct: 80,        // 단독·다중·다가구는 다른 임차인 보증금 포함 80%
      depositLimitCapital: 700000000,
      depositLimitOther: 500000000
    },
    sgi: {
      priceRatio: 1.3,           // 공시가격 × 130%
      ltvPct: 90
    }
  },
  risk: {
    jeonseRatio: { safe: 70, caution: 80 },  // 전세가율(%) 구간
    debtRatio:   { safe: 80, caution: 90 }   // 부채비율(%) 구간
  }
};
