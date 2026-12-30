// 동작·관악 복지관 게시판 목록 파서 (PoC parse_lists.py의 XPath 파서를 정규식으로 이식)
// 실측 원문(raw/day7/*.html, raw/day5/heukseok.html)에서 구조를 확인한 7개 CMS + 중앙사회복지관(정적 소스) 정의.
import { decodeEntities, normText, stripTagsNorm } from './common.mjs';

export const WELFARE_SITES = [
  {
    key: 'nambu',
    district: '동작구',
    centerName: '서울시립남부장애인종합복지관',
    url: 'https://ilovenambu.or.kr/bbs/board.php?bo_table=0102',
    baseUrl: 'https://ilovenambu.or.kr',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'heukseok',
    district: '동작구',
    centerName: '흑석종합사회복지관',
    url: 'https://hswelfare.kr/p/recruitment',
    baseUrl: 'https://hswelfare.kr',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'bongchun',
    district: '관악구',
    centerName: '서울YWCA봉천종합사회복지관',
    url: 'http://www.bongchuny.or.kr/archive/3040',
    baseUrl: 'http://www.bongchuny.or.kr',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'sillym',
    district: '관악구',
    centerName: '신림종합사회복지관',
    url: 'https://sillym.or.kr/participate/program',
    baseUrl: 'https://sillym.or.kr',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'silwel',
    district: '관악구',
    centerName: '실로암시각장애인복지관',
    url: 'https://www.silwel.or.kr/v2/modules/board/board.php?tbl=board_comm_program',
    baseUrl: 'https://www.silwel.or.kr/v2/modules/board/',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'gwanakfam',
    district: '관악구',
    centerName: '관악구장애인가족지원센터',
    url: 'http://xn--o39azsekj09drtexe16hmubsl71ekzf4w4a.kr/16',
    baseUrl: 'http://xn--o39azsekj09drtexe16hmubsl71ekzf4w4a.kr/16/',
    encoding: 'utf-8',
    active: true,
  },
  {
    key: 'educare',
    district: '관악구',
    centerName: '관악구육아종합지원센터',
    url: 'https://www.gwanak.go.kr/site/educare/ex/bbs/List.do?cbIdx=494',
    baseUrl: 'https://www.gwanak.go.kr/site/educare/ex/bbs/',
    encoding: 'utf-8',
    active: true,
  },
  {
    // 1~2일차 검증: 공지 게시판은 행정 전용, program_apply.html은 정적 신청서 폼(EUC-KR) → 일일 수집 제외
    key: 'causwc',
    district: '관악구',
    centerName: '중앙사회복지관',
    url: 'https://www.causwc.or.kr/program/program_apply.html',
    baseUrl: 'https://www.causwc.or.kr',
    encoding: 'euc-kr',
    active: false,
    skipReason: 'static_source_skipped',
    skipNote: '정적 신청서 폼(프로그램 체크박스 9개)·게시판 아님 → 3일차부터 일일 수집 제외, 정적 안내 카드로만 노출',
  },
];

export function siteByKey(key) {
  return WELFARE_SITES.find((s) => s.key === key) || null;
}

function absoluteUrl(base, href) {
  if (!href) return null;
  try {
    return new URL(decodeEntities(href).trim(), base).href;
  } catch {
    return decodeEntities(href).trim();
  }
}

function rows(html) {
  return String(html).split(/<tr\b[^>]*>/i);
}

// 1) 서울시립남부장애인종합복지관 — 그누보드5 (15건/페이지)
export function parseNambu(html) {
  const out = [];
  for (const block of rows(html)) {
    if (!block.includes('td_subject')) continue;
    const m = block.match(/<td class="td_subject"[\s\S]*?<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!m) continue;
    const dateM = block.match(/<td class="td_datetime[^"]*">([\s\S]*?)<\/td>/);
    out.push({
      title: stripTagsNorm(m[2]),
      url: absoluteUrl('https://ilovenambu.or.kr/bbs/board.php', m[1]),
      postedDate: dateM ? normText(dateM[1]) : null,
      hasAttachment: /alt=["']첨부파일["']/.test(block),
      listMeta: {},
    });
  }
  return out;
}

// 2) 흑석종합사회복지관 — blog_basic 표 (고정글 1건 '현장실습 공고'가 항상 최상단)
export function parseHeukseok(html) {
  const out = [];
  for (const block of rows(html)) {
    const m = block.match(/<div class='title'><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/div>/);
    if (!m) continue;
    const dateM = block.match(/<td class="t">\s*(\d{4}\.\d{2}\.\d{2})\s*<\/td>/);
    out.push({
      title: stripTagsNorm(m[2]),
      url: absoluteUrl('https://hswelfare.kr/p/recruitment', m[1]),
      postedDate: dateM ? dateM[1].replace(/\./g, '-') : null,
      hasAttachment: /<div class='file'>/.test(block),
      listMeta: {},
    });
  }
  return out;
}

// 3) 서울YWCA봉천종합사회복지관 — volun-list (목록에 작성일 없음, 상태·교육대상·기간 메타 있음)
export function parseBongchun(html) {
  const out = [];
  const re = /<p class="title"><a href="([^"]+)">([\s\S]*?)<\/a><\/p>([\s\S]*?)<\/li>/g;
  for (const m of String(html).matchAll(re)) {
    const metaRaw = m[3];
    const meta = {};
    for (const mm of metaRaw.matchAll(/<span>([^<:]+?)\s*:\s*([^<]*)<\/span>/g)) {
      meta[mm[1].trim()] = normText(mm[2]);
    }
    const st = metaRaw.match(/class=['"]status[^'"]*['"]>([\s\S]*?)<\/p>/);
    out.push({
      title: stripTagsNorm(m[2]),
      url: absoluteUrl('http://www.bongchuny.or.kr/archive/3040/', m[1]),
      postedDate: null,
      hasAttachment: false,
      listMeta: {
        target: meta['교육대상'] ?? null,
        period: meta['교육기간'] ?? null,
        time: meta['교육시간'] ?? null,
        cost: meta['교육비'] ?? null,
        status: st ? stripTagsNorm(st[1]) : null,
      },
    });
  }
  return out;
}

// 4) 신림종합사회복지관 — /participate/program 표(td.info) (2일차부터 교체한 URL)
export function parseSillym(html) {
  const out = [];
  const start = String(html).search(/<table[^>]*class="program"/);
  if (start < 0) return out;
  const section = String(html).slice(start);
  for (const block of rows(section)) {
    if (!block.includes('class="info"')) continue;
    const t = block.match(/<strong>[\s\S]*?<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/strong>/);
    if (!t) continue;
    const meta = {};
    for (const p of block.matchAll(/<p>\s*<span>([^<]+)<\/span>([\s\S]*?)<\/p>/g)) {
      meta[p[1].trim()] = normText(p[2]);
    }
    const st = block.match(/<(?:p|b) class="progress[^"]*">([\s\S]*?)<\/(?:p|b)>/);
    out.push({
      title: stripTagsNorm(t[2]),
      url: absoluteUrl('https://sillym.or.kr', t[1]),
      postedDate: null,
      hasAttachment: /<img\s/i.test(block),
      listMeta: {
        status: st ? stripTagsNorm(st[1]) : null,
        일시: meta['일시'] ?? null,
        period: meta['접수기간'] ?? null,
        location: meta['장소'] ?? null,
        capacity: meta['인원'] ?? null,
      },
    });
  }
  return out;
}

// 5) 실로암시각장애인복지관 — listTypeA / 공지는 번호 자리에 '공지'
export function parseSilwel(html) {
  const out = [];
  for (const block of rows(html)) {
    if (!/class=['"]subject['"]/.test(block)) continue;
    const m = block.match(/<td class=['"]subject['"]>\s*<a href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/);
    if (!m) continue;
    const dm = block.match(/(\d{4}-\d{2}-\d{2})/);
    out.push({
      title: stripTagsNorm(m[2]),
      url: absoluteUrl('https://www.silwel.or.kr/v2/modules/board/board.php', m[1].replace(/^\.\//, '')),
      postedDate: dm ? dm[1] : null,
      hasAttachment: false,
      listMeta: { notice: /noTxt['"]?>공지/.test(block) },
    });
  }
  return out;
}

// 6) 관악구장애인가족지원센터 — imweb li_board (고정글·행정 비중 높음)
export function parseGwanakfam(html) {
  const out = [];
  const re = /<ul class="li_body([^"]*)">([\s\S]*?)<\/ul>/g;
  for (const m of String(html).matchAll(re)) {
    const block = m[2];
    const t = block.match(/<a class="list_text_title[^"]*"\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!t) continue;
    const tm = block.match(/<li class="time"[^>]*title="([^"]+)"/);
    out.push({
      title: stripTagsNorm(t[2]),
      url: absoluteUrl('http://xn--o39azsekj09drtexe16hmubsl71ekzf4w4a.kr/16/', t[1]),
      postedDate: tm ? tm[1].slice(0, 10) : null,
      hasAttachment: false,
      listMeta: { notice: m[1].includes('notice_body') },
    });
  }
  return out;
}

// 7) 관악구육아종합지원센터 — 관악구 e-education (JS doBbsFView → GET View.do로 변환)
export function parseEducare(html) {
  const out = [];
  for (const block of rows(html)) {
    if (!block.includes('<td class="title">')) continue;
    const m = block.match(
      /<td class="title">[\s\S]*?<a href="#view" onclick="doBbsFView\('(\d+)','(\d+)','([^']*)','(\d+)'\)[^"]*"[^>]*>([\s\S]*?)<\/a>/,
    );
    if (!m) continue;
    const dm = block.match(/<td class="wdate">\s*([\d.\-]+)/);
    const cm = block.match(/<td class="cate">\s*([^<]*)</);
    out.push({
      title: stripTagsNorm(m[5]),
      url: `https://www.gwanak.go.kr/site/educare/ex/bbs/View.do?cbIdx=${m[1]}&bcIdx=${m[2]}&parentSeq=${m[4]}`,
      postedDate: dm ? dm[1].replace(/\./g, '-') : null,
      hasAttachment: /첨부파일|icon_file/i.test(block),
      listMeta: { category: cm ? normText(cm[1]) : null },
    });
  }
  return out;
}

const PARSERS = {
  nambu: parseNambu,
  heukseok: parseHeukseok,
  bongchun: parseBongchun,
  sillym: parseSillym,
  silwel: parseSilwel,
  gwanakfam: parseGwanakfam,
  educare: parseEducare,
};

export function parseWelfareList(key, html) {
  const fn = PARSERS[key];
  if (!fn) throw new Error(`unknown welfare site: ${key}`);
  return fn(html);
}

/** PoC ident_of()와 동일한 게시물 식별자 추출 (로그·디버깅용) */
export function identOf(key, url) {
  if (!url) return null;
  const pick = (mark, end = '&') => {
    const i = url.indexOf(mark);
    if (i < 0) return null;
    return url.slice(i + mark.length).split(end)[0];
  };
  switch (key) {
    case 'nambu':
      return pick('wr_id=');
    case 'heukseok':
      return pick('no=');
    case 'bongchun':
      return url.split('/3040/').pop().split('?')[0];
    case 'sillym':
      return pick('wm_id=');
    case 'causwc':
      return pick('sid=');
    case 'silwel':
      return pick('id=');
    case 'gwanakfam':
      return pick('idx=');
    case 'educare':
      return pick('bcIdx=');
    default:
      return url;
  }
}
