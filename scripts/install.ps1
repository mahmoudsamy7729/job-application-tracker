# MY-Tracker: install everything with one command (Windows).
#
#   irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex
#
# Checks git and Node 24+ (offers to install them with winget), clones MY-Tracker into %USERPROFILE%\MY-Tracker
# (or updates it), installs the server, starts it now and at every login, connects Claude Code, and opens Claude
# on /setup. Safe to run again.
#
# Options (environment variables, since `irm | iex` can't take parameters):
#   MYTRACKER_CLIENT     codex or claude (defaults to Claude when installed, else Codex if found)
#   MYTRACKER_DIR        install folder (default %USERPROFILE%\MY-Tracker)
#   MYTRACKER_REPO       where to clone from (default the GitHub repo)
#   MYTRACKER_NO_LAUNCH  1 = don't start Claude at the end (automatic when Claude Code runs this script)

$DefaultRepo = 'https://github.com/mahmoudsamy7729/job-application-tracker.git'
$HealthUrl = 'http://127.0.0.1:4177/api/health'
$McpUrl = 'http://127.0.0.1:4177/mcp'

function Test-NodeVersion([string]$VersionText) {
    if ($VersionText -notmatch '^v?(\d+)\.\d+') { return $false }
    return [int]$Matches[1] -ge 24
}

# The folder an existing install runs from, read from its login launcher (see install-startup.ps1); $null if none.
function Get-InstallFromLauncher([string]$VbsText) {
    if ($VbsText -match '""([^"]+?)\\server\\src\\index\.ts""') { return $Matches[1] }
    return $null
}

function Get-LauncherPath { Join-Path ([Environment]::GetFolderPath('Startup')) 'MY-Tracker.vbs' }

# MYTRACKER_DIR, else the folder MY-Tracker is already installed in (so running again updates it rather than
# making a second copy with an empty database), else %USERPROFILE%\MY-Tracker.
function Get-InstallDir([string]$Existing) {
    if ($env:MYTRACKER_DIR) { return $env:MYTRACKER_DIR }
    if ($Existing) { return $Existing }
    return Join-Path $env:USERPROFILE 'MY-Tracker'
}

function Get-RepoUrl {
    if ($env:MYTRACKER_REPO) { return $env:MYTRACKER_REPO }
    return $DefaultRepo
}

# 'missing' (no folder, or an empty one), 'clone' (a clone of $RepoUrl), or 'other'.
function Get-FolderState([string]$Dir, [string]$RepoUrl) {
    if (-not (Test-Path -LiteralPath $Dir)) { return 'missing' }
    if (-not (Get-ChildItem -LiteralPath $Dir -Force | Select-Object -First 1)) { return 'missing' }
    if (-not (Test-Path -LiteralPath (Join-Path $Dir '.git'))) { return 'other' }
    $origin = git -C $Dir remote get-url origin 2>$null
    if ($origin -and (ConvertTo-RepoKey $origin) -eq (ConvertTo-RepoKey $RepoUrl)) { return 'clone' }
    return 'other'
}

# A repo URL reduced to host/owner/name, so the https, SSH and local-path forms of one repo compare equal.
function ConvertTo-RepoKey([string]$Url) {
    $u = ([string]$Url).Trim().TrimEnd('/', '\') -replace '\.git$', '' -replace '\\', '/'
    $u = $u -replace '^[a-zA-Z][a-zA-Z0-9+.-]+://', '' -replace '^[^@/]+@', '' -replace '^([^/:]+):(?!/)', '$1/'
    return $u.ToLowerInvariant()
}

function Test-SameFolder([string]$A, [string]$B) {
    $n = { param($p) [IO.Path]::GetFullPath($p).TrimEnd('\') }
    return (& $n $A) -ieq (& $n $B)
}

# The .exe/.cmd of a command, never its .ps1 (blocked by Windows' default execution policy); $null if none.
function Get-NativeCommand([string]$Name) {
    $c = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -match '\.(exe|cmd|bat)$' } | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
}

# The MY-Tracker folder a server process was started from, read from its command line; $null if it isn't one.
function Get-FolderFromCommandLine([string]$CommandLine) {
    if ($CommandLine -match '([A-Za-z]:\\[^"]*?)\\server\\src\\index\.ts') { return $Matches[1] }
    return $null
}

# MY-Tracker servers running now, as { Id, Folder }.
function Get-RunningServers {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
        $f = Get-FolderFromCommandLine $_.CommandLine
        if ($f) { [pscustomobject]@{ Id = $_.ProcessId; Folder = $f } }
    }
}

# npm ci in $Dir\server. Throws, without running npm anywhere else, if that folder is missing.
function Install-ServerDeps([string]$Dir) {
    $npm = Get-NativeCommand 'npm'
    if (-not $npm) { throw 'npm was not found. Reinstall Node from https://nodejs.org and run the command again.' }
    Push-Location -LiteralPath (Join-Path $Dir 'server') -ErrorAction Stop
    try {
        & $npm ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm could not install the server (see the messages above).' }
    } finally { Pop-Location }
}

# Pick up programs winget just installed, without opening a new window.
function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ';'
}

# Open Claude on /setup at the end, unless Claude Code is the one running this (it sets CLAUDECODE=1 in its
# shells) or MYTRACKER_NO_LAUNCH=1.
function Test-ShouldLaunch { -not ($env:CLAUDECODE -eq '1' -or $env:MYTRACKER_NO_LAUNCH -eq '1') }

function Test-UseCodex([string]$Client, [bool]$HasClaude, [bool]$HasCodex) {
    if ($Client) { return $Client -eq 'codex' }
    return $HasCodex -and -not $HasClaude
}

if ($env:MYTRACKER_NO_MAIN -eq '1') { return }

function Write-Step([string]$Text) { Write-Host "`n$Text" -ForegroundColor Cyan }

# y/n question; no answer (e.g. no keyboard, when Claude runs this) counts as no.
function Confirm-Yes([string]$Question) {
    try { $a = Read-Host "$Question [y/n]" } catch { return $false }
    return $a -match '^\s*(y|yes)\s*$'
}

function Test-Git { [bool](Get-Command git -ErrorAction SilentlyContinue) }
function Test-Node {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    return Test-NodeVersion (node --version)
}

# Make sure a tool is there, offering to install it with winget. Throws if it can't be had.
function Install-Tool([string]$Name, [string]$WingetId, [string]$Link, [scriptblock]$Present) {
    if (& $Present) { Write-Host "  $Name ok"; return }
    $what = if ($Name -eq 'Node') { 'Node 24 or newer' } else { $Name }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "$what is needed. Install it from $Link, then open a new PowerShell window and run the command again."
    }
    if (-not (Confirm-Yes "  $what is needed. Install it now with winget? (Windows may ask for permission)")) {
        throw "$what is needed. Install it from $Link, then run the command again."
    }
    winget install --id $WingetId -e --accept-source-agreements --accept-package-agreements
    Update-SessionPath
    if (-not (& $Present)) {
        throw "$what was installed, but this window can't see it yet. Open a new PowerShell window and run the command again."
    }
    Write-Host "  $Name installed"
}

function Wait-Health([int]$Tries = 10) {
    for ($i = 0; $i -lt $Tries; $i++) {
        try { if ((Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 3).ok) { return $true } } catch {}
        Start-Sleep -Seconds 2
    }
    return $false
}

function Install-MyTracker {
    if ($env:MYTRACKER_CLIENT -and $env:MYTRACKER_CLIENT -notin @('codex','claude')) { throw 'Choose codex or claude for MYTRACKER_CLIENT.' }
    if ($env:OS -ne 'Windows_NT') { throw 'This installer is for Windows. On other systems follow the README by hand.' }
    $launcher = Get-LauncherPath
    # An install already on this computer: the folder the login launcher starts, else a running server's folder.
    $existing = if (Test-Path -LiteralPath $launcher) { Get-InstallFromLauncher (Get-Content -Raw -LiteralPath $launcher) } else { $null }
    if (-not $existing) { $existing = @(Get-RunningServers | Select-Object -ExpandProperty Folder)[0] }
    if ($existing -and -not (Test-Path -LiteralPath (Join-Path $existing 'server\src\index.ts'))) { $existing = $null }
    $updated = $false
    $dir = Get-InstallDir $existing
    $repo = Get-RepoUrl
    $isExisting = $existing -and (Test-SameFolder $dir $existing)
    if ($isExisting) { Write-Host "MY-Tracker is already installed in $dir; updating it." }
    elseif ($existing) {
        Write-Host "MY-Tracker is already installed in $existing, and your saved jobs are there." -ForegroundColor Yellow
        Write-Host "Installing into $dir makes a separate copy with no jobs, and your computer will start that copy at login."
        if (-not (Confirm-Yes 'Install the separate copy anyway?')) {
            throw "Nothing changed. To update the copy you have, run the command again without MYTRACKER_DIR."
        }
    }

    Write-Step '[1/5] Checking git and Node'
    Install-Tool 'git' 'Git.Git' 'https://git-scm.com/download/win' { Test-Git }
    Install-Tool 'Node' 'OpenJS.NodeJS.LTS' 'https://nodejs.org' { Test-Node }

    Write-Step "[2/5] Getting MY-Tracker into $dir"
    switch (Get-FolderState $dir $repo) {
        'missing' {
            git clone $repo $dir
            if ($LASTEXITCODE -ne 0) { throw "Could not download MY-Tracker from $repo." }
        }
        'clone' {
            $before = git -C $dir rev-parse HEAD
            git -C $dir pull --ff-only
            if ($LASTEXITCODE -ne 0) { Write-Warning 'Could not update (local changes?). Going on with the code as it is.' }
            $updated = $before -ne (git -C $dir rev-parse HEAD)
        }
        default {
            if ($isExisting) {
                throw "$dir is your MY-Tracker install, but it isn't a clone of $repo, so it can't be updated " +
                    'automatically. Update it by hand (git pull in that folder) and run the command again.'
            }
            throw "$dir already exists and isn't a MY-Tracker folder. Nothing was changed. Choose another folder: " +
                "`$env:MYTRACKER_DIR = 'D:\MY-Tracker' and run the command again."
        }
    }

    Write-Step '[3/5] Installing the server'
    Install-ServerDeps $dir

    Write-Step '[4/5] Starting the server (now and at every login)'
    # Restart a server running old code (just updated) or another copy (the person chose this one).
    foreach ($s in @(Get-RunningServers)) {
        if ($updated -or -not (Test-SameFolder $s.Folder $dir)) {
            Write-Host '  Restarting the server so the new version runs'
            Stop-Process -Id $s.Id -Force -ErrorAction SilentlyContinue
        }
    }
    powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'scripts\install-startup.ps1')
    # Its own one-shot health check can be too quick on a first start; judge by Wait-Health alone.
    if (-not (Wait-Health)) { throw "The server didn't start. Look at $(Join-Path $dir 'data\server.log')." }
    Write-Host '  Server is running: http://127.0.0.1:4177/'

    $claude = Get-NativeCommand 'claude'
    $codex = Get-NativeCommand 'codex'
    if (Test-UseCodex $env:MYTRACKER_CLIENT ([bool]$claude) ([bool]$codex)) {
        Write-Step '[5/5] Connecting Codex'
        if (-not (Test-Path (Join-Path $dir '.codex\config.toml'))) {
            throw 'This checkout lacks Codex support. Update it before starting Codex.'
        }
        Write-Host "Open $dir as a trusted project in Codex and start a new chat." -ForegroundColor Green
        Write-Host 'Run $tracker-setup. The project already defines my-tracker MCP.'
        return
    }
    Write-Step '[5/5] Connecting Claude'
    if ($claude) {
        & $claude mcp get my-tracker *> $null
        if ($LASTEXITCODE -eq 0) { Write-Host '  my-tracker is already connected' }
        else {
            & $claude mcp add --transport http --scope user my-tracker $McpUrl
            if ($LASTEXITCODE -ne 0) { Write-Warning 'Could not connect my-tracker; the folder''s .mcp.json still connects it there.' }
        }
        if (-not (Test-ShouldLaunch)) {
            Write-Host "`nDone. Open a new Claude Code session in $dir and type /setup." -ForegroundColor Green
        } else {
            Write-Host "`nDone. Starting Claude on /setup: it asks for your CV and the countries you want." -ForegroundColor Green
            Set-Location $dir
            & $claude '/setup'
        }
    } else {
        Write-Host "`nDone. Last step, in the Claude app:" -ForegroundColor Green
        Write-Host '  1. Open the Code tab and start a session in this folder:'
        Write-Host "     $dir" -ForegroundColor Yellow
        Write-Host '  2. Approve the my-tracker server when asked, then type /setup'
        Write-Host '  Claude asks for your CV and the countries you want, and does the rest.'
    }
}

try {
    Install-MyTracker
} catch {
    Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red
}
