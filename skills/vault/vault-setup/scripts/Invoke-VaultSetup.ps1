#Requires -Version 7
<#
.SYNOPSIS
Sets up a vault through Nixe, sets folder roles and updates the core rules of the rules file.
.DESCRIPTION
setup <profile> [-Language en|de]      calls `nixe vault setup <profile>` (folders, .nixe/config.json, templates, rules), relays its
                                       report, then installs the skills `nixe vault profiles --json` lists for the profile.
                                       Needs Nixe 1.26.0 or newer: without it, or with an older one, it stops and writes nothing.
role <name> <path> [description]       set or change a folder role; -List lists, -Remove <name> removes
update                                 move the skills of the vault groups from GravionLabs/skills to GravionLabs/nixe,
                                       and replace committed copies of the old template skills (after a question: without -Yes
                                       it only lists them), npx skills check + update, then the core block of the rules file
                                       (AGENTS.md, or CLAUDE.md in a vault that has not moved its rules)
update -MoveRules                      first moves the rules of a vault from CLAUDE.md to AGENTS.md (git mv in a Git repository,
                                       else a rename) and leaves a CLAUDE.md with the one line @AGENTS.md; without it update only
                                       reports the offer
Never overwrites an existing note, never commits. Prints a summary.
The roles attachments and inbox never share a folder: role refuses it, a vault that
already has it gets a warning.
.PARAMETER SkipInstall
Do not run npx skills (tests, offline).
.PARAMETER MoveRules
Answers the question of update (move the rules from CLAUDE.md to AGENTS.md) with yes. Without it nothing is renamed.
.PARAMETER Yes
Answers the question of update (replace the committed copies of the old template skills) with yes. Without it nothing is removed.
.EXAMPLE
pwsh scripts/Invoke-VaultSetup.ps1 setup <profile> -Language de -Vault ~/vault
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory, Position = 0)][ValidateSet('setup', 'role', 'update')][string]$Command,
  [Parameter(Position = 1)][string]$Arg1,
  [Parameter(Position = 2)][string]$Arg2,
  [Parameter(Position = 3)][string]$Arg3,
  [string]$Vault = '.',
  [string]$Language = '',
  [switch]$List,
  [string]$Remove = '',
  [switch]$SkipInstall,
  [switch]$Yes,
  [switch]$MoveRules
)

$ErrorActionPreference = 'Stop'
$skillDir = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $skillDir 'assets'
$root = (Resolve-Path -LiteralPath $Vault).Path
$cfgFile = Join-Path $root '.nixe/config.json'
$claudeFile = Join-Path $root 'CLAUDE.md'
# the rules file: AGENTS.md, or CLAUDE.md in a vault that has not moved its rules
$rulesFile = if (Test-Path -LiteralPath (Join-Path $root 'AGENTS.md')) { Join-Path $root 'AGENTS.md' } else { $claudeFile }
$startMark = '<!-- vault-core:start -->'
$endMark = '<!-- vault-core:end -->'
$ownHeading = '## Vault-specific rules'
$utf8 = [System.Text.UTF8Encoding]::new($false)
$summary = [System.Collections.Generic.List[string]]::new()

function Read-Text($p) { [System.IO.File]::ReadAllText($p, $utf8) }
function Write-Text($p, $t) {
  $d = Split-Path -Parent $p
  if ($d -and -not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
  [System.IO.File]::WriteAllText($p, ($t -replace "`r`n", "`n"), $utf8)
}
function Read-Json($p) { Get-Content -LiteralPath $p -Raw | ConvertFrom-Json -AsHashtable }
function Read-Config { if (Test-Path -LiteralPath $cfgFile) { Read-Json $cfgFile } else { @{} } }
$standard = @(Read-Json (Join-Path $assets 'standard-roles.json'))
function Save-Config($c) { Write-Text $cfgFile (($c | ConvertTo-Json -Depth 6) + "`n") }
function Add-NoteFile($src, $dest) {
  # never overwrites
  if (Test-Path -LiteralPath $dest) { $summary.Add("kept $([IO.Path]::GetRelativePath($root, $dest))"); return }
  Write-Text $dest (Read-Text $src)
  $summary.Add("created $([IO.Path]::GetRelativePath($root, $dest))")
}
function Test-Inside($rel) {
  if ([IO.Path]::IsPathRooted($rel)) { return $false }
  $full = [IO.Path]::GetFullPath((Join-Path $root $rel))
  $r = $root.TrimEnd('/', '\') + [IO.Path]::DirectorySeparatorChar
  return ($full + [IO.Path]::DirectorySeparatorChar).StartsWith($r) -or $full -eq $root.TrimEnd('/', '\')
}
function Get-Norm($p) { ($p -replace '\\', '/').Trim('/').ToLowerInvariant() }

# The roles inbox and attachments must differ: the import empties the inbox. An unset role is its English default.
function Test-InboxClash($folders) {
  $full = foreach ($k in 'inbox', 'attachments') {
    $v = if ($folders) { $folders[$k] }
    $p = if ($null -eq $v) { $k.Substring(0, 1).ToUpperInvariant() + $k.Substring(1) } elseif ($v -is [string]) { $v } else { [string]$v['path'] }
    [IO.Path]::GetFullPath((Join-Path $root $p)).TrimEnd('/', '\')
  }
  return $full[0] -eq $full[1]
}
function Get-ClashText($lang) {
  $name = if ($lang -eq 'de') { 'Anhänge' } else { 'Attachments' }
  "the roles 'attachments' and 'inbox' point to the same folder (the import empties the inbox, attachments must stay). Proposal: role attachments $name"
}

function Get-CoreBlock {
  $body = (Read-Text (Join-Path $assets 'core/CLAUDE-core.md')).Trim()
  "$startMark`n$body`n$endMark"
}

# Replaces the core block; returns inserted | replaced | unchanged | created. The text outside the markers is never touched.
function Set-CoreBlock {
  $block = Get-CoreBlock
  if (-not (Test-Path -LiteralPath $rulesFile)) {
    Write-Text $rulesFile "# Vault`n`n$block`n`n$ownHeading`n"
    return 'created'
  }
  $text = (Read-Text $rulesFile) -replace "`r`n", "`n"
  $rx = [regex]::new('(?s)' + [regex]::Escape($startMark) + '.*?' + [regex]::Escape($endMark))
  if ($rx.IsMatch($text)) {
    $new = $rx.Replace($text, { param($m) $block }, 1)
    if ($new -ceq $text) { return 'unchanged' }
    Write-Text $rulesFile $new
    return 'replaced'
  }
  # block missing: insert it after the first heading line, else at the top
  $lines = [System.Collections.Generic.List[string]]($text -split "`n")
  $at = 0
  if ($lines.Count -gt 0 -and $lines[0] -match '^# ') { $at = 1 }
  $lines.Insert($at, "`n$block`n")
  Write-Text $rulesFile (($lines -join "`n").TrimEnd() + "`n")
  return 'inserted'
}

function Invoke-Skills($argv, $what) {
  if ($SkipInstall) { $summary.Add("skipped npx skills ($what)"); return }
  if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { Write-Warning "npx not found: $what not run"; $summary.Add("npx missing: $what not run"); return }
  Push-Location $root
  try {
    & npx skills @argv
    if ($LASTEXITCODE -ne 0) { Write-Warning "npx skills $($argv -join ' ') exited with $LASTEXITCODE"; $summary.Add("npx skills $($argv[0]) failed ($LASTEXITCODE)") }
    else { $summary.Add("npx skills $($argv[0]) done") }
  } finally { Pop-Location }
}

# The profiles are data of Nixe (GravionLabs/nixe#1087): the script calls `nixe vault setup` and installs the skills the core lists.
# The probe never starts the app (GravionLabs/nixe#1143): a Nixe that does not know the first argument as a subcommand opens its window,
# and `nixe vault --help` or `nixe version` would do that on 1.25.0. `nixe export --help` is known since 1.16 and prints the usage with
# exit 2 and no window. Its usage without the line `nixe version` is a Nixe older than $nixeMin; otherwise `nixe version` is compared with it.
$nixeMin = '1.26.0'
$nixeHint = "setup needs Nixe $nixeMin or newer (the command line of GravionLabs/nixe, commands `nixe vault setup <profile>` and `nixe version`): install or update Nixe and run setup again. Nothing was written."
function Test-Nixe {
  if (-not (Get-Command nixe -ErrorAction SilentlyContinue)) { return $false }
  $usage = (& nixe export --help 2>&1 | Out-String)
  if ($usage -notmatch '(?m)^\s*nixe version\b') { return $false }
  $text = (& nixe version 2>$null | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $text -notmatch '^\d+\.\d+\.\d+') { return $false }
  return [version]($Matches[0]) -ge [version]$nixeMin
}

function Invoke-Setup {
  if (-not $Arg1) { throw 'setup needs a profile (nixe vault profiles lists them)' }
  if ($Arg1.StartsWith('-')) { throw "'$Arg1' is not a profile name (nixe vault profiles lists them)" }
  if (-not (Test-Nixe)) { throw $nixeHint }
  $argv = @('vault', 'setup', $Arg1)
  if ($Language) { $argv += '--language'; $argv += $Language }
  $argv += '--vault'; $argv += $root
  $report = & nixe @argv 2>&1 | ForEach-Object { "$_" }
  if ($LASTEXITCODE -ne 0) { throw "nixe vault setup $Arg1 failed ($LASTEXITCODE), nothing changed: $($report -join ' ')" }
  foreach ($l in $report) { $summary.Add([string]$l) }
  # the skills of the profile, listed by the core
  $json = (& nixe vault profiles --json 2>$null | Out-String)
  if ($LASTEXITCODE -ne 0) { throw "nixe vault profiles --json failed ($LASTEXITCODE): the profile $Arg1 is set up, its skills were not installed" }
  $list = try { $json | ConvertFrom-Json -AsHashtable } catch { throw "nixe vault profiles --json printed no JSON: the profile $Arg1 is set up, its skills were not installed" }
  $skills = @(@($list) | Where-Object { $_['id'] -eq $Arg1 } | ForEach-Object { $_['skills'] })
  if ($skills.Count -eq 0) { $summary.Add("no skills listed for profile $Arg1"); return }
  $argv = @('add', 'GravionLabs/nixe')
  foreach ($s in $skills) { $argv += '--skill'; $argv += $s }
  $argv += '-y'
  Invoke-Skills $argv "install of the $Arg1 skills"
}

function Invoke-Role {
  $cfg = Read-Config
  if (-not $cfg.ContainsKey('folders') -or $null -eq $cfg['folders']) { $cfg['folders'] = @{} }
  $folders = $cfg['folders']
  $path = { param($v) if ($v -is [string]) { $v } else { [string]$v['path'] } }
  if ($List) {
    foreach ($k in $folders.Keys | Sort-Object) {
      $v = $folders[$k]; $d = if ($v -is [string]) { '' } else { [string]$v['description'] }
      $summary.Add(("{0}`t{1}`t{2}" -f $k, (& $path $v), $d))
    }
    if ($summary.Count -eq 0) { $summary.Add('no roles set (the standard roles use their English folder names)') }
    return
  }
  if ($Remove) {
    if (-not $folders.ContainsKey($Remove)) { throw "role '$Remove' is not set" }
    $clashed = Test-InboxClash $folders
    $folders.Remove($Remove)
    if (-not $clashed -and (Test-InboxClash $folders)) { throw "role '$Remove' not removed: $(Get-ClashText $cfg['language'])" }
    Save-Config $cfg
    $summary.Add("removed role $Remove (the folder stays)")
    return
  }
  $name = $Arg1; $rel = $Arg2; $desc = $Arg3
  if (-not $name -or -not $rel) { throw 'role needs <name> <path> [description], -List or -Remove <name>' }
  if ($name -cnotmatch '^[a-z][a-z0-9-]*$') { throw "role name '$name' must be lower case letters, digits and '-'" }
  if (-not (Test-Inside $rel)) { throw "path '$rel' is outside the vault" }
  $isOwn = $name -notin $standard
  if ($isOwn -and -not $desc) { throw "own role '$name' needs a description (what belongs in the folder)" }
  if ($name -in 'inbox', 'attachments') {
    $next = @{ inbox = $folders['inbox']; attachments = $folders['attachments'] }
    $next[$name] = $rel
    if (Test-InboxClash $next) { throw "path '$rel' refused: $(Get-ClashText $cfg['language'])" }
  }
  foreach ($k in $folders.Keys) {
    if ($k -ne $name -and (Get-Norm (& $path $folders[$k])) -eq (Get-Norm $rel)) { throw "folder '$rel' already has the role '$k' (one role per folder)" }
  }
  $folders[$name] = if ($desc) { [ordered]@{ path = $rel; description = $desc } } else { $rel }
  New-Item -ItemType Directory -Path (Join-Path $root $rel) -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $root '.nixe') -Force | Out-Null
  Save-Config $cfg
  $summary.Add("role $name -> $rel")
}

# A vault that installed its skills from the old source GravionLabs/skills moves them to GravionLabs/nixe.
# `npx skills add` of an installed name from another source replaces it and rewrites the lock entry, so each skill is added on its own:
# one the new source lacks fails alone and stays installed. Runs once: without an old entry in the lock it does nothing, silently.
function Move-OldSourceSkills {
  $lockFile = Join-Path $root 'skills-lock.json'
  if (-not (Test-Path -LiteralPath $lockFile)) { return }
  $old = 'GravionLabs/skills'
  $find = {
    $lock = try { Read-Json $lockFile } catch { Write-Warning "skills-lock.json not readable: $_"; $null }
    $names = [System.Collections.Generic.List[string]]::new()
    if ($lock -and $lock['skills'] -is [System.Collections.IDictionary]) {
      foreach ($k in $lock['skills'].Keys) {
        $e = $lock['skills'][$k]
        if ($e -is [System.Collections.IDictionary] -and [string]$e['source'] -ieq $old -and $k -in $ours) { $names.Add([string]$k) }
      }
    }
    , $names
  }
  $ours = @(Read-Json (Join-Path $assets 'skills.json'))
  $todo = & $find
  if ($todo.Count -eq 0) { return }
  if ($SkipInstall) { $summary.Add("skipped npx skills (move of $($todo.Count) skills to GravionLabs/nixe)"); return }
  if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { Write-Warning 'npx not found: move to GravionLabs/nixe not run'; $summary.Add('npx missing: move to GravionLabs/nixe not run'); return }
  Push-Location $root
  try {
    foreach ($name in $todo) {
      & npx skills add GravionLabs/nixe --skill $name -y
      $ok = $LASTEXITCODE -eq 0
      $still = & $find
      if ($ok -and $name -notin $still) { $summary.Add("moved skill $name from GravionLabs/skills to GravionLabs/nixe") }
      else { Write-Warning "skill $name is not in GravionLabs/nixe: left installed from $old"; $summary.Add("not moved: $name (GravionLabs/nixe does not have it, left installed from $old)") }
    }
  } finally { Pop-Location }
}

# Vaults made from the old template repositories carry their skills as committed copies (.claude/skills/<name>/, no lock entry).
# A copy is found by the name: of its SKILL.md in the fixed map of assets/legacy-copies.json and by a missing lock entry. It is replaced
# by the skill of GravionLabs/nixe, one `npx skills add` per skill, and removed only after that skill is installed. -Yes is the answer
# to the question; without it the copies are only listed. Directories of other names and skills of the lock are never touched.
function Get-SkillName($dir) {
  $f = Join-Path $dir 'SKILL.md'
  if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return $null }
  $m = [regex]::Match((Read-Text $f), '(?s)\A\s*---\r?\n(.*?)\r?\n---')
  if (-not $m.Success) { return $null }
  $n = [regex]::Match($m.Groups[1].Value, '(?m)^name:\s*[''"]?([^''"\r\n]+?)[''"]?\s*$')
  if ($n.Success) { $n.Groups[1].Value } else { $null }
}
function Read-LockNames {
  $lockFile = Join-Path $root 'skills-lock.json'
  $names = [System.Collections.Generic.HashSet[string]]::new()
  if (Test-Path -LiteralPath $lockFile) {
    $lock = try { Read-Json $lockFile } catch { Write-Warning "skills-lock.json not readable: $_"; $null }
    if ($lock -and $lock['skills'] -is [System.Collections.IDictionary]) { foreach ($k in $lock['skills'].Keys) { [void]$names.Add([string]$k) } }
  }
  , $names
}
# A copy is removed only when the vault is a Git repository and the copy is committed and clean (nothing else keeps a local edit).
function Test-CopyCommitted($dir) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $false }
  & git -C $root rev-parse --is-inside-work-tree *> $null
  if ($LASTEXITCODE -ne 0) { return $false }
  # tracked: an untracked copy (also one under a gitignored path) is not in Git
  $tracked = & git -C $root ls-files -- $dir 2>$null
  if ($LASTEXITCODE -ne 0 -or -not ($tracked | Where-Object { $_ })) { return $false }
  # --ignored: an ignored extra file in the copy is lost with it too
  $st = & git -C $root status --porcelain --ignored -- $dir 2>$null
  if ($LASTEXITCODE -ne 0) { return $false }
  -not ($st | Where-Object { $_ })
}
function Move-LegacyCopies {
  $map = Read-Json (Join-Path $assets 'legacy-copies.json')
  $locked = Read-LockNames
  $found = [System.Collections.Generic.List[object]]::new()
  foreach ($base in '.claude/skills', '.agents/skills') {
    $d = Join-Path $root $base
    if (-not (Test-Path -LiteralPath $d -PathType Container)) { continue }
    foreach ($c in Get-ChildItem -LiteralPath $d -Directory) {
      $name = Get-SkillName $c.FullName
      if ($name -and $map.ContainsKey($name) -and -not $locked.Contains($name)) { $found.Add(@{ old = $name; new = $map[$name]; dir = $c.FullName; rel = "$base/$($c.Name)" }) }
    }
  }
  if ($found.Count -eq 0) { return }
  foreach ($f in $found) {
    $f.committed = Test-CopyCommitted $f.dir
    $summary.Add("copy $($f.old) → $($f.new) ($($f.rel))" + $(if ($f.committed) { '' } else { ' kept: not committed' }))
  }
  if (-not $Yes) { $summary.Add('copies not replaced: no answer. Ask the user once, then run update -Yes (nothing was installed or removed)'); return }
  if ($SkipInstall) { $summary.Add("skipped npx skills (replace of $($found.Count) copies)"); return }
  if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { Write-Warning 'npx not found: copies not replaced'; $summary.Add('npx missing: copies not replaced'); return }
  Push-Location $root
  try {
    foreach ($f in $found) {
      # a copy that is not committed in the folder of the new skill's name would be overwritten by the install: neither installed nor removed
      if (-not $f.committed -and (Split-Path -Leaf $f.dir) -ieq $f.new) { $summary.Add("kept: not committed: $($f.old) ($($f.rel); $($f.new) not installed, the install would replace the copy)"); continue }
      & npx skills add GravionLabs/nixe --skill $f.new -y
      $ok = $LASTEXITCODE -eq 0 -and (Read-LockNames).Contains($f.new)
      if (-not $ok) { Write-Warning "skill $($f.new) not installed: copy $($f.old) kept"; $summary.Add("not replaced: $($f.old) (install of $($f.new) failed, copy kept)"); continue }
      if (-not $f.committed) { $summary.Add("kept: not committed: $($f.old) ($($f.rel); $($f.new) installed beside it)"); continue }
      # a copy in the folder of the new skill's name (vault-pdf, or vault-inbox with name: inbox) is the folder the install wrote: never removed
      if ((Split-Path -Leaf $f.dir) -ieq $f.new) { $summary.Add("replaced copy $($f.old) with $($f.new)"); continue }
      if (Test-Path -LiteralPath $f.dir) {
        try { Remove-Item -LiteralPath $f.dir -Recurse -Force -ErrorAction Stop }
        catch { Write-Warning "copy $($f.old) not removed: $_"; $summary.Add("not removed: $($f.old) ($($f.rel): $($_.Exception.Message))"); continue }
      }
      $summary.Add("replaced copy $($f.old) with $($f.new)")
    }
  } finally { Pop-Location }
}

# A vault set up before the profiles keeps its rules in CLAUDE.md, which only Claude Code reads. AGENTS.md is read by every agent;
# CLAUDE.md then holds the import. The text is moved as it is (git mv keeps the history), only on -MoveRules; both files with rule
# text are never merged. Nothing is committed.
function Move-RulesFile {
  $agents = Join-Path $root 'AGENTS.md'
  if (-not (Test-Path -LiteralPath $claudeFile -PathType Leaf)) { return }
  $hasText = { param($t) @(($t -split '\r?\n') | Where-Object { $_.Trim() -and $_.Trim() -ne '@AGENTS.md' }).Count -gt 0 }
  $ruleText = & $hasText (Read-Text $claudeFile)
  if (Test-Path -LiteralPath $agents) {
    if ($ruleText -and -not ((Read-Text $claudeFile) -match '(?m)^\s*@AGENTS\.md\s*$') -and (& $hasText (Read-Text $agents))) {
      $summary.Add('rules in both CLAUDE.md and AGENTS.md: nothing moved. Merge them by hand into AGENTS.md and leave only @AGENTS.md in CLAUDE.md')
    }
    return
  }
  if (-not $ruleText) { return }
  if (-not $MoveRules) {
    $summary.Add('rules are in CLAUDE.md, which only Claude Code reads: offer to move them to AGENTS.md (every agent reads it). Ask the user once, then run update -MoveRules')
    return
  }
  $moved = $false
  if (Get-Command git -ErrorAction SilentlyContinue) {
    & git -C $root rev-parse --is-inside-work-tree *> $null
    if ($LASTEXITCODE -eq 0) {
      & git -C $root mv -- CLAUDE.md AGENTS.md *> $null
      $moved = $LASTEXITCODE -eq 0
    }
  }
  if (-not $moved) { Move-Item -LiteralPath $claudeFile -Destination $agents }
  Write-Text $claudeFile "@AGENTS.md`n"
  $script:rulesFile = $agents
  $summary.Add("moved the rules from CLAUDE.md to AGENTS.md ($(if ($moved) { 'git mv' } else { 'rename' })); CLAUDE.md now holds @AGENTS.md")
}

function Invoke-Update {
  Move-RulesFile
  Move-OldSourceSkills
  Move-LegacyCopies
  Invoke-Skills @('check') 'check'
  Invoke-Skills @('update', '-y') 'update'
  $r = Set-CoreBlock
  $summary.Add("rules file core block: $r")
  $summary.Add('no commit: the user or the Git sync commits')
}

switch ($Command) {
  'setup' { Invoke-Setup }
  'role' { Invoke-Role }
  'update' { Invoke-Update }
}
# a broken config must not fail 'update', which does not need it
$final = try { Read-Config } catch { Write-Warning ".nixe/config.json not readable: $_"; @{} }
if ($final.Count -gt 0 -and (Test-InboxClash $final['folders'])) {
  $text = Get-ClashText $final['language']
  Write-Warning $text
  $summary.Add("warning: $text")
}
$summary | ForEach-Object { Write-Output $_ }
