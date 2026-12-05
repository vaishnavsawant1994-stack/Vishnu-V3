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

function Enable-LocalDevDataProtection {
    if ("VishnuLocalDevDpapi" -as [type]) { return }
    $source = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class VishnuLocalDevDpapi {
    [StructLayout(LayoutKind.Sequential)] private struct Blob { public int cbData; public IntPtr pbData; }
    [DllImport("crypt32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    private static extern bool CryptProtectData(ref Blob input, string description, ref Blob entropy, IntPtr reserved, IntPtr prompt, int flags, out Blob output);
    [DllImport("crypt32.dll", SetLastError=true)]
    private static extern bool CryptUnprotectData(ref Blob input, IntPtr description, ref Blob entropy, IntPtr reserved, IntPtr prompt, int flags, out Blob output);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern IntPtr LocalFree(IntPtr memory);
    private static Blob ToBlob(byte[] bytes) { Blob blob = new Blob(); blob.cbData = bytes.Length; blob.pbData = Marshal.AllocHGlobal(bytes.Length); Marshal.Copy(bytes, 0, blob.pbData, bytes.Length); return blob; }
    private static void Free(ref Blob blob) { if (blob.pbData != IntPtr.Zero) { byte[] zero = new byte[blob.cbData]; Marshal.Copy(zero, 0, blob.pbData, zero.Length); Marshal.FreeHGlobal(blob.pbData); blob.pbData = IntPtr.Zero; blob.cbData = 0; } }
    private static byte[] Transform(byte[] data, byte[] entropy, bool protect) {
        Blob input = ToBlob(data), optional = ToBlob(entropy), output = new Blob();
        try {
            bool ok = protect ? CryptProtectData(ref input, "Main Vishnu local development vault key", ref optional, IntPtr.Zero, IntPtr.Zero, 1, out output) : CryptUnprotectData(ref input, IntPtr.Zero, ref optional, IntPtr.Zero, IntPtr.Zero, 1, out output);
            if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
            byte[] result = new byte[output.cbData]; Marshal.Copy(output.pbData, result, 0, result.Length); return result;
        } finally {
            Free(ref input); Free(ref optional);
            if (output.pbData != IntPtr.Zero) {
                byte[] zero = new byte[output.cbData]; Marshal.Copy(zero, 0, output.pbData, zero.Length); LocalFree(output.pbData);
            }
        }
    }
    public static byte[] Protect(byte[] data, byte[] entropy) { return Transform(data, entropy, true); }
    public static byte[] Unprotect(byte[] data, byte[] entropy) { return Transform(data, entropy, false); }
}
"@
    Add-Type -TypeDefinition $source -Language CSharp
}

function Read-LocalDevRootKey {
    param([string]$Path, [byte[]]$Entropy)
    Enable-LocalDevDataProtection
    $ciphertext = [IO.File]::ReadAllBytes($Path)
    try {
        $material = [VishnuLocalDevDpapi]::Unprotect($ciphertext, $Entropy)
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
    $key = Read-LocalDevRootKey -Path $keyPath -Entropy $entropy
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

Enable-LocalDevDataProtection
$key = [byte[]]::new(32)
[Security.Cryptography.RandomNumberGenerator]::Fill($key)
$ciphertext = [VishnuLocalDevDpapi]::Protect($key, $entropy)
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
        $key = Read-LocalDevRootKey -Path $keyPath -Entropy $entropy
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
