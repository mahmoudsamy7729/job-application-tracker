# MY-Tracker: install everything with one command (Windows).
#
#   irm https://raw.githubusercontent.com/mahmoudsamy7729/job-application-tracker/main/scripts/install.ps1 | iex
#
# Checks git and Node 24+ (offers to install them with winget), clones MY-Tracker into %USERPROFILE%\MY-Tracker
# (or updates it), installs the server, starts it now and at every login, connects Claude Code, and opens Claude
# on /setup. Safe to run again.
#
# Options (environment variables, since `irm | iex` can't take parameters):
#   MYTRACKER_DIR        install folder (default %USERPROFILE%\MY-Tracker)
#   MYTRACKER_REPO       where to clone from (default the GitHub repo)
#   MYTRACKER_NO_LAUNCH  1 = don't start Claude at the end (when Claude is already running this script)

$DefaultRepo = 'https://github.com/mahmoudsamy7729/job-application-tracker.git'
$HealthUrl = 'http://127.0.0.1:4177/api/health'
$McpUrl = 'http://127.0.0.1:4177/mcp'

function Test-NodeVersion([string]$VersionText) {
    if ($VersionText -notmatch '^v?(\d+)\.\d+') { return $false }
    return [int]$Matches[1] -ge 24
}

function Get-InstallDir {
    if ($env:MYTRACKER_DIR) { return $env:MYTRACKER_DIR }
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
    $norm = { param($u) ([string]$u).Trim().TrimEnd('/') -replace '\.git$', '' -replace '\\', '/' }
    if ($origin -and (& $norm $origin) -ieq (& $norm $RepoUrl)) { return 'clone' }
    return 'other'
}

# Pick up programs winget just installed, without opening a new window.
function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ';'
}

if ($env:MYTRACKER_NO_MAIN -eq '1') { return }
