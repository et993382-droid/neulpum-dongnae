import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  parseAgeRange,
  parseCalendar,
  parseKidscafeList,
  parseKidscafeView,
  normalizeResve,
  listFormBody,
  resveFormBody,
} from '../src/lib/kidscafe-parse.mjs';
import { buildKidscafeRecords, collectKidscafe, targetDates } from '../src/collect-kidscafe.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (name) => readFileSync(path.join(here, 'fixtures', name), 'utf8');

test('목록 파서: 실측 동작 1페이지 5곳', () => {
  const items = parseKidscafeList(fx('kidscafe-list-dongjak-p1.html'), '동작구');
  assert.equal(items.length, 5);
  assert.equal(items[0].fcltyId, 'DJ230901');
  assert.equal(items[0].name, '서울형 키즈카페 시립 1호점');
  assert.equal(items[0].gu, '동작구');
  assert.equal(items[0].phone, '02-824-0614');
  assert.match(items[0].address, /노량진로 10/);
  assert.match(items[0].ageRaw, /4 ~ 10세/);
  assert.match(items[0].capacity, /개인 33 명/);
  assert.equal(items[0].reserveUrl, 'https://umppa.seoul.go.kr/icare/user/kidsCafeResve/BD_selectKidsCafeResveCal.do?q_fcltyId=DJ230901&q_fcltyStle=2001');
  assert.equal(items[0].detailUrl, 'https://umppa.seoul.go.kr/icare/user/kidsCafe/BD_selectKidsCafeView.do?q_fcltyId=DJ230901&q_fcltyStle=2001');
  assert.ok(items.every((i) => /^[A-Z]{2}\d{6}$/.test(i.fcltyId)));
});

test('상세 파서: 운영일·휴관일·운영시간·이용료·연령', () => {
  const d = parseKidscafeView(fx('kidscafe-view-DJ230901.html'));
  assert.equal(d.openDays, '화~일');
  assert.match(d.closedDays, /월/);
  assert.match(d.closedDays, /명절/);
  assert.match(d.hoursText, /운영시간 안내/);
  assert.ok(d.hoursTimes.includes('1회차 09:40~11:40'));
  assert.ok(d.hoursTimes.includes('3회차 16:00~18:00'));
  assert.match(d.feeText, /5,000원/);
  assert.match(d.ageText, /4 ~ 10세/);
  assert.equal(d.phone, '02-824-0614');
});

test('캘린더 파서: 실측 12월 예약가능일 = 29·30·31', () => {
  const c = parseCalendar(fx('kidscafe-cal-DJ230901-202612.html'));
  assert.equal(c.hasCalendarTable, true);
  assert.deepEqual(c.availableDays, [29, 30, 31]);
  assert.ok(c.unavailableDays.length > 0);
});

test('AJAX 응답 정규화: DJ260901 2026-12-30 회차 3개 · 잔여 56석', () => {
  const json = JSON.parse(fx('kidscafe-resve-DJ260901.json'));
  const r = normalizeResve(json, { fcltyId: 'DJ260901', date: '2026-12-30' });
  assert.equal(r.available, true);
  assert.equal(r.slots.length, 3);
  assert.deepEqual(r.slots.map((s) => s.remaining), [18, 18, 20]); // 20-2, 20-2, 20-0
  assert.equal(r.remaining, 56);
  assert.equal(r.slots[0].begin, '09:50');
  assert.equal(r.slots[0].end, '11:50');
  assert.equal(r.slots[2].type, '개인');
  // 빈 응답(오픈 전·휴관일 등)은 available=false
  const empty = normalizeResve({ result: true, value: { tmeData: [] } }, { fcltyId: 'X', date: '2027-01-05' });
  assert.equal(empty.available, false);
  assert.equal(empty.remaining, 0);
});

test('연령 파싱: 0~6세 / 4~10세 / 0~2세', () => {
  assert.deepEqual(parseAgeRange('4 ~ 10세 (연나이 기준) 2022년생 ~ 2016년생'), { ageMin: 4, ageMax: 10, ageBands: ['0-6', 'elem'] });
  assert.deepEqual(parseAgeRange('0 ~ 6세 (연나이 기준)'), { ageMin: 0, ageMax: 6, ageBands: ['0-6'] });
  assert.deepEqual(parseAgeRange('0 ~ 2세'), { ageMin: 0, ageMax: 2, ageBands: ['0-6'] });
  assert.deepEqual(parseAgeRange(null), { ageMin: null, ageMax: null, ageBands: [] });
});

test('요청 본문·대상 날짜', () => {
  assert.equal(listFormBody({ code: '11590', page: 2 }), 'q_fcltyStle=2001&q_atdrcCode=11590&q_currPage=2&q_rowPerPage=5');
  assert.equal(resveFormBody({ fcltyId: 'DJ230901', date: '2026-12-30', dayNo: 4 }), 'q_fcltyId=DJ230901&q_resveDe=2026-12-30&q_dayNo=4');
  assert.deepEqual(targetDates(new Date('2026-12-29T15:30:00Z')), ['2026-12-30', '2026-12-31', '2027-01-01']); // KST 12-30 00:30
});

test('buildKidscafeRecords: 시설 메타 + 날짜별 잔여석 항목과 TTL', () => {
  const facilities = parseKidscafeList(fx('kidscafe-list-dongjak-p1.html'), '동작구');
  const details = new Map([[facilities[0].fcltyId, parseKidscafeView(fx('kidscafe-view-DJ230901.html'))]]);
  const json = JSON.parse(fx('kidscafe-resve-DJ260901.json'));
  const availability = new Map([
    [facilities[0].fcltyId, new Map([['2026-12-30', normalizeResve(json, { fcltyId: 'DJ230901', date: '2026-12-30' })]])],
  ]);
  const dates = ['2026-12-29', '2026-12-30', '2026-12-31'];
  const rec = buildKidscafeRecords({
    facilities: facilities.slice(0, 1),
    details,
    availability,
    dates,
    collectedAt: '2026-12-30T08:30:00+09:00',
  });
  const metas = rec.items.filter((i) => i.type === 'kidscafe-facility');
  const avails = rec.items.filter((i) => i.type === 'kidscafe-availability');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].PK, 'KIDSCAFE');
  assert.equal(metas[0].SK, 'META#DJ230901');
  assert.equal(metas[0].openDays, '화~일');
  assert.deepEqual(metas[0].ageBands, ['0-6', 'elem']);
  assert.equal(metas[0].distKm, 2.12); // 실측 좌표표(DJ230901)
  assert.equal(avails.length, 3);
  assert.equal(avails[1].SK, 'AVAIL#2026-12-30#DJ230901');
  assert.equal(avails[0].available, false); // 12-29 데이터 없음
  assert.equal(avails[1].remaining, 56);
  assert.equal(avails[1].slots.length, 3);
  assert.ok(avails[1].ttl > 0 && avails[1].ttl < metas[0].ttl); // 잔여석(14일)이 메타(90일)보다 먼저 만료
  assert.equal(rec.dateTotals['2026-12-30'], 56);
  assert.equal(rec.dateOpenCounts['2026-12-30'], 1);
  assert.equal(rec.dateOpenCounts['2026-12-31'], 0);
});

test('collectKidscafe: 가짜 fetcher로 목록 페이지네이션·상세·AJAX 흐름 검증(네트워크 없음)', async () => {
  const listHtml = fx('kidscafe-list-dongjak-p1.html');
  const viewHtml = fx('kidscafe-view-DJ230901.html');
  const resve = fx('kidscafe-resve-DJ260901.json');
  const calls = [];
  const fetcher = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body || null });
    const headers = new Headers({ 'set-cookie': 'JSESSIONID=TEST123; Path=/icare; HttpOnly' });
    if (url.includes('BD_selectKidsCafeList.do')) {
      if ((opts.method || 'GET') === 'GET') {
        return { ok: true, status: 200, headers, buffer: Buffer.from('<html>list</html>'), bytes: 17, elapsedMs: 1, error: null };
      }
      const body = new URLSearchParams(opts.body);
      const page = Number(body.get('q_currPage'));
      const isDongjak = body.get('q_atdrcCode') === '11590';
      // 동작 1페이지에만 5곳(실측 fixture), 나머지 페이지/구는 빈 목록
      const html = isDongjak && page === 1 ? listHtml : '<html><div class="board_kidscafe"></div></html>';
      return { ok: true, status: 200, headers, buffer: Buffer.from(html), bytes: html.length, elapsedMs: 1, error: null };
    }
    if (url.includes('BD_selectKidsCafeView.do')) {
      return { ok: true, status: 200, headers, buffer: Buffer.from(viewHtml), bytes: viewHtml.length, elapsedMs: 1, error: null };
    }
    if (url.includes('ND_selectResveTmeList.do')) {
      const body = new URLSearchParams(opts.body);
      const json = body.get('q_fcltyId') === 'DJ260901' ? resve : JSON.stringify({ result: true, value: { tmeData: [] } });
      return { ok: true, status: 200, headers, buffer: Buffer.from(json), bytes: json.length, elapsedMs: 1, error: null };
    }
    throw new Error(`unexpected url ${url}`);
  };
  const r = await collectKidscafe({ now: new Date('2026-12-30T00:00:00Z'), span: 2, dryRun: true, fetcher, delayMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.facilities, 5);
  assert.equal(r.availabilityRecords, 10); // 5곳 × 2일
  // 세션 GET 1 + 목록 POST(동작 p1·p2, 관악 p1) 3 + 상세 5 + AJAX 10 = 19
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].body, 'q_fcltyStle=2001&q_atdrcCode=11590&q_currPage=1&q_rowPerPage=5');
  assert.equal(r.requests, 19);
  // DJ260901 12-30 잔여 56이 합계에 반영
  assert.equal(r.dateTotals['2026-12-30'], 56);
  assert.equal(r.dateOpenCounts['2026-12-30'], 1);
  assert.equal(r.wrote, 0); // dryRun
});
