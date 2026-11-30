<#
.SYNOPSIS
    StockPulse PostgreSQL Backup Script (Windows PowerShell)

.DESCRIPTION
    Reads DATABASE_URL from the environment (or server/.env / .env) and writes
    a timestamped plain-SQL dump into server/backups/ using pg_dump.

.EXAMPLE
    .\server\scripts\backup.ps1
    .\server\scripts\backup.ps1 -BackupDir "D:\Backups\StockPulse"
#>

param(
    [string]$BackupDir = ""
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ServerDir = Split-Path -Parent $ScriptDir
$RootDir = Split-Path -Parent $ServerDir

function Get-DatabaseUrlFromEnvFile {
    param([string]$FilePath)
    if (-not (Test-Path $FilePath)) { return $null }
    foreach ($line in Get-Content $FilePath) {
        $trimmed = $line.Trim()
        if ($trimmed -eq "" -or $trimmed.StartsWith("#")) { continue }
        if ($trimmed -match "^DATABASE_URL\s*=\s*(.+)$") {
            $val = $Matches[1].Trim()
            if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
                $val = $val.Substring(1, $val.Length - 2)
            }
            return $val
        }
    }
    return $null
}

$DatabaseUrl = $env:DATABASE_URL
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    $DatabaseUrl = Get-DatabaseUrlFromEnvFile -FilePath (Join-Path $ServerDir ".env")
}
if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    $DatabaseUrl = Get-DatabaseUrlFromEnvFile -FilePath (Join-Path $RootDir ".env")
}

if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
    Write-Error "DATABASE_URL is not set in the environment or .env file."
    exit 1
}

if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    Write-Error "pg_dump is not installed or not in PATH."
    exit 1
}

if ([string]::IsNullOrWhiteSpace($BackupDir)) {
    $BackupDir = Join-Path $ServerDir "backups"
}
if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}

$Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$OutFile = Join-Path $BackupDir "stockpulse-backup-$Timestamp.sql"

Write-Host "Starting StockPulse database backup..."
& pg_dump $DatabaseUrl --no-owner --no-acl -f $OutFile
if ($LASTEXITCODE -ne 0) {
    Write-Error "pg_dump failed with exit code $LASTEXITCODE"
    exit $LASTEXITCODE
}

Write-Host "Backup written successfully: $OutFile"
