import test from 'node:test';
import assert from 'node:assert/strict';
import { _test, parseProductPage } from '../src/providers.mjs';

test('extracts Amazon search cards', () => {
  const html = `<div data-component-type="s-search-result" data-asin="B0ABCDEFGH"><h2><a><span>Test &amp; Product</span></a></h2><img class="s-image" src="https://img/x.jpg"><span class="a-offscreen">$19.99</span><i aria-label="4.5 out of 5 stars"></i><span class="a-size-base s-underline-text">1,234</span></div>`;
  const rows = _test.extractSearchCards(html, 'www.amazon.com');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Test & Product');
  assert.equal(rows[0].review_count, 1234);
});

test('detects dog page and active product', () => {
  assert.equal(parseProductPage('B0ABCDEFGH', 'Sorry! We couldn\'t find that page', 404, 'www.amazon.com').page_status, 'dog');
  const active = parseProductPage('B0ABCDEFGH', `<span id='productTitle'>Example</span><a href='/sp?seller=A1234567890XYZ' id='sellerProfileTriggerId'>Seller A</a><a id='bylineInfo'>Brand: Demo</a><div id='availability'><span>In Stock</span></div>`, 200, 'www.amazon.com');
  assert.equal(active.page_status, 'active');
  assert.equal(active.seller, 'Seller A');
  assert.equal(active.seller_id, 'A1234567890XYZ');
  assert.equal(active.seller_url, 'https://www.amazon.com/sp?seller=A1234567890XYZ');
});

test('extracts Date First Available when Amazon exposes it', () => {
  const html = `<span id='productTitle'>Example</span><table><tr><th>Date First Available</th><td>October 24, 2026</td></tr></table>`;
  const active = parseProductPage('B0ABCDEFGH', html, 200, 'www.amazon.com');
  assert.equal(active.date_first_available, 'October 24, 2026');
});

test('extracts Amazon root Best Sellers Rank', () => {
  const result = _test.extractBestSellerRank('<div><span>Best Sellers Rank:</span> #12,345 in Health &amp; Household (See Top 100)</div>');
  assert.deepEqual(result, { root_bs_rank:12345, root_bs_category:'Health & Household' });
});

test('extracts listing bullet points', () => {
  const html = `<div id="feature-bullets"><ul><li><span class="a-list-item"> First benefit </span></li><li><span class="a-list-item">Second &amp; benefit</span></li></ul></div>`;
  assert.deepEqual(_test.extractBulletPoints(html), ['First benefit', 'Second & benefit']);
});

test('uses merchantID when the seller link contains the Amazon marketplace id', () => {
  const html = `<span id="productTitle">Example</span><a id="sellerProfileTriggerId" href="/sp?seller=ATVPDKIKX0DER">LishengA</a><form><input name="merchantID" value="A1SELLER234567"></form>`;
  const row = parseProductPage('B0ABCDEFGH', html, 200, 'www.amazon.com');
  assert.equal(row.seller_id, 'A1SELLER234567');
  assert.equal(row.seller_source, 'amazon_merchant_id');
});

test('extracts the expected seller from other offers', () => {
  const html = `<div id="aod-offer-soldBy"><a href="/sp?seller=A1111111111111">Other</a></div><div><a href="/sp?seller=A2222222222222">LishengA</a></div>`;
  const row = _test.extractSellerFromOffers(html, 'www.amazon.com', 'LishengA');
  assert.equal(row.seller_id, 'A2222222222222');
});
