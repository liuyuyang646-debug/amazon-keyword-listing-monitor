import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addApiUsage, addKeyword, anomalyCenter, completeSellerCheck, dashboardData, deleteKeyword, excludeProduct, exportRows, failSellerCheck, getAnnotation, getApiUsage, getSellerCandidate, getSettings, getVerifiedSeller, listKeywords, listWatchedSellers, openDatabase, productHistory, restoreProduct, saveAnnotation, saveVerifiedSeller, scanHistory, unwatchSeller, updateKeyword, updateSettings, watchSeller } from './src/db.mjs';
import { ScanManager } from './src/scanner.mjs';
import { BrightDataProvider, DirectAmazonProvider } from './src/providers.mjs';
import { enrichSellerSpriteDates } from './src/sellersprite.mjs';
import { getSellerSpriteWebStatus, openSellerSpriteWebLogin, resolveAmazonSellerViaBrowser } from './src/sellersprite-web.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const db = openDatabase(path.join(root, 'data', 'monitor.db'));
const manager = new ScanManager(db);
const port = Number(process.env.PORT || 47821);
const publicDir = path.join(root, 'public');

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(publicDir, relative);
  if (!full.startsWith(publicDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return false;
  const ext = path.extname(full);
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
  res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, pid: process.pid, tokenConfigured: Boolean(process.env.BRIGHTDATA_API_TOKEN), sellerSpriteConfigured: Boolean(process.env.SELLERSPRITE_SECRET_KEY), running: [...manager.running.keys()], progress: manager.getProgress() });
    if (req.method === 'GET' && url.pathname === '/api/keywords') return json(res, 200, listKeywords(db));
    if (req.method === 'POST' && url.pathname === '/api/keywords') return json(res, 201, addKeyword(db, (await readBody(req)).keyword));
    const keywordRoute = url.pathname.match(/^\/api\/keywords\/(\d+)$/);
    if (keywordRoute && req.method === 'PATCH') return json(res, 200, updateKeyword(db, keywordRoute[1], await readBody(req)));
    if (keywordRoute && req.method === 'DELETE') {
      if (manager.isRunning(keywordRoute[1])) return json(res, 409, { error: '该搜索词正在扫描，请稍后删除' });
      return json(res, 200, deleteKeyword(db, keywordRoute[1]));
    }
    if (req.method === 'POST' && url.pathname === '/api/exclusions') {
      const body = await readBody(req);
      return json(res, 201, excludeProduct(db, body.keywordId, body.asin));
    }
    if (req.method === 'DELETE' && url.pathname === '/api/exclusions') {
      const body = await readBody(req);
      return json(res, 200, restoreProduct(db, body.keywordId, body.asin));
    }
    if (req.method === 'GET' && url.pathname === '/api/settings') return json(res, 200, { ...getSettings(db), apiUsage: getApiUsage(db), tokenConfigured: Boolean(process.env.BRIGHTDATA_API_TOKEN), sellerSpriteConfigured: Boolean(process.env.SELLERSPRITE_SECRET_KEY), sellerSpriteWeb: await getSellerSpriteWebStatus(), dingtalkConfigured: Boolean(process.env.DINGTALK_WEBHOOK) });
    if (req.method === 'POST' && url.pathname === '/api/settings') return json(res, 200, updateSettings(db, await readBody(req)));
    if (req.method === 'POST' && url.pathname === '/api/sellersprite/login') {
      await openSellerSpriteWebLogin();
      return json(res, 200, { opened: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/sellersprite/status') return json(res, 200, await getSellerSpriteWebStatus());
    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      const data = dashboardData(db, Number(url.searchParams.get('keywordId')));
      return data ? json(res, 200, data) : json(res, 404, { error: '搜索词不存在' });
    }
    if (req.method === 'GET' && url.pathname === '/api/product-history') {
      return json(res, 200, productHistory(db, Number(url.searchParams.get('keywordId')), url.searchParams.get('asin')));
    }
    if (req.method === 'GET' && url.pathname === '/api/scan-history') return json(res, 200, scanHistory(db, Number(url.searchParams.get('keywordId')), url.searchParams.get('limit')));
    if (req.method === 'GET' && url.pathname === '/api/anomalies') return json(res, 200, anomalyCenter(db, url.searchParams.get('limit')));
    if (req.method === 'GET' && url.pathname === '/api/annotation') return json(res, 200, getAnnotation(db, Number(url.searchParams.get('keywordId')), url.searchParams.get('asin')) || {});
    if (req.method === 'PUT' && url.pathname === '/api/annotation') {
      const body = await readBody(req);
      return json(res, 200, saveAnnotation(db, body.keywordId, body.asin, body));
    }
    if (req.method === 'PUT' && url.pathname === '/api/seller-id') {
      const body = await readBody(req);
      const asin = String(body.asin || '').trim().toUpperCase();
      const raw = String(body.sellerIdOrUrl || '').trim();
      const sellerId = (raw.match(/[?&](?:seller|me)=([A-Z0-9]{8,24})/i)?.[1] || (/^[A-Z0-9]{8,24}$/i.test(raw) ? raw : '')).toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) return json(res, 400, { error:'ASIN格式不正确' });
      if (!sellerId) return json(res, 400, { error:'没有识别到 Seller ID，请粘贴卖家页面完整网址或 seller= 后面的字符' });
      if (sellerId === 'ATVPDKIKX0DER' && !/^Amazon(?:\.com)?$/i.test(String(body.sellerName || '').trim())) return json(res, 400, { error:'这是 Amazon 自营通用ID，与当前卖家名称不一致，不能保存' });
      const saved = saveVerifiedSeller(db, asin, { seller:String(body.sellerName || '').trim(), seller_id:sellerId, seller_url:`https://www.amazon.com/sp?seller=${sellerId}` });
      if (!saved) return json(res, 404, { error:'该ASIN尚未进入监控数据库' });
      return json(res, 200, saved);
    }
    if (req.method === 'GET' && url.pathname === '/api/watched-sellers') return json(res, 200, listWatchedSellers(db));
    if (req.method === 'POST' && url.pathname === '/api/watched-sellers') return json(res, 201, watchSeller(db, await readBody(req)));
    if (req.method === 'DELETE' && url.pathname === '/api/watched-sellers') return json(res, 200, unwatchSeller(db, url.searchParams.get('sellerId')));
    if (req.method === 'POST' && url.pathname === '/api/watched-sellers/check') {
      const sellerId = String((await readBody(req)).sellerId || '').trim().toUpperCase();
      const watched = db.prepare('SELECT * FROM watched_sellers WHERE seller_id=?').get(sellerId);
      if (!watched) return json(res, 404, { error:'该卖家尚未加入监控' });
      const settings = getSettings(db);
      const token = process.env.BRIGHTDATA_API_TOKEN || '';
      const canUseApi = Boolean(token) && getApiUsage(db) < settings.api_monthly_cap;
      let provider = settings.provider === 'direct' || (settings.provider === 'auto' && !canUseApi)
        ? new DirectAmazonProvider(settings)
        : new BrightDataProvider(settings, token);
      try {
        let rows;
        try { rows = await provider.searchSeller(sellerId); }
        catch (error) {
          if (settings.provider === 'auto' && provider instanceof BrightDataProvider) {
            provider = new DirectAmazonProvider(settings);
            rows = await provider.searchSeller(sellerId);
          } else throw error;
        }
        if (!rows.length) throw new Error('本次没有采集到店铺商品，历史数据未变更');
        if (provider instanceof BrightDataProvider) addApiUsage(db, rows.length);
        return json(res, 200, completeSellerCheck(db, sellerId, rows, provider.name, settings.max_products));
      } catch (error) {
        failSellerCheck(db, sellerId, error);
        return json(res, 502, { error:error.message || String(error) });
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/seller-store') {
      const asin = String(url.searchParams.get('asin') || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) return json(res, 400, { error: 'ASIN格式不正确' });
      const provider = new DirectAmazonProvider(getSettings(db));
      let verified = null;
      const knownSeller = db.prepare('SELECT seller FROM products WHERE asin=?').get(asin)?.seller || '';
      try {
        const row = await provider.resolveSeller(asin, knownSeller);
        if (row?.seller_id && row.seller_source === 'amazon_page') verified = saveVerifiedSeller(db, asin, row);
        else if (row?.seller_id && ['amazon_merchant_id','amazon_offers'].includes(row.seller_source)) verified = saveVerifiedSeller(db, asin, row);
      } catch { }
      if (!verified) {
        try { verified = saveVerifiedSeller(db, asin, await resolveAmazonSellerViaBrowser(asin, getSettings(db).marketplace, knownSeller)); }
        catch { }
      }
      verified ||= getVerifiedSeller(db, asin);
      const destination = verified || getSellerCandidate(db, asin);
      if (!destination?.seller_id) {
        const fallbackUrl = `https://${provider.domain}/dp/${asin}`;
        if (url.searchParams.get('format') === 'json') return json(res, 404, { error:'暂时无法取得该卖家的准确店铺地址', fallback_url:fallbackUrl });
        res.writeHead(302, { location:fallbackUrl, 'cache-control':'no-store', 'x-seller-resolution':'product-page-fallback' });
        return res.end();
      }
      if (url.searchParams.get('format') === 'json') return json(res, 200, { ...destination, store_url:`https://${provider.domain}/s?me=${encodeURIComponent(destination.seller_id)}` });
      res.writeHead(302, { location:`https://${provider.domain}/s?me=${encodeURIComponent(destination.seller_id)}`, 'cache-control':'no-store' });
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === '/api/scan') {
      const { keywordId } = await readBody(req);
      const keyword = db.prepare('SELECT * FROM keywords WHERE id=?').get(Number(keywordId));
      if (!keyword) return json(res, 404, { error: '搜索词不存在' });
      if (manager.isRunning(keyword.id)) return json(res, 409, { error: '扫描正在进行' });
      manager.scan(keyword).catch(error => console.error(`[scan] ${keyword.keyword}: ${error.message}`));
      return json(res, 202, { started: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/backfill-dates') {
      const webStatus = await getSellerSpriteWebStatus();
      if (!webStatus.ready && !process.env.SELLERSPRITE_SECRET_KEY) return json(res, 400, { error: '请先点击“打开卖家精灵登录”，登录后再补齐日期' });
      const { keywordId } = await readBody(req);
      const scan = db.prepare(`SELECT id FROM scans WHERE keyword_id=? AND status='completed' ORDER BY id DESC LIMIT 1`).get(Number(keywordId));
      if (!scan) return json(res, 400, { error: '该搜索词还没有扫描数据' });
      const settings = getSettings(db);
      const rows = db.prepare(`
        SELECT o.* FROM observations o
        WHERE o.scan_id=? AND (o.date_first_available IS NULL OR TRIM(o.date_first_available)='')
          AND NOT EXISTS (SELECT 1 FROM excluded_products e WHERE e.keyword_id=? AND e.asin=o.asin)
      `).all(scan.id, Number(keywordId));
      const enriched = await enrichSellerSpriteDates(rows, settings.marketplace, process.env.SELLERSPRITE_SECRET_KEY, 4);
      const found = enriched.filter(row => row.date_first_available);
      const updateObservation = db.prepare('UPDATE observations SET date_first_available=?, date_source=? WHERE scan_id=? AND asin=?');
      const updateProduct = db.prepare('UPDATE products SET date_first_available=?, date_source=? WHERE asin=?');
      db.exec('BEGIN');
      try {
        for (const row of found) {
          updateObservation.run(row.date_first_available, row.date_source || 'sellersprite', scan.id, row.asin);
          updateProduct.run(row.date_first_available, row.date_source || 'sellersprite', row.asin);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return json(res, 200, { checked: rows.length, updated: found.length, remaining: rows.length - found.length, source: webStatus.ready ? '卖家精灵网页登录' : '卖家精灵官方接口' });
    }
    if (req.method === 'GET' && url.pathname === '/api/export.csv') {
      const rows = exportRows(db, Number(url.searchParams.get('keywordId')));
      const columns = ['rank','asin','title','seller','seller_id','seller_url','brand','price','rating','review_count','page_status','availability','date_first_available','date_source','first_monitored_at','bullet_points','url','checked_at'];
      const body = '\ufeff' + [columns.join(','), ...rows.map(row => columns.map(c => csvEscape(row[c])).join(','))].join('\r\n');
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="amazon-monitor.csv"' });
      return res.end(body);
    }
    if (req.method === 'GET' && url.pathname === '/api/backup.db') {
      db.exec('PRAGMA wal_checkpoint(FULL)');
      const backup = fs.readFileSync(path.join(root, 'data', 'monitor.db'));
      res.writeHead(200, { 'content-type':'application/octet-stream', 'content-disposition':`attachment; filename="amazon-monitor-backup-${new Date().toISOString().slice(0,10)}.db"`, 'content-length':backup.length });
      return res.end(backup);
    }
    if (serveStatic(req, res, url.pathname)) return;
    json(res, 404, { error: 'Not found' });
  } catch (error) {
    json(res, 500, { error: error.message || String(error) });
  }
});

setInterval(() => {
  const settings = getSettings(db);
  if (!settings.schedule_enabled) return;
  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  for (const keyword of db.prepare('SELECT * FROM keywords WHERE enabled=1 AND schedule_enabled=1').all()) {
    const targetHour = keyword.schedule_hour == null ? settings.schedule_hour : keyword.schedule_hour;
    if (now.getHours() !== targetHour || keyword.last_scheduled_date === localDate) continue;
    db.prepare('UPDATE keywords SET last_scheduled_date=? WHERE id=?').run(localDate, keyword.id);
    if (!manager.isRunning(keyword.id)) manager.scan(keyword).catch(error => console.error(`[schedule] ${keyword.keyword}: ${error.message}`));
  }
}, 60_000).unref();

server.listen(port, '127.0.0.1', () => {
  console.log(`Amazon关键词链接监控器已启动: http://127.0.0.1:${port}`);
});
