#Requires -Version 7
<#
.SYNOPSIS
Checks Nixe and installs an own vault profile into <app data>/profiles/<id>/.
.DESCRIPTION
check              probes Nixe, prints the folder of own profiles and the ids that are taken.
install <folder>   copies profile.json and assets/ of <folder> to <app data>/profiles/<id>/, then checks that
                   `nixe vault profiles` lists it and that `nixe vault setup <id> --dry-run` on an empty folder works in
                   every language. On a fault the copy is removed. The id of a built-in profile and an existing folder
                   are refused; nothing else is ever changed.
.EXAMPLE
pwsh scripts/Invoke-VaultProfile.ps1 install /tmp/draft
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory, Position = 0)][ValidateSet('check', 'install')][string]$Command,
  [Parameter(Position = 1)][string]$Draft
)

$ErrorActionPreference = 'Stop'
$nixeMin = '1.28.0'
$nixeHint = "vault-profile needs Nixe $nixeMin or newer (own vault profiles and ``nixe vault setup --dry-run``): install or update Nixe and run it again. Nothing was written."

# Two steps that never start the app: `nixe export --help` is a usage error that prints the usage (an old Nixe opens its
# window for an unknown subcommand), then `nixe version`.
function Test-Nixe {
  if (-not (Get-Command nixe -ErrorAction SilentlyContinue)) { return $false }
  $usage = (& nixe export --help 2>&1 | Out-String)
  if ($usage -notmatch '(?m)^\s*nixe version\b') { return $false }
  $text = (& nixe version 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $text -notmatch '^\d+\.\d+\.\d+') { return $false }
  return [version]($Matches[0]) -ge [version]$nixeMin
}

# The place the command line of Nixe reads (cli.rs, app_data_dir).
function Get-ProfilesDir {
  $base = if ($IsMacOS) { if ($env:HOME) { Join-Path $env:HOME 'Library/Application Support' } }
  elseif ($IsWindows) { $env:APPDATA }
  elseif ($env:XDG_DATA_HOME) { $env:XDG_DATA_HOME }
  elseif ($env:HOME) { Join-Path $env:HOME '.local/share' }
  if (-not $base) { throw 'the app data folder of Nixe cannot be found' }
  Join-Path $base 'dev.nixe.app' 'profiles'
}

# The profiles Nixe lists, and its stderr lines (the faulty own profiles with folder and reason).
function Get-Profiles {
  $all = @(& nixe vault profiles --json 2>&1)
  $code = $LASTEXITCODE
  $faults = @($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
  $json = @($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n"
  if ($code -ne 0) { throw "nixe vault profiles failed ($code): $($faults -join ' ')" }
  $list = try { $json | ConvertFrom-Json -AsHashtable } catch { throw 'nixe vault profiles --json printed no JSON' }
  [pscustomobject]@{ List = @($list); Faults = $faults }
}

if (-not (Test-Nixe)) { throw $nixeHint }
$profilesDir = Get-ProfilesDir
$known = Get-Profiles

if ($Command -eq 'check') {
  Write-Output "own profiles: $profilesDir"
  foreach ($p in $known.List) { Write-Output "taken id: $($p['id']) ($($p['source']))" }
  foreach ($f in $known.Faults) { Write-Output "faulty profile: $f" }
  return
}

if (-not $Draft) { throw 'install needs the folder with profile.json' }
$manifestFile = Join-Path $Draft 'profile.json'
if (-not (Test-Path -LiteralPath $manifestFile -PathType Leaf)) { throw "$manifestFile is missing" }
$manifest = try { Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json -AsHashtable } catch { throw "$manifestFile is not JSON: $($_.Exception.Message)" }
$id = $manifest['id']
# the id is a folder name, so it is checked before any path is built from it
if ($id -isnot [string] -or $id -cnotmatch '\A[a-z][a-z0-9-]*\z') { throw "/id: '$id' must start with a lower case letter and hold only a-z, 0-9 and '-'. Nothing was written." }
if ($known.List | Where-Object { $_['source'] -eq 'builtin' -and $_['id'] -eq $id }) { throw "/id: '$id' is the id of a built-in profile, choose another one. Nothing was written." }
$target = Join-Path $profilesDir $id
if (Test-Path -LiteralPath $target) { throw "/id: $target exists, an own profile is never overwritten: choose another id. Nothing was written." }

$empty = Join-Path ([System.IO.Path]::GetTempPath()) "vault-profile-$([guid]::NewGuid().ToString('n'))"
$done = $false
$null = New-Item -ItemType Directory -Path $target
try {
  Copy-Item -LiteralPath $manifestFile -Destination $target
  $assets = Join-Path $Draft 'assets'
  if (Test-Path -LiteralPath $assets) { Copy-Item -LiteralPath $assets -Destination $target -Recurse }

  $after = Get-Profiles
  if (-not ($after.List | Where-Object { $_['source'] -eq 'own' -and $_['id'] -eq $id })) {
    $why = @($after.Faults | Where-Object { $_.Contains($target) })
    if (-not $why) { $why = @("it is not listed; does Nixe read another folder than ${profilesDir}?") }
    throw "nixe vault profiles refuses the profile: $($why -join ' ')"
  }

  $null = New-Item -ItemType Directory -Path $empty
  $reports = foreach ($language in @($manifest['languages'])) {
    $report = @(& nixe vault setup $id --dry-run --language $language --vault $empty 2>&1 | ForEach-Object { "$_" })
    if ($LASTEXITCODE -ne 0) { throw "nixe vault setup $id --dry-run ($language) refuses the profile: $($report -join ' ')" }
    $report
  }
  $done = $true
}
finally {
  if (Test-Path -LiteralPath $empty) { Remove-Item -LiteralPath $empty -Recurse -Force }
  # only the folder this run created
  if (-not $done) { Remove-Item -LiteralPath $target -Recurse -Force }
}

Write-Output "written: $target"
Write-Output $reports
