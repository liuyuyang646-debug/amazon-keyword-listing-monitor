import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeListingDate } from '../src/date-format.mjs';

test('英文日期统一为阿拉伯数字', () => {
  assert.equal(normalizeListingDate('January 22, 2026'), '2026-01-22');
});

test('中文和斜杠日期统一补零', () => {
  assert.equal(normalizeListingDate('2026年1月2日'), '2026-01-02');
  assert.equal(normalizeListingDate('2026/9/7'), '2026-09-07');
});
