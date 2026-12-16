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

Assert-Equal (Test-UseCodex 'codex' $true $true) $true 'explicit Codex wins'
Assert-Equal (Test-UseCodex 'claude' $false $true) $false 'explicit Claude wins'
Assert-Equal (Test-UseCodex '' $false $true) $true 'Codex without Claude'
Assert-Equal (Test-UseCodex '' $true $true) $false 'keep existing Claude default'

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

# Native commands: npm.ps1 / claude.ps1 are blocked by the default execution policy, so the script must call
# the .cmd/.exe and never a bare `npm` or `claude`.
$npm = Get-NativeCommand 'npm'
Assert-Equal ([bool]($npm -match '\.(cmd|exe)$')) $true 'npm resolves to npm.cmd, not npm.ps1'
powershell -NoProfile -ExecutionPolicy Restricted -Command "& '$npm' --version" *> $null
Assert-Equal $LASTEXITCODE 0 'npm runs under the Restricted execution policy'
$src = Get-Content -Raw (Join-Path $PSScriptRoot '..\install.ps1')
Assert-Equal ([regex]::Matches($src, '(?m)^\s*(npm|claude)\s').Count) 0 'no bare npm or claude calls'
Assert-Equal (Get-NativeCommand 'no-such-tool-xyz') $null 'missing command gives $null'

# The folder a running server was started from, read from its command line.
Assert-Equal (Get-FolderFromCommandLine '"C:\Program Files\nodejs\node.exe" "D:\work\MY-Tracker\server\src\index.ts"') 'D:\work\MY-Tracker' 'server folder from command line'
Assert-Equal (Get-FolderFromCommandLine 'node C:\apps\other\index.js') $null 'other node process'

Assert-Equal (Test-SameFolder 'D:\work\MY-Tracker\' 'd:\WORK\my-tracker') $true 'same folder, other case and trailing slash'
Assert-Equal (Test-SameFolder 'D:\a' 'D:\b') $false 'different folders'

# A clone over SSH is still this repo.
$tmp2 = Join-Path ([IO.Path]::GetTempPath()) ("mt-test-" + [guid]::NewGuid().ToString('N'))
try {
    git init -q $tmp2
    git -C $tmp2 remote add origin 'git@github.com:mahmoudsamy7729/job-application-tracker.git'
    Assert-Equal (Get-FolderState $tmp2 $repo) 'clone' 'SSH clone of this repo'

    # Install-ServerDeps must stop, not run npm somewhere else, when server\ is missing.
    $here = (Get-Location).Path
    $threw = $false
    try { Install-ServerDeps $tmp2 } catch { $threw = $true }
    Assert-Equal $threw $true 'Install-ServerDeps stops when server\ is missing'
    Assert-Equal (Get-Location).Path $here 'and stays in the same folder'
} finally {
    Remove-Item -Recurse -Force $tmp2 -ErrorAction SilentlyContinue
}

# Test-ShouldLaunch: don't open another Claude when Claude itself runs the installer.
$savedCC = $env:CLAUDECODE; $savedNL = $env:MYTRACKER_NO_LAUNCH
Remove-Item Env:CLAUDECODE, Env:MYTRACKER_NO_LAUNCH -ErrorAction SilentlyContinue
Assert-Equal (Test-ShouldLaunch) $true 'plain PowerShell window opens Claude'
$env:CLAUDECODE = '1'
Assert-Equal (Test-ShouldLaunch) $false 'inside Claude Code it does not'
Remove-Item Env:CLAUDECODE
$env:MYTRACKER_NO_LAUNCH = '1'
Assert-Equal (Test-ShouldLaunch) $false 'MYTRACKER_NO_LAUNCH still works'
Remove-Item Env:MYTRACKER_NO_LAUNCH
if ($savedCC) { $env:CLAUDECODE = $savedCC }; if ($savedNL) { $env:MYTRACKER_NO_LAUNCH = $savedNL }

if ($script:failures) { Write-Host "$script:failures failed" -ForegroundColor Red; exit 1 }
Write-Host 'all passed'
