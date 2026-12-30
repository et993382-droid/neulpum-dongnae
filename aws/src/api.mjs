// 늘품동네 — HTTP API Lambda (GET /kidscafe, GET /welfare, GET /health, OPTIONS 사전요청)
// DynamoDB 온디맨드 테이블 1개(PK/SK/ttl)를 읽어 JSON으로 응답. CORS 헤더를 직접 반환한다.
import { deriveStatus, kstParts } from './lib/common.mjs';
import { itemToObj } from './lib/ddb.mjs';

const TABLE = () => process.env.TABLE_NAME || 'neulpum-dongnae';
const ALLOWED_ORIGIN = () => process.env.ALLOWED_ORIGIN || '*';

export function corsHeaders(origin = '*', cacheControl = 'no-store') {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type',
    'Cache-Control': cacheControl,
  };
}

export function jsonResponse(statusCode, body, { origin = '*', cacheControl = 'no-store' } = {}) {
  return { statusCode, headers: corsHeaders(origin, cacheControl), body: JSON.stringify(body) };
}

export function routeOf(event) {
  const method = (event?.requestContext?.http?.method || event?.httpMethod || 'GET').toUpperCase();
  const path = event?.rawPath || event?.requestContext?.http?.path || event?.path || '/';
  return { method, path };
}

export function queryOf(event) {
  return event?.queryStringParameters || {};
}

const STATUS_ORDER = { open: 0, upcoming: 1, guide: 2, unknown: 3, closed: 4 };

/** GET /kidscafe 응답 조립 (순수 함수) */
export function formatKidscafeResponse({ availItems, date, gu = null, age = null, now = new Date() }) {
  const dates = [...new Set(availItems.map((i) => i.date))].sort();
  const todayYmd = kstParts(now).ymd;
  const chosen = date && dates.includes(date) ? date : dates.includes(todayYmd) ? todayYmd : dates[dates.length - 1] || null;
  let items = availItems.filter((i) => i.date === chosen);
  if (gu) items = items.filter((i) => i.gu === gu);
  if (age === '0-6') items = items.filter((i) => (i.ageBands || []).includes('0-6'));
  if (age === 'elem') items = items.filter((i) => (i.ageBands || []).includes('elem'));
  items = items
    .map((i) => ({
      fcltyId: i.fcltyId,
      name: i.name,
      gu: i.gu,
      address: i.address,
      distKm: i.distKm ?? null,
      phone: i.phone ?? null,
      ageRaw: i.ageRaw ?? null,
      ageMin: i.ageMin ?? null,
      ageMax: i.ageMax ?? null,
      ageBands: i.ageBands || [],
      openDays: i.openDays ?? null,
      closedDays: i.closedDays ?? null,
      hoursText: i.hoursText ?? null,
      feeText: i.feeText ?? null,
      reserveUrl: i.reserveUrl ?? null,
      detailUrl: i.detailUrl ?? null,
      calendarUrl: i.calendarUrl ?? null,
      date: i.date,
      available: !!i.available,
      dataState: i.available ? (i.remaining > 0 ? 'open' : 'full') : 'no_data',
      remaining: i.remaining ?? 0,
      slots: i.slots || [],
      collectedAt: i.collectedAt ?? null,
    }))
    .sort((a, b) => (a.distKm == null ? 1 : 0) - (b.distKm == null ? 1 : 0) || (a.distKm ?? 999) - (b.distKm ?? 999));
  const updatedAt = availItems.reduce((m, i) => (!m || (i.collectedAt && i.collectedAt > m) ? i.collectedAt : m), null);
  return {
    ok: true,
    source: 'dynamodb',
    date: chosen,
    dates,
    updatedAt,
    count: items.length,
    totals: {
      remaining: items.reduce((n, i) => n + (i.remaining || 0), 0),
      openCount: items.filter((i) => i.available && i.remaining > 0).length,
    },
    items,
  };
}

/** GET /welfare 응답 조립 (순수 함수) — 상태는 응답 시점(asOfYmd 기준)에 계산 */
export function formatWelfareResponse({ items, sources = [], asOfYmd, district = null, status = null, now = new Date() }) {
  const asOf = asOfYmd || kstParts(now).ymd;
  let rows = items.map((i) => {
    const st = deriveStatus(i, asOf);
    return { ...i, status: st.status, statusLabel: st.label, statusNote: st.note };
  });
  if (district) rows = rows.filter((r) => r.district === district);
  if (status === 'open') rows = rows.filter((r) => r.status === 'open' || r.status === 'upcoming');
  else if (status) rows = rows.filter((r) => r.status === status);
  rows.sort((a, b) => {
    const o = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    if (o !== 0) return o;
    return (b.postedDate || '').localeCompare(a.postedDate || '');
  });
  const statusCounts = { open: 0, upcoming: 0, closed: 0, guide: 0, unknown: 0 };
  for (const r of rows) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  const updatedAt = items.reduce((m, i) => (!m || (i.collectedAt && i.collectedAt > m) ? i.collectedAt : m), null);
  return {
    ok: true,
    source: 'dynamodb',
    asOf,
    updatedAt,
    count: rows.length,
    statusCounts,
    sources: sources.map((s) => ({
      key: s.key,
      centerName: s.centerName,
      district: s.district,
      url: s.url,
      status: s.status,
      httpCode: s.httpCode ?? null,
      note: s.note ?? null,
      recheck: s.recheck ?? null,
      checkedAt: s.checkedAt ?? null,
    })),
    items: rows,
  };
}

async function queryAll(pk, prefix) {
  const { DynamoDBClient, QueryCommand } = await import('@aws-sdk/client-dynamodb');
  const ddb = new DynamoDBClient({});
  const out = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE(),
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': { S: pk }, ':prefix': { S: prefix } },
        ExclusiveStartKey,
      }),
    );
    for (const it of res.Items || []) out.push(itemToObj(it));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return out;
}

export async function handler(event = {}) {
  const { method, path } = routeOf(event);
  const origin = ALLOWED_ORIGIN();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: { ...corsHeaders(origin), 'Content-Type': 'text/plain' }, body: '' };
  }
  if (method !== 'GET') {
    return jsonResponse(405, { ok: false, error: 'method_not_allowed', method }, { origin });
  }
  try {
    if (path === '/health') {
      const now = kstParts(new Date());
      return jsonResponse(200, {
        ok: true,
        service: 'neulpum-dongnae',
        region: process.env.AWS_REGION || null,
        table: TABLE(),
        time: now.iso,
      }, { origin, cacheControl: 'no-store' });
    }
    if (path === '/kidscafe') {
      const q = queryOf(event);
      const items = await queryAll('KIDSCAFE', 'AVAIL#');
      const body = formatKidscafeResponse({
        availItems: items,
        date: q.date || null,
        gu: q.gu || null,
        age: q.age || null,
      });
      return jsonResponse(200, body, { origin, cacheControl: 'public, max-age=60' });
    }
    if (path === '/welfare') {
      const q = queryOf(event);
      const [items, sources] = await Promise.all([queryAll('WELFARE', 'ITEM#'), queryAll('SYSTEM', 'SOURCE#')]);
      const body = formatWelfareResponse({
        items,
        sources,
        asOfYmd: q.asOf || undefined,
        district: q.gu || q.district || null,
        status: q.status || null,
      });
      return jsonResponse(200, body, { origin, cacheControl: 'public, max-age=60' });
    }
    return jsonResponse(404, { ok: false, error: 'not_found', path }, { origin });
  } catch (err) {
    console.error('api error', err);
    return jsonResponse(500, { ok: false, error: 'internal_error', message: String(err?.message || err) }, { origin });
  }
}
