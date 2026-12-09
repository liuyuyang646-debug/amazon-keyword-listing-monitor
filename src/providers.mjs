const DOMAINS = { US: 'www.amazon.com', CA: 'www.amazon.ca', UK: 'www.amazon.co.uk', DE: 'www.amazon.de', FR: 'www.amazon.fr', IT: 'www.amazon.it', ES: 'www.amazon.es', JP: 'www.amazon.co.jp' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeHtml(value = '') {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchText(url, timeoutMs = 30000, currency = '') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: 'follow', signal: controller.signal,
      headers: {
        'user-agent': UA,
        'accept-language': 'en-US,en;q=0.9',
        accept: 'text/html,application/xhtml+xml',
        ...(currency ? { cookie: `i18n-prefs=${currency}; lc-main=en_US` } : {})
      }
    });
    return { status: response.status, url: response.url, text: await response.text() };
  } finally { clearTimeout(timer); }
}

function blocked(html) {
  return /Enter the characters you see below|Sorry, we just need to make sure you're not a robot|To discuss automated access/i.test(html);
}

function unavailable(value) {
  return /currently unavailable|temporarily out of stock|currently not available|not available for purchase|暂时缺货|当前无货|不可售|无法购买/i.test(String(value || ''));
}

function formatCollectedPrice(value, currency = '') {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/[$€£¥]|\b(?:USD|CNY|CAD|GBP|EUR|JPY)\b/i.test(text)) return text;
  const code = String(currency || '').toUpperCase();
  if (code === 'USD') return `$${text}`;
  return code ? `${code} ${text}` : text;
}

function sellerIdFromUrl(value = '') {
  try {
    const url = new URL(decodeHtml(String(value)), 'https://www.amazon.com');
    const id = url.searchParams.get('seller') || url.searchParams.get('me') || '';
    return /^[A-Z0-9]{8,24}$/i.test(id) ? id.toUpperCase() : '';
  } catch { return ''; }
}

function isUsableSellerId(sellerId, sellerName = '') {
  if (!/^[A-Z0-9]{8,24}$/i.test(String(sellerId || ''))) return false;
  if (String(sellerId).toUpperCase() !== 'ATVPDKIKX0DER') return true;
  return /^amazon(?:\.com)?$/i.test(String(sellerName || '').trim());
}

function merchantIdFromHtml(html = '') {
  const patterns = [
    /\bname=["']merchantID["'][^>]*\bvalue=["']([A-Z0-9]{8,24})["']/i,
    /\bvalue=["']([A-Z0-9]{8,24})["'][^>]*\bname=["']merchantID["']/i,
    /["']merchantID["']\s*:\s*["']([A-Z0-9]{8,24})["']/i,
    /["']merchantId["']\s*:\s*["']([A-Z0-9]{8,24})["']/i
  ];
  for (const pattern of patterns) {
    const id = html.match(pattern)?.[1];
    if (id) return id.toUpperCase();
  }
  return '';
}

function extractSeller(html, domain) {
  const match = html.match(/(<a\b(?=[^>]*\bid=["']sellerProfileTriggerId["'])[^>]*>)([\s\S]*?)<\/a>/i);
  const seller = decodeHtml(match?.[2] || '');
  const href = decodeHtml(match?.[1].match(/\bhref=["']([^"']+)["']/i)?.[1] || '');
  let seller_id = sellerIdFromUrl(href);
  let seller_source = seller_id ? 'amazon_page' : '';
  if (!isUsableSellerId(seller_id, seller)) {
    const merchantId = merchantIdFromHtml(html);
    seller_id = isUsableSellerId(merchantId, seller) ? merchantId : '';
    seller_source = seller_id ? 'amazon_merchant_id' : '';
  }
  return { seller, seller_id, seller_url: seller_id ? `https://${domain}/sp?seller=${seller_id}` : '', seller_source };
}

function extractSellerFromOffers(html, domain, expectedSeller = '') {
  const anchors = [...String(html || '').matchAll(/<a\b([^>]*\bhref=["'][^"']*(?:seller=|[?&]me=)[^"']+["'][^>]*)>([\s\S]*?)<\/a>/gi)];
  const expected = String(expectedSeller || '').trim().toLowerCase();
  const candidates = anchors.map(match => {
    const href = decodeHtml(match[1].match(/\bhref=["']([^"']+)["']/i)?.[1] || '');
    const seller = decodeHtml(match[2]);
    const seller_id = sellerIdFromUrl(href);
    return { seller, seller_id };
  }).filter(row => isUsableSellerId(row.seller_id, row.seller));
  const match = candidates.find(row => expected && row.seller.toLowerCase() === expected) || (candidates.length === 1 ? candidates[0] : null);
  return match ? { ...match, seller_url:`https://${domain}/sp?seller=${match.seller_id}`, seller_source:'amazon_offers' } : null;
}

function collectedSeller(row, domain, fallback = {}) {
  const sourceUrl = row.seller_url || row.buybox_seller_url || row.seller_profile_url || fallback.seller_url || '';
  const seller_id = String(sellerIdFromUrl(sourceUrl) || row.seller_id || row.buybox_seller_id || fallback.seller_id || '').trim().toUpperCase();
  const seller = String(row.seller_name || row.buybox_seller || fallback.seller || '').trim();
  return { seller, seller_id, seller_url: seller_id ? `https://${domain}/sp?seller=${seller_id}` : sourceUrl, seller_source: seller_id ? 'provider' : '' };
}

function extractSearchCards(html, domain) {
  const marker = /<div\b[^>]*data-component-type=["']s-search-result["'][^>]*>/gi;
  const starts = [];
  for (const match of html.matchAll(marker)) starts.push({ index: match.index, tag: match[0] });
  const rows = [];
  for (let i = 0; i < starts.length; i++) {
    const block = html.slice(starts[i].index, starts[i + 1]?.index ?? html.length);
    const asin = (starts[i].tag.match(/data-asin=["']([A-Z0-9]{10})["']/i) || block.match(/data-asin=["']([A-Z0-9]{10})["']/i))?.[1];
    if (!asin || rows.some(r => r.asin === asin)) continue;
    const title = decodeHtml(block.match(/<h2\b[^>]*>[\s\S]*?<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1]
      || block.match(/<h2\b[^>]*aria-label=["']([^"']+)/i)?.[1] || '');
    const image_url = block.match(/<img\b[^>]*class=["'][^"']*s-image[^"']*["'][^>]*src=["']([^"']+)/i)?.[1]
      || block.match(/<img\b[^>]*src=["']([^"']+)["'][^>]*class=["'][^"']*s-image/i)?.[1] || '';
    const price = decodeHtml(block.match(/<span\b[^>]*class=["'][^"']*a-offscreen[^"']*["'][^>]*>([^<]+)/i)?.[1] || '');
    const rating = (block.match(/([0-9.,]+ out of 5 stars)/i)?.[1] || '').trim();
    const reviewText = decodeHtml(block.match(/<span\b[^>]*class=["'][^"']*s-underline-text[^"']*["'][^>]*>([^<]+)/i)?.[1] || '');
    const review_count = reviewText ? Number(reviewText.replace(/[^0-9]/g, '')) || null : null;
    rows.push({ asin, title, image_url, price, rating, review_count, url: `https://${domain}/dp/${asin}`, rank: rows.length + 1 });
  }
  return rows;
}

function extractFirstAvailable(html) {
  const patterns = [
    /<th\b[^>]*>\s*Date First Available\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i,
    /<span\b[^>]*>\s*Date First Available\s*<\/span>\s*<span\b[^>]*>([\s\S]*?)<\/span>/i,
    /["']dateFirstAvailable["']\s*:\s*["']([^"']+)["']/i,
    /["']date_first_available["']\s*:\s*["']([^"']+)["']/i
  ];
  for (const pattern of patterns) {
    const value = decodeHtml(html.match(pattern)?.[1] || '');
    if (value) return value;
  }
  return '';
}

function extractBulletPoints(html) {
  const section = html.match(/id=["']feature-bullets["'][^>]*>([\s\S]*?)(?:id=["']productDescription["']|<\/ul>\s*<\/div>)/i)?.[1] || '';
  if (!section) return [];
  const bullets = [];
  for (const match of section.matchAll(/<span\b[^>]*class=["'][^"']*a-list-item[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)) {
    const value = decodeHtml(match[1]);
    if (value && !bullets.includes(value)) bullets.push(value);
  }
  return bullets.slice(0, 10);
}

function extractBestSellerRank(html) {
  const plain = decodeHtml(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' '));
  const area = plain.match(/Best Sellers Rank[\s:：-]*([\s\S]{0,700})/i)?.[1] || '';
  const match = area.match(/#\s*([\d,]+)\s+in\s+([^#|;]{2,120})/i);
  if (!match) return { root_bs_rank:null, root_bs_category:'' };
  return {
    root_bs_rank: Number(match[1].replace(/,/g, '')) || null,
    root_bs_category: match[2].replace(/\s*\(.*$/, '').trim()
  };
}

export function parseProductPage(asin, html, statusCode, domain) {
  const url = `https://${domain}/dp/${asin}`;
  if (statusCode === 404 || /Sorry! We couldn't find that page|Looking for something\?|Dogs of Amazon/i.test(html)) {
    return { asin, url, page_status: 'dog', availability: '页面不存在' };
  }
  if (blocked(html)) return { asin, url, page_status: 'blocked', availability: '验证码/访问受限' };
  const title = decodeHtml(html.match(/id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
  if (!title) return { asin, url, page_status: 'unknown', availability: '未识别页面' };
  const sellerFields = extractSeller(html, domain);
  const brandText = decodeHtml(html.match(/id=["']bylineInfo["'][^>]*>([\s\S]*?)<\/a>/i)?.[1] || '');
  const brand = brandText.replace(/^(Brand:\s*|Visit the\s+|Store:)/i, '').replace(/\s+Store$/i, '').trim();
  const availabilityBlock = html.match(/id=["']availability["'][^>]*>([\s\S]{0,1200}?)(?:<\/div>|<script)/i)?.[1] || '';
  const availability = decodeHtml(availabilityBlock.match(/<span\b[^>]*>([\s\S]*?)<\/span>/i)?.[1] || availabilityBlock).replace(/\{[\s\S]*$/, '').trim();
  const bulletPoints = extractBulletPoints(html);
  const availableDate = extractFirstAvailable(html) || null;
  const bestSeller = extractBestSellerRank(html);
  return { asin, url, title, ...sellerFields, brand, ...bestSeller, page_status: unavailable(availability) ? 'unavailable' : 'active', availability: availability || '页面在线', date_first_available: availableDate, date_source: availableDate ? 'amazon' : null, bullet_points: bulletPoints.length ? JSON.stringify(bulletPoints) : null };
}

export class DirectAmazonProvider {
  constructor(settings) {
    this.settings = settings;
    this.name = '完全免费直抓';
    this.domain = DOMAINS[settings.marketplace] || DOMAINS.US;
    this.currency = settings.marketplace === 'US' ? 'USD' : '';
  }

  async search(keyword) {
    const all = [];
    for (let page = 1; page <= this.settings.max_pages && all.length < this.settings.max_products; page++) {
      const url = `https://${this.domain}/s?k=${encodeURIComponent(keyword)}&page=${page}${this.currency ? '&language=en_US&currency=USD' : ''}`;
      const response = await fetchText(url, 30000, this.currency);
      if (blocked(response.text)) throw new Error('亚马逊要求验证码，请稍后重试或切换免费接口');
      const rows = extractSearchCards(response.text, this.domain);
      for (const row of rows) if (!all.some(x => x.asin === row.asin)) all.push(row);
      if (!rows.length) break;
    }
    return all.slice(0, this.settings.max_products).map((r, i) => ({ ...r, rank: i + 1 }));
  }

  async searchSeller(sellerId) {
    const all = [];
    for (let page = 1; page <= this.settings.max_pages && all.length < this.settings.max_products; page++) {
      const url = `https://${this.domain}/s?me=${encodeURIComponent(sellerId)}&page=${page}${this.currency ? '&language=en_US&currency=USD' : ''}`;
      const response = await fetchText(url, 30000, this.currency);
      if (blocked(response.text)) throw new Error('亚马逊要求验证码，无法检查卖家店铺');
      const rows = extractSearchCards(response.text, this.domain);
      for (const row of rows) if (!all.some(item => item.asin === row.asin)) all.push(row);
      if (!rows.length) break;
    }
    return all.slice(0, this.settings.max_products).map((row, index) => ({ ...row, rank:index + 1 }));
  }

  async resolveSeller(asin, expectedSeller = '') {
    const productUrl = `https://${this.domain}/dp/${asin}${this.currency ? '?language=en_US&currency=USD' : ''}`;
    const response = await fetchText(productUrl, 30000, this.currency);
    if (blocked(response.text)) throw new Error('亚马逊要求验证码，暂时无法读取卖家信息');
    const product = parseProductPage(asin, response.text, response.status, this.domain);
    if (isUsableSellerId(product.seller_id, product.seller || expectedSeller)) return product;
    const offersUrl = `https://${this.domain}/gp/product/ajax/aodAjaxMain/?asin=${encodeURIComponent(asin)}${this.currency ? '&language=en_US&currency=USD' : ''}`;
    const offers = await fetchText(offersUrl, 30000, this.currency);
    if (!blocked(offers.text)) {
      const seller = extractSellerFromOffers(offers.text, this.domain, expectedSeller || product.seller);
      if (seller) return { asin, ...seller };
    }
    return { asin, seller:product.seller || expectedSeller, seller_id:'', seller_url:'', seller_source:'' };
  }

  async checkProducts(rows, concurrency = 3, onProgress = null) {
    const output = new Array(rows.length);
    let next = 0;
    const worker = async () => {
      while (next < rows.length) {
        const index = next++;
        const base = rows[index];
        try {
          const response = await fetchText(`https://${this.domain}/dp/${base.asin}${this.currency ? '?language=en_US&currency=USD' : ''}`, 30000, this.currency);
          output[index] = { ...base, ...parseProductPage(base.asin, response.text, response.status, this.domain), rank: base.rank ?? null };
        } catch (error) {
          output[index] = { ...base, page_status: 'unknown', availability: error.name === 'AbortError' ? '请求超时' : '检查失败' };
        }
        onProgress?.(output.filter(Boolean).length, rows.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, rows.length || 1) }, worker));
    return output;
  }
}

export class BrightDataProvider {
  constructor(settings, token) {
    this.settings = settings;
    this.token = token;
    this.name = 'Bright Data免费额度';
    this.domain = DOMAINS[settings.marketplace] || DOMAINS.US;
    this.currency = settings.marketplace === 'US' ? 'USD' : '';
  }

  async request(url, options = {}, timeoutMs = 90000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Bright Data请求超时，请稍后重试');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async waitForSnapshot(snapshotId, maxWaitMs = 10 * 60 * 1000) {
    const started = Date.now();
    const headers = { authorization: `Bearer ${this.token}` };
    while (Date.now() - started < maxWaitMs) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      const progressResponse = await this.request(`https://api.brightdata.com/datasets/v3/progress/${encodeURIComponent(snapshotId)}`, { headers }, 30000);
      const progressText = await progressResponse.text();
      if (!progressResponse.ok) throw new Error(`Bright Data任务查询失败 ${progressResponse.status}`);
      let progress;
      try { progress = JSON.parse(progressText); }
      catch { throw new Error('Bright Data任务状态格式异常'); }
      const status = String(progress.status || '').toLowerCase();
      if (status === 'failed') throw new Error(`Bright Data采集失败${progress.error ? `：${String(progress.error).slice(0, 160)}` : ''}`);
      if (status !== 'ready') continue;

      const resultResponse = await this.request(`https://api.brightdata.com/datasets/v3/snapshot/${encodeURIComponent(snapshotId)}?format=json`, { headers }, 90000);
      const resultText = await resultResponse.text();
      if (!resultResponse.ok) throw new Error(`Bright Data结果下载失败 ${resultResponse.status}`);
      try { return JSON.parse(resultText); }
      catch { throw new Error('Bright Data返回结果格式异常'); }
    }
    throw new Error('Bright Data采集等待超过10分钟，请稍后重试');
  }

  async call(datasetId, input) {
    if (!this.token) throw new Error('尚未配置免费接口密钥');
    const mode = input.length > 20 ? 'trigger' : 'scrape';
    const endpoint = `https://api.brightdata.com/datasets/v3/${mode}?dataset_id=${datasetId}&format=json&include_errors=true`;
    const response = await this.request(endpoint, {
      method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ input })
    }, 90000);
    const body = await response.text();
    if (!response.ok) throw new Error(`免费接口返回 ${response.status}: ${body.slice(0, 160)}`);
    let data;
    try { data = JSON.parse(body); }
    catch { throw new Error('Bright Data返回结果格式异常'); }
    if (data?.snapshot_id) return this.waitForSnapshot(data.snapshot_id);
    return data;
  }

  async search(keyword) {
    const searchUrl = `https://${this.domain}/s?k=${encodeURIComponent(keyword)}${this.currency ? '&language=en_US&currency=USD' : ''}`;
    const data = await this.call('gd_lwdb4vjm1ehb499uxs', [{ url: searchUrl, keyword, pages_to_search: this.settings.max_pages }]);
    const list = Array.isArray(data) ? data : data?.results || [];
    const firstError = list.find(row => row?.error || row?.error_code);
    if (firstError && !list.some(row => row?.asin)) throw new Error(`Bright Data采集失败：${String(firstError.error || firstError.error_code).slice(0, 160)}`);
    if (!list.length) throw new Error('Bright Data未返回搜索结果，本次不更新历史数据');
    const parsed = list.map((row, index) => {
      const asin = row.asin || String(row.url || '').match(/\/dp\/([A-Z0-9]{10})/i)?.[1];
      const availableDate = row.date_first_available || row.date_available || row.first_available || null;
      return { asin, rank: row.position || row.rank || row.rank_on_page || index + 1, title: row.title || row.name || '', url: row.url || (asin ? `https://${this.domain}/dp/${asin}` : ''), image_url: row.image || row.image_url || '', price: formatCollectedPrice(row.final_price ?? row.price ?? '', row.currency || this.currency), rating: String(row.rating ?? ''), review_count: Number(row.reviews_count ?? row.num_ratings ?? row.reviews ?? 0) || null, brand: row.brand || '', ...collectedSeller(row, this.domain), page_status: 'active', availability: row.availability || '页面在线', date_first_available: availableDate, date_source: availableDate ? 'amazon' : null };
    }).filter(r => r.asin);
    const seen = new Set();
    return parsed.filter(row => !seen.has(row.asin) && seen.add(row.asin))
      .slice(0, this.settings.max_products)
      .map((row, index) => ({ ...row, rank: index + 1 }));
  }

  async searchSeller(sellerId) {
    const storeUrl = `https://${this.domain}/s?me=${encodeURIComponent(sellerId)}${this.currency ? '&language=en_US&currency=USD' : ''}`;
    const data = await this.call('gd_lwdb4vjm1ehb499uxs', [{ url:storeUrl, keyword:sellerId, pages_to_search:this.settings.max_pages }]);
    const list = Array.isArray(data) ? data : data?.results || [];
    if (!list.length) throw new Error('店铺扫描未返回商品');
    const seen = new Set();
    return list.map((row, index) => {
      const asin = row.asin || String(row.url || '').match(/\/dp\/([A-Z0-9]{10})/i)?.[1];
      return { asin, rank:row.position || row.rank || index + 1, title:row.title || row.name || '', url:row.url || (asin ? `https://${this.domain}/dp/${asin}` : ''), image_url:row.image || row.image_url || '', price:formatCollectedPrice(row.final_price ?? row.price ?? '', row.currency || this.currency) };
    }).filter(row => row.asin && !seen.has(row.asin) && seen.add(row.asin)).slice(0, this.settings.max_products);
  }

  async checkProducts(rows, _concurrency = 3, onProgress = null) {
    const input = rows.map(r => ({
      url: `https://${this.domain}/dp/${r.asin}${this.currency ? '?language=en_US&currency=USD' : ''}`,
      asin: r.asin
    }));
    if (!input.length) return [];
    const data = await this.call('gd_l7q7dkf244hwjntr0', input);
    const list = Array.isArray(data) ? data : data?.results || [];
    const byAsin = new Map(list.map(row => {
      const inputUrl = typeof row.input === 'string' ? row.input : (row.input?.url || '');
      const asin = row.asin || String(row.url || inputUrl).match(/\/dp\/([A-Z0-9]{10})/i)?.[1];
      return [asin, row];
    }).filter(([asin]) => asin));
    const output = rows.map(base => {
      const row = byAsin.get(base.asin) || {};
      const errorText = String(row.error || row.error_code || '');
      const isDog = /404|dead page|not found/i.test(errorText);
      const isBlocked = /captcha|access denied|blocked|verification|verify you are human/i.test(errorText);
      const availableDate = row.date_first_available || row.date_available || row.first_available || base.date_first_available || null;
      const availability = isDog ? '页面不存在' : (isBlocked ? '验证码/访问受限' : (row.availability || base.availability || '未识别'));
      const pageStatus = isDog ? 'dog' : (isBlocked ? 'blocked' : (row.asin ? (unavailable(availability) ? 'unavailable' : 'active') : 'unknown'));
      return { ...base, title: row.title || base.title, image_url: row.image || row.image_url || base.image_url, price: formatCollectedPrice(row.final_price ?? row.price ?? base.price ?? '', row.currency || this.currency), rating: String(row.rating ?? base.rating ?? ''), review_count: Number(row.reviews_count ?? base.review_count ?? 0) || null, brand: row.brand || base.brand || '', ...collectedSeller(row, this.domain, base), root_bs_rank:Number(row.root_bs_rank ?? base.root_bs_rank ?? 0) || null, root_bs_category:row.root_bs_category || base.root_bs_category || '', page_status: pageStatus, availability, date_first_available: availableDate, date_source: availableDate ? (base.date_source || 'amazon') : null };
    });
    onProgress?.(output.length, rows.length);
    return output;
  }
}

export const _test = { decodeHtml, extractSearchCards, extractFirstAvailable, extractBulletPoints, extractBestSellerRank, sellerIdFromUrl, merchantIdFromHtml, extractSeller, extractSellerFromOffers, isUsableSellerId };
