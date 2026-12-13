# Starts the MY-Tracker server at Windows login (hidden window), and starts it now.
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1 [-Uninstall]
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $repo 'server\src\index.ts'
$startup = [Environment]::GetFolderPath('Startup')
$launcher = Join-Path $startup 'MY-Tracker.vbs'

if ($Uninstall) {
    Remove-Item $launcher -ErrorAction SilentlyContinue
    Write-Host "Removed $launcher. A server that is already running keeps running until you sign out."
    return
}

$node = (Get-Command node -ErrorAction Stop).Source
$log = Join-Path $repo 'data\server.log'
New-Item -ItemType Directory -Force (Join-Path $repo 'data') | Out-Null

# VBScript runs the command with no window (style 0) and does not wait.
$cmd = "cmd /c """"$node"" ""$entry"" >> ""$log"" 2>&1"""
$escaped = $cmd.Replace('"', '""')   # VBScript escapes a quote by doubling it
$vbs = 'CreateObject("WScript.Shell").Run "' + $escaped + '", 0, False'
Set-Content -Path $launcher -Value $vbs -Encoding ASCII
Write-Host "Installed $launcher"

try {
    Invoke-RestMethod -Uri 'http://127.0.0.1:4177/api/health' -TimeoutSec 2 | Out-Null
    Write-Host 'Server is already running.'
} catch {
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$launcher`""
    Start-Sleep -Seconds 3
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4177/api/health' -TimeoutSec 5
    Write-Host "Server started: ok=$($health.ok)"
}
