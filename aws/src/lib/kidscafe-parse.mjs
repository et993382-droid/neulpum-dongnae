// 우리동네키움포털(umppa.seoul.go.kr/icare) 서울형 키즈카페 파서·정규화
// 실측(2026-12-29) 원문: 목록 HTML, 상세(view) HTML, 예약 캘린더 HTML, AJAX ND_selectResveTmeList.do JSON.
import { decodeEntities, normText, stripTags, stripTagsNorm, round3 } from './common.mjs';

export const PORTAL_BASE = 'https://umppa.seoul.go.kr';
export const LIST_PATH = '/icare/user/kidsCafe/BD_selectKidsCafeList.do';
export const VIEW_PATH = '/icare/user/kidsCafe/BD_selectKidsCafeView.do';
export const CAL_PATH = '/icare/user/kidsCafeResve/BD_selectKidsCafeResveCal.do';
export const TME_PATH = '/icare/user/kidsCafeResve/ND_selectResveTmeList.do';
export const STYLE_CODE = '2001'; // 일반형 키즈카페 (2002 '여기저기'는 동작·관악 0곳)

// 우리동네키움포털 법정동/자치구 코드 (목록 POST q_atdrcCode)
export const GU_CODES = [
  { gu: '동작구', code: '11590' },
  { gu: '관악구', code: '11620' },
];
export const PAGE_SIZE = 5; // 포털 목록 페이지당 5건 (동작 4페이지·관악 2페이지 실측)

/** 기준점: 상도역 (PoC 거리 계산 기준 좌표) */
export const SANGO_STATION_BASE = { name: '상도역', lat: 37.5028, lng: 126.948 };

/**
 * 목록 HTML(페이지 1개, 최대 5곳) → 시설 요약 배열
 */
export function parseKidscafeList(html, gu) {
  const out = [];
  const parts = String(html).split(/<div class="kidscafe_wrap">/).slice(1);
  for (const part of parts) {
    const nameM = part.match(/<h3>\s*([\s\S]*?)<\/h3>/);
    const idM =
      part.match(/BD_selectKidsCafeView\.do\?q_fcltyId=([A-Za-z0-9]+)/) ||
      part.match(/BD_selectKidsCafeResveCal\.do\?q_fcltyId=([A-Za-z0-9]+)/);
    if (!nameM || !idM) continue;
    const fcltyId = idM[1];
    const capM = part.match(/<dt>\s*이용정원\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/);
    const ageM = part.match(/<dt class="age">\s*이용연령\s*<\/dt>\s*<dd class="age">([\s\S]*?)<\/dd>/);
    const addrM = part.match(/<dt class="age">\s*주[\s\S]{0,60}?<\/dt>\s*<dd class="age">([\s\S]*?)<\/dd>/);
    const telM = part.match(/href="tel:([^"]+)"/);
    const rsvM = part.match(/href="([^"]*BD_selectKidsCafeResveCal\.do[^"]*)"/);
    const reserveUrl = rsvM ? safeUrl(decodeEntities(rsvM[1]), PORTAL_BASE + LIST_PATH) : null;
    out.push({
      fcltyId,
      name: stripTagsNorm(nameM[1]),
      gu,
      address: addrM ? normText(stripTags(addrM[1])) : null,
      ageRaw: ageM ? stripTagsNorm(ageM[1]) : null,
      capacity: capM ? normText(stripTags(capM[1])) : null,
      phone: telM ? normText(telM[1]) : null,
      reserveUrl,
      calendarUrl: reserveUrl || `${PORTAL_BASE}${CAL_PATH}?q_fcltyId=${fcltyId}&q_fcltyStle=${STYLE_CODE}`,
      detailUrl: `${PORTAL_BASE}${VIEW_PATH}?q_fcltyId=${fcltyId}&q_fcltyStle=${STYLE_CODE}`,
    });
  }
  return out;
}

function safeUrl(href, base) {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

/** 상세(이용안내) HTML → 운영일·휴관일·운영시간·이용료·연령·정원 */
export function parseKidscafeView(html) {
  const s = String(html);
  const liSpan = (label) => {
    const m = s.match(new RegExp(`<li><b>\\s*${label}\\s*</b>\\s*<span>([\\s\\S]*?)</span>\\s*</li>`));
    return m ? normText(stripTags(m[1])) : null;
  };
  const section = (label, maxLen = 360) => {
    const m = s.match(new RegExp(`${label}\\s*</h3>([\\s\\S]*?)<h3[\\s>]`));
    if (!m) return null;
    const t = stripTagsNorm(m[1]);
    return t ? t.slice(0, maxLen) : null;
  };
  const para = (label) => {
    const m = s.match(new RegExp(`${label}\\s*</h3>\\s*<p[^>]*>([\\s\\S]*?)</p>`));
    return m ? stripTagsNorm(m[1]) : null;
  };
  const telM = s.match(/href="tel:([^"]+)"/);
  const hoursM = s.match(/운영시간\s*<\/h3>([\s\S]*?)<h3[\s>]/);
  const hoursTimes = [];
  if (hoursM) {
    const text = stripTagsNorm(hoursM[1]);
    for (const m of text.matchAll(/(\d회차)\s*(\d{1,2}:\d{2}\s*~\s*\d{1,2}:\d{2})/g)) {
      const v = `${m[1]} ${m[2].replace(/\s+/g, '')}`;
      if (!hoursTimes.includes(v)) hoursTimes.push(v);
    }
  }
  return {
    openDays: liSpan('운영일'),
    closedDays: liSpan('휴관일'),
    hoursText: section('운영시간', 400),
    hoursTimes: hoursTimes.slice(0, 10),
    feeText: section('이용료', 400),
    ageText: para('이용연령'),
    capacityText: para('이용정원'),
    phone: telM ? normText(telM[1]) : null,
  };
}

/** 예약 캘린더 HTML → 예약가능/불가 일자(숫자) */
export function parseCalendar(html) {
  const s = String(html);
  const availableDays = [];
  const unavailableDays = [];
  for (const m of s.matchAll(/title="(\d{1,2})일\s*예약가능"/g)) availableDays.push(Number(m[1]));
  for (const m of s.matchAll(/title="(\d{1,2})일\s*예약불가"/g)) unavailableDays.push(Number(m[1]));
  return { availableDays, unavailableDays, hasCalendarTable: /id="calendar"/.test(s) };
}

/**
 * 회차별 잔여석 AJAX 응답(ND_selectResveTmeList.do) JSON → 정규화.
 * 잔여 = resvePsncpa(예약가능인원) - resveNmpr(예약된 인원). 응답에 CORS 헤더 없음 → 서버에서만 호출.
 */
export function normalizeResve(json, { fcltyId, date }) {
  const tme = json?.value?.tmeData;
  if (!Array.isArray(tme)) return { fcltyId, date, available: false, remaining: 0, slots: [] };
  const slots = tme.map((t) => {
    const cap = Number(t.resvePsncpa ?? 0);
    const used = Number(t.resveNmpr ?? 0);
    return {
      round: Number(t.tmeSn),
      type: t.tmeSeNm || null,
      begin: fmtTime(t.useBeginTime),
      end: fmtTime(t.useEndTime),
      capacity: cap,
      reserved: used,
      remaining: Math.max(0, cap - used),
      dolbomSvc: t.dolbomSvcAt === 'Y',
      cancelDeadline: t.canclPosblDe || null,
    };
  });
  slots.sort((a, b) => a.round - b.round);
  const remaining = slots.reduce((n, s) => n + s.remaining, 0);
  return { fcltyId, date, available: slots.length > 0, remaining, slots };
}

function fmtTime(hhmm) {
  const v = String(hhmm ?? '').padStart(4, '0');
  if (!/^\d{4}$/.test(v)) return null;
  return `${v.slice(0, 2)}:${v.slice(2, 4)}`;
}

/** '4 ~ 10세 (연나이 기준)...' → { ageMin, ageMax, ageBands } */
export function parseAgeRange(ageText) {
  const m = /(\d+)\s*~\s*(\d+)\s*세/.exec(ageText || '');
  if (!m) return { ageMin: null, ageMax: null, ageBands: [] };
  const ageMin = Number(m[1]);
  const ageMax = Number(m[2]);
  const ageBands = [];
  if (ageMin <= 6) ageBands.push('0-6'); // 영유아(0~6세) 구간과 겹침
  if (ageMax >= 7) ageBands.push('elem'); // 초등(7세 이상) 이용 가능
  return { ageMin, ageMax, ageBands };
}

/** 목록 POST 본문 (q_fcltyStle=2001, q_atdrcCode, q_currPage, q_rowPerPage=5) */
export function listFormBody({ code, page, rowPerPage = PAGE_SIZE }) {
  return new URLSearchParams({
    q_fcltyStle: STYLE_CODE,
    q_atdrcCode: code,
    q_currPage: String(page),
    q_rowPerPage: String(rowPerPage),
  }).toString();
}

export function resveFormBody({ fcltyId, date, dayNo }) {
  return new URLSearchParams({ q_fcltyId: fcltyId, q_resveDe: date, q_dayNo: String(dayNo) }).toString();
}

export { round3 };
