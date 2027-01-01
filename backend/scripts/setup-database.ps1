$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$psql = 'C:\Program Files\PostgreSQL\19\bin\psql.exe'
$statusPath = Join-Path $backend '.db-setup-status.json'
$previousUrl = $env:DATABASE_URL
$previousPassword = $env:PGPASSWORD
$password = $null
$pointer = [IntPtr]::Zero
Set-Location $backend

function Write-SetupStatus([string]$state) {
    @{ state = $state; time = (Get-Date).ToUniversalTime().ToString('o') } |
        ConvertTo-Json | Set-Content -LiteralPath $statusPath -Encoding UTF8
}

try {
    Write-SetupStatus 'awaiting-password'
    $user = Read-Host 'PostgreSQL user [postgres]'
    if ([string]::IsNullOrWhiteSpace($user)) { $user = 'postgres' }
    $secret = Read-Host 'PostgreSQL password' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $pointer = [IntPtr]::Zero
    $env:PGPASSWORD = $password
    Write-SetupStatus 'connecting'
    $version = & $psql -X -w -h localhost -p 5432 -U $user -d postgres -t -A -c 'SHOW server_version;'
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL connection failed.' }
    Write-Host "Connected to PostgreSQL $version."
    $exists = & $psql -X -w -h localhost -p 5432 -U $user -d postgres -t -A -c "SELECT 1 FROM pg_database WHERE datname = 'draughts_dev';"
    if ($LASTEXITCODE -ne 0) { throw 'Database lookup failed.' }
    if ($exists -ne '1') {
        & $psql -X -w -h localhost -p 5432 -U $user -d postgres -c 'CREATE DATABASE draughts_dev;'
        if ($LASTEXITCODE -ne 0) { throw 'Database creation failed.' }
    }
    $unexpected = & $psql -X -w -h localhost -p 5432 -U $user -d draughts_dev -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_prisma_migrations');"
    if ($LASTEXITCODE -ne 0 -or $unexpected -ne '0') { throw 'Existing database has unrecognized tables. Migration stopped.' }
    $encodedUser = [Uri]::EscapeDataString($user)
    $encodedPassword = [Uri]::EscapeDataString($password)
    $env:DATABASE_URL = "postgresql://${encodedUser}:${encodedPassword}@localhost:5432/draughts_dev?schema=public"
    Write-SetupStatus 'migrating'
    & npm.cmd run db:migrate
    if ($LASTEXITCODE -ne 0) { throw 'Migration failed.' }
    & npm.cmd run db:verify
    if ($LASTEXITCODE -ne 0) { throw 'Prisma connection verification failed.' }
    $tables = & $psql -X -w -h localhost -p 5432 -U $user -d draughts_dev -t -A -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('User','Session','Match','MatchPlayer','GameState','Move') ORDER BY table_name;"
    if ($LASTEXITCODE -ne 0 -or @($tables).Count -ne 6) { throw 'Expected tables were not all found.' }
    Write-Host 'Verified tables:'
    $tables | ForEach-Object { Write-Host $_ }
    Write-SetupStatus 'complete'
    Write-Host 'Database setup complete.'
} catch {
    Write-SetupStatus 'failed'
    Write-Host $_.Exception.Message
} finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $env:DATABASE_URL = $previousUrl
    $env:PGPASSWORD = $previousPassword
    $password = $null
    $encodedPassword = $null
    if ($secret) { $secret.Dispose() }
}
