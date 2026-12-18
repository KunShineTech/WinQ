# Embedded, fixed Windows PowerShell helper. Never evaluates a transcript.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$engine = $null
$synth = $null
$wave = $null
try {
    Add-Type -AssemblyName System.Speech
    $culture = [System.Globalization.CultureInfo]::GetCultureInfo('zh-CN')
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($culture)
    if ($env:WINQ_SPEECH_GRAMMAR -eq 'task') {
        $builder=[System.Speech.Recognition.GrammarBuilder]::new()
        $builder.Culture=$culture
        $builder.Append([System.Speech.Recognition.Choices]::new([string[]]@('暂停任务','恢复任务')))
        $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($builder))
    } elseif ($env:WINQ_SPEECH_GRAMMAR -eq 'notes') {
        $browse = [System.Speech.Recognition.GrammarBuilder]::new()
        $browse.Culture=$culture
        $browse.Append('浏览便签')
        $note = [System.Speech.Recognition.GrammarBuilder]::new()
        $note.Culture=$culture
        $note.Append('记下')
        $note.AppendDictation()
        $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($browse))
        $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($note))
    } else {
        $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    }
    $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(6)
    $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(750)
    $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromSeconds(1)
    if ($env:WINQ_VOICE_MODE -eq 'fixture') {
        $wave = [System.IO.MemoryStream]::new()
        $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
        $synth.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet,[System.Speech.Synthesis.VoiceAge]::NotSet,0,$culture)
        $synth.SetOutputToWaveStream($wave)
        switch ($env:WINQ_SYNTH_CASE) {
            'task' { $synth.Speak('暂停任务') }
            'note' { $synth.Speak('记下今天的工作计划') }
            'browse' { $synth.Speak('浏览便签') }
            'silence' {
                $prompt=[System.Speech.Synthesis.PromptBuilder]::new($culture)
                $prompt.AppendBreak([TimeSpan]::FromSeconds(2))
                $synth.Speak($prompt)
            }
            default { $synth.Speak('明天上午十点开会') }
        }
        $synth.SetOutputToNull()
        $wave.Position = 0
        $engine.SetInputToWaveStream($wave)
    } elseif ($env:WINQ_VOICE_MODE -eq 'mic') {
        $engine.SetInputToDefaultAudioDevice()
    } else { exit 4 }
    $result = $engine.Recognize([TimeSpan]::FromSeconds(6))
    if ($null -eq $result -or !$result.Text.Trim()) { exit 3 }
    if ($env:WINQ_SPEECH_GRAMMAR -ne 'free' -and $result.Confidence -lt 0.90) { exit 6 }
    [Console]::WriteLine($result.Text)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 5
} finally {
    if ($engine) { $engine.Dispose() }
    if ($synth) { $synth.Dispose() }
    if ($wave) { $wave.Dispose() }
}
