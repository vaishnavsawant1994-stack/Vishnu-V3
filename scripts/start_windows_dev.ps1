param(
    [string]$DataDirectory = (Join-Path $env:TEMP 'vishnu-owner-fresh-20261023'),
    [int]$WebPort = 8771,
    [switch]$DirectHome,
    [switch]$EnableIntelligenceLab,
    [switch]$EnableGovernedSkills,
    [switch]$DisableIntelligenceLab
)

$ErrorActionPreference = 'Stop'
if ($EnableIntelligenceLab -and -not $DirectHome) {
    throw 'EnableIntelligenceLab requires DirectHome in this local development launcher.'
}
if ($EnableGovernedSkills -and -not $DirectHome) {
    throw 'EnableGovernedSkills requires DirectHome in this loopback-only development launcher.'
}
if ($EnableGovernedSkills -and $DisableIntelligenceLab) {
    throw 'EnableGovernedSkills cannot be combined with DisableIntelligenceLab.'
}
if ($EnableIntelligenceLab -and $DisableIntelligenceLab) {
    throw 'Choose either EnableIntelligenceLab or DisableIntelligenceLab, not both.'
}
$intelligenceLabEnabled = [bool]($EnableIntelligenceLab -or $EnableGovernedSkills -or ($DirectHome -and -not $DisableIntelligenceLab))
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$python = Join-Path $repoRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python)) {
    throw "Vishnu virtual environment not found at $python"
}
$dataRoot = [System.IO.Path]::GetFullPath($DataDirectory)
$null = New-Item -ItemType Directory -Force -Path $dataRoot

. (Join-Path $PSScriptRoot 'initialize_local_dev_root_key.ps1') -DataDirectory $dataRoot -PythonExecutable $python
$env:PERSONAL_AI_DATA_DIR = $dataRoot
# Keep local retrieval embeddings on the installed Ollama model unless the
# developer explicitly selected another embedding model in their environment.
if (-not $env:EMBEDDING_MODEL) { $env:EMBEDDING_MODEL = 'nomic-embed-text' }
$env:CONTROL_SERVER_HOST = '127.0.0.1'
$env:CONTROL_SERVER_PORT = [string]$WebPort
$env:PERSONAL_AI_IPHONE_ALLOW_INSECURE = '1'
$env:VISHNU_DIRECT_HOME_DEV = if ($DirectHome) { '1' } else { '0' }

if ($DirectHome) {
    # Local media providers are opt-in through this loopback-only development entry.
    # A model must already exist locally; no weights are downloaded by the launcher.
    $localSpeechModel = Join-Path $repoRoot '.local-models\faster-whisper-base'
    $requiredSpeechFiles = @('config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt')
    $localSpeechReady = Test-Path -LiteralPath $localSpeechModel -PathType Container
    foreach ($requiredFile in $requiredSpeechFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $localSpeechModel $requiredFile) -PathType Leaf)) { $localSpeechReady = $false }
    }
    if (-not $env:VISHNU_WHISPER_MODEL -and $localSpeechReady) {
        $env:VISHNU_WHISPER_MODEL = $localSpeechModel
        if (-not $env:VISHNU_WHISPER_BACKEND) { $env:VISHNU_WHISPER_BACKEND = 'faster-whisper' }
        if (-not $env:VISHNU_WHISPER_DEVICE) { $env:VISHNU_WHISPER_DEVICE = 'cpu' }
        if (-not $env:VISHNU_WHISPER_COMPUTE_TYPE) { $env:VISHNU_WHISPER_COMPUTE_TYPE = 'int8' }
        Write-Host 'Local speech extraction: enabled from the installed Faster Whisper model.'
    }
    if (-not $env:VISHNU_OLLAMA_OCR_MODEL) {
        $ollamaCommand = Get-Command ollama -ErrorAction SilentlyContinue
        if ($ollamaCommand) {
            $localOllamaModels = @(& $ollamaCommand.Source list 2>$null | Select-Object -Skip 1 | ForEach-Object { if ($_ -match '^\s*([^ ]+)') { $Matches[1].Trim() } })
            if ($LASTEXITCODE -eq 0 -and $localOllamaModels -contains 'qwen2.5vl:3b') {
                $env:VISHNU_OLLAMA_OCR_MODEL = 'qwen2.5vl:3b'
                Write-Host 'Local image and video OCR: enabled from the installed Ollama model.'
            }
        }
    }
}
$env:VISHNU_INTELLIGENCE_LAB_ENABLED = if ($intelligenceLabEnabled) { 'true' } else { 'false' }
$env:VISHNU_INTELLIGENCE_LAB_LEVEL = if ($EnableGovernedSkills) { 'GOVERNED_EXECUTION' } elseif ($intelligenceLabEnabled) { 'SIMULATE' } else { 'OFF' }
$env:VISHNU_INTELLIGENCE_LAB_DATA_DIR = Join-Path $dataRoot 'intelligence-lab'
$env:PERSONAL_AI_BOOTSTRAP_SECRET = ''
$env:CONTROL_SERVER_ENABLED = 'true'
$env:VISHNU_WEB_APP_URL = "http://127.0.0.1:$WebPort/web/"
Remove-Item Env:PERSONAL_AI_IPHONE_ENROLLMENT_CODE -ErrorAction SilentlyContinue

Write-Host "Starting Vishnu Windows desktop with shared local dev data: $dataRoot"
Write-Host "Web app: http://127.0.0.1:$WebPort/web/"
if ($DirectHome) { Write-Host 'Direct Home: enabled for this loopback-only development run.' }
else { Write-Host 'Direct Home: off (normal sign-in and setup flow).' }
if ($EnableGovernedSkills) { Write-Host 'Skills Lab: local GOVERNED_EXECUTION opt-in. Every run still requires explicit confirmation, recent owner verification, and Vishnu Core policy.' }
elseif ($intelligenceLabEnabled) { Write-Host 'Intelligence Lab: enabled locally at SIMULATE level with separate data; Core tool execution remains governed.' }
Write-Host "Screens 11-15 preview: http://127.0.0.1:$WebPort/web/campaign-demo"
Write-Host 'The desktop window displays Vishnu Web directly, so both surfaces use the same UI and runtime.'
Push-Location $repoRoot
try {
    & $python -m app.main
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}
