function normalizeDate(value) {
  if (value == null || value === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  const numeric = Number(value);
  const date = Number.isFinite(numeric) ? new Date(numeric) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

async function fetchAsinDate(marketplace, asin, secretKey, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://api.sellersprite.com/v1/asin/${encodeURIComponent(marketplace)}/${encodeURIComponent(asin)}`, {
      headers: { 'secret-key': secretKey, accept: 'application/json' },
      signal: controller.signal
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`卖家精灵接口返回 ${response.status}`);
    let body;
    try { body = JSON.parse(text); }
    catch { throw new Error('卖家精灵接口返回格式异常'); }
    if (body.code && body.code !== 'OK') throw new Error(body.message || `卖家精灵接口错误：${body.code}`);
    return normalizeDate(body.data?.availableDate ?? body.availableDate);
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichSellerSpriteDates(rows, marketplace, secretKey, concurrency = 4) {
  const web = await enrichSellerSpriteWebDates(rows, marketplace, Math.min(concurrency, 3));
  if (!secretKey) return web.rows;
  const output = web.rows.map(row => ({ ...row }));
  const indexes = output.map((row, index) => row.date_first_available ? -1 : index).filter(index => index >= 0);
  let next = 0;
  const worker = async () => {
    while (next < indexes.length) {
      const index = indexes[next++];
      try {
        const date = await fetchAsinDate(marketplace, output[index].asin, secretKey);
        if (date) {
          output[index].date_first_available = date;
          output[index].date_source = 'sellersprite';
        }
      } catch { /* A missing date must not fail the whole keyword scan. */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, indexes.length || 1) }, worker));
  return output;
}

export const _test = { normalizeDate };
import { enrichSellerSpriteWebDates } from './sellersprite-web.mjs';

