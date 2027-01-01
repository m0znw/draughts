$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$previousUrl = $env:DATABASE_URL
$password = $null
$pointer = [IntPtr]::Zero
$secret = $null

try {
    Set-Location $backend
    $user = Read-Host 'PostgreSQL user [postgres]'
    if ([string]::IsNullOrWhiteSpace($user)) { $user = 'postgres' }
    $secret = Read-Host 'PostgreSQL password' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero

    $encodedUser = [Uri]::EscapeDataString($user)
    $encodedPassword = [Uri]::EscapeDataString($password)
    $env:DATABASE_URL = "postgresql://${encodedUser}:${encodedPassword}@localhost:5432/draughts_dev?schema=public"

    & npm.cmd run db:status
    if ($LASTEXITCODE -ne 0) { throw 'Prisma migration status check failed.' }

    & node.exe scripts/verify-auth-integration.js
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL authentication integration verification failed.' }
} catch {
    Write-Host $_.Exception.Message
    exit 1
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $env:DATABASE_URL = $previousUrl
    $password = $null
    $encodedPassword = $null
    if ($secret) { $secret.Dispose() }
}
