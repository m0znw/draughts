$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $backend '.env'

$secret = Read-Host 'PostgreSQL password' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
$password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)

$encodedPassword = [Uri]::EscapeDataString($password)
$databaseUrl = "postgresql://postgres:${encodedPassword}@localhost:5432/draughts_dev?schema=public"

$envContent = @"
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:5173
DATABASE_URL="${databaseUrl}"
"@

Set-Content -LiteralPath $envPath -Value $envContent -Encoding UTF8
$password = $null
$encodedPassword = $null
if ($secret) { $secret.Dispose() }

Write-Host "DATABASE_URL updated in .env"
