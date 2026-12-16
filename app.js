/* 전세·월세 계산기 & 전세안심 진단 — 계산 엔진 + UI (2026-12)
 *
 * 구조
 *   1) 순수 계산 함수(E) — DOM과 분리. 테스트(tests/test_calc.py)가 quickjs로 직접 호출한다.
 *   2) 화면 연결부 — 입력이 바뀔 때마다 계산해 결과 카드를 다시 그린다.
 *
 * 모든 법정 수치는 data/rules-2026-12.js 에서 읽는다.
 */
(function (global) {
  "use strict";

  var RULES = global.RENT_RULES || {};
  var CONV = RULES.conversion || { addPct: 2, flatCapPct: 10 };
  var BROKER = RULES.broker || { vatPct: 10, sale: [], lease: [] };
  var GUAR = RULES.guarantee || {};
  var RISK = RULES.risk || { jeonseRatio: { safe: 70, caution: 80 }, debtRatio: { safe: 80, caution: 90 } };

  /* ── 숫자 유틸 ─────────────────────────────────────────── */
  function num(v) {
    if (typeof v === "number") return isFinite(v) ? v : 0;
    var n = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
    return isFinite(n) ? n : 0;
  }
  function fmt(n) {
    n = Math.round(Number(n) || 0);
    var s = String(Math.abs(n)), out = "";
    while (s.length > 3) { out = "," + s.slice(-3) + out; s = s.slice(0, -3); }
    return (n < 0 ? "-" : "") + s + out;
  }
  function money(n) {
    n = Math.round(Number(n) || 0);
    if (n === 0) return "0원";
    var sign = n < 0 ? "-" : "";
    n = Math.abs(n);
    var eok = Math.floor(n / 100000000);
    var man = Math.floor((n % 100000000) / 10000);
    var won = n % 10000;
    var parts = [];
    if (eok) parts.push(eok + "억");
    if (man) parts.push(fmt(man) + "만");
    if (won) parts.push(fmt(won));
    return sign + parts.join(" ") + "원";
  }
  function pct2(n) {
    if (n == null || !isFinite(n)) return "–";
    var r = Math.round(n * 100) / 100;
    return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(2).replace(/0$/, "")) + "%";
  }
  /* 퍼센트포인트(%p) 표기 */
  function pnt(n) {
    if (n == null || !isFinite(n)) return "–";
    var r = Math.round(n * 100) / 100;
    return (r % 1 === 0 ? r.toFixed(0) : String(r)) + "%p";
  }
  function gapText(rate, cap) {
    var d = Math.round((cap - rate) * 100) / 100;
    if (d > 0) return "상한보다 " + pnt(d) + " 낮음";
    if (d < 0) return "+" + pnt(-d) + " 초과";
    return "상한과 동일";
  }

  /* ── 1. 계산 엔진 ──────────────────────────────────────── */
  var E = {};

  /* 법정 전월세전환율 상한 = min(연 10%, 기준금리 + 2%p) */
  E.legalCap = function () {
    var base = num(RULES.baseRate);
    var cap = Math.min(num(CONV.flatCapPct), base + num(CONV.addPct));
    return Math.round(cap * 100) / 100;
  };
  E.capInfo = function () {
    return {
      baseRate: num(RULES.baseRate),
      addPct: num(CONV.addPct),
      flatCap: num(CONV.flatCapPct),
      cap: E.legalCap(),
      baseRateDate: RULES.baseRateDate || ""
    };
  };

  /* 전세 → 월세: 월세 = (전세보증금 − 남길 보증금) × 전환율 ÷ 12 */
  E.toMonthly = function (totalDeposit, remainDeposit, ratePct) {
    var converted = Math.max(0, num(totalDeposit) - num(remainDeposit));
    return Math.round(converted * num(ratePct) / 100 / 12);
  };
  /* 월세 → 전세: 전세보증금 = 보증금 + (월세 × 12 ÷ 전환율) */
  E.toDeposit = function (remainDeposit, monthly, ratePct) {
    var r = num(ratePct);
    if (r <= 0) return Math.round(num(remainDeposit));
    return Math.round(num(remainDeposit) + num(monthly) * 12 / (r / 100));
  };
  /* 실효 전환율(%) = 월세 × 12 ÷ 전환 대상 보증금 × 100 */
  E.impliedRate = function (totalDeposit, remainDeposit, monthly) {
    var converted = num(totalDeposit) - num(remainDeposit);
    if (converted <= 0) return 0;
    return num(monthly) * 12 / converted * 100;
  };

  /* 전세 → 월세 전환 진단 */
  E.convertDeposit = function (totalDeposit, remainDeposit, ratePct) {
    var cap = E.legalCap();
    var total = num(totalDeposit), remain = num(remainDeposit), rate = num(ratePct);
    var converted = Math.max(0, total - remain);
    var monthly = Math.round(converted * rate / 100 / 12);
    var capMonthly = Math.round(converted * cap / 100 / 12);
    return {
      mode: "deposit",
      totalDeposit: total,
      remainDeposit: remain,
      converted: converted,
      rate: rate,
      cap: cap,
      monthly: monthly,
      capMonthly: capMonthly,
      over: rate > cap + 1e-9,
      overPct: Math.max(0, rate - cap),
      excessMonthly: Math.max(0, monthly - capMonthly),
      excessAnnual: Math.max(0, monthly - capMonthly) * 12,
      annualInterest: Math.round(converted * rate / 100),
      capAnnualInterest: Math.round(converted * cap / 100),
      valid: total > remain
    };
  };

  /* 월세 → 전세 전환 진단 (비교할 전세보증금을 넣으면 실효 전환율까지) */
  E.convertRent = function (remainDeposit, monthly, ratePct, compareDeposit) {
    var cap = E.legalCap();
    var remain = num(remainDeposit), m = num(monthly), rate = num(ratePct), compare = num(compareDeposit);
    var fair = E.toDeposit(remain, m, rate);
    var fairAtCap = E.toDeposit(remain, m, cap);
    var implied = compare > remain ? E.impliedRate(compare, remain, m) : null;
    var capMonthly = compare > remain ? Math.round((compare - remain) * cap / 100 / 12) : null;
    return {
      mode: "rent",
      remainDeposit: remain,
      monthly: m,
      rate: rate,
      cap: cap,
      fairDeposit: fair,
      fairDepositAtCap: fairAtCap,
      compareDeposit: compare,
      impliedRate: implied,
      capMonthly: capMonthly,
      gapMonthly: capMonthly == null ? null : m - capMonthly,
      over: implied != null && implied > cap + 1e-9,
      valid: m > 0
    };
  };

  /* 전환율별 월세/전세 환산 표 */
  E.rateTable = function (totalDeposit, remainDeposit, rates) {
    var list = rates || [4, 4.5, 5, 5.25, 5.5, 6];
    var cap = E.legalCap();
    return list.map(function (r) {
      return {
        rate: r,
        monthly: E.toMonthly(totalDeposit, remainDeposit, r),
        annual: Math.round(Math.max(0, num(totalDeposit) - num(remainDeposit)) * r / 100),
        legal: Math.abs(r - cap) < 1e-9,
        over: r > cap + 1e-9
      };
    });
  };

  /* ── 2. 계약갱신청구권 5% 상한 ─────────────────────────── */
  /* 총액 = 보증금 + 월세 × 12. 증액 상한 = 총액 × (1 + 5%) */
  E.renewal = function (deposit, monthly, capPct) {
    var d = num(deposit), m = num(monthly);
    var cap = capPct == null ? num(RULES.renewal && RULES.renewal.capPct) || 5 : num(capPct);
    var total = d + m * 12;
    var maxTotal = Math.floor(total * (1 + cap / 100));
    return {
      deposit: d,
      monthly: m,
      capPct: cap,
      total: total,
      maxTotal: maxTotal,
      maxIncrease: maxTotal - total,
      maxDeposit: maxTotal - m * 12,          // 월세를 그대로 두고 올릴 수 있는 보증금
      maxMonthly: Math.floor((maxTotal - d) / 12), // 보증금을 그대로 두고 올릴 수 있는 월세
      maxDepositGain: maxTotal - m * 12 - d,
      maxMonthlyGain: Math.floor((maxTotal - d) / 12) - m
    };
  };

  /* 제안받은 새 조건이 5% 상한을 넘는지 */
  E.renewalGap = function (deposit, monthly, newDeposit, newMonthly, capPct) {
    var base = E.renewal(deposit, monthly, capPct);
    var nd = num(newDeposit), nm = num(newMonthly);
    var newTotal = nd + nm * 12;
    var rate = base.total > 0 ? (newTotal / base.total - 1) * 100 : 0;
    return {
      oldTotal: base.total,
      newTotal: newTotal,
      maxTotal: base.maxTotal,
      increase: newTotal - base.total,
      increasePct: rate,
      over: newTotal > base.maxTotal,
      excess: Math.max(0, newTotal - base.maxTotal),
      capPct: base.capPct
    };
  };

  /* ── 3. 중개보수 ───────────────────────────────────────── */
  E.brokerRows = function (dealType) {
    var rows = BROKER[dealType] || BROKER.sale || [];
    var prev = 0;
    return rows.map(function (r, i) {
      var row = {
        index: i,
        min: prev,
        max: r.max,
        rate: r.rate,
        cap: r.cap == null ? null : r.cap
      };
      prev = r.max;
      return row;
    });
  };

  E.brokerBracket = function (dealType, amount) {
    var rows = E.brokerRows(dealType);
    var a = num(amount);
    for (var i = 0; i < rows.length; i++) {
      if (a < rows[i].max) return rows[i];
    }
    return rows[rows.length - 1];
  };

  /* 월세 계약의 거래가액 = 보증금 + 월세 × 100, 5천만원 미만이면 보증금 + 월세 × 70 */
  E.leaseDealAmount = function (deposit, monthly) {
    var d = num(deposit), m = num(monthly);
    var base = d + m * num(BROKER.monthlyMultiplier || 100);
    if (base < num(BROKER.smallThreshold || 50000000)) {
      return Math.round(d + m * num(BROKER.monthlyMultiplierSmall || 70));
    }
    return Math.round(base);
  };

  /* vatMode: 'separate'(부가세 별도로 더함) | 'included'(상한액 안에 부가세 포함) */
  E.brokerFee = function (dealType, amount, vatMode) {
    var a = num(amount);
    var row = E.brokerBracket(dealType, a);
    var raw = a * row.rate / 100;
    var capped = row.cap != null && raw > row.cap;
    var fee = Math.round(capped ? row.cap : raw);
    var vatPct = num(BROKER.vatPct || 10);
    var vat, total, supply;
    if (vatMode === "included") {
      total = fee;
      vat = Math.round(fee * vatPct / (100 + vatPct));
      supply = total - vat;
    } else {
      supply = fee;
      vat = Math.round(fee * vatPct / 100);
      total = supply + vat;
    }
    return {
      dealType: dealType,
      amount: a,
      bracket: row,
      rate: row.rate,
      cap: row.cap,
      rawFee: Math.round(raw),
      capped: capped,
      fee: supply,
      supply: supply,
      vat: vat,
      total: total,
      vatMode: vatMode === "included" ? "included" : "separate"
    };
  };

  E.bracketLabel = function (row) {
    if (!row) return "";
    if (!isFinite(row.max)) return money(row.min) + " 이상";
    if (row.min === 0) return money(row.max) + " 미만";
    return money(row.min) + " ~ " + money(row.max) + " 미만";
  };

  /* ── 4. 전세 안심진단 ──────────────────────────────────── */
  function levelOf(value, band) {
    if (value == null || !isFinite(value)) return "unknown";
    if (value <= band.safe) return "safe";
    if (value <= band.caution) return "caution";
    return "danger";
  }
  var LEVEL_ORDER = { safe: 0, caution: 1, danger: 2, unknown: -1 };
  function worseLevel(a, b) {
    if (a === "unknown") return b;
    if (b === "unknown") return a;
    return LEVEL_ORDER[a] >= LEVEL_ORDER[b] ? a : b;
  }

  E.safety = function (opt) {
    opt = opt || {};
    var market = num(opt.marketPrice);
    var official = num(opt.officialPrice);
    var deposit = num(opt.deposit);
    var other = num(opt.otherDeposit);
    var seniorDirect = num(opt.seniorDebt);
    var senior = seniorDirect + other;
    var region = opt.region === "other" ? "other" : "capital";
    var type = opt.housingType || "apartment";
    var isMulti = type === "dagagu" || type === "detached";

    var jeonseRatio = market > 0 ? deposit / market * 100 : null;
    var debtRatio = market > 0 ? (senior + deposit) / market * 100 : null;

    var levelJeonse = levelOf(jeonseRatio, RISK.jeonseRatio);
    var levelDebt = levelOf(debtRatio, RISK.debtRatio);
    var level = worseLevel(levelJeonse, levelDebt);

    /* HUG·HF: 주택가격 = 시세(없으면 공시가격 × 140%), 한도 = 주택가격 × 90% − 선순위 */
    var hug = GUAR.hug || {};
    var hugPrice = market > 0 ? market : Math.round(official * num(hug.priceRatio || 1.4));
    var hugCollateral = Math.round(hugPrice * num(hug.ltvPct || 90) / 100);
    var hugMax = hugCollateral - senior;
    var hugDepositCap = region === "capital" ? num(hug.depositLimitCapital) : num(hug.depositLimitOther);
    var seniorPct = isMulti ? num(hug.multiSeniorPct || 80) : num(hug.seniorOfCollateralPct || 60);
    var seniorAllowed = Math.round(hugCollateral * seniorPct / 100);

    var sgi = GUAR.sgi || {};
    var sgiPrice = market > 0 ? market : Math.round(official * num(sgi.priceRatio || 1.3));
    var sgiCollateral = Math.round(sgiPrice * num(sgi.ltvPct || 90) / 100);
    var sgiMax = sgiCollateral - senior;

    /* 공시가격 기준 한도(126% 룰 = 140% × 90%, SGI는 117% = 130% × 90%) */
    var officialHug = official > 0 ? Math.round(official * num(hug.priceRatio || 1.4) * num(hug.ltvPct || 90) / 100) - senior : null;
    var officialSgi = official > 0 ? Math.round(official * num(sgi.priceRatio || 1.3) * num(sgi.ltvPct || 90) / 100) - senior : null;

    var checks = [];
    function addCheck(label, status, detail) {
      checks.push({ label: label, status: status, detail: detail });
    }
    addCheck("전입신고 + 확정일자", "check", "잔금일 당일 전입신고와 확정일자를 받아야 대항력·우선변제권이 생깁니다.");
    addCheck("등기부등본 갑구·을구 확인",
      seniorDirect > 0 ? "fail" : "check",
      seniorDirect > 0
        ? "선순위 근저당 채권최고액 " + money(seniorDirect) + " — 내 보증금보다 먼저 배당받는 금액입니다."
        : "을구 근저당·가압류가 없는지, 갑구 소유자가 계약 상대방과 같은지 확인하세요.");
    addCheck("임대인 국세·지방세 완납증명", "check", "세금 체납이 있으면 보증금 반환이 어려워질 수 있습니다. 계약 전 발급분을 요구하세요.");
    addCheck("건축물대장 위반건축물 표시", "check", "위반건축물이면 보증보험 가입이 거절될 수 있습니다.");
    addCheck("HUG·HF 전세보증금반환보증 한도",
      deposit <= hugMax && (senior <= seniorAllowed) ? "pass" : "fail",
      "주택가격 " + money(hugPrice) + "의 90% − 선순위 = 가입 가능 보증금 " + money(Math.max(0, hugMax)) +
      (deposit > hugMax ? " (내 보증금 " + money(deposit) + "은 " + money(deposit - hugMax) + " 초과)" : ""));
    addCheck("SGI서울보증 전세금보장신용보험 한도",
      deposit <= sgiMax ? "pass" : "fail",
      "공시가격·시세 기준 주택가격의 90% − 선순위 = " + money(Math.max(0, sgiMax)));
    addCheck("보증금 상한(수도권 7억 / 그 외 5억)",
      deposit <= hugDepositCap ? "pass" : "fail",
      "HUG·HF 기준 " + (region === "capital" ? "수도권" : "수도권 외") + " 한도 " + money(hugDepositCap));
    addCheck("선순위 채권 한도(" + seniorPct + "%)",
      senior <= seniorAllowed ? "pass" : "fail",
      "주택가액의 " + seniorPct + "% = " + money(seniorAllowed) + " (선순위 합계 " + money(senior) + ")");
    addCheck("다가구 다른 임차인 보증금 합산",
      isMulti && other > 0 ? (senior <= seniorAllowed ? "pass" : "fail") : "check",
      isMulti ? "다가구·단독주택은 다른 임차인의 확정일자 보증금까지 선순위로 합산됩니다." : "해당 없음(다가구·단독주택만 적용)");
    addCheck("안심전세 앱 사전심사", "check", "2026.10.30부터 잔금 전 사전심사로 가입 가능 여부를 먼저 확인할 수 있습니다.");
    addCheck("잔금일 등기부 재확인", "check", "계약 후 잔금 사이에 새 근저당이 설정되는 경우가 많습니다. 잔금 직전 다시 떼어 보세요.");

    var reasons = [];
    if (jeonseRatio != null) {
      if (levelJeonse === "danger") reasons.push("전세가율이 " + pct2(jeonseRatio) + "로 위험 구간(" + RISK.jeonseRatio.caution + "% 초과)입니다. 집값이 조금만 떨어져도 보증금이 매매가를 넘습니다.");
      else if (levelJeonse === "caution") reasons.push("전세가율 " + pct2(jeonseRatio) + " — 주의 구간입니다. 시세 하락 시 보증금 회수 위험이 커집니다.");
    }
    if (debtRatio != null) {
      if (levelDebt === "danger") reasons.push("부채비율이 " + pct2(debtRatio) + "로 위험 구간(" + RISK.debtRatio.caution + "% 초과)입니다. 경매 시 배당에서 밀릴 수 있습니다.");
      else if (levelDebt === "caution") reasons.push("부채비율 " + pct2(debtRatio) + " — 선순위 채권과 보증금을 합치면 시세의 " + pct2(debtRatio) + "입니다.");
    }
    if (senior > seniorAllowed) reasons.push("선순위 채권이 한도(" + money(seniorAllowed) + ")를 " + money(senior - seniorAllowed) + " 넘습니다.");
    if (deposit > hugMax) reasons.push("HUG·HF 보증 가입 한도를 " + money(deposit - hugMax) + " 넘어 보증보험에 들 수 없습니다.");

    return {
      marketPrice: market,
      officialPrice: official,
      deposit: deposit,
      otherDeposit: other,
      seniorDebt: senior,
      region: region,
      housingType: type,
      jeonseRatio: jeonseRatio,
      debtRatio: debtRatio,
      level: level,
      levelJeonse: levelJeonse,
      levelDebt: levelDebt,
      hug: {
        price: hugPrice,
        collateral: hugCollateral,
        max: Math.max(0, hugMax),
        possible: deposit <= hugMax && senior <= seniorAllowed && deposit <= hugDepositCap,
        shortfall: Math.max(0, deposit - hugMax),
        depositCap: hugDepositCap,
        depositOk: deposit <= hugDepositCap,
        seniorAllowed: seniorAllowed,
        seniorOk: senior <= seniorAllowed,
        seniorPct: seniorPct
      },
      sgi: {
        price: sgiPrice,
        collateral: sgiCollateral,
        max: Math.max(0, sgiMax),
        possible: deposit <= sgiMax,
        shortfall: Math.max(0, deposit - sgiMax)
      },
      officialLimit: { hug: officialHug, sgi: officialSgi },
      checks: checks,
      reasons: reasons
    };
  };

  E.pct2 = pct2;
  E.format = { comma: fmt, money: money, pct: pct2 };
  global.RentCalc = E;

  /* ── 5. 화면 연결부 ────────────────────────────────────── */
  if (typeof document === "undefined" || !document.getElementById) return;

  function $(id) { return document.getElementById(id); }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v; }
  function setClass(el, name, on) { if (el) el.classList.toggle(name, !!on); }
  function each(list, fn) { for (var i = 0; i < list.length; i++) fn(list[i], i); }
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }
  function radios(name) {
    var out = [], list = document.querySelectorAll('input[name="' + name + '"]');
    each(list, function (el) { if (el.checked) out = el; });
    return out;
  }
  function radioValue(name, fallback) {
    var el = document.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : fallback;
  }
  function amountInput(id, cb) {
    var el = $(id);
    if (!el) return;
    el.addEventListener("input", function () {
      var raw = el.value.replace(/[^0-9]/g, "");
      var n = raw ? Number(raw) : 0;
      el.value = raw ? fmt(n) : "";
      if (cb) cb(n);
    });
  }
  function val(id) { var el = $(id); return el ? num(el.value) : 0; }

  var state = { ready: false };

  /* 01 전환율 */
  function renderConvert() {
    var dir = radioValue("dir", "deposit");
    var rate = val("c-rate") || RentCalc.legalCap();
    var showDeposit = dir !== "rent";
    var fldTotal = $("fld-total"), fldMonthly = $("fld-monthly");
    if (fldTotal) fldTotal.hidden = false;
    if (fldMonthly) fldMonthly.hidden = showDeposit;
    setText("c-total-label", showDeposit ? "전환할 전세보증금" : "비교할 전세보증금");
    setText("c-total-hint", showDeposit
      ? "월세로 바꾸려는 전세보증금 전액입니다."
      : "이 전세와 비교하면 실효 전환율을 계산합니다. 모르면 그대로 두세요.");

    var remain = val("c-remain");
    var total = val("c-total");
    var cap = RentCalc.legalCap();

    if (showDeposit) {
      var r = RentCalc.convertDeposit(total, remain, rate);
      setText("c-badge", r.over ? "법정 상한 초과" : "법정 상한 이내");
      setClass($("c-badge"), "is-danger", r.over);
      setClass($("c-badge"), "is-good", !r.over);
      setText("c-big", fmt(r.monthly));
      setText("c-big-unit", "원 / 월");
      setText("c-big-label", "전환하면 받게 되는 월세");
      setText("c-converted-label", "전환 대상 보증금");
      setText("c-annual-label", "연 이자 상당액");
      setText("c-capbase-label", "상한 기준 월세");
      setText("c-diff-label", "초과분 (월)");
      setText("c-big-sub", "전환 대상 " + money(r.converted) + " × " + pct2(rate) + " ÷ 12" +
        (r.over ? " · 상한 기준 " + money(r.capMonthly) : ""));
      setText("c-converted", money(r.converted));
      setText("c-rate-out", pct2(rate));
      setText("c-cap-out", pct2(cap));
      setText("c-gap", gapText(rate, cap));
      setText("c-annual", money(r.annualInterest));
      setText("c-capbase", fmt(r.capMonthly) + "원 / 월");
      setText("c-diff", r.over ? "월 " + fmt(r.excessMonthly) + "원 · 2년 " + money(r.excessMonthly * 24) : "초과분 없음");
      var advice = [];
      if (r.over) {
        advice.push(" 법정 상한 " + pct2(cap) + "를 넘는 전환율(" + pct2(rate) + ")은 효력이 없습니다. 초과분 월 " + money(r.excessMonthly) + "은 반환을 청구할 수 있습니다(주임법 제10조의2).");
        advice.push("임대인에게 법정 상한 기준 월세 " + money(r.capMonthly) + "을 제시하고 조정을 요구해 보세요.");
      } else {
        advice.push("법정 상한 " + pct2(cap) + " 이내의 전환율입니다. 임대인이 이 비율로 전환을 요구하면 거절하기 어렵습니다.");
      }
      advice.push("연 이자 상당액 " + money(r.annualInterest) + "은 보증금을 맡기는 대신 월세로 내는 금액입니다. 전환율이 낮을수록 세입자에게 유리합니다.");
      renderList("c-advice", advice);
      var rows = RentCalc.rateTable(total, remain, [4, 4.5, 5, cap, 5.5, 6].filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; }));
      setText("c-th-primary", "월세");
      setText("c-th-secondary", "연 임대료");
      renderRateRows(rows.map(function (x) {
        return { rate: x.rate, legal: x.legal, over: x.over, primary: fmt(x.monthly) + "원", secondary: money(x.annual) };
      }));
      setText("c-note", "주택임대차보호법 제7조의2 · 시행령 제9조: 전환율 상한은 연 10%와 기준금리(" + pct2(RentCalc.capInfo().baseRate) + ") + 2%p 중 낮은 비율입니다. 신규 계약의 월세 자체를 규제하는 조항은 아니며, 존속 중인 임대차에서 보증금을 월세로 바꿀 때 적용됩니다.");
    } else {
      var rr = RentCalc.convertRent(remain, val("c-monthly"), rate, total);
      setText("c-big", fmt(rr.fairDeposit));
      setText("c-big-unit", "원");
      setText("c-big-label", "이 월세 조건의 전세 환산액");
      setText("c-converted-label", "법정 상한 기준 환산액");
      setText("c-annual-label", "실효 전환율");
      setText("c-capbase-label", "상한 기준 월세");
      setText("c-diff-label", "입력 월세와 차이");
      setText("c-big-sub", "보증금 " + money(remain) + " + 월세 " + money(rr.monthly) + " × 12 ÷ " + pct2(rate));
      var implied = rr.impliedRate;
      var levelTag = rr.over ? "법정 상한 초과" : (implied == null ? "비교 전세 없음" : "법정 상한 이내");
      setText("c-badge", levelTag);
      setClass($("c-badge"), "is-danger", !!rr.over);
      setClass($("c-badge"), "is-good", !rr.over && implied != null);
      setText("c-converted", money(rr.fairDepositAtCap));
      setText("c-rate-out", pct2(rate));
      setText("c-cap-out", pct2(cap));
      setText("c-gap", implied == null ? "–" : gapText(implied, cap));
      setText("c-annual", implied == null ? "–" : pct2(implied));
      setText("c-capbase", rr.capMonthly == null ? "–" : fmt(rr.capMonthly) + "원 / 월");
      setText("c-diff", rr.gapMonthly == null ? "–" : (rr.gapMonthly > 0 ? "월 " + fmt(rr.gapMonthly) + "원 초과" : "월 " + fmt(-rr.gapMonthly) + "원 낮음"));
      var adv2 = [];
      if (implied == null) {
        adv2.push("비교할 전세보증금을 넣으면 이 월세가 법정 상한 안에 있는지 바로 판정해 드립니다.");
      } else if (rr.over) {
        adv2.push("실효 전환율 " + pct2(implied) + "는 법정 상한 " + pct2(cap) + "를 넘습니다. 월 " + money(rr.gapMonthly) + "만큼 더 내는 조건입니다.");
      } else {
        adv2.push("실효 전환율 " + pct2(implied) + "로 법정 상한 " + pct2(cap) + " 이내입니다. 전환율이 낮을수록 월세 조건이 유리합니다.");
      }
      adv2.push("같은 월세를 법정 상한 " + pct2(cap) + "로 환산하면 전세 " + money(rr.fairDepositAtCap) + "과 같은 조건입니다.");
      renderList("c-advice", adv2);
      var rows2 = RentCalc.rateTable(rr.compareDeposit, remain, [4, 4.5, 5, cap, 5.5, 6].filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; }));
      setText("c-th-primary", "전세 환산액");
      setText("c-th-secondary", "월세 연액");
      renderRateRows(rows2.map(function (x) {
        return { rate: x.rate, legal: x.legal, over: x.over,
          primary: money(RentCalc.toDeposit(remain, rr.monthly, x.rate)),
          secondary: money(rr.monthly * 12) };
      }));
      setText("c-note", "월세 → 전세 환산: 전세보증금 = 보증금 + (월세 × 12 ÷ 전환율). 법정 상한 " + pct2(cap) + "은 전환율의 상한이므로, 이보다 낮은 전환율로 계산한 전세 환산액이 세입자에게 유리합니다.");
    }
  }

  function renderRateRows(rows) {
    var body = $("c-tbody");
    if (!body) return;
    var html = "";
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      html += '<tr class="' + (r.legal ? "is-legal" : "") + (r.over ? " is-over" : "") + '">' +
        "<th scope=\"row\">" + pct2(r.rate) + (r.legal ? ' <span class="tag legal">법정 상한</span>' : "") + "</th>" +
        "<td>" + r.primary + "</td>" +
        "<td>" + r.secondary + "</td></tr>";
    }
    body.innerHTML = html;
  }

  function renderList(id, items) {
    var el = $(id);
    if (!el) return;
    el.innerHTML = items.map(function (t) { return "<li>" + t + "</li>"; }).join("");
  }

  /* 02 갱신 5% */
  function renderRenewal() {
    var d = val("r-deposit"), m = val("r-monthly"), cap = val("r-cap") || 5;
    var r = RentCalc.renewal(d, m, cap);
    setText("r-total", money(r.total));
    setText("r-max", money(r.maxTotal));
    setText("r-maxdep", money(Math.max(0, r.maxDeposit)));
    setText("r-maxmon", fmt(Math.max(0, r.maxMonthly)) + "원 / 월");
    setText("r-max-gain", "보증금 +" + money(Math.max(0, r.maxDepositGain)) + " · 월세 +" + money(Math.max(0, r.maxMonthlyGain)));

    var g = RentCalc.renewalGap(d, m, val("r-new-deposit"), val("r-new-monthly"), cap);
    setText("r-new-total", money(g.newTotal));
    setText("r-new-rate", pct2(g.increasePct));
    setText("r-new-gap", g.over ? "상한 초과 +" + money(g.excess) : (g.increase > 0 ? "상한까지 " + money(g.maxTotal - g.newTotal) + " 여유" : "인상 없음"));
    setText("r-badge", g.over ? "5% 상한 초과" : "5% 상한 이내");
    setClass($("r-badge"), "is-danger", g.over);
    setClass($("r-badge"), "is-good", !g.over);

    var advice = [];
    if (g.over) advice.push("제안받은 조건은 총액 기준 " + pct2(g.increasePct) + " 인상으로, 법정 상한 5%를 " + money(g.excess) + " 넘습니다. 초과 부분은 효력이 없습니다.");
    else advice.push("제안받은 조건은 총액 기준 " + pct2(g.increasePct) + " 인상으로 5% 상한 이내입니다.");
    advice.push("5%는 '보증금 + 월세×12' 총액 기준입니다. 보증금을 올리든 월세를 올리든 합쳐서 5%를 넘으면 안 됩니다.");
    advice.push("증액은 계약체결 또는 마지막 증액 후 1년이 지나야 청구할 수 있습니다(주임법 제7조 제1항).");
    renderList("r-advice", advice);
  }

  /* 03 중개보수 */
  function renderBroker() {
    var type = radioValue("b-type", "sale") === "lease" ? "lease" : "sale";
    var isLease = type === "lease";
    var monthlyOn = $("b-monthly-on") && $("b-monthly-on").checked;
    var mf = $("b-monthly-field");
    if (mf) mf.hidden = !(isLease && monthlyOn);
    setText("b-amount-label", isLease ? "보증금" : "매매가");
    var amount;
    if (isLease && monthlyOn) {
      amount = RentCalc.leaseDealAmount(val("b-amount"), val("b-monthly"));
      setText("b-deal", money(amount));
      setText("b-deal-note", "보증금 " + money(val("b-amount")) + " + 월세 " + money(val("b-monthly")) + " × " +
        (val("b-amount") + val("b-monthly") * 100 < 50000000 ? "70" : "100") + " 로 산정한 거래가액입니다.");
    } else {
      amount = val("b-amount");
      setText("b-deal", money(amount));
      setText("b-deal-note", isLease ? "전세보증금을 거래금액으로 봅니다." : "매매가를 거래금액으로 봅니다.");
    }
    var vatMode = radioValue("b-vat", "separate") === "included" ? "included" : "separate";
    var r = RentCalc.brokerFee(type, amount, vatMode);
    setText("b-bracket", RentCalc.bracketLabel(r.bracket));
    setText("b-rate", pct2(r.rate));
    setText("b-cap", r.cap == null ? "없음" : fmt(r.cap) + "원");
    setText("b-fee", fmt(r.fee) + "원");
    setText("b-vat", fmt(r.vat) + "원");
    setText("b-total", fmt(r.total) + "원");
    setText("b-total-dup", fmt(r.total) + "원");
    setText("b-badge", r.capped ? "한도액 적용" : "요율 기준");
    setClass($("b-badge"), "is-warn", r.capped);
    setClass($("b-badge"), "is-good", !r.capped);
    setText("b-vat-label", r.vatMode === "included" ? "부가세(포함)" : "부가세(10% 별도)");
    setText("b-note", r.capped
      ? "계산액 " + money(r.rawFee) + "이 한도액 " + money(r.cap) + "을 넘어 한도액으로 제한했습니다. 중개보수는 상한요율과 한도액을 넘을 수 없습니다."
      : "거래금액 × 상한요율 " + pct2(r.rate) + " = " + money(r.rawFee) + ". 상한요율 이내에서 협의해 정하는 것이므로 이 금액은 최대치입니다.");

    var rows = RentCalc.brokerRows(type);
    each(document.querySelectorAll("[data-broker-row]"), function (el) {
      var rowType = el.getAttribute("data-broker-type");
      var idx = Number(el.getAttribute("data-broker-row"));
      setClass(el, "is-active", rowType === type && idx === r.bracket.index);
      setClass(el, "is-dim", rowType !== type);
    });
  }

  /* 04 안심진단 */
  function renderSafety() {
    var typeEl = $("s-type");
    var opt = {
      marketPrice: val("s-market"),
      officialPrice: val("s-official"),
      seniorDebt: val("s-senior"),
      otherDeposit: val("s-other"),
      deposit: val("s-deposit"),
      region: radioValue("s-region", "capital"),
      housingType: typeEl ? typeEl.value : "apartment"
    };
    var r = RentCalc.safety(opt);
    var label = { safe: "안전", caution: "주의", danger: "위험", unknown: "진단 불가" }[r.level];
    var desc = {
      safe: "전세가율과 부채비율이 모두 안정 구간입니다. 그래도 등기부등본과 보증보험 가입 가능 여부는 계약 전에 확인하세요.",
      caution: "집값이 조금만 내려도 보증금 회수가 어려워질 수 있습니다. 보증보험 가입과 선순위 채권 확인을 먼저 하세요.",
      danger: "깡통전세 위험이 높습니다. 보증금을 낮추거나 보증보험 가입이 가능한 조건으로 다시 협상하는 것을 권합니다.",
      unknown: "매매 시세를 입력하면 진단할 수 있습니다."
    }[r.level];
    setText("s-level", label);
    setText("s-level-desc", desc);
    var badge = $("s-level");
    if (badge) {
      badge.className = "level-badge lv-" + r.level;
    }
    setText("s-jeonse", pct2(r.jeonseRatio));
    setText("s-debt", pct2(r.debtRatio));
    var bar1 = $("s-jeonse-bar");
    if (bar1) bar1.style.setProperty("--w", Math.max(0, Math.min(100, r.jeonseRatio == null ? 0 : r.jeonseRatio)) + "%");
    var bar2 = $("s-debt-bar");
    if (bar2) bar2.style.setProperty("--w", Math.max(0, Math.min(100, r.debtRatio == null ? 0 : r.debtRatio)) + "%");
    setText("s-jeonse-tag", levelText(r.levelJeonse));
    setText("s-debt-tag", levelText(r.levelDebt));

    setText("s-sum-deposit", money(r.deposit));
    setText("s-sum-market", money(r.marketPrice));
    setText("s-sum-senior", money(r.seniorDebt));
    setText("s-sum-other", money(r.otherDeposit));

    setText("s-hug-price", money(r.hug.price));
    setText("s-hug-max", money(r.hug.max));
    setText("s-hug-status", r.hug.possible ? "가입 가능" : "가입 불가");
    setClass($("s-hug-row"), "is-fail", !r.hug.possible);
    setText("s-hug-detail", r.hug.possible
      ? "주택가격의 90% − 선순위 = " + money(r.hug.max) + "까지 보증됩니다."
      : "가입 한도를 " + money(r.hug.shortfall) + " 넘습니다. 보증금을 낮추지 않으면 보증보험에 들 수 없습니다.");
    setText("s-sgi-max", money(r.sgi.max));
    setText("s-sgi-status", r.sgi.possible ? "가입 가능" : "가입 불가");
    setClass($("s-sgi-row"), "is-fail", !r.sgi.possible);
    setText("s-official-126", r.officialLimit.hug == null ? "공시가격을 입력하면 126% 룰 한도를 계산합니다" :
      "공시가격 기준 한도(선순위 차감): HUG·HF " + money(r.officialLimit.hug) + " · SGI " + money(r.officialLimit.sgi));

    var ul = $("s-checks");
    if (ul) {
      ul.innerHTML = r.checks.map(function (c) {
        var mark = c.status === "pass" ? "통과" : c.status === "fail" ? "걸림" : "확인";
        return '<li class="chk ' + c.status + '"><span class="chk-mark">' + mark + "</span>" +
          '<div><b>' + c.label + "</b><p>" + c.detail + "</p></div></li>";
      }).join("");
    }
    renderList("s-advice", r.reasons.length ? r.reasons : ["전세가율과 부채비율이 안정 구간입니다. 계약 전 등기부등본과 보증보험 가입 가능 여부만 확인하세요."]);
  }

  function levelText(l) {
    return { safe: "안전", caution: "주의", danger: "위험", unknown: "–" }[l] || "–";
  }

  function renderAll() {
    try { renderConvert(); } catch (e) {}
    try { renderRenewal(); } catch (e) {}
    try { renderBroker(); } catch (e) {}
    try { renderSafety(); } catch (e) {}
  }

  function init() {
    if (state.ready) return;
    state.ready = true;
    ["c-total", "c-remain", "c-monthly", "r-deposit", "r-monthly", "r-new-deposit", "r-new-monthly", "b-amount", "b-monthly", "s-market", "s-official", "s-senior", "s-other", "s-deposit"]
      .forEach(function (id) { amountInput(id, renderAll); });
    each(document.querySelectorAll('input[name="dir"]'), function (el) { el.addEventListener("change", renderConvert); });
    each(document.querySelectorAll('input[name="b-type"], input[name="b-vat"], input[name="s-region"]'), function (el) { el.addEventListener("change", renderAll); });
    on("b-monthly-on", "change", renderBroker);
    on("s-type", "change", renderSafety);
    on("c-rate", "input", renderConvert);
    on("r-cap", "input", renderRenewal);
    on("c-rate", "change", renderConvert);

    /* 금액 빠른 선택 칩 */
    each(document.querySelectorAll(".chip[data-fill]"), function (btn) {
      btn.addEventListener("click", function () {
        var target = $(btn.getAttribute("data-fill"));
        if (!target) return;
        var v = Number(btn.getAttribute("data-value") || 0);
        target.value = v ? fmt(v) : "0";
        renderAll();
      });
    });

    /* 전환율 칩 */
    var chips = $("c-rate-chips");
    if (chips) chips.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".chip") : null;
      if (!btn) return;
      var v = btn.getAttribute("data-rate");
      if ($("c-rate")) $("c-rate").value = v;
      each(chips.querySelectorAll(".chip"), function (c) { c.classList.toggle("is-on", c === btn); });
      renderConvert();
    });
    renderAll();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : this);
