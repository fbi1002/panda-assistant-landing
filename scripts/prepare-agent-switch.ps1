param(
    [string]$Owner = "vscode",
    [string]$Summary = "Prepared for agent switch",
    [string]$Next = "Read docs/agent-handoff/latest.md, then continue from current repo state with the highest-value low-risk task. Use npm.cmd run smoke:android:serial if Android validation is needed."
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

Write-Host "==> Refreshing shared handoff snapshot" -ForegroundColor Cyan
& node scripts/agent-handoff.mjs snapshot --owner $Owner --summary $Summary --next $Next
if ($LASTEXITCODE -ne 0) {
    throw "Failed to refresh handoff snapshot."
}

$resumePath = Join-Path $repoRoot "docs\agent-handoff\resume-prompt.md"
$latestPath = Join-Path $repoRoot "docs\agent-handoff\latest.md"
$bundlePath = Join-Path $repoRoot "docs\agent-handoff\next-agent-prompt.txt"

$prompt = @"
Please read and strictly follow these files first:

1. $resumePath
2. $latestPath

Then continue from the current repo state.
Use the prompting standard as highest priority.
If Android validation is needed, run:
- npm.cmd run smoke:android:serial
"@

Set-Content -Path $bundlePath -Value $prompt -Encoding UTF8
Set-Clipboard -Value $prompt

Write-Host ""
Write-Host "==> Handoff prompt copied to clipboard" -ForegroundColor Green
Write-Host "Saved prompt file: $bundlePath"
Write-Host "Latest handoff:   $latestPath"
Write-Host ""
Write-Host "Paste the clipboard content into the next Codex/VS Code agent session." -ForegroundColor Yellow