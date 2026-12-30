#!/usr/bin/env python3
"""늘품동네 GitHub Pages 라이브 검증 — 실제 라이브 URL을 모바일 390x844로 열어
탭1·탭2 렌더, 콘솔 오류 0건, 실패 요청 0건, 서비스워커 등록을 확인한다."""
import json
import os
import sys

BASE = "https://et993382-droid.github.io/neulpum-dongnae/"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "qc")
os.makedirs(OUT, exist_ok=True)
CHROME = "/workspace/.cache/pw/chromium-1259/chrome-linux64/chrome"


def main():
    from playwright.sync_api import sync_playwright

    console_errors, failed = [], []
    results = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR",
                                  is_mobile=True, has_touch=True)
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: console_errors.append(f"pageerror: {e}"))
        page.on("requestfailed", lambda r: failed.append(f"{r.method} {r.url} :: {r.failure}"))
        page.on("response", lambda r: failed.append(f"HTTP {r.status} {r.url}") if r.status >= 400 else None)

        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector("#kcList .kc-row", timeout=20000)
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(500)
        results["url"] = page.url
        results["title"] = page.title()
        results["kc_rows"] = page.locator("#kcList .kc-row").count()
        results["kc_summary"] = page.locator("#kcSummary").inner_text()
        results["conn"] = page.locator("#connBadge").inner_text().replace("\n", " ")
        results["first_kc"] = page.locator("#kcList .kc-row").first.inner_text().replace("\n", " | ")[:160]
        results["font"] = page.evaluate("getComputedStyle(document.body).fontFamily")
        results["font_loaded"] = page.evaluate("document.fonts.check('15px Pretendard')")
        page.screenshot(path=os.path.join(OUT, "live-tab1-kidscafe-390x844.png"))

        # 탭2 · 복지관 모집
        page.locator("#tab-welfare").click()
        page.wait_for_selector("#wfList .wf-row", timeout=20000)
        page.wait_for_timeout(300)
        results["wf_visible"] = page.locator("#panel-welfare").is_visible()
        results["kc_hidden_after_tab2"] = not page.locator("#panel-kidscafe").is_visible()
        results["wf_rows"] = page.locator("#wfList .wf-row").count()
        results["wf_hero"] = page.locator("#wfHero").inner_text().replace("\n", " | ")[:200]
        results["first_wf"] = page.locator("#wfList .wf-row").first.inner_text().replace("\n", " | ")[:160]
        page.screenshot(path=os.path.join(OUT, "live-tab2-welfare-390x844.png"))

        # 필터 동작(접수중만)
        page.locator('#wfFilters button[data-wfilter="status"][data-value="open"]').click()
        page.wait_for_timeout(200)
        results["wf_rows_open"] = page.locator("#wfList .wf-row").count()

        # 탭1 복귀 + 날짜 전환
        page.locator("#tab-kidscafe").click()
        page.wait_for_timeout(200)
        page.locator('#kcFilters button[data-kfilter="date"]').nth(1).click()
        page.wait_for_timeout(200)
        results["kc_summary_nextday"] = page.locator("#kcSummary").inner_text()

        # 서비스워커 등록·제어 확인
        page.goto(BASE, wait_until="networkidle")
        page.wait_for_timeout(1500)
        results["sw"] = page.evaluate(
            """async () => {
              if (!('serviceWorker' in navigator)) return 'unsupported';
              const reg = await navigator.serviceWorker.getRegistration();
              return reg ? {scope: reg.scope, active: !!(reg.active), controller: !!navigator.serviceWorker.controller} : null;
            }"""
        )
        results["manifest"] = page.evaluate(
            """async () => { const r = await fetch('./manifest.json'); const j = await r.json(); return {name: j.name, start_url: j.start_url, scope: j.scope}; }"""
        )
        results["horizontal_overflow"] = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        browser.close()

    results["console"] = console_errors
    results["failed_requests"] = failed
    print(json.dumps(results, ensure_ascii=False, indent=1))
    ok = not console_errors and not failed and results["kc_rows"] > 0 and results["wf_rows"] > 0
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
