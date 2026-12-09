$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$DataDir = Join-Path $Root 'data'
$KeyFile = Join-Path $DataDir 'sellersprite_secret.dpapi'

New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
Write-Host 'Paste the SellerSprite API secret-key, then press Enter.'
Write-Host 'The key will stay hidden while you paste it.'
$secure = Read-Host 'SellerSprite secret-key' -AsSecureString

if ($secure.Length -eq 0) { throw 'No key was entered.' }

$encrypted = ConvertFrom-SecureString $secure
Set-Content -LiteralPath $KeyFile -Value $encrypted -Encoding ascii
Write-Host 'Saved securely for the current Windows user.'
Write-Host 'Restarting the monitor to apply it.'

try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:47821/api/health' -TimeoutSec 2
    if ($health.ok -and $health.pid) {
        Stop-Process -Id ([int]$health.pid) -ErrorAction Stop
        Start-Sleep -Seconds 1
    }
} catch { }

& (Join-Path $Root 'start.ps1')
