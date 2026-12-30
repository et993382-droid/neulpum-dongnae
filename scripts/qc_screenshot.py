#!/usr/bin/env python3
"""늘품동네 PWA QC 스크린샷 — 로컬 정적 서버를 띄우고 Playwright(로컬 Chromium)로 390x844 뷰포트 캡처.
사용: python3 scripts/qc_screenshot.py
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
QC = os.path.join(ROOT, "qc")
os.makedirs(QC, exist_ok=True)

CHROME_CANDIDATES = [
    "/workspace/.cache/pw/chromium-1259/chrome-linux64/chrome",
    "/workspace/.cache/puppeteer/chrome/linux-159.0.8154.59/chrome-linux64/chrome",
]


def find_chrome():
    for p in CHROME_CANDIDATES:
        if os.path.exists(p):
            return p
    return None


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    handler = functools.partial(Quiet, directory=WEB)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


def main():
    from playwright.sync_api import sync_playwright

    httpd, port = serve()
    base = f"http://127.0.0.1:{port}"
    console_errors = []
    results = {}
    with sync_playwright() as p:
        exe = find_chrome()
        browser = p.chromium.launch(executable_path=exe, args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR", is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))

        # 탭 1 · 키즈카페
        page.goto(f"{base}/index.html#kidscafe", wait_until="networkidle")
        page.wait_for_selector("#kcList .kc-row", timeout=15000)
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(QC, "tab1-kidscafe-390x844.png"))
        page.screenshot(path=os.path.join(QC, "tab1-kidscafe-full.png"), full_page=True)
        results["kc_rows"] = page.locator("#kcList .kc-row").count()
        results["kc_summary"] = page.locator("#kcSummary").inner_text()
        results["conn"] = page.locator("#connBadge").inner_text()
        results["first_kc"] = page.locator("#kcList .kc-row").first.inner_text()

        # 인터랙션 확인: 2번째 날짜(12/31) 클릭 → 구 필터 → 정렬 → 접기/펼치기
        page.locator('#kcFilters button[data-kfilter="date"]').nth(2).click()
        page.wait_for_timeout(150)
        results["kc_summary_1231"] = page.locator("#kcSummary").inner_text()
        page.locator('#kcFilters button[data-kfilter="gu"][data-value="관악구"]').click()
        page.wait_for_timeout(150)
        results["kc_summary_gwanak_1231"] = page.locator("#kcSummary").inner_text()
        page.locator('#kcFilters button[data-kfilter="gu"][data-value="전체"]').click()
        page.locator('#kcFilters button[data-kfilter="date"]').nth(1).click()
        page.locator("#kcList .kc-toggle").first.click()
        page.wait_for_timeout(150)
        results["kc_detail_open"] = page.locator("#kcList .kc-detail").first.is_visible()
        page.locator("#kcList .kc-toggle").first.click()

        # 탭 2 · 복지관
        page.locator("#tab-welfare").click()
        page.wait_for_selector("#wfList .wf-row", timeout=15000)
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(QC, "tab2-welfare-390x844.png"))
        page.screenshot(path=os.path.join(QC, "tab2-welfare-full.png"), full_page=True)
        results["wf_rows"] = page.locator("#wfList .wf-row").count()
        results["wf_hero"] = page.locator("#wfHero").inner_text().replace("\n", " | ")
        results["first_wf"] = page.locator("#wfList .wf-row").first.inner_text().replace("\n", " | ")

        # 필터 인터랙션: 접수중만 → 동작구
        page.locator('#wfFilters button[data-wfilter="status"][data-value="open"]').click()
        page.wait_for_timeout(150)
        results["wf_rows_open"] = page.locator("#wfList .wf-row").count()
        page.locator('#wfFilters button[data-wfilter="gu"][data-value="동작구"]').click()
        page.wait_for_timeout(150)
        results["wf_rows_open_dongjak"] = page.locator("#wfList .wf-row").count()

        # 웰퍼 폰트 적용 확인
        results["font"] = page.evaluate("getComputedStyle(document.body).fontFamily")
        browser.close()
    httpd.shutdown()
    results["console"] = console_errors
    print(json.dumps(results, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
