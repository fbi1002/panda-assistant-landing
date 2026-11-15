param(
    [Parameter(Mandatory = $true)]
    [string]$Label,
    [Parameter(Mandatory = $true)]
    [string]$Command
)

$ErrorActionPreference = "Stop"

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$outputDir = Join-Path $repoRoot "docs\agent-handoff\task-output"
$safeLabel = ($Label -replace '[^A-Za-z0-9._-]+', '-').Trim('-')
if ([string]::IsNullOrWhiteSpace($safeLabel)) {
    $safeLabel = "task"
}

New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

$latestLogPath = Join-Path $outputDir "latest.log"
$latestJsonPath = Join-Path $outputDir "latest.json"
$taskLogPath = Join-Path $outputDir "$safeLabel.log"
$timestamp = [DateTimeOffset]::Now.ToString("o")

Write-Host "==> $Label" -ForegroundColor Cyan
Write-Host "Command: $Command"

$combinedOutput = @()
$LASTEXITCODE = 0

try {
    $combinedOutput = Invoke-Expression $Command 2>&1 | ForEach-Object { $_.ToString() }
    $success = $?
    $exitCode = if ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { $LASTEXITCODE } elseif ($success) { 0 } else { 1 }
}
catch {
    $combinedOutput += $_.ToString()
    $success = $false
    $exitCode = 1
}

$logContent = @(
    "Label: $Label"
    "Timestamp: $timestamp"
    "Command: $Command"
    "ExitCode: $exitCode"
    ""
    "Output:"
    $combinedOutput
) -join [Environment]::NewLine

Set-Content -Path $taskLogPath -Value $logContent -Encoding UTF8
Set-Content -Path $latestLogPath -Value $logContent -Encoding UTF8

$json = @{
    label = $Label
    timestamp = $timestamp
    command = $Command
    exitCode = $exitCode
    success = ($exitCode -eq 0)
    logPath = $taskLogPath
}
Set-Content -Path $latestJsonPath -Value ($json | ConvertTo-Json -Depth 4) -Encoding UTF8

if ($combinedOutput.Count -gt 0) {
    $combinedOutput | ForEach-Object { Write-Host $_ }
}

if ($exitCode -ne 0) {
    throw "$Label failed with exit code $exitCode. See $taskLogPath"
}