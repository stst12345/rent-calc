#!/usr/bin/env python3
"""계산 엔진 단위 테스트 — app.js를 quickjs로 실제 실행해 법정 기준값과 대조한다.

독립성 원칙: 기대값은 app.js/data 파일에서 읽어 오지 않고, 이 테스트에 법령·고시 숫자를
직접 적어 둔다. 엔진이나 데이터가 틀어지면 여기서 실패한다.

  · 전월세전환율 상한 : min(연 10%, 한국은행 기준금리 + 연 2%p)
        주택임대차보호법 제7조의2, 같은 법 시행령 제9조
  · 갱신 증액 상한     : 약정 차임·보증금의 20분의 1(5%) — 같은 법 제7조 제2항
  · 중개보수 상한요율  : 공인중개사법 시행규칙 [별표 1] (2021.10.19 시행)
  · 전세보증 가입 한도 : HUG·HF 주택가격(공시가×140%)의 90% − 선순위, SGI 130%의 90%

실행: python3 tests/test_calc.py
"""
import pathlib
import sys

import quickjs

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_JS = ROOT / "data" / "rules-2026-12.js"
APP_JS = ROOT / "app.js"

fails = []


def check(name, got, want, tol=0):
    ok = abs(got - want) <= tol if isinstance(got, (int, float)) and isinstance(want, (int, float)) else got == want
    print(("  PASS " if ok else "  FAIL ") + f"{name}: {got}" + ("" if ok else f" (기대 {want})"))
    if not ok:
        fails.append(name)


def check_true(name, cond, detail=""):
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else f" ({detail})"))
    if not cond:
        fails.append(name)


def load():
    ctx = quickjs.Context()
    ctx.eval("var window = {};")
    ctx.eval(DATA_JS.read_text(encoding="utf-8"))
    ctx.eval(APP_JS.read_text(encoding="utf-8"))
    # 데이터·엔진은 window에 붙으므로 전역 별칭을 만들어 테스트 식을 짧게 쓴다
    ctx.eval("var RENT_RULES = window.RENT_RULES, RentCalc = window.RentCalc;")
    return ctx


def js(ctx, expr):
    import json
    return json.loads(ctx.eval(f"JSON.stringify({expr})"))


# ── 법정 기준값 (테스트가 직접 들고 있는 원본) ─────────────────────────────
BASE_RATE = 3.25            # 한국은행 2026.11.26 결정
CAP = 5.25                  # min(10, 3.25 + 2)
BROKER_SALE = [(5_000_000_0, 0.6, 250_000), (200_000_000, 0.5, 800_000),
               (900_000_000, 0.4, None), (1_200_000_000, 0.5, None),
               (1_500_000_000, 0.6, None), (float("inf"), 0.7, None)]
BROKER_LEASE = [(5_000_000_0, 0.5, 200_000), (100_000_000, 0.4, 300_000),
                (600_000_000, 0.3, None), (1_200_000_000, 0.4, None),
                (1_500_000_000, 0.5, None), (float("inf"), 0.6, None)]


def main():
    ctx = load()

    print("\n[1] 법정 전환율 상한")
    check("기준금리", js(ctx, "RENT_RULES.baseRate"), BASE_RATE)
    check("상한 = min(10%, 3.25%+2%)", js(ctx, "RentCalc.legalCap()"), CAP)
    check("capInfo 상한", js(ctx, "RentCalc.capInfo().cap"), CAP)
    # 기준금리가 9.5%면 10% 상한에 걸린다
    ctx.eval("RENT_RULES.baseRate = 9.5;")
    check("기준금리 9.5% → 10% 상한", js(ctx, "RentCalc.legalCap()"), 10)
    ctx.eval(f"RENT_RULES.baseRate = {BASE_RATE};")
    check("원복", js(ctx, "RentCalc.legalCap()"), CAP)

    print("\n[2] 전세 → 월세")
    m = js(ctx, "RentCalc.toMonthly(300000000, 50000000, 5.25)")
    check("(3억-5천만)×5.25%÷12", m, 1_093_750)
    r = js(ctx, "RentCalc.convertDeposit(300000000, 50000000, 5.25)")
    check("전환 대상", r["converted"], 250_000_000)
    check("월세", r["monthly"], 1_093_750)
    check("상한 이내", r["over"], False)
    check("상한 기준 월세", r["capMonthly"], 1_093_750)
    check("연 이자 상당액", r["annualInterest"], 13_125_000)

    print("\n[3] 상한 초과 진단 (6%)")
    r6 = js(ctx, "RentCalc.convertDeposit(300000000, 50000000, 6)")
    check("6% 월세", r6["monthly"], 1_250_000)
    check("초과 판정", r6["over"], True)
    check("초과폭(%p)", r6["overPct"], 0.75)
    check("월 초과분", r6["excessMonthly"], 156_250)
    check("연 초과분", r6["excessAnnual"], 1_875_000)
    check("연 이자 상당액 6%", r6["annualInterest"], 15_000_000)
    # 보증금을 모두 남기면 전환 대상이 0 → 월세 0, 초과 판정 없음
    r0 = js(ctx, "RentCalc.convertDeposit(100000000, 100000000, 6)")
    check("전환 대상 0 → 월세 0", r0["monthly"], 0)
    check("전환 대상 0 → valid false", r0["valid"], False)

    print("\n[4] 월세 → 전세")
    check("보증금 5천·월 70만·5.25% → 전세",
          js(ctx, "RentCalc.toDeposit(50000000, 700000, 5.25)"), 210_000_000)
    rr = js(ctx, "RentCalc.convertRent(50000000, 700000, 5.25, 300000000)")
    check("전세 환산액", rr["fairDeposit"], 210_000_000)
    check("실효 전환율(3억 기준)", round(rr["impliedRate"], 4), 3.36)
    check("상한 기준 월세", rr["capMonthly"], 1_093_750)
    check("입력 월세 차이", rr["gapMonthly"], -393_750)
    check("상한 이내", rr["over"], False)
    check("실효 전환율 함수", round(js(ctx, "RentCalc.impliedRate(300000000, 50000000, 1250000)"), 4), 6.0)

    print("\n[5] 전환율별 환산표")
    table = js(ctx, "RentCalc.rateTable(300000000, 50000000, [4, 4.5, 5, 5.25, 6])")
    check("행 수", len(table), 5)
    check("4% 월세", table[0]["monthly"], 833_333)
    check("5.25% 행이 법정 상한", [row["rate"] for row in table if row["legal"]], [5.25])
    check("6% 초과 표시", [row["over"] for row in table], [False, False, False, False, True])

    print("\n[6] 계약갱신 5% 상한")
    rn = js(ctx, "RentCalc.renewal(200000000, 500000, 5)")
    check("총액(보증금+월세×12)", rn["total"], 206_000_000)
    check("5% 상한 총액", rn["maxTotal"], 216_300_000)
    check("보증금만 올릴 때 최대", rn["maxDeposit"], 210_300_000)
    check("월세만 올릴 때 최대(내림)", rn["maxMonthly"], 1_358_333)
    check("보증금 증액 여지", rn["maxDepositGain"], 10_300_000)
    check("월세 증액 여지", rn["maxMonthlyGain"], 858_333)
    # 전세(월세 0)만 있는 경우
    rj = js(ctx, "RentCalc.renewal(300000000, 0, 5)")
    check("전세 3억 → 상한 보증금", rj["maxDeposit"], 315_000_000)
    # 제안 조건 검사
    g1 = js(ctx, "RentCalc.renewalGap(200000000, 500000, 200000000, 525000, 5)")
    check("월세 5% 인상 → 상한 이내", g1["over"], False)
    check("월세 5% 인상 총액", g1["newTotal"], 206_300_000)
    check("인상률(%)", round(g1["increasePct"], 4), 0.1456)
    g2 = js(ctx, "RentCalc.renewalGap(200000000, 500000, 230000000, 500000, 5)")
    check("보증금 3천만 인상 → 초과", g2["over"], True)
    check("초과액", g2["excess"], 19_700_000)
    g3 = js(ctx, "RentCalc.renewalGap(200000000, 500000, 200000000, 1500000, 5)")
    check("월세 100만 인상 → 초과", g3["over"], True)
    check("월세 100만 인상 초과액", g3["excess"], 1_700_000)
    g4 = js(ctx, "RentCalc.renewalGap(200000000, 500000, 200000000, 750000, 5)")
    check("월세 25만 인상은 상한 이내(연 300만 < 1,030만)", g4["over"], False)

    print("\n[7] 중개보수 요율표")
    for kind, table_rows in (("sale", BROKER_SALE), ("lease", BROKER_LEASE)):
        rows = js(ctx, f"RentCalc.brokerRows('{kind}')")
        check(f"{kind} 구간 수", len(rows), 6)
        check(f"{kind} 요율", [r["rate"] for r in rows], [r[1] for r in table_rows])
        check(f"{kind} 한도액", [r["cap"] for r in rows], [r[2] for r in table_rows])
        check(f"{kind} 상한 경계", [r["max"] for r in rows][:5],
              [r[0] for r in table_rows][:5])

    print("\n[8] 중개보수 계산")
    cases = [
        ("매매 4,500만 (0.6% → 한도 25만)", "sale", 45_000_000, 250_000, True),
        ("매매 5,000만 (0.5%)", "sale", 50_000_000, 250_000, False),
        ("매매 6억 (0.4%)", "sale", 600_000_000, 2_400_000, False),
        ("매매 9억 (0.5%)", "sale", 900_000_000, 4_500_000, False),
        ("매매 15억 (0.7%)", "sale", 1_500_000_000, 10_500_000, False),
        ("임대차 4,900만 (0.5% → 한도 20만)", "lease", 49_000_000, 200_000, True),
        ("임대차 3억 (0.3%)", "lease", 300_000_000, 900_000, False),
        ("임대차 6억 (0.4%)", "lease", 600_000_000, 2_400_000, False),
    ]
    for label, kind, amount, want_fee, want_capped in cases:
        res = js(ctx, f"RentCalc.brokerFee('{kind}', {amount}, 'separate')")
        check(label, res["fee"], want_fee)
        check(label + " 한도 적용", res["capped"], want_capped)
        check(label + " 부가세", res["vat"], round(want_fee * 0.1))
        check(label + " 합계", res["total"], want_fee + round(want_fee * 0.1))
    inc = js(ctx, "RentCalc.brokerFee('sale', 600000000, 'included')")
    check("부가세 포함 → 총액=보수", inc["total"], 2_400_000)
    check("부가세 포함 → 부가세", inc["vat"], 218_182)
    check("부가세 포함 → 공급가액", inc["supply"], 2_181_818)

    print("\n[9] 월세 계약 거래가액 산정")
    check("보증금 1천·월 50만 → 6천만", js(ctx, "RentCalc.leaseDealAmount(10000000, 500000)"), 60_000_000)
    check("보증금 500만·월 30만 → 2,600만(×70)", js(ctx, "RentCalc.leaseDealAmount(5000000, 300000)"), 26_000_000)
    check("2,600만 구간 보수", js(ctx, "RentCalc.brokerFee('lease', 26000000, 'separate')")["fee"], 130_000)
    check("보증금 1천·월 50만 보수", js(ctx, "RentCalc.brokerFee('lease', 60000000, 'separate')")["fee"], 240_000)

    print("\n[10] 전세 안심진단 — 안전/주의/위험")
    s1 = js(ctx, "RentCalc.safety({marketPrice:400000000, officialPrice:250000000, seniorDebt:0, otherDeposit:0, deposit:240000000, region:'capital', housingType:'apartment'})")
    check("전세가율 60%", s1["jeonseRatio"], 60)
    check("부채비율 60%", s1["debtRatio"], 60)
    check("판정 안전", s1["level"], "safe")
    check("HUG 한도(4억×90%)", s1["hug"]["max"], 360_000_000)
    check("HUG 가입 가능", s1["hug"]["possible"], True)
    check("공시가 126% 한도", s1["officialLimit"]["hug"], 315_000_000)
    check("공시가 117% 한도(SGI)", s1["officialLimit"]["sgi"], 292_500_000)

    s2 = js(ctx, "RentCalc.safety({marketPrice:400000000, officialPrice:250000000, seniorDebt:0, otherDeposit:0, deposit:300000000, region:'capital', housingType:'apartment'})")
    check("전세가율 75%", s2["jeonseRatio"], 75)
    check("판정 주의", s2["level"], "caution")
    check("전세가율 등급", s2["levelJeonse"], "caution")
    check("부채비율 등급", s2["levelDebt"], "safe")

    s3 = js(ctx, "RentCalc.safety({marketPrice:400000000, officialPrice:250000000, seniorDebt:100000000, otherDeposit:0, deposit:350000000, region:'capital', housingType:'apartment'})")
    check("전세가율 87.5%", s3["jeonseRatio"], 87.5)
    check("부채비율 112.5%", s3["debtRatio"], 112.5)
    check("판정 위험", s3["level"], "danger")
    check("HUG 한도(3.6억-1억)", s3["hug"]["max"], 260_000_000)
    check("HUG 가입 불가", s3["hug"]["possible"], False)
    check("부족액", s3["hug"]["shortfall"], 90_000_000)
    check("선순위 60% 한도", s3["hug"]["seniorAllowed"], 216_000_000)
    check("선순위 통과", s3["hug"]["seniorOk"], True)

    print("\n[11] 전세 안심진단 — 보증금 한도·선순위·다가구")
    s4 = js(ctx, "RentCalc.safety({marketPrice:800000000, officialPrice:0, seniorDebt:0, otherDeposit:0, deposit:550000000, region:'other', housingType:'apartment'})")
    check("수도권 외 한도 5억", s4["hug"]["depositCap"], 500_000_000)
    check("5.5억 → 한도 초과", s4["hug"]["depositOk"], False)
    check("HUG 가입 불가", s4["hug"]["possible"], False)
    s5 = js(ctx, "RentCalc.safety({marketPrice:500000000, officialPrice:0, seniorDebt:250000000, otherDeposit:100000000, deposit:200000000, region:'capital', housingType:'dagagu'})")
    check("다가구 선순위 합계", s5["seniorDebt"], 350_000_000)
    check("다가구 선순위 한도 80%", s5["hug"]["seniorAllowed"], 360_000_000)
    check("다가구 선순위 통과", s5["hug"]["seniorOk"], True)
    check("시세 없음 → 공시가×140%", js(ctx, "RentCalc.safety({marketPrice:0, officialPrice:300000000, deposit:200000000})")["hug"]["price"], 420_000_000)

    print("\n[12] 진단 체크리스트")
    labels = [c["label"] for c in s3["checks"]]
    check("체크리스트 11항목", len(s3["checks"]), 11)
    check_true("등기부 항목 포함", "등기부등본 갑구·을구 확인" in labels)
    check_true("안심전세 사전심사 포함", "안심전세 앱 사전심사" in labels)
    check("선순위 있으면 등기부 항목 걸림", [c["status"] for c in s3["checks"] if c["label"].startswith("등기부")], ["fail"])
    check("선순위 없으면 확인 필요", [c["status"] for c in s1["checks"] if c["label"].startswith("등기부")], ["check"])
    check("위험 사유 3가지", len(s3["reasons"]), 3)
    check_true("보증 한도 초과 사유 포함", any("가입 한도를" in x for x in s3["reasons"]))

    print("\n" + ("계산 테스트 통과 ✅" if not fails else f"실패 {len(fails)}건: {fails}"))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
