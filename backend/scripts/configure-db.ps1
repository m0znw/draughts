$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $backend '.env'

Write-Host "PostgreSQL Database Configuration"
Write-Host "=================================="
Write-Host ""

$secret = Read-Host 'PostgreSQL password' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
$password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)

$encodedUser = [Uri]::EscapeDataString($user)
$encodedPassword = [Uri]::EscapeDataString($password)
$databaseUrl = "postgresql://${encodedUser}:${encodedPassword}@localhost:5432/draughts_dev?schema=public"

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

Write-Host ""
Write-Host "DATABASE_URL updated in .env"
Write-Host "Testing connection..."

$env:PGPASSWORD = $password
& "C:\Program Files\PostgreSQL\19\bin\psql.exe" -h localhost -p 5432 -U $user -d draughts_dev -c "SELECT 1;" 2>&1 | Out-Null
if ($LASTEXITCODE -eq 0) {
    Write-Host "Connection successful!"
    Write-Host ""
    Write-Host "Running Prisma validation..."
    Set-Location $backend
    & npm.cmd run db:validate
    if ($LASTEXITCODE -eq 0) {
        Write-Host ""
        Write-Host "Checking migration status..."
        & npm.cmd run db:status
    }
} else {
    Write-Host "Connection failed. Please verify your credentials."
}
