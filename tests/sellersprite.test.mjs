import test from 'node:test';
import assert from 'node:assert/strict';
import { _test } from '../src/sellersprite.mjs';

test('normalizes SellerSprite timestamps and ISO dates', () => {
  assert.equal(_test.normalizeDate(1710345600000), '2024-03-13');
  assert.equal(_test.normalizeDate('2025-01-02'), '2025-01-02');
  assert.equal(_test.normalizeDate(null), null);
});
