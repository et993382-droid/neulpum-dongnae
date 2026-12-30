// 최소 DynamoDB AttributeValue 변환기 (util-dynamodb 의존 없이 nodejs20.x 기본 SDK만 사용)

export function toAv(v) {
  if (v === null || v === undefined) return { NULL: true };
  if (typeof v === 'string') return { S: v };
  if (typeof v === 'number') return Number.isFinite(v) ? { N: String(v) } : { NULL: true };
  if (typeof v === 'boolean') return { BOOL: v };
  if (Array.isArray(v)) return { L: v.map(toAv) };
  if (typeof v === 'object') {
    const M = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) M[k] = toAv(val);
    }
    return { M };
  }
  return { NULL: true };
}

export function fromAv(av) {
  if (!av || typeof av !== 'object') return null;
  if ('S' in av) return av.S;
  if ('N' in av) return Number(av.N);
  if ('BOOL' in av) return av.BOOL;
  if ('NULL' in av) return null;
  if ('L' in av) return av.L.map(fromAv);
  if ('M' in av) {
    const out = {};
    for (const [k, v] of Object.entries(av.M)) out[k] = fromAv(v);
    return out;
  }
  return null;
}

export function itemToObj(item) {
  const out = {};
  for (const [k, v] of Object.entries(item || {})) out[k] = fromAv(v);
  return out;
}

/** BatchWriteItem 25개 단위 청크 */
export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
