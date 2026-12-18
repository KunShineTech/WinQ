param([ValidateRange(30,100000)][int]$Rounds=100)
$ErrorActionPreference='Stop'
Push-Location "$PSScriptRoot/.."
try {
  cargo build --locked --release --bin benchmark --target-dir target
  if($LASTEXITCODE){throw 'Benchmark build failed'}
  $process=Start-Process -FilePath "$PWD/target/release/benchmark.exe" -ArgumentList $Rounds -RedirectStandardOutput "$PWD/target/benchmark.csv" -WindowStyle Hidden -PassThru
  $peak=0
  while(!$process.HasExited){
    $process.Refresh()
    $peak=[Math]::Max([long]$peak,$process.PeakWorkingSet64)
    Start-Sleep -Milliseconds 20
  }
  $process.WaitForExit()
  Get-Content target/benchmark.csv
  "sampled_peak_working_set_bytes=$peak"
  if($process.ExitCode){throw 'Benchmark failed'}
} finally {Pop-Location}
