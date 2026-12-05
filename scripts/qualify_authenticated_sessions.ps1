param(
    [string]$ResultsPath = 'artifacts/direct-home-qualification/authenticated-session-browser-live-2026-12-05.json'
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tempRoot = (Resolve-Path $env:TEMP).Path
$runRoot = Join-Path $tempRoot ("vishnu-authenticated-session-qualification-" + [guid]::NewGuid().ToString('N'))
$caseData = Join-Path $runRoot 'owner-session'
$resultsFile = if ([System.IO.Path]::IsPathRooted($ResultsPath)) {
    [System.IO.Path]::GetFullPath($ResultsPath)
} else {
    [System.IO.Path]::GetFullPath((Join-Path $repoRoot $ResultsPath))
}
$resultsDirectory = Split-Path -Parent $resultsFile
$null = New-Item -ItemType Directory -Force -Path $caseData, $resultsDirectory
if (-not $runRoot.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to use test data outside TEMP: $runRoot"
}

$portListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
try {
    $portListener.Start()
    $port = [int]$portListener.LocalEndpoint.Port
} finally {
    $portListener.Stop()
}

$python = Join-Path $repoRoot '.venv/Scripts/python.exe'
$seedScript = Join-Path $repoRoot 'tests/seed_authenticated_session_browser.py'
$launcher = Join-Path $repoRoot 'scripts/start_web_dev.ps1'
$stdout = Join-Path $resultsDirectory 'authenticated-session-browser.server.stdout.log'
$stderr = Join-Path $resultsDirectory 'authenticated-session-browser.server.stderr.log'
$server = $null
$status = 'failed'
$output = ''
$exitCode = 1
$started = [DateTimeOffset]::UtcNow

try {
    $seedRaw = & $python $seedScript $caseData 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Unable to seed disposable owner profile: $($seedRaw | Out-String)" }
    $seed = ($seedRaw | Select-Object -Last 1 | Out-String).Trim() | ConvertFrom-Json
    if (-not $seed.recovery_code -or -not $seed.remote_session_id) { throw 'The isolated owner-session fixture is incomplete.' }

    Remove-Item -LiteralPath $stdout, $stderr -Force -ErrorAction SilentlyContinue
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$launcher`" -DataDirectory `"$caseData`" -Port $port"
    $powerShell = Get-Command 'pwsh.exe' -ErrorAction SilentlyContinue
    if (-not $powerShell) { $powerShell = Get-Command 'powershell.exe' -ErrorAction Stop }
    $server = Start-Process -FilePath $powerShell.Source -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr

    $ready = $false
    for ($attempt = 0; $attempt -lt 90; $attempt++) {
        if ($server.HasExited) {
            $serverError = if (Test-Path -LiteralPath $stderr) { (Get-Content -LiteralPath $stderr -Raw).Trim() } else { '' }
            throw "Normal-mode local server exited before readiness (exit $($server.ExitCode)). $serverError"
        }
        try {
            $null = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2
            $ready = $true
            break
        } catch { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw "Normal-mode local server did not become healthy on loopback port $port." }

    $env:PWA_PREVIEW_URL = "http://127.0.0.1:$port"
    $env:DIRECT_HOME_REMOTE_SESSION_ID = [string]$seed.remote_session_id
    $env:VISHNU_TEST_RECOVERY_CODE = [string]$seed.recovery_code
    $env:VISHNU_TEST_OWNER_PASSWORD = 'vishnu-qualification-owner-password-2026'
    $testPath = Join-Path $repoRoot 'tests/direct_home_cross_device_session_management_browser.mjs'
    $testOutput = & node $testPath 2>&1
    $exitCode = $LASTEXITCODE
    $output = ($testOutput | Out-String).Trim()
    if ($exitCode -eq 0) { $status = 'passed' }
} catch {
    $output = (($_.ToString()) + "`n" + $output).Trim()
} finally {
    Remove-Item Env:PWA_PREVIEW_URL, Env:DIRECT_HOME_REMOTE_SESSION_ID, Env:VISHNU_TEST_RECOVERY_CODE, Env:VISHNU_TEST_OWNER_PASSWORD -ErrorAction SilentlyContinue
    if ($null -ne $server -and -not $server.HasExited) {
        $null = & taskkill.exe /PID $server.Id /T /F 2>$null
        try { $server.WaitForExit(10000) | Out-Null } catch { }
    }
    if (Test-Path -LiteralPath $runRoot) {
        $resolved = (Resolve-Path -LiteralPath $runRoot).Path
        if (-not $resolved.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to remove test data outside TEMP: $resolved"
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

$dirty = @(& git -C $repoRoot status --porcelain)
$report = [ordered]@{
    generated_at = [DateTimeOffset]::Now.ToString('o')
    branch = (& git -C $repoRoot branch --show-current).Trim()
    commit = (& git -C $repoRoot rev-parse HEAD).Trim()
    worktree = if ($dirty.Count -gt 0) { 'dirty' } else { 'clean' }
    bind_host = '127.0.0.1'
    runtime_mode = 'normal authentication; Direct Home disabled'
    runtime_case = [ordered]@{
        name = 'direct_home_cross_device_session_management_browser'
        status = $status
        exit_code = $exitCode
        duration_seconds = [Math]::Round(([DateTimeOffset]::UtcNow - $started).TotalSeconds, 2)
        output = $output
    }
    temporary_owner_profile = $true
    cleanup = 'server stopped and disposable owner profile removed'
    deployment = 'none'
}
$report | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $resultsFile -Encoding utf8
Write-Host "[$status] authenticated cross-device session browser ($port)"
if ($output) { Write-Host $output }
Write-Host "Results: $resultsFile"
if ($status -ne 'passed') { exit 1 }
