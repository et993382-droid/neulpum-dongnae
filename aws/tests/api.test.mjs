import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { formatKidscafeResponse, formatWelfareResponse, handler, jsonResponse, routeOf, corsHeaders } from '../src/api.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const kidSeed = JSON.parse(readFileSync(path.join(root, 'web/data/kidscafe-seed.json'), 'utf8'));
const welSeed = JSON.parse(readFileSync(path.join(root, 'web/data/welfare-seed.json'), 'utf8'));

function seedToAvailItems(seed) {
  const out = [];
  for (const f of seed.items) {
    for (const d of seed.dates) {
      const a = f.availability[d] || { available: false, remaining: 0, slots: [] };
      out.push({
        fcltyId: f.fcltyId,
        name: f.name,
        gu: f.gu,
        address: f.address,
        distKm: f.distKm,
        phone: f.phone,
        ageRaw: f.ageRaw,
        ageMin: f.ageMin,
        ageMax: f.ageMax,
        ageBands: f.ageBands,
        openDays: f.openDays,
        closedDays: f.closedDays,
        capacity: f.capacity,
        reserveUrl: f.reserveUrl,
        detailUrl: f.detailUrl,
        calendarUrl: f.calendarUrl,
        date: d,
        available: a.available,
        remaining: a.remaining ?? 0,
        slots: a.slots || [],
        collectedAt: seed.snapshotAt,
      });
    }
  }
  return out;
}

const availItems = seedToAvailItems(kidSeed);

test('GET /kidscafe 포맷: 날짜 선택·합계·거리순 정렬(거리 없는 신규 개소는 뒤)', () => {
  const now = new Date('2026-12-30T01:00:00Z'); // KST 12-30 10:00
  const r = formatKidscafeResponse({ availItems, date: null, now });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'dynamodb');
  assert.equal(r.date, '2026-12-30'); // 오늘이 dates에 있으면 오늘
  assert.deepEqual(r.dates, ['2026-12-29', '2026-12-30', '2026-12-31']);
  assert.equal(r.count, 25);
  assert.equal(r.totals.remaining, 684); // 실측 12-30 합계 684석
  assert.equal(r.totals.openCount, 21);
  assert.equal(r.updatedAt, kidSeed.snapshotAt);
  assert.equal(r.items[0].fcltyId, 'DJ241202'); // 상도2동점 0.23km
  assert.equal(r.items[r.items.length - 1].fcltyId, 'GA261101'); // 성현동(거리 null)
  // 거리 오름차순 확인
  const dists = r.items.map((i) => i.distKm).filter((d) => d != null);
  assert.deepEqual(dists, [...dists].sort((a, b) => a - b));
});

test('GET /kidscafe 포맷: 날짜·구·연령 필터', () => {
  const now = new Date('2026-12-30T01:00:00Z');
  const d31 = formatKidscafeResponse({ availItems, date: '2026-12-31', now });
  assert.equal(d31.date, '2026-12-31');
  assert.equal(d31.totals.remaining, 775);
  assert.equal(d31.totals.openCount, 22);

  const dongjak = formatKidscafeResponse({ availItems, date: '2026-12-30', gu: '동작구', now });
  assert.equal(dongjak.count, 18);
  const gwanak = formatKidscafeResponse({ availItems, date: '2026-12-30', gu: '관악구', now });
  assert.equal(gwanak.count, 7);

  const elem = formatKidscafeResponse({ availItems, date: '2026-12-30', age: 'elem', now });
  assert.equal(elem.count, 5); // 4~10, 3~9, 5~12, 0~7, 3~7
  assert.ok(elem.items.every((i) => i.ageBands.includes('elem')));
  const young = formatKidscafeResponse({ availItems, date: '2026-12-30', age: '0-6', now });
  assert.equal(young.count, 25);
});

test('GET /kidscafe 포맷: 알 수 없는 날짜·빈 테이블은 안전하게 빈 목록', () => {
  const now = new Date('2026-12-30T01:00:00Z');
  const bad = formatKidscafeResponse({ availItems, date: '2027-01-10', now });
  assert.equal(bad.date, '2026-12-30'); // 없는 날짜는 오늘로 폴백
  const empty = formatKidscafeResponse({ availItems: [], date: null, now });
  assert.equal(empty.count, 0);
  assert.equal(empty.date, null);
  assert.equal(empty.updatedAt, null);
});

test('GET /welfare 포맷: 시드 76건과 상태·정렬·필터 일치', () => {
  const r = formatWelfareResponse({ items: welSeed.items, sources: welSeed.sources, asOfYmd: '2026-12-30' });
  assert.equal(r.ok, true);
  assert.equal(r.count, 76);
  assert.equal(r.asOf, '2026-12-30');
  assert.deepEqual(r.statusCounts, welSeed.statusCounts);
  assert.equal(r.items[0].status, 'open');
  assert.equal(r.items[0].statusLabel, '접수중');
  assert.equal(r.items[2].status, 'upcoming');
  // 같은 상태 그룹은 최신 게시일 순
  const posted = r.items.filter((i) => i.status === 'open').map((i) => i.postedDate);
  assert.deepEqual(posted, [...posted].sort().reverse());
  // sources 8곳(흑석 재검증 상태 포함)
  assert.equal(r.sources.length, 8);
  assert.equal(r.sources.find((s) => s.key === 'heukseok').status, 'geo_blocked_recheck');
  assert.equal(r.sources.find((s) => s.key === 'causwc').status, 'static_source_skipped');
});

test('GET /welfare 포맷: 접수중만(open+upcoming) · 구 필터', () => {
  const all = formatWelfareResponse({ items: welSeed.items, asOfYmd: '2026-12-30' });
  const openOnly = formatWelfareResponse({ items: welSeed.items, asOfYmd: '2026-12-30', status: 'open' });
  assert.equal(openOnly.count, 16); // open 2 + upcoming 14
  assert.ok(openOnly.items.every((i) => i.status === 'open' || i.status === 'upcoming'));
  const gwanak = formatWelfareResponse({ items: welSeed.items, asOfYmd: '2026-12-30', district: '관악구' });
  assert.equal(gwanak.count, 52);
  const dongjak = formatWelfareResponse({ items: welSeed.items, asOfYmd: '2026-12-30', district: '동작구' });
  assert.equal(dongjak.count, 24);
  assert.equal(gwanak.count + dongjak.count, all.count);
  // 기준일을 바꾸면 기간 있는 글의 접수 상태가 바뀐다(무기한 '정원 마감 시' 2건은 그대로 open)
  const later = formatWelfareResponse({ items: welSeed.items, asOfYmd: '2027-12-31' });
  assert.equal(later.statusCounts.open, 2);
  assert.equal(later.statusCounts.closed, 28);
});

test('CORS 헤더와 OPTIONS 사전요청', async () => {
  const h = corsHeaders('*');
  assert.equal(h['Access-Control-Allow-Origin'], '*');
  assert.equal(h['Access-Control-Allow-Methods'], 'GET,OPTIONS');
  assert.match(h['Content-Type'], /application\/json/);
  const res = await handler({ requestContext: { http: { method: 'OPTIONS', path: '/kidscafe' } }, rawPath: '/kidscafe' });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(routeOf({ requestContext: { http: { method: 'get', path: '/welfare' } } }).path, '/welfare');
});

test('handler: /health 200 · 알 수 없는 경로 404 · 잘못된 메서드 405 (DynamoDB 호출 없음)', async () => {
  const health = await handler({ requestContext: { http: { method: 'GET', path: '/health' } }, rawPath: '/health' });
  assert.equal(health.statusCode, 200);
  const body = JSON.parse(health.body);
  assert.equal(body.ok, true);
  assert.equal(body.service, 'neulpum-dongnae');
  assert.equal(health.headers['Access-Control-Allow-Origin'], '*');

  const nf = await handler({ requestContext: { http: { method: 'GET', path: '/nope' } }, rawPath: '/nope' });
  assert.equal(nf.statusCode, 404);
  assert.equal(JSON.parse(nf.body).error, 'not_found');

  const na = await handler({ requestContext: { http: { method: 'POST', path: '/welfare' } }, rawPath: '/welfare' });
  assert.equal(na.statusCode, 405);

  const j = jsonResponse(200, { a: 1 }, { origin: 'https://example.com', cacheControl: 'public, max-age=60' });
  assert.equal(j.headers['Access-Control-Allow-Origin'], 'https://example.com');
  assert.equal(j.headers['Cache-Control'], 'public, max-age=60');
});
