import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { WELFARE_SITES, identOf, parseWelfareList, siteByKey } from '../src/lib/welfare-sites.mjs';
import { processSitePosts, heukseokRecheckEntry } from '../src/collect-welfare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (name) => readFileSync(path.join(here, 'fixtures', name), 'utf8');

test('사이트 정의: 활성 7곳 + 중앙(causwc) 정적 소스 1곳', () => {
  assert.equal(WELFARE_SITES.length, 8);
  assert.equal(WELFARE_SITES.filter((s) => s.active).length, 7);
  assert.equal(siteByKey('causwc').active, false);
  assert.equal(siteByKey('causwc').skipReason, 'static_source_skipped');
  assert.equal(siteByKey('sillym').url, 'https://sillym.or.kr/participate/program');
});

test('nambu 파서: 실측 day7 목록 15건', () => {
  const posts = parseWelfareList('nambu', fx('welfare-nambu.html'));
  assert.equal(posts.length, 15);
  assert.equal(posts[0].title, '[추첨 결과] 2027년 1월 안마 지원 서비스 추첨 결과');
  assert.equal(posts[0].url, 'https://ilovenambu.or.kr/bbs/board.php?bo_table=0102&wr_id=2173');
  assert.equal(posts[0].postedDate, '2026-12-28');
  assert.equal(posts[0].hasAttachment, false);
  assert.equal(posts[1].hasAttachment, true); // 첨부파일 아이콘 글
  assert.equal(identOf('nambu', posts[0].url), '2173');
});

test('heukseok 파서: 실측 day5 목록 13건(고정글 포함)', () => {
  const posts = parseWelfareList('heukseok', fx('welfare-heukseok.html'));
  assert.equal(posts.length, 13);
  assert.equal(posts[0].title, '2026년 하계 사회복지현장실습 공고');
  assert.equal(posts[0].url, 'https://hswelfare.kr/p/recruitment?no=31873');
  assert.equal(posts[0].postedDate, '2026-05-26');
  assert.equal(posts[0].hasAttachment, true);
  assert.equal(posts[1].postedDate, '2026-11-20');
});

test('heukseok 403 본문은 수집 실패로 처리해야 하는 신호', () => {
  const body = fx('welfare-heukseok-403.txt');
  assert.match(body, /Access from outside Korea is restricted/);
  const entry = heukseokRecheckEntry({ httpCode: 403, status: 'http_403_geo_blocked', at: '2026-12-30T09:38:00+09:00' });
  assert.equal(entry.recheck, 'pending_after_seoul_deploy');
  assert.match(entry.message, /ap-northeast-2/);
  assert.equal(heukseokRecheckEntry({ httpCode: 200, status: 'ok', at: 'x' }).recheck, 'ok');
});

test('bongchun 파서: 실측 12건 + 목록 메타(대상·기간·비용·상태)', () => {
  const posts = parseWelfareList('bongchun', fx('welfare-bongchun.html'));
  assert.equal(posts.length, 12);
  assert.match(posts[0].title, /글빛정보도서관 연계 10월 가족특강/);
  assert.equal(posts[0].url, 'http://www.bongchuny.or.kr/archive/3040/403?vmode=read');
  assert.match(posts[0].listMeta.target, /6세~초등학교 3학년/);
  assert.match(posts[0].listMeta.period, /2026년 10월 31일/);
  assert.equal(posts[0].listMeta.cost, '무료');
  assert.match(posts[0].listMeta.status, /^모집마감/);
  assert.equal(posts[0].postedDate, null);
});

test('sillym 파서: 실측 10건 + 접수기간·장소·상태', () => {
  const posts = parseWelfareList('sillym', fx('welfare-sillym.html'));
  assert.equal(posts.length, 10);
  assert.equal(posts[0].title, '[We路함께살이] 건강플러스, 11월 웰다잉 강좌');
  assert.equal(posts[0].url, 'https://sillym.or.kr/participate/inquiry?wm_id=77');
  assert.equal(posts[0].listMeta.period, '2026-10-28 - 2026-11-30');
  assert.equal(posts[0].listMeta.location, '신림종합사회복지관 6층 교육실');
  assert.equal(posts[0].listMeta.status, '마감');
  assert.equal(posts[9].url, 'https://sillym.or.kr/participate/inquiry?wm_id=68');
});

test('silwel 파서: 실측 15건(분기 프로그램 안내)', () => {
  const posts = parseWelfareList('silwel', fx('welfare-silwel.html'));
  assert.equal(posts.length, 15);
  assert.equal(posts[0].title, '[안내] 2027년 1월~3월 신규 프로그램');
  assert.match(posts[0].url, /board_view\.php\?tbl=board_comm_program&id=198/);
  assert.equal(posts[0].postedDate, '2026-12-17');
  assert.equal(posts[0].listMeta.notice, true);
});

test('gwanakfam 파서: 실측 10건 + 고정글·작성일', () => {
  const posts = parseWelfareList('gwanakfam', fx('welfare-gwanakfam.html'));
  assert.equal(posts.length, 10);
  assert.equal(posts[0].title, '[공고] 2026년 12월 업무추진비 공개');
  assert.match(posts[0].url, /idx=177473731/);
  assert.equal(posts[0].postedDate, '2026-12-30');
  assert.equal(posts[0].listMeta.notice, true);
  assert.ok(posts.some((p) => p.postedDate === null || /^\d{4}-\d{2}-\d{2}$/.test(p.postedDate)));
});

test('educare 파서: 실측 10건 + JS onclick → GET View.do URL 변환', () => {
  const posts = parseWelfareList('educare', fx('welfare-educare.html'));
  assert.equal(posts.length, 10);
  assert.equal(posts[0].title, '[공통 부모교육]부모-자녀 체험활동(영아대상) 신청 안내');
  assert.equal(posts[0].url, 'https://www.gwanak.go.kr/site/educare/ex/bbs/View.do?cbIdx=494&bcIdx=218617&parentSeq=218617');
  assert.equal(posts[0].postedDate, '2026-12-15');
  assert.equal(identOf('educare', posts[0].url), '218617');
});

test('processSitePosts: 해시 중복 skip + 행정/기타 제외 + 유효 항목 생성', () => {
  const site = siteByKey('gwanakfam');
  const posts = [
    { title: '[공고] 2026년 12월 업무추진비 공개', url: 'http://x/16/?idx=1', postedDate: '2026-12-30', listMeta: {} },
    { title: '[모집] 빠삭한 수다 참여자 모집', url: 'http://x/16/?idx=2', postedDate: '2026-12-20', listMeta: { period: '2026-12-20 ~ 2027-01-10' } },
    { title: '[모집] 빠삭한 수다 참여자 모집', url: 'http://x/16/?idx=2', postedDate: '2026-12-20', listMeta: {} }, // 같은 글 중복
    { title: '[추첨 결과] 추첨 결과 안내', url: 'http://x/16/?idx=3', postedDate: '2026-12-19', listMeta: {} },
  ];
  // idx=2 해시는 이미 본 것으로 가정
  const seen = new Set();
  const r1 = processSitePosts({ site, posts, seenHashes: seen, collectedAt: '2026-12-30T09:30:00+09:00' });
  assert.equal(r1.stats.observed, 4);
  assert.equal(r1.stats.admin, 1);
  assert.equal(r1.stats.other, 1);
  assert.equal(r1.stats.valid, 2);
  // 같은 실행 안에서 같은 글(idx=2) 두 번 → 신규 1건만
  assert.equal(r1.stats.newTotal, 3); // 업무추진비 + 모집 + 추첨결과
  assert.equal(r1.stats.newValid, 1);
  assert.equal(r1.stats.newAdmin, 1);
  assert.equal(r1.stats.newOther, 1);
  assert.equal(r1.newItems.length, 1);
  assert.equal(r1.newItems[0].applyPeriod, '2026-12-20 ~ 2027-01-10');
  assert.equal(r1.newItems[0].PK, 'WELFARE');
  assert.match(r1.newItems[0].SK, /^ITEM#[0-9a-f]{12}$/);
  assert.equal(r1.records.filter((x) => x.type === 'welfare-seen').length, 3);

  // 두 번째 실행: 이미 본 해시는 신규 0
  const r2 = processSitePosts({ site, posts, seenHashes: seen, collectedAt: '2026-12-31T09:30:00+09:00' });
  assert.equal(r2.stats.newTotal, 0);
  assert.equal(r2.records.length, 0);
});
