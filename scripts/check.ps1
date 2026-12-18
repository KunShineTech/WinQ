# Run from a developer PowerShell with the Windows SDK and MSVC x64 installed.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    function Invoke-WinQCheck {
        param([string[]]$CargoArgs)
        & cargo @CargoArgs
        if ($LASTEXITCODE -ne 0) { throw "cargo $CargoArgs failed" }
    }
    if (Get-Command node -ErrorAction SilentlyContinue) {
        & node --test scripts/lab.test.cjs scripts/live.test.cjs
        if ($LASTEXITCODE -ne 0) { throw "WinQ UI tests failed" }
    } else {
        Write-Warning "Node.js unavailable. Skipping the isolated UI tests."
    }
    Invoke-WinQCheck @('fmt','--check')
    Invoke-WinQCheck @('fmt','--manifest-path','desktop/Cargo.toml','--check')
    Invoke-WinQCheck @('fmt','--manifest-path','planner/Cargo.toml','--check')
    Invoke-WinQCheck @('test','--locked','--manifest-path','planner/Cargo.toml','--target-dir','target')
    Invoke-WinQCheck @('clippy','--locked','--release','--manifest-path','planner/Cargo.toml','--all-targets','--target-dir','target','--','-D','warnings')
    Invoke-WinQCheck @('test','--locked')
    Invoke-WinQCheck @('clippy','--locked','--all-targets','--','-D','warnings')
    Invoke-WinQCheck @('clippy','--locked','--release','--manifest-path','desktop/Cargo.toml','--target-dir','target','--','-D','warnings')
    Invoke-WinQCheck @('build','--locked','--release','--manifest-path','desktop/Cargo.toml','--target-dir','target')
    Copy-Item -LiteralPath "$PWD\openai.json" -Destination "$PWD\target\release\openai.json" -Force
    $process = Start-Process -FilePath "$PWD\target\release\winq-desktop.exe" -ArgumentList '--smoke' -RedirectStandardError "$PWD\target\smoke-errors.log" -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(30000)) { throw 'WinQ smoke test timed out' }
    if ($process.ExitCode -ne 0) { throw "WinQ smoke test failed ($($process.ExitCode)) $(Get-Content target/smoke-errors.log -Raw)" }
    Write-Output "WinQ desktop smoke test passed"
} finally {
    Pop-Location
}
