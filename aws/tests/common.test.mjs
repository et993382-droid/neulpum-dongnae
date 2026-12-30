import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  addDaysYmd,
  classifyPost,
  contentHash,
  deriveStatus,
  distanceKm,
  extractDates,
  kstParts,
  normText,
  portalDayNo,
  ttlFromYmd,
} from '../src/lib/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const welSeed = JSON.parse(readFileSync(path.join(root, 'web/data/welfare-seed.json'), 'utf8'));

test('contentHash: PoC 규칙(sha256(제목+URL) 앞 12자)과 실측 해시 일치', () => {
  // PoC notes.md 6일차 신규 글 해시 b69b8351b78c
  assert.equal(
    contentHash('[추첨 결과] 2027년 1월 안마 지원 서비스 추첨 결과', 'https://ilovenambu.or.kr/bbs/board.php?bo_table=0102&wr_id=2173'),
    'b69b8351b78c',
  );
  // 공백 정규화 후 같은 해시
  assert.equal(contentHash('  [추첨  결과]\n2027년 1월...', 'x'), contentHash('[추첨 결과] 2027년 1월...', 'x'));
  assert.equal(contentHash('a', 'b').length, 12);
});

test('classifyPost: 행정 키워드 제외 · 기타 제외 · 유효 글 카테고리', () => {
  assert.equal(classifyPost('[공고] 2026년 12월 업무추진비 공개').cls, 'admin');
  assert.equal(classifyPost('2026년 식자재 납품업체 입찰 공고').cls, 'admin');
  assert.equal(classifyPost('2026년 하계 사회복지현장실습 공고').cls, 'admin');
  assert.equal(classifyPost('운영위원회 회의록(2026년 3차)').cls, 'admin');
  assert.equal(classifyPost('[추첨 결과] 2027년 1월 안마 지원 서비스 추첨 결과').cls, 'other');
  assert.equal(classifyPost('11월 뉴스레터').cls, 'other');
  const v = classifyPost('[참여자 모집] 2027년 1월 안마 지원 서비스 참여자 모집');
  assert.equal(v.cls, 'valid');
  assert.equal(v.category, '모집');
  assert.equal(classifyPost('2026년 낭만시니어라운지 특강 참여자 모집').category, '모집');
  assert.equal(classifyPost('건강강좌 안내').category, '교육');
  assert.equal(classifyPost('우리 마을 성과공유회').category, '프로그램');
});

test('normText: &nbsp;·연속 공백 정규화', () => {
  assert.equal(normText('  a&nbsp;&nbsp; b\n c '), 'a b c');
});

test('extractDates: 다양한 기간 표기에서 날짜 추출', () => {
  assert.deepEqual(extractDates('2026-12-16 ~ 2026-12-24 16:00'), ['2026-12-16', '2026-12-24']);
  assert.deepEqual(extractDates('2026. 6. 27.(토)'), ['2026-06-27']);
  assert.deepEqual(extractDates('9월 5일(토)~12월 12일(토) 13:30~15:00'), ['2026-09-05', '2026-12-12']);
  assert.deepEqual(extractDates('7/6(월)~7/27(월)'), ['2026-07-06', '2026-07-27']);
  assert.deepEqual(extractDates('상시(현장 신청 가능)'), []);
  assert.deepEqual(extractDates('2027년 1월 초 사전 신청 예정(추후 안내)'), []);
});

test('deriveStatus: 시드 76건의 기준일(2026-12-30) 상태와 전부 일치', () => {
  let mismatch = 0;
  for (const it of welSeed.items) {
    const st = deriveStatus(it, welSeed.statusAsOf);
    if (st.status !== it.status) mismatch += 1;
    assert.equal(st.status, it.status, `${it.title} → js=${st.status} seed=${it.status}`);
  }
  assert.equal(mismatch, 0);
  assert.deepEqual(welSeed.statusCounts, { open: 2, upcoming: 14, closed: 28, guide: 9, unknown: 23 });
});

test('deriveStatus: 기준일이 바뀌면 접수 상태도 바뀐다', () => {
  // 실로암 2026년 1~3월 안내는 2027년 1월 초가 지나면에도 예정(접수일 미상)
  const upcoming = { applyPeriod: '프로그램별 상이(접수일 추후 모집공고 예정)', category: '프로그램', title: 'x' };
  assert.equal(deriveStatus(upcoming, '2026-12-30').status, 'upcoming');
  // 2027-01-01(금)까지 접수하는 가상 공고: 12-30에는 접수중, 1-2에는 마감
  const open = { applyPeriod: '2026-12-20 ~ 2026-12-31', category: '모집', title: 'x' };
  assert.equal(deriveStatus(open, '2026-12-30').status, 'open');
  assert.equal(deriveStatus(open, '2027-01-01').status, 'closed');
  // 종료일 당일은 아직 접수중
  assert.equal(deriveStatus(open, '2026-12-31').status, 'open');
});

test('KST 날짜 도우미', () => {
  const p = kstParts(new Date('2026-12-30T00:30:00Z')); // KST 09:30
  assert.equal(p.ymd, '2026-12-30');
  assert.equal(p.iso, '2026-12-30T09:30:00+09:00');
  assert.equal(addDaysYmd('2026-12-30', 2), '2027-01-01');
  assert.equal(portalDayNo('2026-12-30'), 4); // 수요일 → 1=일 기준 4
  assert.equal(portalDayNo('2026-12-29'), 3); // 화요일
  assert.equal(portalDayNo('2027-01-03'), 1); // 일요일
  assert.equal(typeof ttlFromYmd('2026-12-30', 14), 'number');
  assert.ok(ttlFromYmd('2026-12-30', 14) > ttlFromYmd('2026-12-30', 0));
});

test('distanceKm: 상도역↔상도2동점 실측 약 0.23km', () => {
  const d = distanceKm(37.5028, 126.948, 37.5014667, 126.9460668);
  assert.ok(Math.abs(d - 0.23) < 0.03, `d=${d}`);
  assert.equal(distanceKm(null, null, 1, 2), null);
});
