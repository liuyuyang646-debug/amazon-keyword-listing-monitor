import { access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const cdpUrl = 'http://127.0.0.1:9222';
const toolRoot = process.env.SELLERSPRITE_MCP_ROOT || 'D:\\Codex\\SellerSprite-MCP';
const profilePath = process.env.SELLERSPRITE_BROWSER_PROFILE || path.join(toolRoot, 'browser-profile');

async function loadToolModule(name) {
  const file = path.join(toolRoot, 'src', name);
  await access(file);
  return import(pathToFileURL(file).href);
}

function browserCandidates() {
  return [
    process.env.SELLERSPRITE_BROWSER_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
}

async function findBrowser() {
  for (const candidate of browserCandidates()) {
    try { await access(candidate); return candidate; } catch {}
  }
  throw new Error('未找到 Chrome 或 Edge 浏览器');
}

export async function openSellerSpriteWebLogin() {
  const { openSellerSpriteLogin } = await loadToolModule('browser-login.mjs');
  return openSellerSpriteLogin({ cdpUrl, browserPath: await findBrowser(), profilePath });
}

export async function getSellerSpriteWebSession() {
  const { isCdpAvailable, readCdpWebSession } = await loadToolModule('cdp-auth.mjs');
  if (!await isCdpAvailable(cdpUrl)) return null;
  try { return await readCdpWebSession(cdpUrl); }
  catch { return null; }
}

export async function getSellerSpriteWebStatus() {
  try {
    const session = await getSellerSpriteWebSession();
    return { installed: true, browserOpen: Boolean(session), ready: Boolean(session) };
  } catch (error) {
    return { installed: false, browserOpen: false, ready: false, error: error.message };
  }
}

async function evaluateCdpTarget(webSocketUrl, expression, timeoutMs = 30000) {
  const socket = new WebSocket(webSocketUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('浏览器连接超时')), timeoutMs);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once:true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('浏览器连接失败')); }, { once:true });
  });
  try {
    return await new Promise((resolve, reject) => {
      const id = 1;
      const timer = setTimeout(() => reject(new Error('浏览器读取商品页超时')), timeoutMs);
      socket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data));
        if (message.id !== id) return;
        clearTimeout(timer);
        if (message.error || message.result?.exceptionDetails) reject(new Error(message.error?.message || message.result?.exceptionDetails?.text || '浏览器页面读取失败'));
        else resolve(message.result?.result?.value || null);
      });
      socket.send(JSON.stringify({ id, method:'Runtime.evaluate', params:{ expression, awaitPromise:true, returnByValue:true } }));
    });
  } finally { socket.close(); }
}

async function closeCdpTarget(targetId) {
  try { await fetch(`${cdpUrl}/json/close/${encodeURIComponent(targetId)}`, { signal:AbortSignal.timeout(5000) }); } catch {}
}

export async function checkAmazonProductViaBrowser(asin, marketplace = 'US') {
  const { isCdpAvailable, listCdpTargets, openCdpTarget } = await loadToolModule('cdp-auth.mjs');
  if (!await isCdpAvailable(cdpUrl)) throw new Error('专用浏览器未开启');
  const domains = { US:'www.amazon.com', CA:'www.amazon.ca', UK:'www.amazon.co.uk', DE:'www.amazon.de', FR:'www.amazon.fr', IT:'www.amazon.it', ES:'www.amazon.es', JP:'www.amazon.co.jp' };
  const domain = domains[marketplace] || domains.US;
  const targetId = await openCdpTarget(cdpUrl, `https://${domain}/dp/${encodeURIComponent(asin)}?language=en_US&currency=USD`);
  try {
    let target;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      target = (await listCdpTargets(cdpUrl)).find(item => item.id === targetId && item.webSocketDebuggerUrl);
      if (target) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (!target?.webSocketDebuggerUrl) throw new Error('没有找到商品页标签');
    const expression = `(async () => {
      const deadline = Date.now() + 16000;
      while (Date.now() < deadline && document.readyState !== 'complete') await new Promise(r => setTimeout(r, 250));
      const text = document.body?.innerText || '';
      const dog = /sorry[!,]?\\s*we couldn[’']t find that page|dogs of amazon|looking for something/i.test(text);
      const blocked = /enter the characters you see below|not a robot|automated access/i.test(text);
      const title = (document.querySelector('#productTitle')?.textContent || '').trim();
      return { dog, blocked, title, url:location.href };
    })()`;
    const result = await evaluateCdpTarget(target.webSocketDebuggerUrl, expression, 20000);
    if (result?.dog) return { asin, page_status:'dog', availability:'页面不存在' };
    if (result?.blocked) return { asin, page_status:'blocked', availability:'验证码/访问受限' };
    if (result?.title) return { asin, page_status:'active', availability:'页面在线', title:result.title };
    return { asin, page_status:'unknown', availability:'未识别页面' };
  } finally { await closeCdpTarget(targetId); }
}

export async function resolveAmazonSellerViaBrowser(asin, marketplace = 'US', expectedSeller = '') {
  const { isCdpAvailable, listCdpTargets, openCdpTarget } = await loadToolModule('cdp-auth.mjs');
  if (!await isCdpAvailable(cdpUrl)) throw new Error('请先点击“打开卖家精灵登录”，保持专用浏览器开启');
  const domains = { US:'www.amazon.com', CA:'www.amazon.ca', UK:'www.amazon.co.uk', DE:'www.amazon.de', FR:'www.amazon.fr', IT:'www.amazon.it', ES:'www.amazon.es', JP:'www.amazon.co.jp' };
  const domain = domains[marketplace] || domains.US;
  const productUrl = `https://${domain}/dp/${encodeURIComponent(asin)}?language=en_US&currency=USD`;
  const targetId = await openCdpTarget(cdpUrl, productUrl);
  try {
    let target;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      target = (await listCdpTargets(cdpUrl)).find(item => item.id === targetId && item.webSocketDebuggerUrl);
      if (target) break;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (!target?.webSocketDebuggerUrl) throw new Error('没有找到商品页浏览器标签');
    const expected = JSON.stringify(String(expectedSeller || '').trim().toLowerCase());
    const expression = `(async () => {
      const waitUntil = Date.now() + 25000;
      while (Date.now() < waitUntil) {
        const correctPage = location.href.toUpperCase().includes('${String(asin).replace(/[^A-Z0-9]/gi, '')}');
        const loaded = document.readyState === 'complete' && (document.body?.innerText || '').length > 300;
        if (correctPage && loaded) break;
        await new Promise(r => setTimeout(r, 300));
      }
      const blocked = /enter the characters you see below|not a robot|automated access/i.test(document.body?.innerText || '');
      if (blocked) return { error:'亚马逊在专用浏览器中显示验证码' };
      const idFromUrl = value => { try { const u = new URL(value, location.origin); return (u.searchParams.get('seller') || u.searchParams.get('me') || '').toUpperCase(); } catch { return ''; } };
      const usable = (id, name) => /^[A-Z0-9]{8,24}$/.test(id || '') && (id !== 'ATVPDKIKX0DER' || /^amazon(?:\\.com)?$/i.test((name || '').trim()));
      const link = document.querySelector('#sellerProfileTriggerId, #merchant-info a[href*="seller="], #merchantInfoFeature_feature_div a[href*="seller="], #tabular-buybox a[href*="seller="], a[href*="/sp?seller="]');
      const seller = (link?.textContent || '').trim();
      let sellerId = idFromUrl(link?.href || '');
      let source = sellerId ? 'browser_sold_by' : '';
      if (!usable(sellerId, seller || ${expected})) {
        const rawHtml = document.documentElement?.innerHTML || '';
        const merchant = (document.querySelector('input[name="merchantID"], input[name="merchantId"]')?.value || rawHtml.match(/name=["']merchantID["'][^>]*value=["']([A-Z0-9]{8,24})/i)?.[1] || rawHtml.match(/value=["']([A-Z0-9]{8,24})["'][^>]*name=["']merchantID["']/i)?.[1] || rawHtml.match(/["']merchantI[Dd]["']\\s*:\\s*["']([A-Z0-9]{8,24})/i)?.[1] || rawHtml.match(/data-merchant-id=["']([A-Z0-9]{8,24})/i)?.[1] || '').toUpperCase();
        sellerId = usable(merchant, seller || ${expected}) ? merchant : '';
        source = sellerId ? 'browser_merchant_id' : '';
      }
      if (!sellerId) {
        try {
          const html = await fetch('/gp/product/ajax/aodAjaxMain/?asin=${String(asin).replace(/[^A-Z0-9]/gi, '')}', { credentials:'include' }).then(r => r.text());
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const candidates = [...doc.querySelectorAll('a[href*="seller="], a[href*="?me="], a[href*="&me="]')].map(a => ({ seller:(a.textContent || '').trim(), sellerId:idFromUrl(a.href) })).filter(x => usable(x.sellerId, x.seller));
          const match = candidates.find(x => ${expected} && x.seller.toLowerCase() === ${expected}) || (candidates.length === 1 ? candidates[0] : null);
          if (match) { sellerId = match.sellerId; source = 'browser_offers'; }
        } catch {}
      }
      return { seller:seller || ${JSON.stringify(String(expectedSeller || '').trim())}, seller_id:sellerId, seller_url:sellerId ? location.origin + '/sp?seller=' + sellerId : '', seller_source:source };
    })()`;
    let result;
    let lastError;
    const evaluateDeadline = Date.now() + 35000;
    while (Date.now() < evaluateDeadline) {
      try { result = await evaluateCdpTarget(target.webSocketDebuggerUrl, expression, 30000); break; }
      catch (error) {
        lastError = error;
        if (!/execution context was destroyed|cannot find context|navigation|navigated or closed/i.test(error.message)) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    if (!result) throw lastError || new Error('浏览器商品页读取失败');
    if (result?.error) throw new Error(result.error);
    if (!result?.seller_id) throw new Error('浏览器商品页中也没有公开准确 Seller ID');
    return result;
  } finally { await closeCdpTarget(targetId); }
}

function normalizeDate(value) {
  if (value == null || value === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  const numeric = Number(value);
  const milliseconds = Number.isFinite(numeric) && numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  const date = Number.isFinite(numeric) ? new Date(milliseconds) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function findAvailableDate(value, depth = 0) {
  if (depth > 8 || value == null) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findAvailableDate(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  for (const key of ['availableDate', 'available_date', 'dateFirstAvailable']) {
    if (key in value) {
      const date = normalizeDate(value[key]);
      if (date) return date;
    }
  }
  for (const child of Object.values(value)) {
    const found = findAvailableDate(child, depth + 1);
    if (found) return found;
  }
  return null;
}

async function fetchWebDate(session, marketplace, asin, timeoutMs = 20000) {
  const endpoint = new URL('https://www.sellersprite.com/v3/api/asin');
  endpoint.searchParams.set('station', marketplace);
  endpoint.searchParams.set('asin', asin);
  const response = await fetch(endpoint, {
    headers: { Cookie: session.cookie, 'User-Agent': session.userAgent, Accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`卖家精灵网页返回 ${response.status}`);
  let body;
  try { body = JSON.parse(text); }
  catch { throw new Error('卖家精灵网页返回格式异常'); }
  if (body.code && body.code !== 'OK' && body.code !== 0 && body.code !== '0') {
    throw new Error(body.message || `卖家精灵返回：${body.code}`);
  }
  return findAvailableDate(body);
}

export async function enrichSellerSpriteWebDates(rows, marketplace, concurrency = 3) {
  const session = await getSellerSpriteWebSession();
  if (!session) return { rows, ready: false, checked: 0, updated: 0 };
  const output = rows.map(row => ({ ...row }));
  const indexes = output.map((row, index) => row.date_first_available ? -1 : index).filter(index => index >= 0);
  let next = 0;
  let checked = 0;
  let updated = 0;
  const worker = async () => {
    while (next < indexes.length) {
      const index = indexes[next++];
      checked += 1;
      try {
        const date = await fetchWebDate(session, marketplace, output[index].asin);
        if (date) {
          output[index].date_first_available = date;
          output[index].date_source = 'sellersprite_web';
          updated += 1;
        }
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, indexes.length || 1) }, worker));
  return { rows: output, ready: true, checked, updated };
}

export const _test = { normalizeDate, findAvailableDate };
