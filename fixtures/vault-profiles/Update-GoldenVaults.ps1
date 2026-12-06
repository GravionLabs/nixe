#Requires -Version 7
<#
.SYNOPSIS
Regenerates the golden vaults of the profile engine (#1086) with the script of vault-setup.
.DESCRIPTION
Each case is a list of profiles applied one after the other to an empty folder, in one language.
The result is written to <case>/vault/ (the files) and <case>/tree.txt (every folder and file,
sorted, because Git keeps no empty folder). The Rust test vault::profile::tests compares the
engine with these folders. Run it again when the script or its assets change; until #1087 the
script is the reference.
.EXAMPLE
pwsh fixtures/vault-profiles/Update-GoldenVaults.ps1
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$script = Join-Path $here '../../skills/vault/vault-setup/scripts/Invoke-VaultSetup.ps1'
$cases = [ordered]@{}
foreach ($lang in 'en', 'de') {
  foreach ($profiles in @('para'), @('school'), @('teacher'), @('para', 'school'), @('para', 'teacher')) {
    $cases["$($profiles -join '-')-$lang"] = @{ profiles = $profiles; language = $lang }
  }
}

foreach ($name in $cases.Keys) {
  $case = $cases[$name]
  $dir = Join-Path $here $name
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  $vault = Join-Path $dir 'vault'
  New-Item -ItemType Directory -Path $vault -Force | Out-Null
  foreach ($p in $case.profiles) {
    & pwsh -NoProfile -File $script setup $p -Language $case.language -Vault $vault -SkipInstall | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "setup $p ($name) failed" }
  }
  $tree = Get-ChildItem -LiteralPath $vault -Recurse -Force | ForEach-Object {
    $rel = [IO.Path]::GetRelativePath($vault, $_.FullName) -replace '\\', '/'
    if ($_.PSIsContainer) { "$rel/" } else { $rel }
  } | Sort-Object -CaseSensitive
  [IO.File]::WriteAllText((Join-Path $dir 'tree.txt'), (($tree -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
  Write-Output "golden $name"
}
