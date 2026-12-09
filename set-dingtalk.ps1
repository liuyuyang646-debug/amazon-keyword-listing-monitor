$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Data = Join-Path $Root 'data'
New-Item -ItemType Directory -Path $Data -Force | Out-Null
Write-Host '请粘贴钉钉群机器人 Webhook，然后按 Enter。输入内容不会显示。'
$webhook = Read-Host 'Webhook' -AsSecureString
if ($webhook.Length -eq 0) { throw 'Webhook 不能为空' }
$webhook | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $Data 'dingtalk_webhook.dpapi') -Encoding utf8NoBOM
Write-Host '如机器人开启“加签”，请粘贴 SEC 密钥；未开启可直接按 Enter。'
$secret = Read-Host 'SEC 密钥（可选）' -AsSecureString
if ($secret.Length -gt 0) { $secret | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $Data 'dingtalk_secret.dpapi') -Encoding utf8NoBOM }
Write-Host '已安全保存。重启监控器后生效。'
Read-Host '按 Enter 关闭'
