$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$TokenFile = Join-Path $Root 'data\brightdata_token.dpapi'
$SellerSpriteKeyFile = Join-Path $Root 'data\sellersprite_secret.dpapi'
$DingTalkWebhookFile = Join-Path $Root 'data\dingtalk_webhook.dpapi'
$DingTalkSecretFile = Join-Path $Root 'data\dingtalk_secret.dpapi'
$Url = 'http://127.0.0.1:47821'

try {
    $null = Invoke-WebRequest -Uri "$Url/api/health" -UseBasicParsing -TimeoutSec 2
    Start-Process $Url
    Write-Host 'Monitor is already running.'
    exit 0
} catch { }

if (Test-Path -LiteralPath $TokenFile) {
    $encryptedToken = (Get-Content -LiteralPath $TokenFile -Raw).Trim().TrimStart([char]0xFEFF)
    $secure = ConvertTo-SecureString $encryptedToken
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $env:BRIGHTDATA_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

if (Test-Path -LiteralPath $SellerSpriteKeyFile) {
    $encryptedSellerSpriteKey = (Get-Content -LiteralPath $SellerSpriteKeyFile -Raw).Trim().TrimStart([char]0xFEFF)
    $sellerSpriteSecure = ConvertTo-SecureString $encryptedSellerSpriteKey
    $sellerSpritePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sellerSpriteSecure)
    try { $env:SELLERSPRITE_SECRET_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($sellerSpritePtr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($sellerSpritePtr) }
}

function Import-ProtectedValue([string]$FilePath, [string]$VariableName) {
    if (-not (Test-Path -LiteralPath $FilePath)) { return }
    $encrypted = (Get-Content -LiteralPath $FilePath -Raw).Trim().TrimStart([char]0xFEFF)
    if (-not $encrypted) { return }
    $secureValue = ConvertTo-SecureString $encrypted
    $valuePtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue)
    try { Set-Item -Path "Env:$VariableName" -Value ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($valuePtr)) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($valuePtr) }
}

Import-ProtectedValue $DingTalkWebhookFile 'DINGTALK_WEBHOOK'
Import-ProtectedValue $DingTalkSecretFile 'DINGTALK_SECRET'

$env:PORT = '47821'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCommand) { $nodeCommand.Source } else { $null }

if (-not $node) {
    $nodeCandidates = @(
        (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
    )
    $node = $nodeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}

if (-not $node) {
    $runtimeRoot = Get-ChildItem -LiteralPath (Join-Path $env:ProgramFiles 'WindowsApps') -Directory -Filter 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'dependencies\node\bin\node.exe') } |
        Select-Object -First 1
    if ($runtimeRoot) { $node = Join-Path $runtimeRoot.FullName 'dependencies\node\bin\node.exe' }
}

if (-not $node) { throw 'Node.js was not found. Reopen Codex and try again.' }
$process = Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory $Root -WindowStyle Hidden -PassThru
Start-Sleep -Seconds 2
Start-Process $Url
Write-Host "Monitor started. Process ID: $($process.Id)"
