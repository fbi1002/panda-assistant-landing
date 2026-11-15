param()

$ErrorActionPreference = "Stop"

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
Set-Location $repoRoot

$outputDir = Join-Path $repoRoot "docs\agent-handoff\task-output"
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

$taskLogPath = Join-Path $outputDir "Web-Typecheck.log"
$latestLogPath = Join-Path $outputDir "latest.log"
$latestJsonPath = Join-Path $outputDir "latest.json"
$timestamp = [DateTimeOffset]::Now.ToString("o")

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("Label: Web Typecheck")
$lines.Add("Timestamp: $timestamp")
$lines.Add("Command: npm.cmd run typecheck")
$lines.Add("")

function Invoke-Captured {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [Parameter(Mandatory = $true)]
        [string]$Section
    )

    $lines.Add("[$Section]")
    $output = @()
    try {
        $output = Invoke-Expression $Command 2>&1 | ForEach-Object { $_.ToString() }
        $exitCode = if ($LASTEXITCODE -is [int]) { $LASTEXITCODE } else { 0 }
    }
    catch {
        $output += $_.ToString()
        $exitCode = 1
    }

    foreach ($line in $output) {
        $lines.Add($line)
        Write-Host $line
    }

    $lines.Add("")
    return $exitCode
}

Write-Host "==> Web Typecheck" -ForegroundColor Cyan
Write-Host "Command: npm.cmd run typecheck"

$firstExit = Invoke-Captured -Command "npm.cmd run typecheck" -Section "First attempt"
$raceRecovered = $false

if ($firstExit -ne 0) {
    $lines.Add("Typecheck first attempt failed. Rebuilding once before retry because .next/types race is a known environment issue.")
    Write-Host "First attempt failed; rebuilding once before retry." -ForegroundColor Yellow
    $buildExit = Invoke-Captured -Command "npm.cmd run build" -Section "Recovery build"
    if ($buildExit -ne 0) {
        $finalExit = $buildExit
    }
    else {
        $secondExit = Invoke-Captured -Command "npm.cmd run typecheck" -Section "Second attempt after build"
        $raceRecovered = ($secondExit -eq 0)
        $finalExit = $secondExit
    }
}
else {
    $finalExit = 0
}

$logContent = @(
    $lines
    "ExitCode: $finalExit"
) -join [Environment]::NewLine

Set-Content -Path $taskLogPath -Value $logContent -Encoding UTF8
Set-Content -Path $latestLogPath -Value $logContent -Encoding UTF8

$json = @{
    label = "Web Typecheck"
    timestamp = $timestamp
    command = "npm.cmd run typecheck"
    exitCode = $finalExit
    success = ($finalExit -eq 0)
    raceRecovered = $raceRecovered
    logPath = $taskLogPath
}
Set-Content -Path $latestJsonPath -Value ($json | ConvertTo-Json -Depth 4) -Encoding UTF8

if ($finalExit -ne 0) {
    throw "Web Typecheck failed with exit code $finalExit. See $taskLogPath"
}