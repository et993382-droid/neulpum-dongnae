#!/usr/bin/env python3
"""늘품동네 웹 PWA 실측 시드 빌드.

입력(읽기 전용, 실측 PoC 원본 — 가짜 데이터 없음):
  - /workspace/work/welfare-poc/items.json       (동작·관악 복지관 7개 게시판 1주 수집 76건, 2026-12-30 09:38 기준)
  - /workspace/work/kids-outing-poc/sample.json  (서울형 키즈카페 동작 18·관악 7 = 25곳, 2026-12-29 실측)

출력:
  - web/data/welfare-seed.json
  - web/data/kidscafe-seed.json

실행: python3 scripts/build_seed.py
"""
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
WELFARE_SRC = Path("/workspace/work/welfare-poc/items.json")
KIDSCAFE_SRC = Path("/workspace/work/kids-outing-poc/sample.json")

# 상태 판정 기준일 = 복지관 스냅샷 마지막 수집 시각(2026-12-30 09:38 KST)의 날짜
STATUS_AS_OF = date(2026, 12, 30)

CENTER_SHORT = {
    "서울시립남부장애인종합복지관": "남부장애인복지관",
    "흑석종합사회복지관": "흑석복지관",
    "서울YWCA봉천종합사회복지관": "YWCA봉천",
    "신림종합사회복지관": "신림복지관",
    "실로암시각장애인복지관": "실로암",
    "관악구장애인가족지원센터": "관악장애인가족",
    "관악구육아종합지원센터": "관악육아종합",
    "중앙사회복지관": "중앙복지관",
}

# 수동 판정(규칙으로 안 잡히는 항목만, 근거 명시)
# key = contentHash
STATUS_OVERRIDES = {
    # 관악육아종합 '부모-자녀 체험활동(영아대상)': 본문 행사일 2026-12-29 경과 (PoC notes 대표 공고 표)
    "006e5546bb36": {"status": "closed", "statusLabel": "마감", "statusNote": "행사일 2026-12-29 경과(모집 문구: 12-16 10:00 ~ 선착순 마감)"},
}

DATE_PATTERNS = [
    re.compile(r"(\d{4})\s*[-.]\s*(\d{1,2})\s*[-.]\s*(\d{1,2})"),
    re.compile(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일"),
    re.compile(r"(\d{1,2})/(\d{1,2})"),
    re.compile(r"(\d{1,2})월\s*(\d{1,2})일"),
]


def extract_dates(text: str, ref_year: int = 2026):
    """기간 문자열에서 날짜 목록(등장 순) 추출. 연도 없는 패턴은 ref_year로 채운다."""
    if not text:
        return []
    found = []  # (pos, date)
    masked = text
    for pat in DATE_PATTERNS[:2]:
        for m in pat.finditer(masked):
            try:
                found.append((m.start(), date(int(m.group(1)), int(m.group(2)), int(m.group(3)))))
            except ValueError:
                pass
    # 이미 잡힌 YYYY-MM-DD 구간은 마스킹해 M/D, M월 D일 패턴과 중복되지 않게 한다
    for pat in DATE_PATTERNS[:2]:
        masked = pat.sub(lambda m: " " * len(m.group(0)), masked)
    for pat in DATE_PATTERNS[2:]:
        for m in pat.finditer(masked):
            try:
                found.append((m.start(), date(ref_year, int(m.group(1)), int(m.group(2)))))
            except ValueError:
                pass
    found.sort(key=lambda x: x[0])
    # 같은 날짜 중복 제거(순서 유지)
    out = []
    for _, d in found:
        if d not in out:
            out.append(d)
    return out


def classify_status(item):
    """applyPeriod·category·title 기반 상태 판정.

    반환: (status, label, note)
      open     접수중
      upcoming 예정
      closed   마감
      guide    안내(상시·분기 안내, 기간 개념 없음)
      unknown  기간 미상(모집기간 미표기)
    """
    h = item.get("contentHash")
    if h in STATUS_OVERRIDES:
        o = STATUS_OVERRIDES[h]
        return o["status"], o["statusLabel"], o.get("statusNote")
    ap = (item.get("applyPeriod") or "").strip()
    cat = item.get("category")
    title = item.get("title") or ""
    dates = extract_dates(ap)

    # 종료일 없이 '정원 마감 시까지'로 열린 모집
    if "정원 마감 시" in ap:
        return "open", "접수중", "정원 마감 시까지(본문 문구)"

    if dates:
        end = max(dates)
        start = min(dates)
        if end >= STATUS_AS_OF:
            return "open", "접수중", f"기간 {start.isoformat()} ~ {end.isoformat()}"
        return "closed", "마감", f"기간 종료({end.isoformat()})"

    if ap:
        if "마감)" in ap:  # '선착순(마감)' 등
            return "closed", "마감", "모집 문구상 마감 표시"
        if "추후" in ap or "예정" in ap:
            return "upcoming", "예정", "접수일 추후 공고(본문 문구)"
        if "상시" in ap:
            return "open", "접수중", "상시 모집(본문 문구)"
        return "unknown", "기간 미상", "기간 표기 해석 불가(원문 확인 필요)"

    # applyPeriod 미표기
    if cat == "복지안내":
        return "guide", "안내", "복지안내(기간 개념 없음)"
    if re.search(r"2026년\s*10월\s*~\s*12월", title):
        return "guide", "안내", "지난 분기 프로그램 안내"
    if "2027년" in title:
        return "upcoming", "예정", "2027년 일정(접수일 미상)"
    return "unknown", "기간 미상", "모집기간 미표기(목록 메타 수준 수집)"


def build_welfare():
    d = json.loads(WELFARE_SRC.read_text(encoding="utf-8"))
    items = []
    for i, it in enumerate(d["items"]):
        status, label, note = classify_status(it)
        items.append({
            "id": it.get("contentHash") or f"item-{i}",
            "district": it.get("district"),
            "centerName": it.get("centerName"),
            "centerShort": CENTER_SHORT.get(it.get("centerName"), it.get("centerName")),
            "title": it.get("title"),
            "category": it.get("category"),
            "target": it.get("target"),
            "applyPeriod": it.get("applyPeriod"),
            "cost": it.get("cost"),
            "location": it.get("location"),
            "applyMethod": it.get("applyMethod"),
            "postedDate": it.get("postedDate"),
            "sourceUrl": it.get("sourceUrl"),
            "contentHash": it.get("contentHash"),
            "hasImageOrPdf": bool(it.get("hasImageOrPdf")),
            "detailChecked": bool(it.get("detailChecked")),
            "collectedDay": it.get("day"),
            "status": status,
            "statusLabel": label,
            "statusNote": note,
        })
    # 정렬: 접수중 → 예정 → 안내 → 기간 미상 → 마감, 같은 그룹은 최신 게시일 순
    order = {"open": 0, "upcoming": 1, "guide": 2, "unknown": 3, "closed": 4}
    items.sort(key=lambda x: (order[x["status"]], x["postedDate"] or ""), reverse=False)
    # postedDate 없는 항목은 맨 뒤로 (안정 정렬 유지)
    items.sort(key=lambda x: (order[x["status"]], -(int(x["postedDate"].replace("-", "")) if x.get("postedDate") else 0)))

    sources = [
        {"key": "nambu", "district": "동작구", "centerName": "서울시립남부장애인종합복지관",
         "url": "https://ilovenambu.or.kr/bbs/board.php?bo_table=0102", "status": "active",
         "pocSuccess": "7/7", "note": "그누보드5 · 15건/페이지"},
        {"key": "heukseok", "district": "동작구", "centerName": "흑석종합사회복지관",
         "url": "https://hswelfare.kr/p/recruitment", "status": "geo_blocked_recheck",
         "pocSuccess": "5/7",
         "note": "1~5일차 200 → 6·7일차 HTTP 403 'Access from outside Korea is restricted'. AWS ap-northeast-2 서울 리전(국내 IP) 배포 후 1회 재검증 필요"},
        {"key": "bongchun", "district": "관악구", "centerName": "서울YWCA봉천종합사회복지관",
         "url": "http://www.bongchuny.or.kr/archive/3040", "status": "active",
         "pocSuccess": "7/7", "note": "목록 12건 모두 모집마감 · 최신 글 2026-10-06(갱신 저빈도)"},
        {"key": "sillym", "district": "관악구", "centerName": "신림종합사회복지관",
         "url": "https://sillym.or.kr/participate/program", "status": "active",
         "pocSuccess": "7/7", "note": "1일차 /board/notice(행정 전용)에서 2일차부터 프로그램 신청 게시판으로 교체"},
        {"key": "silwel", "district": "관악구", "centerName": "실로암시각장애인복지관",
         "url": "https://www.silwel.or.kr/v2/modules/board/board.php?tbl=board_comm_program", "status": "active",
         "pocSuccess": "7/7", "note": "분기별 프로그램 미리보기 15건 · 본문 이미지 0"},
        {"key": "gwanakfam", "district": "관악구", "centerName": "관악구장애인가족지원센터",
         "url": "http://xn--o39azsekj09drtexe16hmubsl71ekzf4w4a.kr/16", "status": "active",
         "pocSuccess": "7/7", "note": "행정 글 비중 40~50% · 7일차에 1페이지 밖으로 이탈한 유효 글 있음"},
        {"key": "educare", "district": "관악구", "centerName": "관악구육아종합지원센터",
         "url": "https://www.gwanak.go.kr/site/educare/ex/bbs/List.do?cbIdx=494", "status": "active",
         "pocSuccess": "7/7", "note": "관악구 e-education · 10건/페이지 · 주 단위 갱신"},
        {"key": "causwc", "district": "관악구", "centerName": "중앙사회복지관",
         "url": "https://www.causwc.or.kr/program/program_apply.html", "status": "static_source_skipped",
         "pocSuccess": "조회 2/2(수집 제외)",
         "note": "공지사항은 행정 전용, program_apply.html은 정적 신청서 폼(EUC-KR). 3일차부터 일일 수집 제외 · 정적 안내 카드로만 노출"},
    ]
    out = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "snapshotAt": d.get("lastUpdated"),
        "statusAsOf": STATUS_AS_OF.isoformat(),
        "daysCollected": d.get("daysCollected"),
        "source": "늘품동네 1주일 수집 PoC (2026-12-24~30) · 활성 7개 게시판 읽기 전용 수집",
        "centerCount": 8,
        "count": len(items),
        "statusCounts": {s: sum(1 for x in items if x["status"] == s) for s in ["open", "upcoming", "closed", "guide", "unknown"]},
        "sources": sources,
        "items": items,
    }
    return out


def build_kidscafe():
    d = json.loads(KIDSCAFE_SRC.read_text(encoding="utf-8"))
    dates = ["2026-12-29", "2026-12-30", "2026-12-31"]
    items = []
    for k in d["kids_cafes"]:
        m = re.search(r"(\d+)\s*~\s*(\d+)\s*세", k.get("age") or "")
        age_min = int(m.group(1)) if m else None
        age_max = int(m.group(2)) if m else None
        bands = []
        if age_min is not None and age_min <= 6:
            bands.append("0-6")
        if age_max is not None and age_max >= 7:
            bands.append("elem")
        avail = {}
        for day in dates:
            a = next((x for x in (k.get("availability_dec2026") or []) if x.get("date") == day), None)
            if a is None:
                avail[day] = {"available": False, "status": "no_data", "remaining": None, "slots": []}
                continue
            slots = [{"round": s.get("round"), "type": s.get("type"), "remaining": s.get("remaining")} for s in a.get("slots", [])]
            total = sum(s["remaining"] for s in slots)
            # open: 회차 잔여 있음 / full: 회차 있으나 전부 0 / no_slots: 예약가능 표시만 있고 회차 줄이 비어 있음(서울가족플라자점)
            state = "open" if (slots and total > 0) else ("full" if slots else "no_slots")
            avail[day] = {
                "available": len(slots) > 0,
                "status": state,
                "remaining": total if slots else 0,
                "slots": slots,
            }
        fee = re.sub(r"\s+", " ", (k.get("fee_text") or "")).strip()
        items.append({
            "fcltyId": k.get("fcltyId"),
            "name": k.get("name"),
            "gu": k.get("gu"),
            "address": k.get("address"),
            "lat": k.get("lat"),
            "lng": k.get("lng"),
            "distKm": k.get("dist_from_sangdo_km"),
            "phone": k.get("phone"),
            "ageText": re.sub(r"\s*\(연나이 기준\).*$", "", (k.get("age") or "")).strip(),
            "ageRaw": k.get("age"),
            "ageMin": age_min,
            "ageMax": age_max,
            "ageBands": bands,
            "capacity": k.get("capacity"),
            "openDays": k.get("open_days"),
            "closedDays": k.get("closed_days"),
            "hours": k.get("hours") or [],
            "feeText": fee[:220] + ("…" if len(fee) > 220 else ""),
            "reserveUrl": k.get("reserve_url"),
            "detailUrl": k.get("detail_url"),
            "calendarUrl": k.get("calendar_url"),
            "oa21716Present": bool(k.get("oa21716_present")),
            "availability": avail,
        })
    # 거리순 기본 정렬(거리 없는 신규 개소는 뒤로)
    items.sort(key=lambda x: (x["distKm"] is None, x["distKm"] if x["distKm"] is not None else 999))
    date_totals = {day: sum((x["availability"][day]["remaining"] or 0) for x in items) for day in dates}
    date_open_counts = {day: sum(1 for x in items if x["availability"][day]["status"] == "open") for day in dates}
    out = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "snapshotAt": d.get("generated_at"),
        "snapshotNote": "실측 2026-12-29 00:30~01:00 KST · 우리동네키움포털 예약 캘린더(ND_selectResveTmeList.do) 조회 기준",
        "source": "서울형 키즈카페·공공데이터 실측 PoC (동작 18·관악 7 = 25곳)",
        "basePoint": "상도역",
        "dates": dates,
        "count": len(items),
        "openNotice": "매주 화요일 11:00에 다음 주 예약이 열립니다",
        "dateTotals": date_totals,
        "dateOpenCounts": date_open_counts,
        "items": items,
    }
    return out


def main():
    welfare = build_welfare()
    kidscafe = build_kidscafe()
    (ROOT / "web/data/welfare-seed.json").write_text(json.dumps(welfare, ensure_ascii=False, indent=1), encoding="utf-8")
    (ROOT / "web/data/kidscafe-seed.json").write_text(json.dumps(kidscafe, ensure_ascii=False, indent=1), encoding="utf-8")
    print("welfare:", welfare["count"], welfare["statusCounts"])
    print("kidscafe:", kidscafe["count"], "totals", kidscafe["dateTotals"], "open", kidscafe["dateOpenCounts"])
    # 검수용 표
    for x in welfare["items"]:
        print(f'{x["status"]:8s} | {x["district"]} | {x["centerShort"]:8s} | {x["category"]:4s} | {(x["applyPeriod"] or "-")[:34]:34s} | {x["title"][:40]}')
    return 0


if __name__ == "__main__":
    sys.exit(main())
