param(
    [switch]$IncludeAndroid
)

$ErrorActionPreference = "Stop"

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
Set-Location $repoRoot

$outputDir = Join-Path $repoRoot "docs\agent-handoff\task-output"
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

$gateLabel = if ($IncludeAndroid) { "Validation Full Gate" } else { "Validation Web Gate" }
$safeLabel = if ($IncludeAndroid) { "Validation-Full-Gate" } else { "Validation-Web-Gate" }
$gateLogPath = Join-Path $outputDir "$safeLabel.log"
$latestLogPath = Join-Path $outputDir "latest.log"
$latestJsonPath = Join-Path $outputDir "latest.json"
$timestamp = [DateTimeOffset]::Now.ToString("o")

$steps = @(
    @{ Label = "Web Build"; Command = "powershell -ExecutionPolicy Bypass -File scripts/run-task-with-log.ps1 -Label 'Web Build' -Command 'npm.cmd run build'" },
    @{ Label = "Web Typecheck"; Command = "powershell -ExecutionPolicy Bypass -File scripts/run-typecheck-safe.ps1" },
    @{ Label = "Web Lint"; Command = "powershell -ExecutionPolicy Bypass -File scripts/run-task-with-log.ps1 -Label 'Web Lint' -Command 'npm.cmd run lint'" },
    @{ Label = "Tests HUD"; Command = "powershell -ExecutionPolicy Bypass -File scripts/run-task-with-log.ps1 -Label 'Tests HUD' -Command 'npm.cmd run test:hud'" }
)

if ($IncludeAndroid) {
    $steps += @{ Label = "Android Serial Smoke"; Command = "powershell -ExecutionPolicy Bypass -File scripts/run-task-with-log.ps1 -Label 'Android Serial Smoke' -Command 'npm.cmd run smoke:android:serial'" }
}

$summary = New-Object System.Collections.Generic.List[string]
$summary.Add("Label: $gateLabel")
$summary.Add("Timestamp: $timestamp")
$summary.Add("")

$results = @()

foreach ($step in $steps) {
    Write-Host "==> $($step.Label)" -ForegroundColor Cyan
    Write-Host "Command: $($step.Command)"
    $exitCode = 0
    try {
        Invoke-Expression $step.Command | Out-Host
        $exitCode = if ($LASTEXITCODE -is [int]) { $LASTEXITCODE } else { 0 }
    }
    catch {
        $exitCode = 1
        Write-Host $_.ToString() -ForegroundColor Red
    }

    $results += [PSCustomObject]@{
        label = $step.Label
        command = $step.Command
        exitCode = $exitCode
        success = ($exitCode -eq 0)
    }

    $summary.Add("- $($step.Label): $(if ($exitCode -eq 0) { 'passed' } else { "failed (exit $exitCode)" })")

    if ($exitCode -ne 0) {
        break
    }
}

$finalExit = if ($results.Where({ -not $_.success }).Count -gt 0) { 1 } else { 0 }
$summary.Add("")
$summary.Add("ExitCode: $finalExit")

$summaryContent = $summary -join [Environment]::NewLine
Set-Content -Path $gateLogPath -Value $summaryContent -Encoding UTF8
Set-Content -Path $latestLogPath -Value $summaryContent -Encoding UTF8

$json = @{
    label = $gateLabel
    timestamp = $timestamp
    includeAndroid = [bool]$IncludeAndroid
    exitCode = $finalExit
    success = ($finalExit -eq 0)
    logPath = $gateLogPath
    steps = $results
}
Set-Content -Path $latestJsonPath -Value ($json | ConvertTo-Json -Depth 6) -Encoding UTF8

if ($finalExit -ne 0) {
    throw "$gateLabel failed. See $gateLogPath"
}