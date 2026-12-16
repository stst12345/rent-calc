#!/usr/bin/env python3
"""실제 브라우저(Chromium) 검증 + 스크린샷.

실행: LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 tests/test_ui.py
"""
import functools
import http.server
import json
import pathlib
import re
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
PORT = 0
fails = []


def check(name, got, want):
    ok = got == want
    print(("  PASS " if ok else "  FAIL ") + f"{name}: {got}" + ("" if ok else f" (기대 {want})"))
    if not ok:
        fails.append(name)


def check_true(name, cond, detail=""):
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond else f" ({detail})"))
    if not cond:
        fails.append(name)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    httpd = serve()
    url = f"http://127.0.0.1:{httpd.server_address[1]}/"
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--no-sandbox"])
        ctx = b.new_context(viewport={"width": 1440, "height": 1000})
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text)
              if m.type == "error" and "googlesyndication" not in m.text and "pagead" not in m.text else None)
        pg.goto(url, wait_until="load")
        pg.wait_for_timeout(700)

        print("\n[UI] 01 전월세 전환율 — 초기값")
        check("월세", pg.inner_text("#c-big"), "1,093,750")
        check("배지", pg.inner_text("#c-badge"), "법정 상한 이내")
        check("전환 대상", pg.inner_text("#c-converted"), "2억 5,000만원")
        check("적용 전환율", pg.inner_text("#c-rate-out"), "5.25%")
        check("법정 상한", pg.inner_text("#c-cap-out"), "5.25%")
        check("연 이자 상당액", pg.inner_text("#c-annual"), "1,312만 5,000원")
        check("차액", pg.inner_text("#c-diff"), "초과분 없음")
        check("환산표 행 수", pg.eval_on_selector_all("#c-tbody tr", "els => els.length"), 6)
        check("법정 상한 행 강조", pg.inner_text("#c-tbody tr.is-legal th").startswith("5.25%"), True)

        print("\n[UI] 01 전환율 6% → 상한 초과 진단")
        pg.fill("#c-rate", "6")
        pg.wait_for_timeout(250)
        check("6% 월세", pg.inner_text("#c-big"), "1,250,000")
        check("배지", pg.inner_text("#c-badge"), "법정 상한 초과")
        check("월 초과분", pg.inner_text("#c-diff"), "월 156,250원 · 2년 375만원")
        check("상한 대비", pg.inner_text("#c-gap"), "+0.75%p 초과")

        print("\n[UI] 01 전환율 칩 · 월세→전세 전환")
        pg.click("#c-rate-chips .chip[data-rate='5.25']")
        pg.wait_for_timeout(200)
        check("칩 → 법정 상한", pg.input_value("#c-rate"), "5.25")
        check("칩 후 배지", pg.inner_text("#c-badge"), "법정 상한 이내")
        pg.click("input[name=dir][value='rent']")
        pg.wait_for_timeout(250)
        check("월세 입력칸 표시", pg.is_visible("#c-monthly"), True)
        check("월세→전세 환산액", pg.inner_text("#c-big"), "210,000,000")
        check("환산 라벨", pg.inner_text("#c-big-label"), "이 월세 조건의 전세 환산액")
        check("실효 전환율", pg.inner_text("#c-annual"), "3.36%")
        check("배지(월세 조건)", pg.inner_text("#c-badge"), "법정 상한 이내")
        pg.click("input[name=dir][value='deposit']")
        pg.wait_for_timeout(200)

        print("\n[UI] 02 계약갱신 5% 상한")
        check("현재 총액", pg.inner_text("#r-total"), "2억 600만원")
        check("5% 상한 총액", pg.inner_text("#r-max"), "2억 1,630만원")
        check("보증금 최대", pg.inner_text("#r-maxdep"), "2억 1,030만원")
        check("월세 최대", pg.inner_text("#r-maxmon"), "1,358,333원 / 월")
        check("인상률", pg.inner_text("#r-new-rate"), "0.15%")
        check("배지", pg.inner_text("#r-badge"), "5% 상한 이내")
        pg.fill("#r-new-monthly", "1500000")
        pg.wait_for_timeout(250)
        check("월세 150만 → 배지", pg.inner_text("#r-badge"), "5% 상한 초과")
        check("상한 판정", pg.inner_text("#r-new-gap"), "상한 초과 +170만원")
        pg.fill("#r-new-monthly", "525000")
        pg.wait_for_timeout(200)

        print("\n[UI] 03 중개보수")
        check("매매 6억 합계", pg.inner_text("#b-total"), "2,640,000원")
        check("중개보수", pg.inner_text("#b-fee"), "2,400,000원")
        check("부가세", pg.inner_text("#b-vat"), "240,000원")
        check("상한요율", pg.inner_text("#b-rate"), "0.4%")
        check("매매 구간 강조", pg.eval_on_selector_all("tr.is-active[data-broker-type='sale']", "els => els.length"), 1)
        pg.click("input[name='b-type'][value='lease']")
        pg.wait_for_timeout(250)
        check("임대차 라벨", pg.inner_text("#b-amount-label"), "보증금")
        check("임대차 6억 상한요율", pg.inner_text("#b-rate"), "0.4%")
        check("임대차 6억 보수", pg.inner_text("#b-fee"), "2,400,000원")
        check("임대차 구간 강조", pg.eval_on_selector_all("tr.is-active[data-broker-type='lease']", "els => els.length"), 1)
        pg.check("#b-monthly-on")
        pg.wait_for_timeout(250)
        check("월세 입력칸 표시", pg.is_visible("#b-monthly"), True)
        check("거래금액(보증금+월세×100)", pg.inner_text("#b-deal"), "6억 5,000만원")
        check("월세 포함 보수", pg.inner_text("#b-fee"), "2,600,000원")
        pg.click("input[name='b-vat'][value='included']")
        pg.wait_for_timeout(250)
        check("부가세 포함 합계", pg.inner_text("#b-total"), "2,600,000원")
        check("부가세 포함 라벨", pg.inner_text("#b-vat-label"), "부가세(포함)")
        pg.click("input[name='b-vat'][value='separate']")
        pg.uncheck("#b-monthly-on")
        pg.click("input[name='b-type'][value='sale']")
        pg.wait_for_timeout(250)

        print("\n[UI] 04 전세 안심진단")
        check("판정(75%)", pg.inner_text("#s-level"), "주의")
        check("전세가율", pg.inner_text("#s-jeonse"), "75%")
        check("부채비율", pg.inner_text("#s-debt"), "75%")
        check("HUG 가입 가능 보증금", pg.inner_text("#s-hug-max"), "3억 6,000만원")
        check("HUG 상태", pg.inner_text("#s-hug-status"), "가입 가능")
        check("공시가 한도 문구", "HUG·HF 3억 1,500만원 · SGI 2억 9,250만원" in pg.inner_text("#s-official-126"), True)
        check("체크리스트 항목 수", pg.eval_on_selector_all("#s-checks li", "els => els.length"), 11)
        pg.fill("#s-deposit", "350000000")
        pg.fill("#s-senior", "100000000")
        pg.wait_for_timeout(300)
        check("판정(87.5%·112.5%)", pg.inner_text("#s-level"), "위험")
        check("전세가율 재계산", pg.inner_text("#s-jeonse"), "87.5%")
        check("부채비율 재계산", pg.inner_text("#s-debt"), "112.5%")
        check("HUG 가입 불가", pg.inner_text("#s-hug-status"), "가입 불가")
        check("HUG 한도", pg.inner_text("#s-hug-max"), "2억 6,000만원")
        check("걸림 항목(등기부·HUG·SGI)", pg.eval_on_selector_all("#s-checks li.chk.fail", "els => els.length"), 3)
        pg.fill("#s-deposit", "300000000")
        pg.fill("#s-senior", "0")
        pg.click("input[name='s-region'][value='other']")
        pg.wait_for_timeout(250)
        check("지역 변경 후에도 진단 유지", pg.inner_text("#s-level"), "주의")

        print("\n[UI] 광고 3곳 — 위치·형식·슬롯 분리")
        html = pg.content()
        slots = re.findall(r'data-ad-slot="([^"]+)"', html)
        check("광고 슬롯 표기 6회(주석+안내)", len(slots), 6)
        check("서로 다른 슬롯 3개", sorted(set(slots)), ["0000000001", "0000000002", "0000000003"])
        check("슬롯별 2회씩", [slots.count(s) for s in ("0000000001", "0000000002", "0000000003")], [2, 2, 2])
        check("상단 디스플레이 형식", 'data-ad-slot="0000000001" data-ad-format="horizontal"' in html, True)
        check("인아티클 형식", 'data-ad-layout="in-article" data-ad-format="fluid"' in html, True)
        check("멀티플렉스 형식", 'data-ad-slot="0000000003" data-ad-format="autorelaxed"' in html, True)
        check("시각적 광고 영역", pg.eval_on_selector_all(".ad-wrap .ad-slot-box", "els => els.length"), 3)
        check("광고 위치 표시", pg.eval_on_selector_all("[data-ad-position]", "els => els.map(e => e.dataset.adPosition)"),
              ["top-display", "mid-inarticle", "bottom-multiplex"])
        check("게시자 ID", "ca-pub-3132562341790872" in html, True)

        print("\n[UI] SEO · 구조")
        ld = pg.eval_on_selector_all("script[type='application/ld+json']", "els => els.map(e => e.textContent)")[0]
        data = json.loads(ld)
        types = [n.get("@type") for n in data["@graph"]]
        check_true("SoftwareApplication JSON-LD", "SoftwareApplication" in types, str(types))
        check_true("FAQPage JSON-LD", "FAQPage" in types, str(types))
        check("canonical", pg.get_attribute("link[rel=canonical]", "href"), "https://rent.1yeol.com/")
        check("FAQ 문항 수", len(data["@graph"][1]["mainEntity"]), 8)
        check("h1 하나", pg.eval_on_selector_all("h1", "els => els.length"), 1)
        check("개인정보 링크", pg.get_attribute(".foot-legal a", "href"), "privacy")
        check("탭 7개", pg.eval_on_selector_all(".tabbar .tab", "els => els.length"), 7)

        print("\n[UI] 레이아웃 — 가로 넘침·모바일")
        for w, label in [(1440, "데스크톱"), (768, "태블릿"), (390, "모바일")]:
            pg.set_viewport_size({"width": w, "height": 900})
            pg.reload(wait_until="load")
            pg.wait_for_timeout(600)
            over = pg.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            check_true(f"{label} 넘침 없음", over <= 0, f"{over}px")
            check(f"{label} 계산기 표시", pg.inner_text("#c-big"), "1,093,750")
        pg.set_viewport_size({"width": 390, "height": 844})
        pg.wait_for_timeout(300)
        check_true("모바일 결과카드 아래로", pg.evaluate(
            "() => document.querySelector('.result-card').getBoundingClientRect().top > document.querySelector('.form-card').getBoundingClientRect().top"), True)

        print("\n[UI] 개인정보처리방침")
        pg.set_viewport_size({"width": 1280, "height": 900})
        pg.goto(url + "privacy.html", wait_until="load")
        pg.wait_for_timeout(300)
        check("privacy 제목", pg.inner_text("h1"), "개인정보처리방침")
        check("시행일", pg.inner_text(".policy-date"), "시행일 2026년 12월 16일")
        check("서버 전송 없음 문구", "서버로 전송되지 않" in pg.inner_text("main"), True)
        check("privacy 콘솔 오류 없음", errors, [])

        ctx.close()

        print("\n[SHOT]")
        ctx2 = b.new_context(viewport={"width": 1440, "height": 1000}, device_scale_factor=1)
        pg2 = ctx2.new_page()
        pg2.goto(url, wait_until="load")
        pg2.wait_for_timeout(900)
        pg2.screenshot(path=str(SHOTS / "01-desktop-full.png"), full_page=True)
        print("  saved 01-desktop-full.png")
        pg2.screenshot(path=str(SHOTS / "02-desktop-first-screen.png"),
                       clip={"x": 0, "y": 0, "width": 1440, "height": 1000})
        print("  saved 02-desktop-first-screen.png")
        pg2.add_style_tag(content=".site-head,.tabbar{position:static!important}.result-card{position:static!important}")
        pg2.locator("#convert").screenshot(path=str(SHOTS / "03-desktop-convert.png"))
        print("  saved 03-desktop-convert.png")
        pg2.locator("#renew").screenshot(path=str(SHOTS / "04-desktop-renew.png"))
        print("  saved 04-desktop-renew.png")
        pg2.locator("#broker").screenshot(path=str(SHOTS / "05-desktop-broker.png"))
        print("  saved 05-desktop-broker.png")
        pg2.fill("#s-deposit", "350000000")
        pg2.fill("#s-senior", "100000000")
        pg2.wait_for_timeout(400)
        pg2.locator("#safe").screenshot(path=str(SHOTS / "06-desktop-safe-danger.png"))
        print("  saved 06-desktop-safe-danger.png")
        pg2.fill("#s-deposit", "300000000")
        pg2.fill("#s-senior", "0")
        pg2.wait_for_timeout(300)
        pg2.locator("#safe").screenshot(path=str(SHOTS / "07-desktop-safe.png"))
        print("  saved 07-desktop-safe.png")
        pg2.locator("#rates").screenshot(path=str(SHOTS / "08-desktop-rates.png"))
        print("  saved 08-desktop-rates.png")
        pg2.locator("#faq").screenshot(path=str(SHOTS / "09-desktop-faq.png"))
        print("  saved 09-desktop-faq.png")
        ctx2.close()

        ctx3 = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                             is_mobile=True, has_touch=True)
        pg3 = ctx3.new_page()
        pg3.goto(url, wait_until="load")
        pg3.wait_for_timeout(900)
        pg3.screenshot(path=str(SHOTS / "10-mobile-full.png"), full_page=True)
        print("  saved 10-mobile-full.png")
        pg3.screenshot(path=str(SHOTS / "11-mobile-top.png"), clip={"x": 0, "y": 0, "width": 390, "height": 844})
        print("  saved 11-mobile-top.png")
        pg3.locator("#convert").screenshot(path=str(SHOTS / "12-mobile-convert.png"))
        print("  saved 12-mobile-convert.png")
        ctx3.close()
        b.close()

    httpd.shutdown()
    print("\n" + ("UI 테스트 통과 ✅" if not fails else f"실패 {len(fails)}건: {fails}"))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
