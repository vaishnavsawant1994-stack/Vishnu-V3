param(
    [Parameter(Mandatory = $true)][string]$DataDirectory,
    [Parameter(Mandatory = $true)][string]$PythonExecutable
)

$ErrorActionPreference = 'Stop'
$keyText = [string]$env:PERSONAL_AI_ROOT_KEY
if (-not [string]::IsNullOrWhiteSpace($keyText)) {
    try {
        $providedKey = [Convert]::FromBase64String($keyText.Trim())
    }
    catch {
        throw 'PERSONAL_AI_ROOT_KEY must be valid base64 for a 32-byte key.'
    }
    if ($providedKey.Length -ne 32) {
        [Array]::Clear($providedKey, 0, $providedKey.Length)
        throw 'PERSONAL_AI_ROOT_KEY must decode to exactly 32 bytes.'
    }
    [Array]::Clear($providedKey, 0, $providedKey.Length)
    return
}

$dataRoot = [IO.Path]::GetFullPath($DataDirectory)
$null = New-Item -ItemType Directory -Force -Path $dataRoot
$keyPath = Join-Path $dataRoot '.local-dev-root-key.dpapi'
$entropy = [Text.Encoding]::UTF8.GetBytes('Main Vishnu local development vault root key v1')
[Reflection.Assembly]::Load('System.Security.Cryptography.ProtectedData') | Out-Null
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser

function Read-LocalDevRootKey {
    param([string]$Path, [byte[]]$Entropy, $Scope)
    $ciphertext = [IO.File]::ReadAllBytes($Path)
    try {
        $material = [Security.Cryptography.ProtectedData]::Unprotect($ciphertext, $Entropy, $Scope)
    }
    catch {
        [Array]::Clear($ciphertext, 0, $ciphertext.Length)
        throw "Cannot decrypt the current-user protected development key at '$Path'. The file and data were left unchanged. Restore this data directory on the original Windows account, or configure PERSONAL_AI_ROOT_KEY explicitly."
    }
    [Array]::Clear($ciphertext, 0, $ciphertext.Length)
    if ($material.Length -ne 32) {
        [Array]::Clear($material, 0, $material.Length)
        throw "The protected development key at '$Path' does not contain a 32-byte root key; the file was left unchanged."
    }
    return ,$material
}

# A DPAPI file identifies data initialized by this fallback. Reuse it before
# consulting the keyring so switching Windows environments cannot change keys.
if (Test-Path -LiteralPath $keyPath -PathType Leaf) {
    $key = Read-LocalDevRootKey -Path $keyPath -Entropy $entropy -Scope $scope
    $env:PERSONAL_AI_ROOT_KEY = [Convert]::ToBase64String($key)
    [Array]::Clear($key, 0, $key.Length)
    return
}

# Keep the Windows keyring when it can actually read an account. A positive
# backend priority alone does not guarantee that the credential service works.
$keyringStatus = ''
try {
    $probe = @(& $PythonExecutable -c "import keyring; keyring.get_password('PersonalAI.RootKey', 'default'); print('available')" 2>$null)
    if ($LASTEXITCODE -eq 0 -and $probe.Count -gt 0) {
        $keyringStatus = ([string]$probe[-1]).Trim()
    }
}
catch {
    $keyringStatus = 'unavailable'
}
if ($keyringStatus -eq 'available') {
    return
}

$key = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($key)
$ciphertext = [Security.Cryptography.ProtectedData]::Protect($key, $entropy, $scope)
$tempPath = "$keyPath.$PID.$([Guid]::NewGuid().ToString('N')).tmp"
$stream = $null
try {
    $stream = [IO.File]::Open($tempPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $stream.Write($ciphertext, 0, $ciphertext.Length)
    $stream.Flush($true)
    $stream.Dispose()
    $stream = $null
    try {
        [IO.File]::Move($tempPath, $keyPath)
    }
    catch [IO.IOException] {
        if (-not (Test-Path -LiteralPath $keyPath -PathType Leaf)) { throw }
        [Array]::Clear($key, 0, $key.Length)
        $key = Read-LocalDevRootKey -Path $keyPath -Entropy $entropy -Scope $scope
    }
}
finally {
    if ($stream) { $stream.Dispose() }
    if (Test-Path -LiteralPath $tempPath -PathType Leaf) { Remove-Item -LiteralPath $tempPath -Force }
    [Array]::Clear($ciphertext, 0, $ciphertext.Length)
}
[IO.File]::SetAttributes($keyPath, [IO.File]::GetAttributes($keyPath) -bor [IO.FileAttributes]::Hidden)
$env:PERSONAL_AI_ROOT_KEY = [Convert]::ToBase64String($key)
[Array]::Clear($key, 0, $key.Length)
[Array]::Clear($entropy, 0, $entropy.Length)
Write-Host 'Local vault key: created a current-user DPAPI-protected key for this development data directory.'