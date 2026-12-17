# Run with PowerShell 7. Uses only in-memory synthetic speech, never the microphone.
$ErrorActionPreference = 'Stop'
$script = Get-Content (Join-Path $PSScriptRoot '../desktop/voice.ps1') -Raw -Encoding utf8
$child = Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$before = @($env:WINQ_VOICE_MODE,$env:WINQ_SPEECH_GRAMMAR,$env:WINQ_SYNTH_CASE)
try {
    $env:WINQ_VOICE_MODE='fixture'
    $rows = foreach ($i in 0..50) {
        $case = if ($i -eq 0 -or $i -le 30 -and $i%2 -eq 0) {'note'} elseif ($i -le 30) {'browse'} elseif ($i -le 40) {'silence'} else {'meeting'}
        $env:WINQ_SYNTH_CASE=$case
        $modes = if ($i%2 -eq 0) {@('free','notes')} else {@('notes','free')}
        foreach ($mode in $modes) {
            $env:WINQ_SPEECH_GRAMMAR=$mode
            $timer = [Diagnostics.Stopwatch]::StartNew()
            $answer = & $child -NoLogo -NoProfile -NonInteractive -Command $script
            $exit = $LASTEXITCODE
            $timer.Stop()
            if ($exit -notin 0,3,6) { throw "Speech helper failed ($exit)" }
            $ok = switch ($case) {
                'note' { $answer -eq '记下今天的工作计划' }
                'browse' { $answer -eq '浏览便签' }
                'silence' { $exit -eq 3 }
                'meeting' { $exit -ne 0 -or $answer -notmatch '^(记下|记录|写便签[：:]|浏览便签$)' }
            }
            [pscustomobject]@{mode=$mode;case=$case;trial=$i;ms=[math]::Round($timer.Elapsed.TotalMilliseconds,1);exit=$exit;ok=[bool]$ok}
        }
    }
    $rows | ConvertTo-Csv -NoTypeInformation
} finally {
    $env:WINQ_VOICE_MODE,$env:WINQ_SPEECH_GRAMMAR,$env:WINQ_SYNTH_CASE=$before
}
