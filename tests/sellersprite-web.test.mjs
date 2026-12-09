import test from 'node:test';
import assert from 'node:assert/strict';
import { _test } from '../src/sellersprite-web.mjs';

test('卖家精灵毫秒时间戳转日期', () => {
  assert.equal(_test.normalizeDate(1735689600000), '2025-01-01');
});

test('卖家精灵秒时间戳转日期', () => {
  assert.equal(_test.normalizeDate(1735689600), '2025-01-01');
});

test('从嵌套响应提取上架日期', () => {
  assert.equal(_test.findAvailableDate({ code:'OK', data:{ product:{ availableDate:1735689600000 } } }), '2025-01-01');
});
