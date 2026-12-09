const state = { keywords: [], selectedId: null, settings: null, poll: null, dashboard: null, productFilter: 'all', sellerFilter: 'all', productSort: 'rank', productSearch: '', minPrice: null, maxPrice: null, dateRange: 'all', summaryFilter: null, visibleProducts: [], selectedAsins: new Set() };
const $ = id => document.getElementById(id);

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { 'content-type': 'application/json' }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

function toast(message) {
  const el = $('toast'); el.textContent = message; el.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.hidden = true, 3200);
}

function formatTime(value) {
  if (!value) return '尚未扫描';
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatExactTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatListingDate(value) {
  if (!value) return '未提供';
  const text = String(value).trim();
  const numeric = text.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (numeric) return `${numeric[1]}-${String(numeric[2]).padStart(2,'0')}-${String(numeric[3]).padStart(2,'0')}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

function originalAmazonImage(value) {
  return String(value || '').replace(/\._[^.]+_\./, '.');
}

function openImagePreview(imageUrl, title = '历史主图') {
  const originalUrl = originalAmazonImage(imageUrl);
  const image = $('imagePreviewImage');
  $('imagePreviewTitle').textContent = title;
  $('imagePreviewError').hidden = true;
  image.hidden = false;
  image.alt = `${title}大图预览`;
  image.src = originalUrl;
  $('imagePreviewOriginal').href = originalUrl;
  $('imagePreviewDialog').showModal();
}

function escapeHtml(value='') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function diffTokens(value) {
  return String(value || '').match(/[\p{Script=Han}]|[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]+/gu) || [];
}

function renderValueDiff(beforeValue, afterValue) {
  const before = diffTokens(beforeValue || '无');
  const after = diffTokens(afterValue || '无');
  const rows = Array.from({ length:before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) rows[i][j] = before[i] === after[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
  }
  const beforeHtml = [];
  const afterHtml = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      const token = escapeHtml(before[i]);
      beforeHtml.push(token); afterHtml.push(token); i++; j++;
    } else if (rows[i + 1][j] >= rows[i][j + 1]) {
      beforeHtml.push(`<mark class="diff-removed">${escapeHtml(before[i++])}</mark>`);
    } else {
      afterHtml.push(`<mark class="diff-added">${escapeHtml(after[j++])}</mark>`);
    }
  }
  while (i < before.length) beforeHtml.push(`<mark class="diff-removed">${escapeHtml(before[i++])}</mark>`);
  while (j < after.length) afterHtml.push(`<mark class="diff-added">${escapeHtml(after[j++])}</mark>`);
  return { before:beforeHtml.join(''), after:afterHtml.join('') };
}

async function loadKeywords(selectNewest = false) {
  state.keywords = await api('/api/keywords');
  if (selectNewest && state.keywords[0]) state.selectedId = state.keywords[0].id;
  if (!state.keywords.some(keyword => keyword.id === state.selectedId)) state.selectedId = state.keywords[0]?.id ?? null;
  $('keywordList').innerHTML = state.keywords.length ? state.keywords.map(k => `<div class="keyword-item ${k.id===state.selectedId?'active':''} ${k.enabled?'':'paused'}" data-id="${k.id}"><strong>${escapeHtml(k.keyword)}${k.enabled?'':'<span class="paused-label">已暂停</span>'}</strong>${k.group_name?`<em class="keyword-group">${escapeHtml(k.group_name)}</em>`:''}<span>${k.last_scan_at ? `${k.last_count ?? 0}个链接 · ${formatTime(k.last_scan_at)}` : '尚未扫描'}</span></div>`).join('') : '<div class="empty">尚未添加搜索词</div>';
  document.querySelectorAll('.keyword-item').forEach(el => el.onclick = () => selectKeyword(Number(el.dataset.id)));
  if (state.selectedId) await loadDashboard();
  else { $('dashboard').hidden = true; $('emptyState').hidden = false; }
}

async function selectKeyword(id) {
  state.selectedId = id;
  state.sellerFilter = 'all';
  state.productFilter = 'all';
  state.productSort = 'rank';
  state.productSearch = '';
  state.minPrice = null;
  state.maxPrice = null;
  state.dateRange = 'all';
  state.summaryFilter = null;
  state.selectedAsins.clear();
  $('productSearch').value = '';
  $('minPrice').value = '';
  $('maxPrice').value = '';
  $('dateRange').value = 'all';
  await loadKeywords();
}

const eventNames = { new_listing:'发现新上架', returned_to_keyword:'重新进入搜索结果', missing_from_keyword:'从搜索结果消失', dog:'链接变狗', restored:'链接恢复', seller_changed:'卖家变更', title_changed:'标题变更', brand_changed:'品牌变更', price_changed:'价格变更', main_image_changed:'主图变更', bullet_points_changed:'五点描述变更' };
const dateSourceNames = { amazon:'亚马逊公开日期', sellersprite:'卖家精灵官方接口', sellersprite_web:'卖家精灵网页登录', historical:'历史已确认日期' };

function isBlockedProduct(product) {
  return product.page_status === 'blocked' || /验证码|访问受限|captcha|access denied/i.test(product.availability || '');
}

function isInStockProduct(product) {
  return product.page_status === 'active' && /\bin stock\b|有货|现货/i.test(product.availability || '');
}

function isUnavailableProduct(product) {
  return product.page_status === 'unavailable' || /currently unavailable|temporarily out of stock|currently not available|not available for purchase|暂时缺货|当前无货|不可售|无法购买/i.test(product.availability || '');
}

function productSeller(product) {
  return String(product.seller || '').trim() || '未识别卖家';
}

const amazonDomains = { US:'www.amazon.com', CA:'www.amazon.ca', UK:'www.amazon.co.uk', DE:'www.amazon.de', FR:'www.amazon.fr', IT:'www.amazon.it', ES:'www.amazon.es', JP:'www.amazon.co.jp' };

function sellerDestination(product) {
  const domain = amazonDomains[state.settings?.marketplace] || amazonDomains.US;
  const sellerId = String(product.seller_id || '').trim();
  if (sellerId) return { url:`https://${domain}/s?me=${encodeURIComponent(sellerId)}`, label:'进入店铺', exact:true, title:'已取得准确 Seller ID，直接进入卖家店铺' };
  const seller = String(product.seller || '').trim();
  if (seller && seller !== '未识别' && seller !== '未识别卖家') return { url:`/api/seller-store?asin=${encodeURIComponent(product.asin)}`, label:'查找店铺', exact:false, title:'尚无可靠 Seller ID；系统先尝试解析，失败时打开商品页查找销售方' };
  return null;
}

function sellerCell(product) {
  const seller = escapeHtml(product.seller || '未识别');
  const destination = sellerDestination(product);
  if (!destination) return seller;
  return `${seller}<div class="seller-actions"><a class="seller-store-link ${destination.exact ? '' : 'seller-store-pending'}" href="${escapeHtml(destination.url)}" target="_blank" rel="noreferrer" title="${escapeHtml(destination.title)}">${destination.label}</a>${destination.exact ? '' : `<small class="seller-link-note">未取得Seller ID</small><button class="manual-seller-id" data-asin="${product.asin}" data-seller="${escapeHtml(product.seller || '')}" title="从亚马逊卖家页面网址复制 seller= 后面的字符">录入Seller ID</button>`}</div>`;
}

function trustBadges(product) {
  const sellerTrust = product.seller_source === 'amazon_page' ? '<span class="trust-badge verified">卖家已核验</span>' : '<span class="trust-badge pending">卖家待核验</span>';
  const priceTrust = product.price ? (state.settings?.marketplace === 'US' && !/CNY|CN¥|￥|¥/i.test(product.price) ? '<span class="trust-badge verified">美元价格</span>' : '<span class="trust-badge pending">价格待确认</span>') : '<span class="trust-badge pending">价格缺失</span>';
  return `${sellerTrust}${priceTrust}`;
}

function annotationBadge(product) {
  if (!product.note && !product.tags && !product.owner && (!product.priority || product.priority === '普通')) return '';
  return `<div class="annotation-summary ${product.priority === '高风险' ? 'high-risk' : ''}">${escapeHtml(product.priority || '普通')}${product.owner?` · ${escapeHtml(product.owner)}`:''}${product.tags?` · ${escapeHtml(product.tags)}`:''}</div>`;
}

function updateBatchToolbar() {
  $('selectedCount').textContent = state.selectedAsins.size;
  $('batchToolbar').hidden = state.selectedAsins.size === 0;
  const visibleAsins = state.visibleProducts.map(row => row.asin);
  $('selectAllProducts').checked = visibleAsins.length > 0 && visibleAsins.every(asin => state.selectedAsins.has(asin));
  $('selectAllProducts').indeterminate = visibleAsins.some(asin => state.selectedAsins.has(asin)) && !$('selectAllProducts').checked;
}

function matchesProductStatus(product, filter) {
  if (filter === 'all') return true;
  if (filter === 'current') return product.rank != null;
  if (filter === 'blocked') return isBlockedProduct(product);
  if (filter === 'active') return product.rank != null && ['active','unavailable'].includes(product.page_status) && !isBlockedProduct(product);
  if (filter === 'in_stock') return isInStockProduct(product);
  if (filter === 'page_online') return product.rank != null && product.page_status === 'active' && !isInStockProduct(product) && !isUnavailableProduct(product);
  if (filter === 'unavailable') return isUnavailableProduct(product);
  if (filter === 'missing') return product.rank == null && product.page_status !== 'dog' && !isBlockedProduct(product);
  if (filter === 'dog') return product.page_status === 'dog';
  if (filter === 'unknown') return !['active','dog','blocked'].includes(product.page_status) && product.rank != null;
  return true;
}

function productPrice(product) {
  const match = String(product.price || '').replaceAll(',', '').match(/\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function displayPrice(product) {
  const raw = String(product.price || '').trim();
  if (!raw) return '—';
  if (state.settings?.marketplace === 'US' && /^\d+(?:\.\d+)?$/.test(raw)) return `$${Number(raw).toFixed(2)}`;
  return raw;
}

function productDate(product) {
  if (!product.date_first_available) return null;
  const value = Date.parse(product.date_first_available);
  return Number.isNaN(value) ? null : value;
}

function matchesAdvancedFilters(product) {
  const query = state.productSearch.trim().toLowerCase();
  if (query && ![product.asin, product.title, product.brand, product.seller, product.note, product.tags, product.owner].some(value => String(value || '').toLowerCase().includes(query))) return false;
  const price = productPrice(product);
  if (state.minPrice != null && (price == null || price < state.minPrice)) return false;
  if (state.maxPrice != null && (price == null || price > state.maxPrice)) return false;
  if (state.dateRange === 'missing') return !product.date_first_available;
  if (state.dateRange !== 'all') {
    const date = productDate(product);
    if (date == null) return false;
    const cutoff = Date.now() - Number(state.dateRange) * 86400000;
    if (date < cutoff) return false;
  }
  return true;
}

function filteredProducts(all) {
  return sortProducts(all.filter(product => matchesProductStatus(product, state.productFilter)
    && (state.sellerFilter === 'all' || productSeller(product) === state.sellerFilter)
    && matchesAdvancedFilters(product)
    && (!state.summaryFilter || state.summaryFilter.asins.has(product.asin))), state.productSort);
}

function displayProductStatus(product) {
  return product.page_status === 'dog' ? ['dog','页面不存在']
    : isBlockedProduct(product) ? ['blocked','验证码/访问受限']
      : product.rank == null ? ['missing','搜索消失']
        : isUnavailableProduct(product) ? ['unavailable','商品不可售']
          : product.page_status === 'active' ? ['active','在线'] : [product.page_status || 'unknown',product.availability || '未知'];
}

function secondaryProductStatus(product) {
  if (product.rank == null && isUnavailableProduct(product)) return '<span class="status unavailable secondary-status">商品不可售</span>';
  return '';
}

function anomalyTimeNotes(product) {
  const labels = { dog:'页面不存在', unavailable:'商品不可售', missing:'搜索消失', blocked:'访问受限' };
  const notes = Object.entries(labels).flatMap(([type, label]) => {
    const time = product.anomaly_times?.[type];
    return time ? [`<span><b>${label}</b>：${formatExactTime(time.since)}起<br>本次确认：${formatExactTime(time.last_checked)}</span>`] : [];
  });
  return notes.length ? `<div class="auto-anomaly-notes"><strong>自动异常备注</strong><div>${notes.join('')}</div></div>` : '';
}

function sortProducts(products, sort) {
  const rows = products.map((product, index) => ({ product, index }));
  const compareNullable = (left, right, direction) => {
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    return (left - right) * direction;
  };
  rows.sort((left, right) => {
    let result = 0;
    if (sort === 'date_desc') result = compareNullable(productDate(left.product), productDate(right.product), -1);
    else if (sort === 'date_asc') result = compareNullable(productDate(left.product), productDate(right.product), 1);
    else if (sort === 'price_desc') result = compareNullable(productPrice(left.product), productPrice(right.product), -1);
    else if (sort === 'price_asc') result = compareNullable(productPrice(left.product), productPrice(right.product), 1);
    else result = compareNullable(left.product.rank, right.product.rank, 1);
    return result || left.index - right.index;
  });
  return rows.map(row => row.product);
}

function renderProducts() {
  if (!state.dashboard) return;
  const all = state.dashboard.products || [];
  const sellerCounts = new Map();
  for (const product of all) sellerCounts.set(productSeller(product), (sellerCounts.get(productSeller(product)) || 0) + 1);
  const sellers = [...sellerCounts.keys()].sort((left, right) => sellerCounts.get(right) - sellerCounts.get(left) || left.localeCompare(right, 'zh-CN'));
  $('productSellerFilter').innerHTML = `<option value="all">全部卖家（${all.length}）</option>${sellers.map(seller => `<option value="${escapeHtml(seller)}">${escapeHtml(seller)}（${sellerCounts.get(seller)}）</option>`).join('')}`;
  if (state.sellerFilter !== 'all' && !sellers.includes(state.sellerFilter)) state.sellerFilter = 'all';
  const products = filteredProducts(all);
  state.visibleProducts = products;
  $('productFilterLabel').textContent = `显示 ${products.length} / ${all.length} 条`;
  $('productSellerFilter').value = state.sellerFilter;
  $('productStatusFilter').value = state.productFilter;
  for (const [id, filter] of [['totalStat','current'],['dogStat','dog'],['unavailableStat','unavailable'],['missingStat','missing'],['blockedStat','blocked']]) {
    $(id).classList.toggle('active', state.productFilter === filter);
  }
  $('productSort').value = state.productSort;
  $('clearProductFilter').hidden = state.productFilter === 'all' && state.sellerFilter === 'all' && state.productSort === 'rank' && !state.productSearch && state.minPrice == null && state.maxPrice == null && state.dateRange === 'all' && !state.summaryFilter;
  $('productRows').innerHTML = products.length ? products.map(p => {
    const displayStatus = displayProductStatus(p);
    const amazonDate = escapeHtml(formatListingDate(p.date_first_available));
    const dateSource = p.date_first_available ? (dateSourceNames[p.date_source] || '已采集日期') : '亚马逊未公开';
    const monitored = p.first_monitored_at ? formatTime(p.first_monitored_at) : '—';
    const bsr = p.root_bs_rank ? `#${Number(p.root_bs_rank).toLocaleString('en-US')}` : '未获取';
    const anomalyNote = anomalyTimeNotes(p);
    return `<tr class="${anomalyNote ? 'has-anomaly-note' : ''}"><td><input class="product-select" type="checkbox" data-asin="${p.asin}" ${state.selectedAsins.has(p.asin)?'checked':''}></td><td>${p.rank ?? '—'}</td><td><div class="product-cell">${p.image_url?`<img src="${escapeHtml(p.image_url)}" alt="" width="56" height="56" loading="lazy" decoding="async">`:''}<div><a href="${escapeHtml(p.url)}" target="_blank" rel="noreferrer">${escapeHtml(p.title || p.asin)}</a><div class="asin">${p.asin}</div>${annotationBadge(p)}<button class="exclude-button" data-asin="${p.asin}">剔除链接</button><button class="history-button" data-asin="${p.asin}">历史记录</button><button class="annotation-button" data-asin="${p.asin}">备注</button></div></div></td><td>${escapeHtml(p.brand || '未识别')}</td><td>${sellerCell(p)}<button class="watch-seller-button" data-asin="${p.asin}" data-seller="${escapeHtml(p.seller || '')}">监控卖家</button></td><td>${escapeHtml(displayPrice(p))}<div class="trust-list">${trustBadges(p)}</div></td><td><strong>${escapeHtml(bsr)}</strong><div class="asin">${escapeHtml(p.root_bs_category || '')}</div></td><td><strong>${amazonDate}</strong><div class="asin">${dateSource}</div><div class="asin">首次监测：${monitored}</div></td><td><span class="status ${displayStatus[0]}">${displayStatus[1]}</span>${secondaryProductStatus(p)}<div class="asin">${escapeHtml(p.availability || '')}</div></td></tr>${anomalyNote ? `<tr class="anomaly-note-row"><td></td><td></td><td colspan="7">${anomalyNote}</td></tr>` : ''}`;
  }).join('') : '<tr><td colspan="9" class="empty">当前筛选下暂无数据</td></tr>';
  document.querySelectorAll('.product-select').forEach(input => input.onchange = () => { input.checked ? state.selectedAsins.add(input.dataset.asin) : state.selectedAsins.delete(input.dataset.asin); updateBatchToolbar(); });
  document.querySelectorAll('.exclude-button').forEach(button => button.onclick = async () => {
    try {
      await api('/api/exclusions', { method:'POST', body:JSON.stringify({ keywordId:state.selectedId, asin:button.dataset.asin }) });
      toast(`已剔除 ${button.dataset.asin}`);
      await loadKeywords();
    } catch (error) { toast(error.message); }
  });
  document.querySelectorAll('.history-button').forEach(button => button.onclick = () => openProductHistory(button.dataset.asin));
  document.querySelectorAll('.annotation-button').forEach(button => button.onclick = () => openAnnotation(button.dataset.asin));
  document.querySelectorAll('.watch-seller-button').forEach(button => button.onclick = () => watchProductSeller(button.dataset.asin, button.dataset.seller));
  document.querySelectorAll('.manual-seller-id').forEach(button => button.onclick = () => setManualSellerId(button.dataset.asin, button.dataset.seller));
  updateBatchToolbar();
}

async function setManualSellerId(asin, sellerName) {
  const input = prompt(`请先打开该商品页，点击“Sold by / 销售方：${sellerName || '卖家名称'}”。\n复制卖家页面完整网址，或复制网址中 seller= 后面的 Seller ID，粘贴到这里：`);
  if (!input) return;
  try {
    await api('/api/seller-id', { method:'PUT', body:JSON.stringify({ asin, sellerIdOrUrl:input, sellerName }) });
    await loadDashboard(); toast('Seller ID 已保存，现在可以直接进入店铺');
  } catch (error) { toast(error.message); }
}

function renderExclusions() {
  const exclusions = state.dashboard?.exclusions || [];
  $('excludedCount').textContent = `${exclusions.length}条`;
  $('excludedRows').innerHTML = exclusions.length ? exclusions.map(item => `<div class="excluded-row"><div><strong>${escapeHtml(item.title || item.asin)}</strong><span>${item.asin} · ${formatTime(item.created_at)}</span></div><button class="restore-button secondary" data-asin="${item.asin}">恢复</button></div>`).join('') : '<div class="empty">暂无剔除链接</div>';
  document.querySelectorAll('.restore-button').forEach(button => button.onclick = async () => {
    try {
      await api('/api/exclusions', { method:'DELETE', body:JSON.stringify({ keywordId:state.selectedId, asin:button.dataset.asin }) });
      toast(`已恢复监控 ${button.dataset.asin}`);
      await loadKeywords();
    } catch (error) { toast(error.message); }
  });
}

function renderScanSummary(summary) {
  const container = $('scanSummary');
  if (!summary) { container.hidden = true; return; }
  const items = [
    ['本次检查', summary.checked], ['新增链接', summary.new_listing], ['搜索消失', summary.missing_from_keyword],
    ['价格变化', summary.price_changed], ['标题变化', summary.title_changed], ['卖家变化', summary.seller_changed],
    ['主图变化', summary.main_image_changed], ['页面不存在', summary.dog], ['商品不可售', summary.unavailable], ['受限无法检查', summary.blocked]
  ];
  container.innerHTML = items.map(([label, value], index) => {
    const key = ['checked','new_listing','missing_from_keyword','price_changed','title_changed','seller_changed','main_image_changed','dog','unavailable','blocked'][index];
    const active = state.summaryFilter?.key === key ? ' active' : '';
    const disabled = Number(value) ? '' : ' disabled';
    return `<button type="button" class="summary-chip summary-filter${index && value ? ' changed' : ''}${active}" data-summary-key="${key}"${disabled}>${label}：<strong>${Number(value)||0}</strong></button>`;
  }).join('');
  container.querySelectorAll('.summary-filter').forEach(button => button.onclick = () => {
    const key = button.dataset.summaryKey;
    if (state.summaryFilter?.key === key) state.summaryFilter = null;
    else {
      state.summaryFilter = { key, asins:new Set(summary.asins?.[key] || []) };
      state.productFilter = 'all'; state.sellerFilter = 'all';
      state.productSearch = ''; state.minPrice = null; state.maxPrice = null; state.dateRange = 'all';
      $('productSearch').value = ''; $('minPrice').value = ''; $('maxPrice').value = ''; $('dateRange').value = 'all';
    }
    renderScanSummary(summary); renderProducts(); loadDashboardSellerSelection();
  });
  container.hidden = false;
}

function renderHistoricalChangeSummary(summary = {}) {
  const entries = [
    ['price_changed','历史价格变化'], ['title_changed','历史标题变化'],
    ['main_image_changed','历史主图变化'], ['bullet_points_changed','历史五点变化']
  ];
  const container = $('historicalChangeSummary');
  container.innerHTML = entries.map(([key, label]) => {
    const item = summary[key] || { event_count:0, product_count:0, asins:[] };
    const active = state.summaryFilter?.key === `historical_${key}` ? ' active' : '';
    return `<button type="button" class="historical-change-card${active}" data-history-key="${key}" title="点击查看历史上发生过${label.replace('历史','')}的链接"><span>${label}</span><strong>${item.product_count || 0}</strong><small>${item.event_count || 0}次变化 · ${item.product_count || 0}个链接</small></button>`;
  }).join('');
  container.querySelectorAll('.historical-change-card').forEach(button => button.onclick = () => {
    const key = button.dataset.historyKey;
    const filterKey = `historical_${key}`;
    if (state.summaryFilter?.key === filterKey) state.summaryFilter = null;
    else {
      state.summaryFilter = { key:filterKey, asins:new Set(summary[key]?.asins || []) };
      state.productFilter = 'all'; state.sellerFilter = 'all'; state.productSearch = '';
      state.minPrice = null; state.maxPrice = null; state.dateRange = 'all';
      $('productSearch').value = ''; $('minPrice').value = ''; $('maxPrice').value = ''; $('dateRange').value = 'all';
    }
    renderHistoricalChangeSummary(summary); renderProducts(); loadDashboardSellerSelection();
  });
}

async function openProductHistory(asin) {
  try {
    const history = await api(`/api/product-history?keywordId=${state.selectedId}&asin=${encodeURIComponent(asin)}`);
    $('historyTitle').textContent = `${asin} 历史记录`;
    $('historySubtitle').textContent = `共 ${history.observations.length} 次扫描记录`;
    $('historyImageChanges').innerHTML = history.imageChanges?.length ? `<h3>主图变更对比</h3>${history.imageChanges.map((change, index) => `
      <section class="image-change-card">
        <div class="image-change-title">第 ${index + 1} 次变更 · ${formatTime(change.changed_at)}</div>
        <div class="image-compare-grid">
          <figure><figcaption>变更前 <span>${formatTime(change.before_checked_at)}</span></figcaption><a href="${escapeHtml(originalAmazonImage(change.before_url))}" target="_blank" rel="noreferrer"><img class="history-compare-image" src="${escapeHtml(change.before_url)}" alt="变更前主图" width="480" height="220" loading="lazy" decoding="async"></a><div class="image-error" hidden>原图已失效</div></figure>
          <div class="compare-arrow">→</div>
          <figure><figcaption>变更后 <span>${formatTime(change.after_checked_at)}</span></figcaption><a href="${escapeHtml(originalAmazonImage(change.after_url))}" target="_blank" rel="noreferrer"><img class="history-compare-image" src="${escapeHtml(change.after_url)}" alt="变更后主图" width="480" height="220" loading="lazy" decoding="async"></a><div class="image-error" hidden>原图已失效</div></figure>
        </div>
      </section>`).join('')}` : '';
    $('historyImageChanges').querySelectorAll('.history-compare-image').forEach(image => image.addEventListener('error', () => {
      image.closest('a').hidden = true;
      image.closest('figure').querySelector('.image-error').hidden = false;
    }));
    $('historyEvents').innerHTML = history.events.length ? `<div class="diff-legend"><span><i class="removed"></i>红色：删除或被替换</span><span><i class="added"></i>绿色：新增或替换后</span></div>${history.events.slice(0, 30).map(event => {
      const diff = renderValueDiff(event.from_value, event.to_value);
      return `<article class="change-detail"><div><strong>${escapeHtml(eventNames[event.event_type] || event.event_type)}</strong><span>${formatTime(event.created_at)}</span></div>${event.from_value||event.to_value?`<div class="change-values"><span><small>变更前</small>${diff.before}</span><b>→</b><span><small>变更后</small>${diff.after}</span></div>`:''}</article>`;
    }).join('')}` : '<span class="empty">暂无属性变化记录</span>';
    $('historyRows').innerHTML = history.observations.length ? history.observations.map(row => {
      const status = displayProductStatus(row);
      const imageTitle = `${formatExactTime(row.checked_at)} · ${row.title || row.asin || '历史主图'}`;
      return `<tr><td>${formatTime(row.checked_at)}<div class="asin">${escapeHtml(row.provider || '')}</div></td><td>${row.rank ?? '—'}</td><td>${escapeHtml(displayPrice(row))}</td><td>${sellerCell(row)}</td><td><span class="status ${status[0]}">${status[1]}</span><div class="asin">${escapeHtml(row.availability || '')}</div></td><td><div class="history-product-cell">${row.image_url?`<button type="button" class="history-image-button" data-image-url="${escapeHtml(row.image_url)}" data-image-title="${escapeHtml(imageTitle)}" aria-label="查看本次扫描的商品主图"><img class="history-thumb" src="${escapeHtml(row.image_url)}" alt="" width="64" height="64" loading="lazy" decoding="async"><span>查看大图</span></button>`:''}<span>${escapeHtml(row.title || '—')}</span></div></td></tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">暂无历史记录</td></tr>';
    $('historyRows').querySelectorAll('.history-image-button').forEach(button => button.onclick = () => openImagePreview(button.dataset.imageUrl, button.dataset.imageTitle));
    $('historyDialog').showModal();
  } catch (error) { toast(error.message); }
}

function loadDashboardSellerSelection() {
  document.querySelectorAll('.seller-row.clickable').forEach(row => {
    row.classList.toggle('selected', state.sellerFilter !== 'all' && row.dataset.seller === state.sellerFilter);
  });
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function downloadRowsCsv(rows, suffix = '当前筛选') {
  const columns = [
    ['排名','rank'], ['ASIN','asin'], ['标题','title'], ['品牌','brand'], ['卖家','seller'],
    ['价格','price'], ['Seller ID','seller_id'], ['卖家主页','seller_url'], ['上架时间','date_first_available'], ['状态','page_status'],
    ['库存信息','availability'], ['首次监测','first_monitored_at'], ['链接','url']
  ];
  const body = '\ufeff' + [columns.map(([label]) => csvEscape(label)).join(','), ...rows.map(row => columns.map(([, key]) => csvEscape(key === 'price' ? displayPrice(row) : row[key])).join(','))].join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([body], { type:'text/csv;charset=utf-8' }));
  link.download = `${state.dashboard?.keyword?.keyword || 'amazon-monitor'}-${suffix}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function downloadFilteredCsv() { downloadRowsCsv(state.visibleProducts); }

async function openAnnotation(asin) {
  try {
    const value = await api(`/api/annotation?keywordId=${state.selectedId}&asin=${encodeURIComponent(asin)}`);
    $('annotationTitle').textContent = `${asin} 备注`;
    $('annotationAsin').value = asin; $('annotationOwner').value = value.owner || ''; $('annotationTags').value = value.tags || '';
    $('annotationPriority').value = value.priority || '普通'; $('annotationNote').value = value.note || '';
    $('annotationDialog').showModal();
  } catch (error) { toast(error.message); }
}

async function watchProductSeller(asin, sellerName) {
  try {
    const seller = await api(`/api/seller-store?asin=${encodeURIComponent(asin)}&format=json`);
    await api('/api/watched-sellers', { method:'POST', body:JSON.stringify({ seller_id:seller.seller_id, seller_name:seller.seller || sellerName }) });
    toast(`已监控卖家 ${seller.seller || sellerName}`);
  } catch (error) { toast(error.message); }
}

function renderScanAttempt(data) {
  const notice = $('scanAttemptNotice');
  const attempt = data.latestAttempt;
  if (!attempt) { notice.hidden = true; return; }
  const failed = attempt.status === 'failed';
  notice.className = `scan-attempt-notice ${failed ? 'failed' : 'success'}`;
  notice.innerHTML = failed
    ? `<strong>最近一次扫描失败</strong><span>${formatTime(attempt.completed_at)} · ${escapeHtml(attempt.provider || '未知方式')} · ${escapeHtml(attempt.error || '未知错误')}</span><button class="mini" id="retryFailedScan">重新扫描</button>`
    : `<strong>最近扫描成功</strong><span>${formatTime(attempt.completed_at)} · ${escapeHtml(attempt.provider || '')} · ${attempt.result_count || 0}条结果</span>`;
  notice.hidden = false;
  if (failed) $('retryFailedScan').onclick = () => $('scanBtn').click();
}

function openKeywordManager() {
  const keyword = state.keywords.find(item => item.id === state.selectedId);
  if (!keyword) return;
  $('manageKeywordName').value = keyword.keyword;
  $('manageKeywordEnabled').checked = Boolean(keyword.enabled);
  $('manageKeywordGroup').value = keyword.group_name || '';
  $('manageScheduleEnabled').checked = Boolean(keyword.schedule_enabled);
  $('manageScheduleHour').value = keyword.schedule_hour ?? '';
  $('keywordDialog').showModal();
}

async function loadDashboard() {
  const data = await api(`/api/dashboard?keywordId=${state.selectedId}`);
  state.dashboard = data;
  const validAsins = new Set((data.products || []).map(row => row.asin));
  for (const asin of state.selectedAsins) if (!validAsins.has(asin)) state.selectedAsins.delete(asin);
  $('emptyState').hidden = true; $('dashboard').hidden = false;
  $('keywordTitle').textContent = data.keyword.keyword;
  $('lastScan').textContent = data.scan ? `上次扫描：${formatTime(data.scan.completed_at)} · ${data.scan.provider}` : '尚未扫描，请点击“立即扫描”';
  renderScanAttempt(data);
  const current = data.products.filter(p => p.rank != null);
  $('totalCount').textContent = current.length;
  $('sellerCount').textContent = data.sellers.filter(s => s.seller !== '未识别卖家').length;
  $('dogCount').textContent = data.products.filter(p => p.page_status === 'dog').length;
  $('unavailableCount').textContent = data.products.filter(isUnavailableProduct).length;
  $('missingCount').textContent = data.products.filter(p => matchesProductStatus(p, 'missing')).length;
  $('blockedCount').textContent = data.products.filter(isBlockedProduct).length;
  renderHistoricalChangeSummary(data.historicalChanges);
  renderScanSummary(data.scanSummary);
  renderProducts();
  renderExclusions();
  $('sellerRows').innerHTML = data.sellers.length ? data.sellers.map(s => `<div class="seller-row clickable ${state.sellerFilter===s.seller?'selected':''}" data-seller="${escapeHtml(s.seller)}" title="点击只查看该卖家"><span>${escapeHtml(s.seller)}</span><strong>${s.product_count}</strong></div>`).join('') : '<div class="empty">扫描后显示</div>';
  document.querySelectorAll('.seller-row.clickable').forEach(row => row.onclick = () => {
    state.sellerFilter = row.dataset.seller;
    renderProducts();
    loadDashboardSellerSelection();
  });
  $('eventRows').innerHTML = data.events.length ? data.events.map(e => `<div class="event"><strong>${eventNames[e.event_type] || e.event_type} · ${e.asin}</strong><span>${formatTime(e.created_at)}${e.from_value?` · ${escapeHtml(e.from_value)} → ${escapeHtml(e.to_value||'')}`:''}</span></div>`).join('') : '<div class="empty">第二次扫描后开始记录变化</div>';
}

async function loadSettings() {
  state.settings = await api('/api/settings');
  const s = state.settings;
  const badge = $('providerBadge');
  badge.textContent = s.provider === 'direct' ? '完全免费直抓' : s.tokenConfigured ? `本月接口计数 ${s.apiUsage}/${s.api_monthly_cap} · 每月1日重置` : '未配置接口 · 将直抓';
  const form = $('settingsForm');
  for (const key of ['marketplace','provider','max_pages','max_products','api_monthly_cap','schedule_hour']) form.elements[key].value = s[key];
  form.elements.schedule_enabled.checked = Boolean(s.schedule_enabled);
  const brightInfo = s.tokenConfigured ? `Bright Data：本地本月已记录 <b>${s.apiUsage}</b> 条，每月额度 <b>${s.api_monthly_cap}</b>，于每月 <b>1日</b> 重新计数。官方实际用量仍以 Bright Data 后台为准。` : `Bright Data：未配置。`;
  const dateInfo = s.sellerSpriteWeb?.ready
    ? `卖家精灵上架时间：<b>网页已登录</b>，扫描时自动补齐缺失日期。`
    : s.sellerSpriteConfigured
      ? `卖家精灵上架时间：<b>官方接口已配置</b>。`
      : `卖家精灵上架时间：尚未登录，请点击页面上的“打开卖家精灵登录”。`;
  const dingtalkInfo = s.dingtalkConfigured ? `钉钉提醒：<b>已配置</b>。` : `钉钉提醒：未配置，可运行“设置钉钉提醒.cmd”。`;
  $('apiInfo').innerHTML = `${brightInfo}<br>${dateInfo}<br>${dingtalkInfo}`;
}

async function openAnomalyCenter() {
  try {
    const rows = await api('/api/anomalies?limit=200');
    $('anomalyRows').innerHTML = rows.length ? rows.map(row => `<article class="anomaly-row ${row.type === 'scan_failed' ? 'failed' : ''}"><div><strong>${escapeHtml(row.type === 'scan_failed' ? '扫描失败' : (eventNames[row.type] || row.type))}</strong><span>${escapeHtml(row.keyword)}${row.asin?` · ${row.asin}`:''}</span></div><div>${formatTime(row.created_at)}${row.from_value||row.to_value?`<small>${escapeHtml(row.from_value || '')}${row.from_value?' → ':''}${escapeHtml(row.to_value || '')}</small>`:''}<button class="view-anomaly mini secondary" data-keyword-id="${row.keyword_id}" data-asin="${row.asin || ''}">查看</button></div></article>`).join('') : '<div class="empty">暂无异常记录</div>';
    document.querySelectorAll('.view-anomaly').forEach(button => button.onclick = async () => { $('anomalyDialog').close(); await selectKeyword(Number(button.dataset.keywordId)); if (button.dataset.asin) { state.productSearch = button.dataset.asin; $('productSearch').value = button.dataset.asin; renderProducts(); } });
    $('anomalyDialog').showModal();
  } catch (error) { toast(error.message); }
}

async function openSellerWatch() {
  try {
    const rows = await api('/api/watched-sellers');
    const domain = amazonDomains[state.settings?.marketplace] || amazonDomains.US;
    $('watchedSellerRows').innerHTML = rows.length ? rows.map(row => {
      const checked = row.last_checked_at ? `店铺最近检查：${formatTime(row.last_checked_at)} · 扫描到 ${row.last_product_count || 0} 条（上限 ${row.last_limit || state.settings?.max_products || 100}） · 新增 ${row.last_new_count || 0} · 消失 ${row.last_truncated ? '未判断（已达上限）' : (row.last_missing_count || 0)}` : '尚未执行店铺检查';
      const status = row.last_status === 'failed' ? `<small class="seller-check-error">检查失败：${escapeHtml(row.last_error || '')}</small>` : `<small>${escapeHtml(checked)}${row.last_provider ? ` · ${escapeHtml(row.last_provider)}` : ''}</small>`;
      return `<article class="watched-seller-row"><div><strong>${escapeHtml(row.seller_name || row.seller_id)}</strong><span>Seller ID：${escapeHtml(row.seller_id)} · 关键词监控范围内 ${row.monitored_product_count || 0} 个商品</span>${status}</div><div><a class="button secondary mini" target="_blank" rel="noreferrer" href="https://${domain}/s?me=${encodeURIComponent(row.seller_id)}">进入店铺</a><button class="check-seller mini" data-id="${row.seller_id}">检查店铺</button><button class="unwatch-seller mini secondary" data-id="${row.seller_id}">取消监控</button></div></article>`;
    }).join('') : '<div class="empty">尚未监控卖家，可在商品列表点击“监控卖家”。</div>';
    document.querySelectorAll('.check-seller').forEach(button => button.onclick = async () => {
      const original = button.textContent; button.disabled = true; button.textContent = '检查中…';
      try { const result = await api('/api/watched-sellers/check', { method:'POST', body:JSON.stringify({ sellerId:button.dataset.id }) }); toast(`店铺检查完成：${result.product_count}条，新增${result.new_count}，消失${result.truncated ? '未判断（已达上限）' : result.missing_count}`); await openSellerWatch(); }
      catch (error) { toast(error.message); await openSellerWatch(); }
      finally { button.disabled = false; button.textContent = original; }
    });
    document.querySelectorAll('.unwatch-seller').forEach(button => button.onclick = async () => { await api(`/api/watched-sellers?sellerId=${encodeURIComponent(button.dataset.id)}`, { method:'DELETE' }); await openSellerWatch(); });
    if (!$('sellerWatchDialog').open) $('sellerWatchDialog').showModal();
  } catch (error) { toast(error.message); }
}

async function openScanHistory() {
  try {
    const rows = await api(`/api/scan-history?keywordId=${state.selectedId}`);
    $('scanHistoryRows').innerHTML = rows.length ? rows.map(row => `<article class="scan-history-row ${row.status}"><div><strong>${row.status === 'completed' ? '扫描成功' : '扫描失败'}</strong><span>${formatTime(row.completed_at || row.started_at)} · ${escapeHtml(row.provider || '')}</span></div><div><b>${row.result_count || 0}条</b>${row.error?`<small>${escapeHtml(row.error)}</small>`:''}</div></article>`).join('') : '<div class="empty">暂无扫描记录</div>';
    $('scanHistoryDialog').showModal();
  } catch (error) { toast(error.message); }
}

$('keywordForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/keywords',{method:'POST',body:JSON.stringify({keyword:$('keywordInput').value})}); $('keywordInput').value=''; await loadKeywords(true); toast('已添加监控词'); } catch(err){toast(err.message)} };
function toggleStatusCard(filter) {
  state.summaryFilter = null;
  state.productFilter = state.productFilter === filter ? 'all' : filter;
  renderProducts();
}
$('totalStat').onclick = () => toggleStatusCard('current');
$('dogStat').onclick = () => toggleStatusCard('dog');
$('unavailableStat').onclick = () => toggleStatusCard('unavailable');
$('missingStat').onclick = () => toggleStatusCard('missing');
$('blockedStat').onclick = () => toggleStatusCard('blocked');
$('sellerStat').onclick = () => {
  $('sellerRows').scrollIntoView({ behavior:'smooth', block:'center' });
  $('productSellerFilter').focus();
};
$('productSellerFilter').onchange = event => { state.sellerFilter = event.target.value; renderProducts(); loadDashboardSellerSelection(); };
$('productStatusFilter').onchange = event => { state.productFilter = event.target.value; renderProducts(); };
$('productSort').onchange = event => { state.productSort = event.target.value; renderProducts(); };
$('productSearch').oninput = event => { state.productSearch = event.target.value; renderProducts(); };
$('minPrice').oninput = event => { state.minPrice = event.target.value === '' ? null : Number(event.target.value); renderProducts(); };
$('maxPrice').oninput = event => { state.maxPrice = event.target.value === '' ? null : Number(event.target.value); renderProducts(); };
$('dateRange').onchange = event => { state.dateRange = event.target.value; renderProducts(); };
$('selectAllProducts').onchange = event => { for (const row of state.visibleProducts) event.target.checked ? state.selectedAsins.add(row.asin) : state.selectedAsins.delete(row.asin); renderProducts(); };
$('batchClearBtn').onclick = () => { state.selectedAsins.clear(); renderProducts(); };
$('batchExportBtn').onclick = () => downloadRowsCsv((state.dashboard?.products || []).filter(row => state.selectedAsins.has(row.asin)), '选中商品');
$('batchExcludeBtn').onclick = async () => {
  if (!state.selectedAsins.size || !confirm(`确定剔除选中的 ${state.selectedAsins.size} 条链接吗？`)) return;
  try {
    for (const asin of state.selectedAsins) await api('/api/exclusions', { method:'POST', body:JSON.stringify({ keywordId:state.selectedId, asin }) });
    state.selectedAsins.clear(); await loadKeywords(); toast('批量剔除完成');
  } catch (error) { toast(error.message); }
};
$('clearProductFilter').onclick = () => {
  state.productFilter = 'all'; state.sellerFilter = 'all'; state.productSort = 'rank';
  state.productSearch = ''; state.minPrice = null; state.maxPrice = null; state.dateRange = 'all';
  state.summaryFilter = null;
  $('productSearch').value = ''; $('minPrice').value = ''; $('maxPrice').value = ''; $('dateRange').value = 'all';
  renderProducts(); loadDashboardSellerSelection();
};
$('exportBtn').onclick = () => {
  if ($('exportScope').value === 'filtered') downloadFilteredCsv();
  else window.location.href = `/api/export.csv?keywordId=${state.selectedId}`;
};
$('manageKeywordBtn').onclick = openKeywordManager;
$('closeKeywordDialog').onclick = $('cancelKeywordDialog').onclick = () => $('keywordDialog').close();
$('keywordManageForm').onsubmit = async event => {
  event.preventDefault();
  try {
    await api(`/api/keywords/${state.selectedId}`, { method:'PATCH', body:JSON.stringify({ keyword:$('manageKeywordName').value, enabled:$('manageKeywordEnabled').checked, group_name:$('manageKeywordGroup').value, schedule_enabled:$('manageScheduleEnabled').checked, schedule_hour:$('manageScheduleHour').value }) });
    $('keywordDialog').close();
    await loadKeywords();
    toast('监控词已保存');
  } catch (error) { toast(error.message); }
};
$('deleteKeywordBtn').onclick = async () => {
  const keyword = state.keywords.find(item => item.id === state.selectedId);
  if (!keyword || !confirm(`确定删除“${keyword.keyword}”及其全部历史记录吗？此操作无法撤销。`)) return;
  try {
    await api(`/api/keywords/${state.selectedId}`, { method:'DELETE' });
    $('keywordDialog').close(); state.selectedId = null; state.dashboard = null;
    await loadKeywords(); toast('监控词已删除');
  } catch (error) { toast(error.message); }
};
$('closeHistoryDialog').onclick = () => $('historyDialog').close();
$('closeImagePreview').onclick = $('closeImagePreviewBottom').onclick = () => $('imagePreviewDialog').close();
$('imagePreviewImage').onerror = () => { $('imagePreviewImage').hidden = true; $('imagePreviewError').hidden = false; };
$('imagePreviewDialog').addEventListener('close', () => { $('imagePreviewImage').removeAttribute('src'); $('imagePreviewImage').hidden = false; $('imagePreviewError').hidden = true; });
$('annotationForm').onsubmit = async event => { event.preventDefault(); try { await api('/api/annotation', { method:'PUT', body:JSON.stringify({ keywordId:state.selectedId, asin:$('annotationAsin').value, owner:$('annotationOwner').value, tags:$('annotationTags').value, priority:$('annotationPriority').value, note:$('annotationNote').value }) }); $('annotationDialog').close(); await loadDashboard(); toast('备注已保存'); } catch (error) { toast(error.message); } };
$('closeAnnotationDialog').onclick = $('cancelAnnotationDialog').onclick = () => $('annotationDialog').close();
$('anomalyCenterBtn').onclick = openAnomalyCenter;
$('closeAnomalyDialog').onclick = () => $('anomalyDialog').close();
$('sellerWatchBtn').onclick = openSellerWatch;
$('closeSellerWatchDialog').onclick = () => $('sellerWatchDialog').close();
$('scanHistoryBtn').onclick = openScanHistory;
$('closeScanHistoryDialog').onclick = () => $('scanHistoryDialog').close();
$('scanBtn').onclick = async () => {
  const btn=$('scanBtn');
  try {
    btn.disabled=true; btn.textContent='准备扫描…';
    await api('/api/scan',{method:'POST',body:JSON.stringify({keywordId:state.selectedId})});
    toast('扫描已开始，页面会显示实时进度');
    clearInterval(state.poll);
    state.poll=setInterval(async()=>{
      try {
        const h=await api('/api/health');
        const progress = h.progress?.[state.selectedId];
        if (progress) {
          const count = progress.total ? ` ${progress.checked}/${progress.total}` : '';
          btn.textContent = `${progress.stage}${count}`;
          $('lastScan').textContent = `扫描进度：${progress.stage}${count}`;
        }
        if(!h.running.includes(state.selectedId)){
          clearInterval(state.poll); btn.disabled=false; btn.textContent='立即扫描';
          await loadKeywords(); await loadSettings();
        }
      } catch (error) { clearInterval(state.poll); btn.disabled=false; btn.textContent='立即扫描'; toast(error.message); }
    },1500);
  } catch(err){btn.disabled=false;btn.textContent='立即扫描';toast(err.message)}
};
$('sellerSpriteLoginBtn').onclick = async () => {
  const btn = $('sellerSpriteLoginBtn');
  try {
    btn.disabled = true;
    await api('/api/sellersprite/login', { method:'POST', body:'{}' });
    toast('已打开专用登录窗口，请在其中完成卖家精灵登录');
  } catch (error) { toast(error.message); }
  finally { btn.disabled = false; }
};
$('backfillDatesBtn').onclick = async () => {
  const btn = $('backfillDatesBtn');
  try {
    btn.disabled = true; btn.textContent = '补齐中…';
    const result = await api('/api/backfill-dates', { method:'POST', body:JSON.stringify({ keywordId:state.selectedId }) });
    await loadDashboard();
    toast(`已补齐 ${result.updated} 条；仍缺 ${result.remaining} 条`);
  } catch (error) { toast(error.message); }
  finally { btn.disabled = false; btn.textContent = '补齐上架时间'; }
};
$('settingsBtn').onclick = async()=>{await loadSettings();$('settingsDialog').showModal()};
$('closeSettings').onclick=$('cancelSettings').onclick=()=>$('settingsDialog').close();
$('settingsForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);const body=Object.fromEntries(f);body.schedule_enabled=e.target.elements.schedule_enabled.checked;try{await api('/api/settings',{method:'POST',body:JSON.stringify(body)});$('settingsDialog').close();await loadSettings();toast('设置已保存')}catch(err){toast(err.message)}};

await loadSettings();
await loadKeywords();
