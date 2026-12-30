// 읽기 전용 HTTP 헬퍼 (순차 호출·타임아웃·오류 기록). 로그인/폼 제출/차단 우회 없음.
export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function httpRequest(url, { method = 'GET', headers = {}, body = null, timeoutMs = 25000 } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method,
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', ...headers },
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      headers: res.headers,
      buffer,
      bytes: buffer.length,
      elapsedMs: Date.now() - started,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      headers: null,
      buffer: Buffer.alloc(0),
      bytes: 0,
      elapsedMs: Date.now() - started,
      error: String(err?.message || err),
    };
  }
}

export function decodeBody(buffer, encoding = 'utf-8') {
  try {
    return new TextDecoder(encoding, { fatal: false }).decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

/** Set-Cookie 여러 개(특히 JSESSIONID)를 합쳐 Cookie 헤더용 문자열 생성 */
export function cookieHeaderFrom(resHeaders) {
  if (!resHeaders) return '';
  let list = [];
  if (typeof resHeaders.getSetCookie === 'function') list = resHeaders.getSetCookie();
  if (!list.length && typeof resHeaders.get === 'function') {
    const raw = resHeaders.get('set-cookie');
    if (raw) list = [raw];
  }
  return list.map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ');
}
