import { BrightDataProvider, DirectAmazonProvider } from './providers.mjs';
import { addApiUsage, completeScan, failScan, getApiUsage, getExcludedAsins, getHistoricalSnapshot, getPreviousSnapshot, getScanSummary, getSettings, startScan } from './db.mjs';
import { enrichSellerSpriteDates } from './sellersprite.mjs';
import { sendDingTalkScanAlert } from './dingtalk.mjs';
import { checkAmazonProductViaBrowser, getSellerSpriteWebStatus } from './sellersprite-web.mjs';

export class ScanManager {
  constructor(db) {
    this.db = db;
    this.running = new Map();
    this.progress = new Map();
  }

  isRunning(keywordId) { return this.running.has(Number(keywordId)); }
  getProgress() { return Object.fromEntries(this.progress); }
  setProgress(keywordId, stage, checked = 0, total = 0) { this.progress.set(Number(keywordId), { stage, checked, total }); }

  async scan(keywordRow) {
    const keywordId = Number(keywordRow.id);
    if (this.running.has(keywordId)) throw new Error('该搜索词正在扫描');
    this.setProgress(keywordId, '准备扫描');
    const task = this.#run(keywordRow).finally(() => { this.running.delete(keywordId); this.progress.delete(keywordId); });
    this.running.set(keywordId, task);
    return task;
  }

  async #run(keywordRow) {
    const settings = getSettings(this.db);
    this.setProgress(keywordRow.id, '正在获取搜索结果');
    const excludedAsins = getExcludedAsins(this.db, keywordRow.id);
    const previousRows = getPreviousSnapshot(this.db, keywordRow.id).filter(row => !excludedAsins.has(row.asin));
    const historicalRows = getHistoricalSnapshot(this.db, keywordRow.id).filter(row => !excludedAsins.has(row.asin));
    const scanId = startScan(this.db, keywordRow.id);
    const token = process.env.BRIGHTDATA_API_TOKEN || '';
    const usage = getApiUsage(this.db);
    const canUseApi = Boolean(token) && usage < settings.api_monthly_cap;
    const requested = settings.provider;
    let provider;
    if (requested === 'direct' || (requested === 'auto' && !canUseApi)) provider = new DirectAmazonProvider(settings);
    else if (requested === 'brightdata' && !token) {
      failScan(this.db, scanId, 'Bright Data免费额度', '尚未配置免费接口密钥');
      throw new Error('尚未配置免费接口密钥');
    } else provider = new BrightDataProvider(settings, token);

    try {
      let searchRows;
      try {
        searchRows = await provider.search(keywordRow.keyword);
      } catch (error) {
        if (requested === 'auto' && provider instanceof BrightDataProvider) {
          provider = new DirectAmazonProvider(settings);
          searchRows = await provider.search(keywordRow.keyword);
        } else throw error;
      }
      if (!searchRows.length) throw new Error('本次未采集到商品，已停止更新以保护历史数据');
      searchRows = searchRows.filter(row => !excludedAsins.has(row.asin));
      this.setProgress(keywordRow.id, '正在检查当前链接', 0, searchRows.length);
      let checkedCurrent = await provider.checkProducts(searchRows, 3, (checked, total) => this.setProgress(keywordRow.id, '正在检查当前链接', checked, total));
      const knownDates = new Map(historicalRows.filter(row => row.date_first_available).map(row => [row.asin, row]));
      checkedCurrent = checkedCurrent.map(row => {
        const known = knownDates.get(row.asin);
        return !row.date_first_available && known ? { ...row, date_first_available: known.date_first_available, date_source: known.date_source || 'historical' } : row;
      });
      this.setProgress(keywordRow.id, '正在补齐上架时间', checkedCurrent.length, checkedCurrent.length);
      checkedCurrent = await enrichSellerSpriteDates(checkedCurrent, settings.marketplace, process.env.SELLERSPRITE_SECRET_KEY || '');
      const currentSet = new Set(checkedCurrent.map(r => r.asin));
      const justDisappeared = previousRows.filter(r => r.rank != null && !currentSet.has(r.asin));
      const urgentAsins = new Set(justDisappeared.map(r => r.asin));
      const historicalMissing = historicalRows.filter(r => !currentSet.has(r.asin) && !urgentAsins.has(r.asin));
      const disappeared = [...justDisappeared, ...historicalMissing].map(r => ({
        asin: r.asin, title: r.title, url: r.url, image_url: r.image_url, brand: r.brand, seller: r.seller, seller_id: r.seller_id, seller_url: r.seller_url,
        price: r.price, rating: r.rating, review_count: r.review_count, date_first_available: r.date_first_available, bullet_points: r.bullet_points,
        rank: null
      }));
      const missingRows = disappeared.slice(0, Math.max(100, settings.max_products));
      this.setProgress(keywordRow.id, '正在复查历史链接', 0, missingRows.length);
      let checkedMissing = await provider.checkProducts(missingRows, 3, (checked, total) => this.setProgress(keywordRow.id, '正在复查历史链接', checked, total));
      if (provider instanceof BrightDataProvider) {
        const unresolved = checkedMissing.filter(row => row.page_status === 'unknown');
        if (unresolved.length) {
          this.setProgress(keywordRow.id, '正在二次确认未识别链接', 0, unresolved.length);
          const direct = new DirectAmazonProvider(settings);
          const verified = await direct.checkProducts(unresolved, 3, (checked, total) => this.setProgress(keywordRow.id, '正在二次确认未识别链接', checked, total));
          const byAsin = new Map(verified.map(row => [row.asin, row]));
          checkedMissing = checkedMissing.map(row => byAsin.get(row.asin) || row);
        }
        const latestUnresolved = checkedMissing.filter(row => urgentAsins.has(row.asin) && ['unknown','blocked'].includes(row.page_status));
        const browserStatus = await getSellerSpriteWebStatus();
        if (latestUnresolved.length && browserStatus.browserOpen) {
          this.setProgress(keywordRow.id, '正在用浏览器确认新消失链接', 0, latestUnresolved.length);
          const verified = [];
          for (let index = 0; index < latestUnresolved.length; index++) {
            const row = latestUnresolved[index];
            try { verified.push({ ...row, ...await checkAmazonProductViaBrowser(row.asin, settings.marketplace) }); }
            catch { verified.push(row); }
            this.setProgress(keywordRow.id, '正在用浏览器确认新消失链接', index + 1, latestUnresolved.length);
          }
          const byAsin = new Map(verified.map(row => [row.asin, row]));
          checkedMissing = checkedMissing.map(row => byAsin.get(row.asin) || row);
        }
      }
      if (provider instanceof BrightDataProvider) addApiUsage(this.db, checkedCurrent.length + checkedMissing.length);
      completeScan(this.db, { scanId, keywordId: keywordRow.id, provider: provider.name, currentRows: checkedCurrent, missingRows: checkedMissing, previousRows });
      const summary = getScanSummary(this.db, scanId);
      this.setProgress(keywordRow.id, '扫描完成', summary.checked, summary.checked);
      sendDingTalkScanAlert(keywordRow.keyword, summary).catch(error => console.error(`[dingtalk] ${error.message}`));
      return { scanId, provider: provider.name, count: checkedCurrent.length };
    } catch (error) {
      failScan(this.db, scanId, provider?.name, error.message || error);
      throw error;
    }
  }
}
