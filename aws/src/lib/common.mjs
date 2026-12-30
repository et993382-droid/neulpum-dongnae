// 늘품동네 공용 유틸 — 해시·텍스트 정규화·행정 글 필터·상태 판정·KST 날짜
import { createHash } from 'node:crypto';

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** HTML 엔티티 디코드 + 공백 정규화 (PoC의 norm()과 동일 규칙) */
export function decodeEntities(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&nbsp;|&#160;|\u00a0/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

export function stripTags(html) {
  if (html == null) return '';
  const noComments = String(html).replace(/<!--[\s\S]*?-->/g, ' ');
  return decodeEntities(noComments.replace(/<[^>]*>/g, ' '));
}

export function normText(s) {
  if (s == null) return '';
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
}

export function stripTagsNorm(html) {
  return normText(stripTags(html));
}

/**
 * contentHash: PoC 규칙과 동일 — sha256(공백 정규화한 목록 제목 + 원문 URL) 앞 12자 소문자 hex.
 */
export function contentHash(title, url) {
  const t = normText(title);
  return createHash('sha256').update(`${t}${url}`, 'utf8').digest('hex').slice(0, 12);
}

/** 행정·채용·입찰 등 주민 프로그램과 무관한 글 (PoC 7일간 오분류 0건 규칙) */
export const ADMIN_PATTERN =
  /채용|입찰|낙찰|식자재|수의계약|업무추진비|기관운영비|예산|추경|운영위원회|회의록|식단|서류전형|계약체결|현장실습|CCTV/;

/** 모집·프로그램은 아니지만 행정도 아닌 글 */
export const OTHER_PATTERN = /뉴스레터|추첨\s?결과|설문조사|선정\s?결과/;

/**
 * 목록 제목만으로 분류 (PoC build_day*.py 규칙 이식).
 * 신규 글이므로 상세 본문은 아직 없음 → 제목 키워드로 카테고리 추정.
 * @returns {{cls:'valid'|'admin'|'other', category:string, excludeReason:string|null}}
 */
export function classifyPost(title) {
  const t = normText(title);
  if (ADMIN_PATTERN.test(t)) return { cls: 'admin', category: '행정', excludeReason: '키워드 규칙' };
  if (OTHER_PATTERN.test(t)) return { cls: 'other', category: '기타', excludeReason: '키워드 규칙' };
  let category = '프로그램';
  if (/모집|참여자|신청/.test(t)) category = '모집';
  else if (/교육|강좌|특강|아카데미|교실/.test(t)) category = '교육';
  else if (/행사|축제|공연|전시|박람회|나들이/.test(t)) category = '행사';
  else if (/안내/.test(t)) category = '복지안내';
  return { cls: 'valid', category, excludeReason: null };
}

// ---------------------------------------------------------------------------
// 상태 판정 (웹 시드 build_seed.py와 같은 규칙 — api.mjs가 응답 시점에 계산)
// ---------------------------------------------------------------------------

const DATE_RES = [
  /(\d{4})\s*[-.]\s*(\d{1,2})\s*[-.]\s*(\d{1,2})/g,
  /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/g,
  /(\d{1,2})\/(\d{1,2})/g,
  /(\d{1,2})월\s*(\d{1,2})일/g,
];

function ymdToUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** 기간 문자열에서 날짜(YYYY-MM-DD) 목록을 등장 순으로 추출. 연도 없는 패턴은 refYear. */
export function extractDates(text, refYear = 2026) {
  if (!text) return [];
  const found = [];
  let masked = String(text);
  for (const re of DATE_RES.slice(0, 2)) {
    for (const m of masked.matchAll(re)) {
      const iso = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
      const t = Date.parse(`${iso}T00:00:00Z`);
      if (!Number.isNaN(t) && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31) {
        found.push({ pos: m.index, iso });
      }
    }
  }
  for (const re of DATE_RES.slice(0, 2)) {
    masked = masked.replace(re, (s) => ' '.repeat(s.length));
  }
  for (const re of DATE_RES.slice(2)) {
    for (const m of masked.matchAll(re)) {
      const mm = Number(m[1]);
      const dd = Number(m[2]);
      if (mm < 1 || mm > 12 || dd < 1 || dd > 31) continue;
      const iso = `${refYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      if (!Number.isNaN(Date.parse(`${iso}T00:00:00Z`))) found.push({ pos: m.index, iso });
    }
  }
  found.sort((a, b) => a.pos - b.pos);
  const out = [];
  for (const f of found) if (!out.includes(f.iso)) out.push(f.iso);
  return out;
}

/**
 * 모집 상태 판정.
 * @param {{applyPeriod?:string|null, category?:string|null, title?:string|null}} item
 * @param {string} asOfYmd 기준일 (KST, YYYY-MM-DD)
 * @returns {{status:'open'|'upcoming'|'closed'|'guide'|'unknown', label:string, note:string}}
 */
export function deriveStatus(item, asOfYmd) {
  const ap = (item.applyPeriod || '').trim();
  const cat = item.category || '';
  const title = item.title || '';
  const asOf = Date.parse(`${asOfYmd}T00:00:00Z`);

  if (ap.includes('정원 마감 시')) return { status: 'open', label: '접수중', note: '정원 마감 시까지(본문 문구)' };

  const dates = extractDates(ap, Number(asOfYmd.slice(0, 4)));
  if (dates.length > 0) {
    const sorted = [...dates].sort();
    const start = sorted[0];
    const end = sorted[sorted.length - 1];
    if (Date.parse(`${end}T00:00:00Z`) >= asOf) {
      return { status: 'open', label: '접수중', note: `기간 ${start} ~ ${end}` };
    }
    return { status: 'closed', label: '마감', note: `기간 종료(${end})` };
  }

  if (ap) {
    if (ap.includes('마감)')) return { status: 'closed', label: '마감', note: '모집 문구상 마감 표시' };
    if (ap.includes('추후') || ap.includes('예정')) return { status: 'upcoming', label: '예정', note: '접수일 추후 공고(본문 문구)' };
    if (ap.includes('상시')) return { status: 'open', label: '접수중', note: '상시 모집(본문 문구)' };
    return { status: 'unknown', label: '기간 미상', note: '기간 표기 해석 불가(원문 확인 필요)' };
  }

  if (cat === '복지안내') return { status: 'guide', label: '안내', note: '복지안내(기간 개념 없음)' };
  if (/2026년\s*10월\s*~\s*12월/.test(title)) return { status: 'guide', label: '안내', note: '지난 분기 프로그램 안내' };
  if (title.includes('2027년')) return { status: 'upcoming', label: '예정', note: '2027년 일정(접수일 미상)' };
  return { status: 'unknown', label: '기간 미상', note: '모집기간 미표기(목록 메타 수준 수집)' };
}

// ---------------------------------------------------------------------------
// KST 날짜 도우미
// ---------------------------------------------------------------------------

export function kstParts(date = new Date()) {
  const d = new Date(date.getTime() + KST_OFFSET_MS);
  return {
    iso: d.toISOString().replace(/\.\d{3}Z$/, '+09:00'),
    ymd: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayOfWeek: d.getUTCDay(), // 0=일 ... 6=토
    date: d,
  };
}

/** 기준일(KST)에서 offsetDays 더한 YYYY-MM-DD */
export function addDaysYmd(ymd, offsetDays) {
  const t = ymdToUtc(ymd) + offsetDays * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** EventBridge에 넘길 dayNo: 1=일 ... 7=토 (포털 AJAX q_dayNo 규칙) */
export function portalDayNo(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return d + 1;
}

/** epoch seconds (DynamoDB TTL) */
export function epochSec(date = new Date()) {
  return Math.floor(date.getTime() / 1000);
}

/** YYYY-MM-DD + n일 → epoch seconds (TTL용) */
export function ttlFromYmd(ymd, plusDays) {
  return Math.floor((ymdToUtc(addDaysYmd(ymd, plusDays)) + KST_OFFSET_MS) / 1000);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/** 두 좌표 사이 대략 거리(km, haversine) */
export function distanceKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => typeof v !== 'number' || Number.isNaN(v))) return null;
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return round3(2 * R * Math.asin(Math.sqrt(a)));
}
