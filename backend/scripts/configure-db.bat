@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0.."

powershell -ExecutionPolicy Bypass -Command "$secret = Read-Host 'PostgreSQL password' -AsSecureString; $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret); $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $encodedPassword = [Uri]::EscapeDataString($password); $databaseUrl = \"postgresql://postgres:${encodedPassword}@localhost:5432/draughts_dev?schema=public\"; $envContent = \"NODE_ENV=development`r`nPORT=5000`r`nFRONTEND_URL=http://localhost:5173`r`nDATABASE_URL=\"\"${databaseUrl}\"\"`r`n\"; Set-Content -LiteralPath '.env' -Value $envContent -Encoding UTF8; $password = $null; $encodedPassword = $null; if ($secret) { $secret.Dispose() }; Write-Host 'DATABASE_URL updated in .env'; Set-Location .; npm run db:validate; npm run db:status"

pause
