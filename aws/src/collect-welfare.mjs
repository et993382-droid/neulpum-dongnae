// 늘품동네 — 동작·관악 복지관 게시판 수집 Lambda (활성 7곳 읽기 전용)
// 스케줄: 매일 09:30 KST (cron(0 30 * * ? *) UTC 00:30). template.yaml 참고.
// 원칙: 게시판 목록 1회 GET/사이트, 사이트 간 1.5초 간격, contentHash로 중복 skip, 키워드로 행정·비게시 글 제외.
//       중앙사회복지관(causwc)은 정적 신청서 폼이라 일일 수집 제외(static_source_skipped) → 정적 안내 카드로만 노출.
//       흑석(hswelfare.kr)은 6~7일차 해외 IP 403 확인 → 서울 리전(ap-northeast-2) 배포 후 재검증 로그를 남긴다.
import { classifyPost, contentHash, epochSec, kstParts, sleep } from './lib/common.mjs';
import { decodeBody, httpRequest } from './lib/http.mjs';
import { WELFARE_SITES, identOf, parseWelfareList } from './lib/welfare-sites.mjs';
import { chunk, toAv } from './lib/ddb.mjs';

const TABLE = () => process.env.TABLE_NAME || 'neulpum-dongnae';
const DELAY_MS = Number(process.env.COLLECT_DELAY_MS ?? 1500);
export const SEEN_TTL_DAYS = 400;

/**
 * 목록 파싱 결과 → 신규 항목 레코드 (순수 함수, 테스트 대상).
 * 이미 본 해시(seenHashes)는 건너뛴다.
 */
export function processSitePosts({ site, posts, seenHashes, collectedAt, ttl }) {
  const stats = { observed: posts.length, valid: 0, admin: 0, other: 0, newTotal: 0, newValid: 0, newAdmin: 0, newOther: 0 };
  const records = [];
  const newItems = [];
  const nowTtl = ttl ?? epochSec() + SEEN_TTL_DAYS * 86400;
  for (const post of posts) {
    const cls = classifyPost(post.title);
    if (cls.cls === 'valid') stats.valid += 1;
    else if (cls.cls === 'admin') stats.admin += 1;
    else stats.other += 1;

    const hash = contentHash(post.title, post.url);
    if (seenHashes.has(hash)) continue;
    seenHashes.add(hash); // 같은 실행 안에서 중복 게시물이 두 번 잡혀도 한 번만 기록
    stats.newTotal += 1;
    if (cls.cls === 'valid') stats.newValid += 1;
    else if (cls.cls === 'admin') stats.newAdmin += 1;
    else stats.newOther += 1;

    const meta = post.listMeta || {};
    records.push({
      PK: 'WELFARE',
      SK: `HASH#${hash}`,
      type: 'welfare-seen',
      siteKey: site.key,
      centerName: site.centerName,
      district: site.district,
      ident: identOf(site.key, post.url),
      title: post.title,
      url: post.url,
      postedDate: post.postedDate,
      contentHash: hash,
      cls: cls.cls,
      category: cls.category,
      excludeReason: cls.excludeReason,
      collectedAt,
      ttl: nowTtl,
    });
    if (cls.cls !== 'valid') continue;

    const applyPeriod = meta.period ?? meta.접수기간 ?? null;
    const item = {
      PK: 'WELFARE',
      SK: `ITEM#${hash}`,
      type: 'welfare-item',
      itemId: hash,
      siteKey: site.key,
      district: site.district,
      centerName: site.centerName,
      title: post.title,
      category: cls.category,
      target: meta.target ?? null,
      applyPeriod,
      cost: meta.cost ?? null,
      location: meta.location ?? meta.장소 ?? null,
      applyMethod: null,
      sourceUrl: post.url,
      postedDate: post.postedDate,
      contentHash: hash,
      listStatus: meta.status ?? null,
      hasImageOrPdf: null,
      detailChecked: false,
      collectedAt,
      ttl: nowTtl,
    };
    records.push(item);
    newItems.push(item);
  }
  return { stats, records, newItems };
}

/** 흑석(해외 IP 403) 재검증 로그 문구 */
export function heukseokRecheckEntry({ httpCode, status, at }) {
  if (status === 'ok') {
    return { key: 'heukseok', at, httpCode, recheck: 'ok', message: '흑석 hswelfare.kr 정상 수집(200) — 서울 리전 국내 IP에서 복구 확인' };
  }
  return {
    key: 'heukseok',
    at,
    httpCode: httpCode ?? null,
    recheck: 'pending_after_seoul_deploy',
    message: `흑석 hswelfare.kr HTTP ${httpCode ?? 'error'} — 해외 IP 지오블록(SecurityError)로 추정. ap-northeast-2 서울 리전 배포 후 재검증 필요`,
  };
}

export async function collectWelfare({ now = new Date(), dryRun = false, fetcher = httpRequest, delayMs = DELAY_MS, onlyKeys = null } = {}) {
  const startedAt = kstParts(now);
  const collectedAt = startedAt.iso;
  const ttl = epochSec(now) + SEEN_TTL_DAYS * 86400;
  const stats = {
    startedAt: collectedAt,
    requests: 0,
    errors: [],
    sitesAttempted: 0,
    sitesOk: 0,
    sitesFailed: [],
    sitesSkipped: [],
    observed: 0,
    newTotal: 0,
    newValid: 0,
    newAdmin: 0,
    newOther: 0,
    newItems: [],
  };

  const seenHashes = await loadSeenHashes(dryRun);
  const sites = onlyKeys && onlyKeys.length ? WELFARE_SITES.filter((s) => onlyKeys.includes(s.key)) : WELFARE_SITES;
  const records = [];
  const sourceRecords = [];
  let first = true;

  for (const site of sites) {
    if (!site.active) {
      stats.sitesSkipped.push({ key: site.key, centerName: site.centerName, reason: site.skipReason });
      sourceRecords.push({
        PK: 'SYSTEM',
        SK: `SOURCE#${site.key}`,
        type: 'welfare-source',
        key: site.key,
        centerName: site.centerName,
        district: site.district,
        url: site.url,
        status: site.skipReason,
        note: site.skipNote,
        checkedAt: collectedAt,
        httpCode: null,
      });
      continue;
    }
    if (!first && delayMs > 0) await sleep(delayMs); // 사이트 간 1.5초 간격
    first = false;
    stats.sitesAttempted += 1;
    stats.requests += 1;
    const res = await fetcher(site.url, { headers: { Accept: 'text/html,application/xhtml+xml' } });
    const httpCode = res.status;
    let status = 'ok';
    let bodySnippet = null;
    let note = null;

    if (httpCode !== 200) {
      status = httpCode === 403 ? 'http_403_geo_blocked' : 'http_error';
      bodySnippet = decodeBody(res.buffer, site.encoding).slice(0, 120);
      note = httpCode === 403 ? 'Access from outside Korea is restricted (해외 IP 차단)' : res.error || `HTTP ${httpCode ?? 'error'}`;
      stats.sitesFailed.push({ key: site.key, centerName: site.centerName, httpCode, error: note });
      stats.errors.push({ step: 'fetch', key: site.key, status: httpCode, error: res.error });
    }

    let siteStats = { observed: 0, valid: 0, admin: 0, other: 0, newTotal: 0, newValid: 0, newAdmin: 0, newOther: 0 };
    if (httpCode === 200) {
      stats.sitesOk += 1;
      const html = decodeBody(res.buffer, site.encoding);
      let posts = [];
      try {
        posts = parseWelfareList(site.key, html);
        if (posts.length === 0) {
          status = 'parse_empty';
          note = '파싱 0건 — 게시판 구조 변경 가능성(모니터링 필요)';
          stats.errors.push({ step: 'parse', key: site.key, error: note });
        }
      } catch (e) {
        status = 'parse_error';
        note = String(e);
        stats.errors.push({ step: 'parse', key: site.key, error: note });
      }
      const r = processSitePosts({ site, posts, seenHashes, collectedAt, ttl });
      siteStats = r.stats;
      records.push(...r.records);
      stats.observed += siteStats.observed;
      stats.newTotal += siteStats.newTotal;
      stats.newValid += siteStats.newValid;
      stats.newAdmin += siteStats.newAdmin;
      stats.newOther += siteStats.newOther;
      stats.newItems.push(...r.newItems.map((x) => ({ title: x.title, url: x.sourceUrl, centerName: x.centerName, contentHash: x.contentHash, category: x.category })));
    }

    const sourceRecord = {
      PK: 'SYSTEM',
      SK: `SOURCE#${site.key}`,
      type: 'welfare-source',
      key: site.key,
      centerName: site.centerName,
      district: site.district,
      url: site.url,
      status,
      httpCode,
      bytes: res.bytes,
      elapsedMs: res.elapsedMs,
      observed: siteStats.observed,
      valid: siteStats.valid,
      admin: siteStats.admin,
      other: siteStats.other,
      newTotal: siteStats.newTotal,
      newValid: siteStats.newValid,
      note: note || bodySnippet || null,
      checkedAt: collectedAt,
    };
    if (site.key === 'heukseok') {
      const entry = heukseokRecheckEntry({ httpCode, status, at: collectedAt });
      sourceRecord.recheck = entry.recheck;
      sourceRecord.recheckMessage = entry.message;
      console.log(JSON.stringify({ recheck: entry }));
    }
    sourceRecords.push(sourceRecord);
  }

  const runItem = {
    PK: 'SYSTEM',
    SK: 'RUN#welfare',
    type: 'run',
    job: 'welfare',
    ranAt: collectedAt,
    requests: stats.requests,
    sitesAttempted: stats.sitesAttempted,
    sitesOk: stats.sitesOk,
    sitesFailed: stats.sitesFailed,
    sitesSkipped: stats.sitesSkipped,
    observed: stats.observed,
    newTotal: stats.newTotal,
    newValid: stats.newValid,
    newAdmin: stats.newAdmin,
    newOther: stats.newOther,
    errorCount: stats.errors.length,
  };

  let wrote = 0;
  if (!dryRun) {
    wrote = await writeItems([...records, ...sourceRecords, runItem]);
  }
  delete stats.newItems;
  return { ok: stats.errors.length === 0 || stats.sitesFailed.every((f) => f.key === 'heukseok'), dryRun, wrote, ...stats };
}

async function loadSeenHashes(dryRun) {
  const seen = new Set();
  if (dryRun) return seen;
  try {
    const { DynamoDBClient, QueryCommand } = await import('@aws-sdk/client-dynamodb');
    const ddb = new DynamoDBClient({});
    let ExclusiveStartKey;
    do {
      const res = await ddb.send(
        new QueryCommand({
          TableName: TABLE(),
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': { S: 'WELFARE' }, ':prefix': { S: 'HASH#' } },
          ProjectionExpression: 'contentHash',
          ExclusiveStartKey,
        }),
      );
      for (const it of res.Items || []) if (it.contentHash?.S) seen.add(it.contentHash.S);
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
  } catch (e) {
    console.error('loadSeenHashes failed (continue with empty set):', e);
  }
  return seen;
}

async function writeItems(items) {
  const { DynamoDBClient, BatchWriteItemCommand } = await import('@aws-sdk/client-dynamodb');
  const ddb = new DynamoDBClient({});
  let wrote = 0;
  for (const group of chunk(items, 25)) {
    let pending = group.map((it) => ({
      PutRequest: {
        Item: Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toAv(v)])),
      },
    }));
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
  const onlyKeys = event?.recheck ? [event.recheck] : null;
  const result = await collectWelfare({ dryRun, onlyKeys });
  console.log(JSON.stringify({ job: 'collect-welfare', ...result }).slice(0, 4000));
  return result;
}

// 로컬 실행:
//   node src/collect-welfare.mjs --dry-run
//   node src/collect-welfare.mjs --dry-run --recheck=heukseok   (서울 리전 배포 후 흑석만 1회 재검증)
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dryRun = process.argv.includes('--dry-run') || !process.env.TABLE_NAME;
  const recheckArg = process.argv.find((a) => a.startsWith('--recheck='));
  const onlyKeys = recheckArg ? [recheckArg.split('=')[1]] : null;
  collectWelfare({ dryRun, onlyKeys }).then((r) => {
    console.log(JSON.stringify(r, null, 1));
    process.exit(r.ok ? 0 : 1);
  });
}
