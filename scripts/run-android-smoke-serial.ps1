param(
    [switch]$SkipSync,
    [switch]$SkipAssemble
)

$ErrorActionPreference = "Stop"

function Invoke-Step {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Label,
        [Parameter(Mandatory = $true)]
        [scriptblock]$Action
    )

    Write-Host ""
    Write-Host "==> $Label" -ForegroundColor Cyan
    & $Action
}

function Assert-AdbDevice {
    $output = & adb devices
    if ($LASTEXITCODE -ne 0) {
        throw "adb devices failed."
    }

    $deviceLines = $output | Select-String "device$"
    if (-not $deviceLines) {
        throw "No adb device detected. Start an emulator or connect a device first."
    }
}

Set-Location (Split-Path -Parent $PSScriptRoot)

Invoke-Step "Check adb device" {
    Assert-AdbDevice
}

if (-not $SkipSync) {
    Invoke-Step "Sync Android assets" {
        & npm.cmd run android:sync
        if ($LASTEXITCODE -ne 0) {
            throw "npm run android:sync failed."
        }
    }
}

if (-not $SkipAssemble) {
    Invoke-Step "Assemble Android debug APK" {
        Push-Location android
        try {
            & .\gradlew.bat assembleDebug
            if ($LASTEXITCODE -ne 0) {
                throw ".\gradlew.bat assembleDebug failed."
            }
        }
        finally {
            Pop-Location
        }
    }
}

Invoke-Step "Run HUD smoke" {
    & npm.cmd run smoke:android:hud
    if ($LASTEXITCODE -ne 0) {
        throw "npm run smoke:android:hud failed."
    }
}

Invoke-Step "Run release smoke" {
    & npm.cmd run smoke:android
    if ($LASTEXITCODE -ne 0) {
        throw "npm run smoke:android failed."
    }
}

Write-Host ""
Write-Host "Android serial smoke finished successfully." -ForegroundColor Green