# Tests for the helper functions in scripts\install.ps1.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test\install.tests.ps1
$ErrorActionPreference = 'Stop'
$env:MYTRACKER_NO_MAIN = '1'
. (Join-Path $PSScriptRoot '..\install.ps1')
Remove-Item Env:MYTRACKER_NO_MAIN

$script:failures = 0
function Assert-Equal($actual, $expected, [string]$name) {
    if ($actual -eq $expected) { Write-Host "ok   $name" }
    else { Write-Host "FAIL $name - expected '$expected', got '$actual'" -ForegroundColor Red; $script:failures++ }
}

# Test-NodeVersion
Assert-Equal (Test-NodeVersion 'v24.20.0') $true 'Node 24 is enough'
Assert-Equal (Test-NodeVersion 'v26.1.0') $true 'Node 26 is enough'
Assert-Equal (Test-NodeVersion 'v20.11.1') $false 'Node 20 is too old'
Assert-Equal (Test-NodeVersion '') $false 'no Node'
Assert-Equal (Test-NodeVersion 'node: not found') $false 'junk text'

# Get-InstallDir
$saved = $env:MYTRACKER_DIR
$env:MYTRACKER_DIR = 'C:\x'
Assert-Equal (Get-InstallDir) 'C:\x' 'MYTRACKER_DIR wins'
Remove-Item Env:MYTRACKER_DIR
Assert-Equal (Get-InstallDir) (Join-Path $env:USERPROFILE 'MY-Tracker') 'default folder'
if ($saved) { $env:MYTRACKER_DIR = $saved }

# Get-InstallFromLauncher: an existing install (the login launcher) is updated, not cloned again.
$vbs = 'CreateObject("WScript.Shell").Run "cmd /c """"C:\Program Files\nodejs\node.exe"" ""D:\work\MY-Tracker\server\src\index.ts"" >> ""D:\work\MY-Tracker\data\server.log"" 2>&1""", 0, False'
Assert-Equal (Get-InstallFromLauncher $vbs) 'D:\work\MY-Tracker' 'folder from the login launcher'
Assert-Equal (Get-InstallFromLauncher '') $null 'no launcher'
Assert-Equal (Get-InstallFromLauncher 'something else') $null 'launcher without MY-Tracker'
$env:MYTRACKER_DIR = 'C:\x'
Assert-Equal (Get-InstallDir -Existing 'D:\work\MY-Tracker') 'C:\x' 'MYTRACKER_DIR beats an existing install'
Remove-Item Env:MYTRACKER_DIR
Assert-Equal (Get-InstallDir -Existing 'D:\work\MY-Tracker') 'D:\work\MY-Tracker' 'existing install beats the default'
if ($saved) { $env:MYTRACKER_DIR = $saved }

# Get-RepoUrl
Assert-Equal (Get-RepoUrl) 'https://github.com/mahmoudsamy7729/job-application-tracker.git' 'default repo'

# Get-FolderState
$repo = 'https://github.com/mahmoudsamy7729/job-application-tracker.git'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("mt-test-" + [guid]::NewGuid().ToString('N'))
try {
    Assert-Equal (Get-FolderState (Join-Path $tmp 'none') $repo) 'missing' 'missing folder'
    $other = Join-Path $tmp 'other'
    New-Item -ItemType Directory -Force $other | Out-Null
    Set-Content (Join-Path $other 'notes.txt') 'hi'
    Assert-Equal (Get-FolderState $other $repo) 'other' 'folder with files'
    $empty = Join-Path $tmp 'empty'
    New-Item -ItemType Directory -Force $empty | Out-Null
    Assert-Equal (Get-FolderState $empty $repo) 'missing' 'empty folder counts as missing'
    $clone = Join-Path $tmp 'clone'
    git init -q $clone
    git -C $clone remote add origin 'https://github.com/mahmoudsamy7729/job-application-tracker'
    Assert-Equal (Get-FolderState $clone $repo) 'clone' 'clone of this repo (no .git suffix)'
    git -C $clone remote set-url origin 'https://github.com/someone/else.git'
    Assert-Equal (Get-FolderState $clone $repo) 'other' 'clone of another repo'
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

if ($script:failures) { Write-Host "$script:failures failed" -ForegroundColor Red; exit 1 }
Write-Host 'all passed'
