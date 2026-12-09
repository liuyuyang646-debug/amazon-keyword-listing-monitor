import crypto from 'node:crypto';

function signedWebhook(webhook, secret) {
  if (!secret) return webhook;
  const timestamp = Date.now();
  const sign = crypto.createHmac('sha256', secret).update(`${timestamp}\n${secret}`).digest('base64');
  const url = new URL(webhook);
  url.searchParams.set('timestamp', String(timestamp));
  url.searchParams.set('sign', sign);
  return url.href;
}

export async function sendDingTalkScanAlert(keyword, summary) {
  const webhook = process.env.DINGTALK_WEBHOOK || '';
  if (!webhook) return { sent: false, reason: 'not_configured' };
  const entries = [
    ['新增链接', summary.new_listing], ['搜索消失', summary.missing_from_keyword], ['页面不存在', summary.dog],
    ['商品不可售', summary.unavailable], ['价格变化', summary.price_changed], ['卖家变化', summary.seller_changed],
    ['标题变化', summary.title_changed], ['主图变化', summary.main_image_changed], ['受限无法检查', summary.blocked]
  ].filter(([, count]) => Number(count) > 0);
  if (!entries.length) return { sent: false, reason: 'no_change' };
  const text = [`### Amazon 监控异常：${keyword}`, ...entries.map(([name, count]) => `- ${name}：${count}条`), `- 检查时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`].join('\n');
  const response = await fetch(signedWebhook(webhook, process.env.DINGTALK_SECRET || ''), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ msgtype: 'markdown', markdown: { title: `Amazon监控异常：${keyword}`, text } }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`钉钉提醒发送失败 ${response.status}`);
  return { sent: true };
}
