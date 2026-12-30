// 늘품동네 — 서울형 키즈카페 잔여석 수집 Lambda (우리동네키움포털 umppa.seoul.go.kr/icare)
// 스케줄: 매일 08:30 KST + 매주 화 11:05 / 17:00 KST (예약 오픈 직후 재수집). template.yaml 참고.
// 원칙: 로그인·예약·결제 없음. 공개 목록·상세·예약 캘린더와 숨은 AJAX(ND_selectResveTmeList.do)만 읽기 전용 호출.
//       AJAX 응답에 CORS 헤더가 없어 브라우저에서 직접 호출 불가 → 이 서버 수집기가 필수.
import { addDaysYmd, kstParts, portalDayNo, sleep, ttlFromYmd } from './lib/common.mjs';
import { cookieHeaderFrom, decodeBody, httpRequest } from './lib/http.mjs';
import {
  CAL_PATH,
  GU_CODES,
  LIST_PATH,
  PAGE_SIZE,
  PORTAL_BASE,
  STYLE_CODE,
  TME_PATH,
  VIEW_PATH,
  listFormBody,
  normalizeResve,
  parseAgeRange,
  parseKidscafeList,
  parseKidscafeView,
  resveFormBody,
} from './lib/kidscafe-parse.mjs';
import { FACILITY_COORDS } from './lib/coords.mjs';
import { chunk, toAv } from './lib/ddb.mjs';

const TABLE = () => process.env.TABLE_NAME || 'neulpum-dongnae';
const DELAY_MS = Number(process.env.COLLECT_DELAY_MS ?? 300);
export const AVAIL_TTL_DAYS = 14; // 잔여석은 수집 후 14일이면 만료(TTL)
export const META_TTL_DAYS = 90; // 시설 메타는 매 수집마다 갱신

/** 수집 대상 날짜: KST 오늘부터 span일(기본 3일: 오늘·내일·모레) */
export function targetDates(now = new Date(), span = 3) {
  const { ymd } = kstParts(now);
  return Array.from({ length: span }, (_, i) => addDaysYmd(ymd, i));
}

function addDaysIso(iso) {
  return iso.slice(0, 10);
}

/**
 * 수집 결과를 DynamoDB 항목으로 조립 (순수 함수 — 테스트 대상).
 * @param {object} p
 * @param {Array} p.facilities 목록에서 파싱한 시설 요약
 * @param {Map<string, object>} p.details fcltyId → 상세 파싱 결과
 * @param {Map<string, Map<string, object>>} p.availability fcltyId → (date → normalizeResve 결과)
 * @param {string[]} p.dates
 * @param {string} p.collectedAt ISO
 */
export function buildKidscafeRecords({ facilities, details = new Map(), availability = new Map(), dates, collectedAt }) {
  const out = [];
  const totals = {};
  const openCounts = {};
  for (const d of dates) {
    totals[d] = 0;
    openCounts[d] = 0;
  }
  for (const f of facilities) {
    const detail = details.get(f.fcltyId) || {};
    const coords = FACILITY_COORDS[f.fcltyId] || {};
    const age = parseAgeRange(f.ageRaw);
    const base = {
      PK: 'KIDSCAFE',
      fcltyId: f.fcltyId,
      name: f.name,
      gu: f.gu,
      address: f.address,
      phone: detail.phone || f.phone,
      ageRaw: f.ageRaw,
      ageMin: age.ageMin,
      ageMax: age.ageMax,
      ageBands: age.ageBands,
      capacity: detail.capacityText || f.capacity,
      openDays: detail.openDays || null,
      closedDays: detail.closedDays || null,
      hoursText: detail.hoursText || null,
      feeText: detail.feeText || null,
      lat: coords.lat ?? null,
      lng: coords.lng ?? null,
      distKm: coords.distKm ?? null,
      reserveUrl: f.reserveUrl,
      calendarUrl: f.calendarUrl,
      detailUrl: f.detailUrl,
    };
    out.push({
      ...base,
      SK: `META#${f.fcltyId}`,
      type: 'kidscafe-facility',
      updatedAt: collectedAt,
      ttl: ttlFromYmd(addDaysIso(collectedAt), META_TTL_DAYS),
    });
    const byDate = availability.get(f.fcltyId) || new Map();
    for (const date of dates) {
      const a = byDate.get(date) || { available: false, remaining: 0, slots: [] };
      if (a.available) openCounts[date] += 1;
      totals[date] += a.remaining || 0;
      out.push({
        ...base,
        SK: `AVAIL#${date}#${f.fcltyId}`,
        type: 'kidscafe-availability',
        date,
        available: !!a.available,
        remaining: a.remaining ?? 0,
        slots: a.slots ?? [],
        collectedAt,
        ttl: ttlFromYmd(date, AVAIL_TTL_DAYS),
      });
    }
  }
  return { items: out, dateTotals: totals, dateOpenCounts: openCounts };
}

/**
 * 포털에서 실제 수집. fetcher 주입 가능(테스트용).
 */
export async function collectKidscafe({ now = new Date(), span = 3, dryRun = false, fetcher = httpRequest, delayMs = DELAY_MS } = {}) {
  const dates = targetDates(now, span);
  const collectedAt = kstParts(now).iso;
  const stats = {
    startedAt: collectedAt,
    dates,
    requests: 0,
    errors: [],
    facilities: 0,
    availabilityRecords: 0,
    dateTotals: {},
    dateOpenCounts: {},
  };
  let first = true;
  const throttle = async () => {
    if (first) {
      first = false;
      return;
    }
    if (delayMs > 0) await sleep(delayMs);
  };
  const call = async (url, opts) => {
    await throttle();
    stats.requests += 1;
    return fetcher(url, opts);
  };

  // 0) 세션 쿠키(JSESSIONID): 목록 페이지 GET으로 확보
  const session = await call(`${PORTAL_BASE}${LIST_PATH}`, {});
  if (!session.ok) {
    stats.errors.push({ step: 'session', status: session.status, error: session.error });
  }
  const cookie = cookieHeaderFrom(session.headers);
  const baseHeaders = { Referer: `${PORTAL_BASE}${LIST_PATH}` };
  if (cookie) baseHeaders.Cookie = cookie;

  // 1) 목록: 자치구 코드별 POST + 페이지네이션 (동작 4페이지·관악 2페이지, 페이지당 5곳)
  const facilities = new Map();
  for (const { gu, code } of GU_CODES) {
    for (let page = 1; page <= 8; page += 1) {
      const r = await call(`${PORTAL_BASE}${LIST_PATH}`, {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/x-www-form-urlencoded', Origin: PORTAL_BASE },
        body: listFormBody({ code, page }),
      });
      if (!r.ok) {
        stats.errors.push({ step: 'list', gu, page, status: r.status, error: r.error });
        break;
      }
      const items = parseKidscafeList(decodeBody(r.buffer, 'utf-8'), gu);
      if (items.length === 0) break;
      for (const it of items) facilities.set(it.fcltyId, it);
      if (items.length < PAGE_SIZE) break;
    }
  }
  stats.facilities = facilities.size;

  // 2) 상세(이용안내): 운영일·휴관일·운영시간·이용료 (시설당 1회 GET)
  const details = new Map();
  for (const f of facilities.values()) {
    const r = await call(
      `${PORTAL_BASE}${VIEW_PATH}?q_fcltyId=${encodeURIComponent(f.fcltyId)}&q_fcltyStle=${STYLE_CODE}`,
      { headers: baseHeaders },
    );
    if (!r.ok) {
      stats.errors.push({ step: 'view', fcltyId: f.fcltyId, status: r.status, error: r.error });
      continue;
    }
    details.set(f.fcltyId, parseKidscafeView(decodeBody(r.buffer, 'utf-8')));
  }

  // 3) 회차별 잔여석: 날짜 × 시설 AJAX POST (ND_selectResveTmeList.do)
  const availability = new Map();
  for (const f of facilities.values()) {
    const byDate = new Map();
    for (const date of dates) {
      const r = await call(`${PORTAL_BASE}${TME_PATH}`, {
        method: 'POST',
        headers: {
          ...baseHeaders,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `${PORTAL_BASE}${CAL_PATH}?q_fcltyId=${encodeURIComponent(f.fcltyId)}&q_fcltyStle=${STYLE_CODE}`,
        },
        body: resveFormBody({ fcltyId: f.fcltyId, date, dayNo: portalDayNo(date) }),
      });
      if (!r.ok) {
        stats.errors.push({ step: 'resve', fcltyId: f.fcltyId, date, status: r.status, error: r.error });
        continue;
      }
      let json = null;
      try {
        json = JSON.parse(decodeBody(r.buffer, 'utf-8'));
      } catch (e) {
        stats.errors.push({ step: 'resve-json', fcltyId: f.fcltyId, date, error: String(e) });
        continue;
      }
      byDate.set(date, normalizeResve(json, { fcltyId: f.fcltyId, date }));
    }
    availability.set(f.fcltyId, byDate);
  }

  const records = buildKidscafeRecords({
    facilities: [...facilities.values()],
    details,
    availability,
    dates,
    collectedAt,
  });
  stats.availabilityRecords = records.items.filter((i) => i.type === 'kidscafe-availability').length;
  stats.dateTotals = records.dateTotals;
  stats.dateOpenCounts = records.dateOpenCounts;

  const runItem = {
    PK: 'SYSTEM',
    SK: 'RUN#kidscafe',
    type: 'run',
    job: 'kidscafe',
    ranAt: collectedAt,
    requests: stats.requests,
    facilities: stats.facilities,
    availabilityRecords: stats.availabilityRecords,
    dates,
    dateTotals: stats.dateTotals,
    dateOpenCounts: stats.dateOpenCounts,
    errors: stats.errors.slice(0, 20),
    errorCount: stats.errors.length,
  };

  let wrote = 0;
  if (!dryRun) {
    wrote = await writeItems([...records.items, runItem]);
  }
  return { ok: stats.errors.length === 0, dryRun, wrote, ...stats };
}

async function writeItems(items) {
  const { DynamoDBClient, BatchWriteItemCommand } = await import('@aws-sdk/client-dynamodb');
  const ddb = new DynamoDBClient({});
  let wrote = 0;
  for (const group of chunk(items, 25)) {
    let pending = group.map((it) => ({ PutRequest: { Item: Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toAv(v)])) } }));
    for (let attempt = 0; attempt < 3 && pending.length; attempt += 1) {
      const res = await ddb.send(new BatchWriteItemCommand({ RequestItems: { [TABLE()]: pending } }));
      const retry = res.UnprocessedItems?.[TABLE()] || [];
      wrote += pending.length - retry.length;
      pending = retry;
    }
  }
  return wrote;
}

export async function handler(event = {}) {
  const dryRun = event?.dryRun === true || process.env.DRY_RUN === '1' || !process.env.TABLE_NAME;
  const result = await collectKidscafe({ dryRun });
  console.log(JSON.stringify({ job: 'collect-kidscafe', ...result }).slice(0, 4000));
  return result;
}

// 로컬 실행: node src/collect-kidscafe.mjs [--dry-run]
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run') || !process.env.TABLE_NAME;
  collectKidscafe({ dryRun }).then((r) => {
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.ok ? 0 : 1);
  });
}
