import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeListingDate } from './date-format.mjs';

export function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      marketplace TEXT NOT NULL DEFAULT 'US',
      provider TEXT NOT NULL DEFAULT 'auto',
      max_pages INTEGER NOT NULL DEFAULT 3,
      max_products INTEGER NOT NULL DEFAULT 100,
      api_monthly_cap INTEGER NOT NULL DEFAULT 5000,
      schedule_enabled INTEGER NOT NULL DEFAULT 1,
      schedule_hour INTEGER NOT NULL DEFAULT 9,
      last_scheduled_date TEXT
    );
    INSERT OR IGNORE INTO settings (id) VALUES (1);

    CREATE TABLE IF NOT EXISTS keywords (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL COLLATE NOCASE UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      provider TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      result_count INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );

    CREATE TABLE IF NOT EXISTS observations (
      scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      asin TEXT NOT NULL,
      rank INTEGER,
      title TEXT,
      url TEXT,
      image_url TEXT,
      price TEXT,
      rating TEXT,
      review_count INTEGER,
      brand TEXT,
      seller TEXT,
      page_status TEXT NOT NULL,
      availability TEXT,
      date_first_available TEXT,
      date_source TEXT,
      bullet_points TEXT,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (scan_id, asin)
    );

    CREATE TABLE IF NOT EXISTS products (
      asin TEXT PRIMARY KEY,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      title TEXT,
      url TEXT,
      image_url TEXT,
      brand TEXT,
      seller TEXT,
      date_first_available TEXT,
      date_source TEXT,
      bullet_points TEXT,
      last_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
      scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
      asin TEXT NOT NULL,
      event_type TEXT NOT NULL,
      from_value TEXT,
      to_value TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_usage (
      month TEXT PRIMARY KEY,
      records INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS excluded_products (
      keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
      asin TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (keyword_id, asin)
    );
    CREATE TABLE IF NOT EXISTS product_annotations (
      keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
      asin TEXT NOT NULL,
      note TEXT,
      tags TEXT,
      owner TEXT,
      priority TEXT NOT NULL DEFAULT '普通',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (keyword_id, asin)
    );
    CREATE TABLE IF NOT EXISTS watched_sellers (
      seller_id TEXT PRIMARY KEY,
      seller_name TEXT,
      note TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_checked_at TEXT,
      last_status TEXT,
      last_product_count INTEGER,
      last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS watched_seller_products (
      seller_id TEXT NOT NULL REFERENCES watched_sellers(seller_id) ON DELETE CASCADE,
      asin TEXT NOT NULL,
      title TEXT,
      url TEXT,
      image_url TEXT,
      price TEXT,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (seller_id, asin)
    );
    CREATE INDEX IF NOT EXISTS idx_scans_keyword ON scans(keyword_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_events_keyword ON events(keyword_id, id DESC);
  `);
  ensureColumn(db, 'observations', 'date_first_available', 'TEXT');
  ensureColumn(db, 'products', 'date_first_available', 'TEXT');
  ensureColumn(db, 'observations', 'date_source', 'TEXT');
  ensureColumn(db, 'products', 'date_source', 'TEXT');
  ensureColumn(db, 'observations', 'bullet_points', 'TEXT');
  ensureColumn(db, 'products', 'bullet_points', 'TEXT');
  ensureColumn(db, 'observations', 'seller_id', 'TEXT');
  ensureColumn(db, 'observations', 'seller_url', 'TEXT');
  ensureColumn(db, 'products', 'seller_id', 'TEXT');
  ensureColumn(db, 'products', 'seller_url', 'TEXT');
  ensureColumn(db, 'observations', 'seller_source', 'TEXT');
  ensureColumn(db, 'products', 'seller_source', 'TEXT');
  ensureColumn(db, 'observations', 'root_bs_rank', 'INTEGER');
  ensureColumn(db, 'observations', 'root_bs_category', 'TEXT');
  ensureColumn(db, 'products', 'root_bs_rank', 'INTEGER');
  ensureColumn(db, 'products', 'root_bs_category', 'TEXT');
  ensureColumn(db, 'keywords', 'group_name', 'TEXT');
  ensureColumn(db, 'keywords', 'schedule_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(db, 'keywords', 'schedule_hour', 'INTEGER');
  ensureColumn(db, 'keywords', 'last_scheduled_date', 'TEXT');
  ensureColumn(db, 'watched_sellers', 'last_new_count', 'INTEGER');
  ensureColumn(db, 'watched_sellers', 'last_missing_count', 'INTEGER');
  ensureColumn(db, 'watched_sellers', 'last_provider', 'TEXT');
  ensureColumn(db, 'watched_sellers', 'last_limit', 'INTEGER');
  ensureColumn(db, 'watched_sellers', 'last_truncated', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    UPDATE observations SET seller_source='amazon_page'
    WHERE seller_id IS NOT NULL AND seller_id<>'' AND seller_source IS NULL
      AND scan_id IN (SELECT id FROM scans WHERE provider='完全免费直抓');
    UPDATE products SET seller_source='amazon_page'
    WHERE seller_source IS NULL AND EXISTS (
      SELECT 1 FROM observations o WHERE o.asin=products.asin AND o.seller_source='amazon_page'
    );
  `);
  db.prepare(`UPDATE scans SET completed_at=?, status='failed', error='程序重启，上一次扫描已中断' WHERE status='running'`).run(nowIso());
  db.prepare('UPDATE settings SET max_pages=3, max_products=100 WHERE id=1 AND max_pages=1 AND max_products=30').run();
  return db;
}

function ensureColumn(db, table, column, type) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(item => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function nowIso() {
  return new Date().toISOString();
}

export function monthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getSettings(db) {
  return db.prepare('SELECT * FROM settings WHERE id = 1').get();
}

export function updateSettings(db, input) {
  const current = getSettings(db);
  const allowed = {
    marketplace: ['US', 'CA', 'UK', 'DE', 'FR', 'IT', 'ES', 'JP'].includes(input.marketplace) ? input.marketplace : current.marketplace,
    provider: ['auto', 'brightdata', 'direct'].includes(input.provider) ? input.provider : current.provider,
    max_pages: Math.max(1, Math.min(10, Number(input.max_pages ?? current.max_pages))),
    max_products: Math.max(5, Math.min(300, Number(input.max_products ?? current.max_products))),
    api_monthly_cap: Math.max(0, Math.min(5000, Number(input.api_monthly_cap ?? current.api_monthly_cap))),
    schedule_enabled: input.schedule_enabled == null ? current.schedule_enabled : (input.schedule_enabled ? 1 : 0),
    schedule_hour: Math.max(0, Math.min(23, Number(input.schedule_hour ?? current.schedule_hour)))
  };
  db.prepare(`UPDATE settings SET marketplace=?, provider=?, max_pages=?, max_products=?, api_monthly_cap=?, schedule_enabled=?, schedule_hour=? WHERE id=1`)
    .run(allowed.marketplace, allowed.provider, allowed.max_pages, allowed.max_products, allowed.api_monthly_cap, allowed.schedule_enabled, allowed.schedule_hour);
  return getSettings(db);
}

export function addKeyword(db, keyword) {
  const clean = String(keyword || '').trim().replace(/\s+/g, ' ');
  if (!clean) throw new Error('请输入搜索词');
  const time = nowIso();
  db.prepare('INSERT OR IGNORE INTO keywords(keyword, created_at) VALUES (?, ?)').run(clean, time);
  return db.prepare('SELECT * FROM keywords WHERE keyword = ? COLLATE NOCASE').get(clean);
}

export function updateKeyword(db, keywordId, input) {
  const id = Number(keywordId);
  const current = db.prepare('SELECT * FROM keywords WHERE id=?').get(id);
  if (!current) throw new Error('搜索词不存在');
  const keyword = input.keyword == null ? current.keyword : String(input.keyword).trim().replace(/\s+/g, ' ');
  if (!keyword) throw new Error('搜索词不能为空');
  const enabled = input.enabled == null ? current.enabled : (input.enabled ? 1 : 0);
  const groupName = input.group_name == null ? current.group_name : String(input.group_name || '').trim().slice(0, 60) || null;
  const scheduleEnabled = input.schedule_enabled == null ? current.schedule_enabled : (input.schedule_enabled ? 1 : 0);
  const scheduleHour = input.schedule_hour === '' ? null : input.schedule_hour == null ? current.schedule_hour : Math.max(0, Math.min(23, Number(input.schedule_hour)));
  try { db.prepare('UPDATE keywords SET keyword=?, enabled=? WHERE id=?').run(keyword, enabled, id); }
  catch (error) {
    if (/UNIQUE/i.test(error.message)) throw new Error('该搜索词已存在');
    throw error;
  }
  db.prepare('UPDATE keywords SET group_name=?, schedule_enabled=?, schedule_hour=? WHERE id=?').run(groupName, scheduleEnabled, Number.isFinite(scheduleHour) ? scheduleHour : null, id);
  return db.prepare('SELECT * FROM keywords WHERE id=?').get(id);
}

export function deleteKeyword(db, keywordId) {
  const id = Number(keywordId);
  const current = db.prepare('SELECT * FROM keywords WHERE id=?').get(id);
  if (!current) throw new Error('搜索词不存在');
  db.prepare('DELETE FROM keywords WHERE id=?').run(id);
  return { id, deleted: true };
}

export function listKeywords(db) {
  return db.prepare(`
    SELECT k.*,
      (SELECT completed_at FROM scans s WHERE s.keyword_id=k.id AND s.status='completed' ORDER BY s.id DESC LIMIT 1) AS last_scan_at,
      (SELECT COUNT(*) FROM observations o
       WHERE o.scan_id=(SELECT s.id FROM scans s WHERE s.keyword_id=k.id AND s.status='completed' ORDER BY s.id DESC LIMIT 1)
         AND o.rank IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM excluded_products e WHERE e.keyword_id=k.id AND e.asin=o.asin)
      ) AS last_count
    FROM keywords k ORDER BY k.id DESC
  `).all();
}

export function getExcludedAsins(db, keywordId) {
  return new Set(db.prepare('SELECT asin FROM excluded_products WHERE keyword_id=?').all(Number(keywordId)).map(row => row.asin));
}

export function excludeProduct(db, keywordId, asin) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) throw new Error('ASIN格式不正确');
  if (!db.prepare('SELECT id FROM keywords WHERE id=?').get(Number(keywordId))) throw new Error('搜索词不存在');
  db.prepare('INSERT OR IGNORE INTO excluded_products(keyword_id, asin, created_at) VALUES(?,?,?)')
    .run(Number(keywordId), cleanAsin, nowIso());
  return { keywordId: Number(keywordId), asin: cleanAsin, excluded: true };
}

export function restoreProduct(db, keywordId, asin) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  db.prepare('DELETE FROM excluded_products WHERE keyword_id=? AND asin=?').run(Number(keywordId), cleanAsin);
  return { keywordId: Number(keywordId), asin: cleanAsin, excluded: false };
}

export function getApiUsage(db) {
  return db.prepare('SELECT records FROM api_usage WHERE month=?').get(monthKey())?.records || 0;
}

export function addApiUsage(db, records) {
  db.prepare(`INSERT INTO api_usage(month, records) VALUES(?, ?) ON CONFLICT(month) DO UPDATE SET records=records+excluded.records`)
    .run(monthKey(), Math.max(0, Number(records) || 0));
}

export function getPreviousSnapshot(db, keywordId) {
  const scan = db.prepare(`SELECT id FROM scans WHERE keyword_id=? AND status='completed' ORDER BY id DESC LIMIT 1`).get(keywordId);
  if (!scan) return [];
  return db.prepare('SELECT * FROM observations WHERE scan_id=?').all(scan.id);
}

export function getHistoricalSnapshot(db, keywordId) {
  return db.prepare(`
    SELECT * FROM (
      SELECT o.*, ROW_NUMBER() OVER (PARTITION BY o.asin ORDER BY s.id DESC) AS history_row
      FROM observations o
      JOIN scans s ON s.id=o.scan_id
      WHERE s.keyword_id=? AND s.status='completed'
    ) latest
    WHERE history_row=1
    ORDER BY checked_at ASC, asin
  `).all(keywordId);
}

export function startScan(db, keywordId) {
  const result = db.prepare('INSERT INTO scans(keyword_id, started_at) VALUES(?, ?)').run(keywordId, nowIso());
  return Number(result.lastInsertRowid);
}

export function failScan(db, scanId, provider, error) {
  db.prepare(`UPDATE scans SET completed_at=?, provider=?, status='failed', error=? WHERE id=?`)
    .run(nowIso(), provider || null, String(error).slice(0, 1000), scanId);
}

export function completeScan(db, { scanId, keywordId, provider, currentRows, missingRows, previousRows }) {
  const checkedAt = nowIso();
  const rows = [...currentRows, ...missingRows];
  const previous = new Map(previousRows.map(r => [r.asin, r]));
  const currentAsins = new Set(currentRows.map(r => r.asin));
  const insertObservation = db.prepare(`
    INSERT INTO observations(scan_id, asin, rank, title, url, image_url, price, rating, review_count, brand, seller, seller_id, seller_url, seller_source, root_bs_rank, root_bs_category, page_status, availability, date_first_available, date_source, bullet_points, checked_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  const upsertProduct = db.prepare(`
    INSERT INTO products(asin, first_seen, last_seen, title, url, image_url, brand, seller, seller_id, seller_url, seller_source, root_bs_rank, root_bs_category, date_first_available, date_source, bullet_points, last_status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(asin) DO UPDATE SET last_seen=excluded.last_seen, title=COALESCE(excluded.title,products.title),
      url=COALESCE(excluded.url,products.url), image_url=COALESCE(excluded.image_url,products.image_url),
      brand=COALESCE(excluded.brand,products.brand), seller=COALESCE(excluded.seller,products.seller),
      seller_id=CASE WHEN excluded.seller_source='amazon_page' OR products.seller_source IS NULL THEN COALESCE(excluded.seller_id,products.seller_id) ELSE products.seller_id END,
      seller_url=CASE WHEN excluded.seller_source='amazon_page' OR products.seller_source IS NULL THEN COALESCE(excluded.seller_url,products.seller_url) ELSE products.seller_url END,
      seller_source=CASE WHEN excluded.seller_source='amazon_page' OR products.seller_source IS NULL THEN COALESCE(excluded.seller_source,products.seller_source) ELSE products.seller_source END,
      root_bs_rank=COALESCE(excluded.root_bs_rank,products.root_bs_rank),
      root_bs_category=COALESCE(excluded.root_bs_category,products.root_bs_category),
      date_first_available=COALESCE(excluded.date_first_available,products.date_first_available),
      date_source=COALESCE(excluded.date_source,products.date_source),
      bullet_points=COALESCE(excluded.bullet_points,products.bullet_points), last_status=excluded.last_status
  `);
  const addEvent = db.prepare('INSERT INTO events(keyword_id, scan_id, asin, event_type, from_value, to_value, created_at) VALUES(?,?,?,?,?,?,?)');

  db.exec('BEGIN');
  try {
    for (const row of rows) {
      const listingDate = normalizeListingDate(row.date_first_available);
      insertObservation.run(scanId, row.asin, row.rank ?? null, row.title || null, row.url || null, row.image_url || null,
        row.price || null, row.rating || null, row.review_count ?? null, row.brand || null, row.seller || null, row.seller_id || null, row.seller_url || null, row.seller_source || null, row.root_bs_rank ?? null, row.root_bs_category || null,
        row.page_status || 'unknown', row.availability || null, listingDate, row.date_source || null, row.bullet_points || null, checkedAt);
      upsertProduct.run(row.asin, checkedAt, checkedAt, row.title || null, row.url || null, row.image_url || null,
        row.brand || null, row.seller || null, row.seller_id || null, row.seller_url || null, row.seller_source || null, row.root_bs_rank ?? null, row.root_bs_category || null, listingDate, row.date_source || null, row.bullet_points || null, row.page_status || 'unknown');

      const old = previous.get(row.asin);
      if (previousRows.length && !old && row.rank != null) addEvent.run(keywordId, scanId, row.asin, 'new_listing', null, String(row.rank), checkedAt);
      if (old && old.rank == null && row.rank != null) addEvent.run(keywordId, scanId, row.asin, 'returned_to_keyword', null, String(row.rank), checkedAt);
      if (old?.seller && row.seller && old.seller !== row.seller) addEvent.run(keywordId, scanId, row.asin, 'seller_changed', old.seller, row.seller, checkedAt);
      if (changedText(old?.title, row.title)) addEvent.run(keywordId, scanId, row.asin, 'title_changed', shortValue(old.title), shortValue(row.title), checkedAt);
      if (changedText(old?.brand, row.brand)) addEvent.run(keywordId, scanId, row.asin, 'brand_changed', shortValue(old.brand), shortValue(row.brand), checkedAt);
      if (changedText(old?.price, row.price)) addEvent.run(keywordId, scanId, row.asin, 'price_changed', old.price, row.price, checkedAt);
      if (old?.image_url && row.image_url && imageIdentity(old.image_url) !== imageIdentity(row.image_url)) addEvent.run(keywordId, scanId, row.asin, 'main_image_changed', null, null, checkedAt);
      if (changedText(old?.bullet_points, row.bullet_points)) addEvent.run(keywordId, scanId, row.asin, 'bullet_points_changed', null, null, checkedAt);
      if (old?.page_status === 'dog' && row.page_status === 'active') addEvent.run(keywordId, scanId, row.asin, 'restored', 'dog', 'active', checkedAt);
      if (old?.page_status !== 'dog' && row.page_status === 'dog') addEvent.run(keywordId, scanId, row.asin, 'dog', old?.page_status || null, 'dog', checkedAt);
    }
    for (const old of previousRows) {
      if (old.rank != null && !currentAsins.has(old.asin)) {
        const checked = missingRows.find(r => r.asin === old.asin);
        if (checked?.page_status !== 'dog') addEvent.run(keywordId, scanId, old.asin, 'missing_from_keyword', String(old.rank), checked?.page_status || 'unknown', checkedAt);
      }
    }
    db.prepare(`UPDATE scans SET completed_at=?, provider=?, status='completed', result_count=? WHERE id=?`)
      .run(checkedAt, provider, currentRows.length, scanId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function changedText(before, after) {
  if (!before || !after) return false;
  return String(before).replace(/\s+/g, ' ').trim() !== String(after).replace(/\s+/g, ' ').trim();
}

function shortValue(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function imageIdentity(value) {
  const text = String(value || '');
  return text.match(/\/images\/I\/([^./]+)/i)?.[1] || text.replace(/\._[^.]+_\./, '.');
}

function historicalChangeSummary(db, keywordId) {
  const types = ['price_changed', 'title_changed', 'main_image_changed', 'bullet_points_changed'];
  const summary = Object.fromEntries(types.map(type => [type, { event_count:0, product_count:0, asins:[] }]));
  const rows = db.prepare(`
    SELECT ev.event_type, ev.asin
    FROM events ev
    WHERE ev.keyword_id=? AND ev.event_type IN ('price_changed','title_changed','main_image_changed','bullet_points_changed')
      AND NOT EXISTS (SELECT 1 FROM excluded_products x WHERE x.keyword_id=ev.keyword_id AND x.asin=ev.asin)
    ORDER BY ev.id DESC
  `).all(keywordId);
  const asinSets = Object.fromEntries(types.map(type => [type, new Set()]));
  for (const row of rows) {
    summary[row.event_type].event_count++;
    asinSets[row.event_type].add(row.asin);
  }
  for (const type of types) {
    summary[type].asins = [...asinSets[type]];
    summary[type].product_count = summary[type].asins.length;
  }
  return summary;
}

function observationAnomalyFlags(row) {
  const availability = String(row.availability || '');
  const blocked = row.page_status === 'blocked' || /验证码|访问受限|captcha|access denied/i.test(availability);
  const dog = row.page_status === 'dog';
  const unavailable = row.page_status === 'unavailable' || /currently unavailable|temporarily out of stock|currently not available|not available for purchase|暂时缺货|当前无货|不可售|无法购买/i.test(availability);
  return { dog, blocked, unavailable, missing:row.rank == null && !dog && !blocked };
}

function addAnomalyTimes(db, keywordId, products) {
  if (!products.length) return;
  const history = db.prepare(`
    SELECT o.asin, o.rank, o.page_status, o.availability, o.checked_at
    FROM observations o JOIN scans s ON s.id=o.scan_id
    WHERE s.keyword_id=? AND s.status='completed'
    ORDER BY o.asin, s.id DESC
  `).all(keywordId);
  const byAsin = new Map();
  for (const row of history) {
    if (!byAsin.has(row.asin)) byAsin.set(row.asin, []);
    byAsin.get(row.asin).push(row);
  }
  for (const product of products) {
    const rows = byAsin.get(product.asin) || [];
    const latest = rows[0];
    product.anomaly_times = {};
    if (!latest) continue;
    const current = observationAnomalyFlags(latest);
    for (const type of ['dog','unavailable','missing','blocked']) {
      if (!current[type]) continue;
      let since = latest.checked_at;
      for (let index = 1; index < rows.length; index++) {
        if (!observationAnomalyFlags(rows[index])[type]) break;
        since = rows[index].checked_at;
      }
      product.anomaly_times[type] = { since, last_checked:latest.checked_at };
    }
  }
}

export function dashboardData(db, keywordId) {
  const keyword = db.prepare('SELECT * FROM keywords WHERE id=?').get(keywordId);
  if (!keyword) return null;
  const latestAttempt = db.prepare('SELECT * FROM scans WHERE keyword_id=? ORDER BY id DESC LIMIT 1').get(keywordId) || null;
  const scan = db.prepare(`SELECT * FROM scans WHERE keyword_id=? AND status='completed' ORDER BY id DESC LIMIT 1`).get(keywordId);
  if (!scan) {
    const exclusions = db.prepare(`SELECT e.asin, e.created_at, p.title, p.image_url, p.url FROM excluded_products e LEFT JOIN products p ON p.asin=e.asin WHERE e.keyword_id=? ORDER BY e.created_at DESC`).all(keywordId);
    return { keyword, scan: null, latestAttempt, products: [], sellers: [], events: [], exclusions, historicalChanges:historicalChangeSummary(db, keywordId) };
  }
  const products = db.prepare(`
    SELECT o.*, p.first_seen AS first_monitored_at, a.note, a.tags, a.owner, a.priority,
      COALESCE(o.date_first_available, p.date_first_available) AS date_first_available,
      COALESCE(o.date_source, p.date_source) AS date_source,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_id END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_id END) AS seller_id,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_url END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_url END) AS seller_url,
      CASE WHEN o.seller_source='amazon_page' OR p.seller_source='amazon_page' THEN 'amazon_page' END AS seller_source
    FROM observations o LEFT JOIN products p ON p.asin=o.asin
    LEFT JOIN product_annotations a ON a.keyword_id=? AND a.asin=o.asin
    WHERE o.scan_id=? AND NOT EXISTS (
      SELECT 1 FROM excluded_products e WHERE e.keyword_id=? AND e.asin=o.asin
    ) ORDER BY CASE WHEN o.rank IS NULL THEN 1 ELSE 0 END, o.rank, o.asin
  `).all(keywordId, scan.id, keywordId);
  addAnomalyTimes(db, keywordId, products);
  const sellers = db.prepare(`
    SELECT COALESCE(NULLIF(seller,''), '未识别卖家') AS seller, COUNT(*) AS product_count
    FROM observations o WHERE scan_id=? AND rank IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM excluded_products e WHERE e.keyword_id=? AND e.asin=o.asin
    ) GROUP BY COALESCE(NULLIF(seller,''), '未识别卖家')
    ORDER BY product_count DESC, seller
  `).all(scan.id, keywordId);
  const events = db.prepare(`
    SELECT ev.* FROM events ev
    WHERE ev.keyword_id=? AND NOT (ev.event_type='missing_from_keyword' AND EXISTS (
      SELECT 1 FROM observations dog WHERE dog.scan_id=ev.scan_id AND dog.asin=ev.asin AND dog.page_status='dog'
    )) AND NOT EXISTS (
      SELECT 1 FROM excluded_products x WHERE x.keyword_id=ev.keyword_id AND x.asin=ev.asin
    )
    ORDER BY ev.id DESC LIMIT 100
  `).all(keywordId);
  const exclusions = db.prepare(`
    SELECT e.asin, e.created_at, p.title, p.image_url, p.url
    FROM excluded_products e LEFT JOIN products p ON p.asin=e.asin
    WHERE e.keyword_id=? ORDER BY e.created_at DESC
  `).all(keywordId);
  return { keyword, scan, latestAttempt, scanSummary: getScanSummary(db, scan.id), historicalChanges:historicalChangeSummary(db, keywordId), products, sellers, events, exclusions };
}

export function scanHistory(db, keywordId, limit = 30) {
  return db.prepare(`SELECT id, started_at, completed_at, provider, status, result_count, error FROM scans WHERE keyword_id=? ORDER BY id DESC LIMIT ?`)
    .all(Number(keywordId), Math.max(1, Math.min(100, Number(limit) || 30)));
}

export function anomalyCenter(db, limit = 200) {
  const events = db.prepare(`
    SELECT e.id, 'event' AS kind, e.event_type AS type, e.asin, e.from_value, e.to_value, e.created_at,
      k.id AS keyword_id, k.keyword
    FROM events e JOIN keywords k ON k.id=e.keyword_id
    ORDER BY e.id DESC LIMIT ?
  `).all(Math.max(1, Math.min(500, Number(limit) || 200)));
  const failures = db.prepare(`
    SELECT s.id, 'scan' AS kind, 'scan_failed' AS type, NULL AS asin, NULL AS from_value, s.error AS to_value,
      s.completed_at AS created_at, k.id AS keyword_id, k.keyword
    FROM scans s JOIN keywords k ON k.id=s.keyword_id WHERE s.status='failed'
    ORDER BY s.id DESC LIMIT 50
  `).all();
  return [...events, ...failures].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, Math.max(1, Math.min(500, Number(limit) || 200)));
}

export function getAnnotation(db, keywordId, asin) {
  return db.prepare('SELECT * FROM product_annotations WHERE keyword_id=? AND asin=?').get(Number(keywordId), String(asin || '').toUpperCase()) || null;
}

export function saveAnnotation(db, keywordId, asin, input) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) throw new Error('ASIN格式不正确');
  const priority = ['普通','关注','高风险'].includes(input.priority) ? input.priority : '普通';
  db.prepare(`INSERT INTO product_annotations(keyword_id,asin,note,tags,owner,priority,updated_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(keyword_id,asin) DO UPDATE SET note=excluded.note,tags=excluded.tags,owner=excluded.owner,priority=excluded.priority,updated_at=excluded.updated_at`)
    .run(Number(keywordId), cleanAsin, String(input.note || '').trim().slice(0, 2000) || null, String(input.tags || '').trim().slice(0, 300) || null, String(input.owner || '').trim().slice(0, 80) || null, priority, nowIso());
  return getAnnotation(db, keywordId, cleanAsin);
}

export function watchSeller(db, input) {
  const sellerId = String(input.seller_id || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8,24}$/.test(sellerId)) throw new Error('Seller ID格式不正确');
  db.prepare(`INSERT INTO watched_sellers(seller_id,seller_name,note,created_at) VALUES(?,?,?,?)
    ON CONFLICT(seller_id) DO UPDATE SET seller_name=COALESCE(excluded.seller_name,watched_sellers.seller_name),note=COALESCE(excluded.note,watched_sellers.note),enabled=1`)
    .run(sellerId, String(input.seller_name || '').trim() || null, String(input.note || '').trim() || null, nowIso());
  return db.prepare('SELECT * FROM watched_sellers WHERE seller_id=?').get(sellerId);
}

export function unwatchSeller(db, sellerId) {
  db.prepare('DELETE FROM watched_sellers WHERE seller_id=?').run(String(sellerId || '').trim().toUpperCase());
  return { deleted: true };
}

export function listWatchedSellers(db) {
  return db.prepare(`
    SELECT w.*,
      (SELECT COUNT(DISTINCT o.asin) FROM observations o JOIN scans s ON s.id=o.scan_id
       WHERE o.seller_id=w.seller_id AND o.rank IS NOT NULL AND s.status='completed'
         AND s.id=(SELECT MAX(s2.id) FROM scans s2 WHERE s2.keyword_id=s.keyword_id AND s2.status='completed')) AS monitored_product_count
    FROM watched_sellers w ORDER BY w.created_at DESC
  `).all();
}

export function completeSellerCheck(db, sellerId, rows, provider, limit) {
  const id = String(sellerId || '').trim().toUpperCase();
  const current = new Map((rows || []).filter(row => /^[A-Z0-9]{10}$/.test(String(row.asin || '').toUpperCase())).map(row => [String(row.asin).toUpperCase(), row]));
  const previous = new Set(db.prepare('SELECT asin FROM watched_seller_products WHERE seller_id=? AND active=1').all(id).map(row => row.asin));
  const newCount = [...current.keys()].filter(asin => !previous.has(asin)).length;
  const numericLimit = Number(limit) || null;
  const truncated = Boolean(numericLimit && current.size >= numericLimit);
  const missingCount = truncated ? null : [...previous].filter(asin => !current.has(asin)).length;
  const time = nowIso();
  const upsert = db.prepare(`INSERT INTO watched_seller_products(seller_id,asin,title,url,image_url,price,first_seen,last_seen,active)
    VALUES(?,?,?,?,?,?,?,?,1)
    ON CONFLICT(seller_id,asin) DO UPDATE SET title=excluded.title,url=excluded.url,image_url=excluded.image_url,price=excluded.price,last_seen=excluded.last_seen,active=1`);
  db.exec('BEGIN');
  try {
    if (!truncated) db.prepare('UPDATE watched_seller_products SET active=0 WHERE seller_id=?').run(id);
    for (const [asin, row] of current) upsert.run(id, asin, row.title || null, row.url || null, row.image_url || null, row.price || null, time, time);
    db.prepare(`UPDATE watched_sellers SET last_checked_at=?,last_status='completed',last_product_count=?,last_new_count=?,last_missing_count=?,last_provider=?,last_limit=?,last_truncated=?,last_error=NULL WHERE seller_id=?`)
      .run(time, current.size, newCount, missingCount, String(provider || ''), numericLimit, truncated ? 1 : 0, id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { seller_id:id, product_count:current.size, new_count:newCount, missing_count:missingCount, truncated, provider, limit:numericLimit };
}

export function failSellerCheck(db, sellerId, error) {
  const id = String(sellerId || '').trim().toUpperCase();
  db.prepare(`UPDATE watched_sellers SET last_checked_at=?,last_status='failed',last_error=? WHERE seller_id=?`)
    .run(nowIso(), String(error?.message || error || '检查失败').slice(0, 500), id);
}

export function getScanSummary(db, scanId) {
  const summary = { new_listing: 0, missing_from_keyword: 0, price_changed: 0, title_changed: 0, seller_changed: 0, main_image_changed: 0, dog: 0, restored: 0, blocked: 0, unavailable: 0 };
  const asins = { checked: [], blocked: [], unavailable: [] };
  for (const row of db.prepare(`
    SELECT ev.event_type, COUNT(*) AS count
    FROM events ev JOIN scans s ON s.id=ev.scan_id
    WHERE ev.scan_id=? AND NOT (ev.event_type='missing_from_keyword' AND EXISTS (
      SELECT 1 FROM observations dog WHERE dog.scan_id=ev.scan_id AND dog.asin=ev.asin AND dog.page_status='dog'
    )) AND NOT EXISTS (
      SELECT 1 FROM excluded_products x WHERE x.keyword_id=s.keyword_id AND x.asin=ev.asin
    )
    GROUP BY ev.event_type
  `).all(Number(scanId))) {
    summary[row.event_type] = Number(row.count) || 0;
  }
  for (const row of db.prepare(`
    SELECT ev.event_type, ev.asin
    FROM events ev JOIN scans s ON s.id=ev.scan_id
    WHERE ev.scan_id=? AND NOT (ev.event_type='missing_from_keyword' AND EXISTS (
      SELECT 1 FROM observations dog WHERE dog.scan_id=ev.scan_id AND dog.asin=ev.asin AND dog.page_status='dog'
    )) AND NOT EXISTS (
      SELECT 1 FROM excluded_products x WHERE x.keyword_id=s.keyword_id AND x.asin=ev.asin
    )
    ORDER BY ev.id
  `).all(Number(scanId))) {
    (asins[row.event_type] ||= []).push(row.asin);
  }
  const observations = db.prepare(`
    SELECT COUNT(*) AS checked,
      SUM(CASE WHEN o.page_status='blocked' THEN 1 ELSE 0 END) AS blocked,
      SUM(CASE WHEN o.page_status='unavailable' OR LOWER(COALESCE(o.availability,'')) LIKE '%currently unavailable%' OR LOWER(COALESCE(o.availability,'')) LIKE '%temporarily out of stock%' THEN 1 ELSE 0 END) AS unavailable
    FROM observations o JOIN scans s ON s.id=o.scan_id
    WHERE o.scan_id=? AND NOT EXISTS (
      SELECT 1 FROM excluded_products x WHERE x.keyword_id=s.keyword_id AND x.asin=o.asin
    )
  `).get(Number(scanId));
  summary.checked = Number(observations?.checked) || 0;
  summary.blocked = Number(observations?.blocked) || 0;
  summary.unavailable = Number(observations?.unavailable) || 0;
  for (const row of db.prepare(`
    SELECT o.asin, o.page_status, o.availability
    FROM observations o JOIN scans s ON s.id=o.scan_id
    WHERE o.scan_id=? AND NOT EXISTS (
      SELECT 1 FROM excluded_products x WHERE x.keyword_id=s.keyword_id AND x.asin=o.asin
    )
  `).all(Number(scanId))) {
    asins.checked.push(row.asin);
    const availability = String(row.availability || '').toLowerCase();
    if (row.page_status === 'blocked') asins.blocked.push(row.asin);
    if (row.page_status === 'unavailable' || availability.includes('currently unavailable') || availability.includes('temporarily out of stock')) asins.unavailable.push(row.asin);
  }
  summary.asins = asins;
  return summary;
}

export function productHistory(db, keywordId, asin) {
  const cleanAsin = String(asin || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin)) throw new Error('ASIN格式不正确');
  const observations = db.prepare(`
    SELECT s.id AS scan_id, s.provider, o.rank, o.title, o.url, o.image_url, o.price, o.brand, o.seller,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_id END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_id END) AS seller_id,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_url END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_url END) AS seller_url,
      CASE WHEN o.seller_source='amazon_page' OR p.seller_source='amazon_page' THEN 'amazon_page' END AS seller_source,
      o.page_status, o.availability, o.date_first_available, o.bullet_points, o.checked_at
    FROM observations o JOIN scans s ON s.id=o.scan_id LEFT JOIN products p ON p.asin=o.asin
    WHERE s.keyword_id=? AND o.asin=? AND s.status='completed'
    ORDER BY s.id DESC LIMIT 100
  `).all(Number(keywordId), cleanAsin);
  const events = db.prepare(`SELECT scan_id, event_type, from_value, to_value, created_at FROM events WHERE keyword_id=? AND asin=? ORDER BY id DESC LIMIT 100`)
    .all(Number(keywordId), cleanAsin);
  const observationIndex = new Map(observations.map((row, index) => [row.scan_id, index]));
  const changedField = { title_changed:'title', brand_changed:'brand', price_changed:'price', seller_changed:'seller', bullet_points_changed:'bullet_points' };
  const detailedEvents = events.map(event => {
    const field = changedField[event.event_type];
    const index = observationIndex.get(event.scan_id);
    if (!field || index == null) return event;
    const after = observations[index];
    const before = observations[index + 1];
    if (!before) return event;
    return { ...event, from_value:before[field] ?? event.from_value, to_value:after[field] ?? event.to_value };
  });
  const imageChanges = [];
  for (let index = 0; index < observations.length - 1; index++) {
    const after = observations[index];
    const before = observations[index + 1];
    if (!before.image_url || !after.image_url || imageIdentity(before.image_url) === imageIdentity(after.image_url)) continue;
    imageChanges.push({
      changed_at: after.checked_at,
      before_url: before.image_url,
      before_checked_at: before.checked_at,
      after_url: after.image_url,
      after_checked_at: after.checked_at
    });
  }
  return { asin: cleanAsin, observations, events:detailedEvents, imageChanges };
}

export function getVerifiedSeller(db, asin) {
  return db.prepare(`SELECT seller, seller_id, seller_url, seller_source FROM products WHERE asin=? AND seller_source='amazon_page' AND seller_id IS NOT NULL AND seller_id<>''`).get(String(asin || '').toUpperCase()) || null;
}

export function getSellerCandidate(db, asin) {
  const row = db.prepare(`
    SELECT o.seller, o.seller_id, o.seller_url, o.seller_source
    FROM observations o JOIN scans s ON s.id=o.scan_id
    WHERE o.asin=? AND s.status='completed' AND o.seller_id IS NOT NULL AND o.seller_id<>''
    ORDER BY s.id DESC LIMIT 1
  `).get(String(asin || '').toUpperCase());
  if (!row) return null;
  if (row.seller_id === 'ATVPDKIKX0DER' && !/^Amazon(?:\.com)?$/i.test(String(row.seller || '').trim())) return null;
  return row;
}

export function saveVerifiedSeller(db, asin, seller) {
  const cleanAsin = String(asin || '').toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(cleanAsin) || !seller?.seller_id) return null;
  db.prepare(`UPDATE products SET seller=COALESCE(?,seller), seller_id=?, seller_url=?, seller_source='amazon_page' WHERE asin=?`)
    .run(seller.seller || null, seller.seller_id, seller.seller_url || null, cleanAsin);
  return getVerifiedSeller(db, cleanAsin);
}

export function exportRows(db, keywordId) {
  const scan = db.prepare(`SELECT id FROM scans WHERE keyword_id=? AND status='completed' ORDER BY id DESC LIMIT 1`).get(keywordId);
  return scan ? db.prepare(`
    SELECT o.*, p.first_seen AS first_monitored_at,
      COALESCE(o.date_first_available, p.date_first_available) AS date_first_available,
      COALESCE(o.date_source, p.date_source) AS date_source,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_id END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_id END) AS seller_id,
      COALESCE(CASE WHEN o.seller_source='amazon_page' THEN o.seller_url END, CASE WHEN p.seller_source='amazon_page' THEN p.seller_url END) AS seller_url,
      CASE WHEN o.seller_source='amazon_page' OR p.seller_source='amazon_page' THEN 'amazon_page' END AS seller_source
    FROM observations o LEFT JOIN products p ON p.asin=o.asin
    WHERE o.scan_id=? AND NOT EXISTS (
      SELECT 1 FROM excluded_products e WHERE e.keyword_id=? AND e.asin=o.asin
    ) ORDER BY o.rank
  `).all(scan.id, keywordId) : [];
}
