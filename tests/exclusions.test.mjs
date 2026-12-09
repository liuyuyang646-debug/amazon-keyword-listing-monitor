import test from 'node:test';
import assert from 'node:assert/strict';
import { addKeyword, completeScan, completeSellerCheck, dashboardData, excludeProduct, getAnnotation, getExcludedAsins, getPreviousSnapshot, listWatchedSellers, openDatabase, restoreProduct, saveAnnotation, startScan, unwatchSeller, updateKeyword, watchSeller } from '../src/db.mjs';

test('excludes and restores an ASIN for one keyword', () => {
  const db = openDatabase(':memory:');
  const keyword = addKeyword(db, 'example keyword');
  excludeProduct(db, keyword.id, 'B0ABC12345');
  assert.equal(getExcludedAsins(db, keyword.id).has('B0ABC12345'), true);
  restoreProduct(db, keyword.id, 'B0ABC12345');
  assert.equal(getExcludedAsins(db, keyword.id).has('B0ABC12345'), false);
});

test('saves product notes and keyword schedule settings', () => {
  const db = openDatabase(':memory:');
  const keyword = addKeyword(db, 'notes keyword');
  const updated = updateKeyword(db, keyword.id, { group_name:'粉底', schedule_enabled:true, schedule_hour:13 });
  assert.equal(updated.group_name, '粉底');
  assert.equal(updated.schedule_hour, 13);
  saveAnnotation(db, keyword.id, 'B0ABC12345', { owner:'测试负责人', tags:'重点', priority:'高风险', note:'测试备注' });
  assert.equal(getAnnotation(db, keyword.id, 'B0ABC12345').priority, '高风险');
});

test('watches and removes a seller', () => {
  const db = openDatabase(':memory:');
  watchSeller(db, { seller_id:'A1234567890XYZ', seller_name:'Example Seller' });
  assert.equal(listWatchedSellers(db).length, 1);
  unwatchSeller(db, 'A1234567890XYZ');
  assert.equal(listWatchedSellers(db).length, 0);
});

test('tracks seller store additions and disappearances', () => {
  const db = openDatabase(':memory:');
  watchSeller(db, { seller_id:'A1234567890XYZ', seller_name:'Example Seller' });
  const first = completeSellerCheck(db, 'A1234567890XYZ', [{ asin:'B0ABC12345', title:'One' }, { asin:'B0ABC12346', title:'Two' }], 'test', 100);
  assert.equal(first.new_count, 2);
  assert.equal(first.missing_count, 0);
  const second = completeSellerCheck(db, 'A1234567890XYZ', [{ asin:'B0ABC12346', title:'Two' }, { asin:'B0ABC12347', title:'Three' }], 'test', 100);
  assert.equal(second.new_count, 1);
  assert.equal(second.missing_count, 1);
  const watched = listWatchedSellers(db)[0];
  assert.equal(watched.last_product_count, 2);
  assert.equal(watched.last_new_count, 1);
});

test('does not report seller disappearances when the scan reaches its cap', () => {
  const db = openDatabase(':memory:');
  watchSeller(db, { seller_id:'A1234567890XYZ' });
  completeSellerCheck(db, 'A1234567890XYZ', [{ asin:'B0ABC12345' }, { asin:'B0ABC12346' }], 'test', 100);
  const capped = completeSellerCheck(db, 'A1234567890XYZ', [{ asin:'B0ABC12345' }], 'test', 1);
  assert.equal(capped.truncated, true);
  assert.equal(capped.missing_count, null);
  assert.equal(listWatchedSellers(db)[0].last_truncated, 1);
});

test('summarizes historical listing changes by links and events', () => {
  const db = openDatabase(':memory:');
  const keyword = addKeyword(db, 'history keyword');
  const original = { asin:'B0ABC12345', rank:1, title:'Original title', price:'$10.00', image_url:'https://images.example/one.jpg', bullet_points:'First point', page_status:'active' };
  const firstScan = startScan(db, keyword.id);
  completeScan(db, { scanId:firstScan, keywordId:keyword.id, provider:'test', currentRows:[original], missingRows:[], previousRows:[] });
  const changed = { ...original, title:'Changed title', price:'$12.00', image_url:'https://images.example/two.jpg', bullet_points:'Changed point' };
  const secondScan = startScan(db, keyword.id);
  completeScan(db, { scanId:secondScan, keywordId:keyword.id, provider:'test', currentRows:[changed], missingRows:[], previousRows:getPreviousSnapshot(db, keyword.id) });
  const summary = dashboardData(db, keyword.id).historicalChanges;
  for (const key of ['price_changed','title_changed','main_image_changed','bullet_points_changed']) {
    assert.equal(summary[key].event_count, 1);
    assert.equal(summary[key].product_count, 1);
    assert.deepEqual(summary[key].asins, ['B0ABC12345']);
  }
});

test('records the continuous start and latest confirmation time for anomalies', () => {
  const db = openDatabase(':memory:');
  const keyword = addKeyword(db, 'anomaly time keyword');
  const unavailable = { asin:'B0ABC12345', rank:1, title:'Unavailable item', page_status:'unavailable', availability:'Currently unavailable.' };
  const firstScan = startScan(db, keyword.id);
  completeScan(db, { scanId:firstScan, keywordId:keyword.id, provider:'test', currentRows:[unavailable], missingRows:[], previousRows:[] });
  db.prepare(`UPDATE observations SET checked_at='2026-11-25T01:04:00.000Z' WHERE scan_id=?`).run(firstScan);
  const secondScan = startScan(db, keyword.id);
  completeScan(db, { scanId:secondScan, keywordId:keyword.id, provider:'test', currentRows:[unavailable], missingRows:[], previousRows:getPreviousSnapshot(db, keyword.id) });
  const row = dashboardData(db, keyword.id).products[0];
  assert.equal(row.anomaly_times.unavailable.since, '2026-11-25T01:04:00.000Z');
  assert.ok(row.anomaly_times.unavailable.last_checked);
});
