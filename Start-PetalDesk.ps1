param([string]$Prompt, [switch]$LocalOnly, [switch]$NoVoice, [switch]$SmallVoice, [switch]$SpeakReplies)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'Overlay.cs') -ReferencedAssemblies System.Windows.Forms,System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

$pill = [AssistantPill]::new()
$pill.Text = 'PetalDesk'
$pill.ClientSize = [Drawing.Size]::new(565,56)
$area = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position).WorkingArea
$pill.Location = [Drawing.Point]::new(($area.Left + ($area.Width - $pill.Width) / 2),($area.Bottom - $pill.Height - 20))
$pill.KeyPreview = $true
$callout = [DesktopCallout]::new()
$hints = [Windows.Forms.ToolTip]::new()

$inputBox = [Windows.Forms.TextBox]::new()
$inputBox.Name = 'AssistantRequest'
$inputBox.AccessibleName = 'PetalDesk request'
$inputBox.Bounds = [Drawing.Rectangle]::new(59,18,287,24)
$inputBox.BorderStyle = 'None'
$inputBox.BackColor = $pill.BackColor
$inputBox.ForeColor = $pill.ForeColor
$pill.Controls.Add($inputBox)

$voice = [VoiceFlower]::new()
$voice.Name = 'AssistantVoice'
$voice.Bounds = [Drawing.Rectangle]::new(10,8,39,40)
$voice.SetRecording($false)
$voice.Enabled = $false
$pill.Controls.Add($voice)
$hints.SetToolTip($voice,'Click to record, then click again to send. Esc stops work.')

function Add-Button($name,$label,$description,$x,$width) {
    $button = [Windows.Forms.Button]::new()
    $button.Name = $name
    $button.Text = $label
    $button.AccessibleName = $description
    $button.Bounds = [Drawing.Rectangle]::new($x,10,$width,36)
    $button.FlatStyle = 'Flat'
    $button.FlatAppearance.BorderSize = 0
    $button.ForeColor = $pill.ForeColor
    $button.BackColor = [Drawing.Color]::FromArgb(38,50,61)
    $pill.Controls.Add($button)
    $button
}
$send = Add-Button 'AssistantSend' 'Send' 'Send request or follow-up' 354 63
$stop = Add-Button 'AssistantStop' 'Stop' 'Interrupt current work' 423 55
$menuButton = Add-Button 'AssistantMenu' '...' 'PetalDesk options' 484 33
$close = Add-Button 'AssistantClose' 'X' 'Close PetalDesk' 523 31
$pill.AcceptButton = $send

$state = @{ id = 0; status = 'Starting'; recording = $null; read = $null; voiceReady = $false; subject = [AssistantPill]::GetForegroundWindow() }
$speaker = if ($SpeakReplies) {
    Add-Type -AssemblyName System.Speech
    [System.Speech.Synthesis.SpeechSynthesizer]::new()
}
$reply = [Windows.Forms.Label]::new()
$reply.Name = 'AssistantStatus'
$reply.AccessibleName = 'PetalDesk status'
$reply.Bounds = $inputBox.Bounds
$reply.BackColor = $pill.BackColor
$reply.ForeColor = [Drawing.Color]::FromArgb(156,226,201)
$reply.AutoEllipsis = $true
$reply.Hide()
$pill.Controls.Add($reply)

function Show-Status([string]$value, [bool]$replaceInput = $false) {
    $state.status = $value
    $hints.SetToolTip($inputBox,$value)
    $inputBox.AccessibleDescription = $value
    [AssistantPill]::SetCue($inputBox,$value)
    if ($replaceInput -and !$inputBox.Focused -and !$inputBox.Text) {
        $reply.Text = $value
        $reply.Show()
        $reply.BringToFront()
    }
}
$reply.Add_Click({ $reply.Hide(); $inputBox.Focus() | Out-Null })
$inputBox.Add_Enter({ $reply.Hide() })

$menu = [Windows.Forms.ContextMenuStrip]::new()
$original = $menu.Items.Add('Open original DeskDive Voice')
$original.Add_Click({
    $shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'DeskDive Voice.lnk'
    if (Test-Path -LiteralPath $shortcut) { Start-Process -FilePath $shortcut }
    else { Show-Status 'Original DeskDive shortcut unavailable.' $true }
})
$dismiss = $menu.Items.Add('Dismiss callout')
$dismiss.Add_Click({ $callout.Hide() })
$menuButton.Add_Click({ $menu.Show($menuButton,[Drawing.Point]::new(0,$menuButton.Height)) })

$child = [Diagnostics.Process]::new()
$child.StartInfo.FileName = (Get-Command node.exe -ErrorAction Stop).Source
$child.StartInfo.Arguments = '"' + (Join-Path $PSScriptRoot 'assistant.mjs') + '"'
if (!$NoVoice) { $child.StartInfo.Arguments += if ($SmallVoice) { ' --voice --small-voice' } else { ' --voice' } }
if ($LocalOnly) { $child.StartInfo.Arguments += ' --local-only' }
$child.StartInfo.UseShellExecute = $false
$child.StartInfo.CreateNoWindow = $true
$child.StartInfo.RedirectStandardInput = $true
$child.StartInfo.RedirectStandardOutput = $true
$child.StartInfo.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)

function Send-Message($message) {
    if ($child.HasExited) { Show-Status 'PetalDesk worker exited.' $true; return }
    $child.StandardInput.WriteLine((ConvertTo-Json $message -Compress))
    $child.StandardInput.Flush()
}

function Send-Text([string]$text) {
    if (!$text.Trim()) { return }
    if ($speaker) { $speaker.SpeakAsyncCancelAll() }
    $state.id++
    $callout.Hide()
    $inputBox.Clear()
    Send-Message @{ id = $state.id; text = $text; targetHandle = $state.subject.ToInt64() }
    Show-Status 'Working. You can send a follow-up.' $true
}

function Stop-Work {
    if ($speaker) { $speaker.SpeakAsyncCancelAll() }
    if ($state.recording) {
        $state.recording.Dispose()
        $state.recording = $null
        $voice.SetRecording($false)
    }
    $state.id++
    Send-Message @{ op = 'stop' }
    $callout.Hide()
    Show-Status 'Stopped' $true
}

$send.Add_Click({ Send-Text $inputBox.Text })
$stop.Add_Click({ Stop-Work })
$close.Add_Click({ $pill.Close() })
$pill.Add_KeyDown({
    param($sender,$event)
    if ($event.KeyCode -eq 'Escape') {
        if ($callout.Visible -and !$state.recording) { $callout.Hide() } else { Stop-Work }
        $event.SuppressKeyPress = $true
    } elseif ($event.KeyCode -eq 'F2' -and $voice.Enabled) {
        $voice.PerformClick()
        $event.SuppressKeyPress = $true
    }
})
$voice.Add_Click({
    try {
        if (!$state.recording) {
            $state.recording = [VoiceCapture]::new()
            $state.recording.Start()
            if ($speaker) { $speaker.SpeakAsyncCancelAll() }
            Send-Message @{ op = 'voice-start' }
            $voice.SetRecording($true)
            Show-Status 'Recording. Click the flower to send.' $true
            return
        }
        $audio = [Convert]::ToBase64String($state.recording.Finish())
        $state.recording = $null
        $voice.SetRecording($false)
        $state.id++
        Send-Message @{ op = 'audio'; id = $state.id; wav = $audio; targetHandle = $state.subject.ToInt64() }
    } catch {
        $state.recording = $null
        $voice.SetRecording($false)
        Show-Status 'Microphone unavailable. Type or use Windows dictation.' $true
    }
})

$tick = [Windows.Forms.Timer]::new()
$tick.Interval = 16
$tick.Add_Tick({
    $foreground = [AssistantPill]::GetForegroundWindow()
    if ($foreground -ne [IntPtr]::Zero -and $foreground -ne $pill.Handle -and $foreground -ne $callout.Handle -and !$menu.Visible) {
        $state.subject = $foreground
    }
    for ($count = 0; $count -lt 50 -and $state.read -and $state.read.IsCompleted; $count++) {
        $line = $state.read.GetAwaiter().GetResult()
        if ($null -eq $line) {
            $state.read = $null
            Show-Status 'PetalDesk worker exited.' $true
            return
        }
        $state.read = $child.StandardOutput.ReadLineAsync()
        $message = ConvertFrom-Json $line
        switch ($message.event) {
            'ready' {
                Show-Status 'Ready. Type a request.' $true
                if ($Prompt) { Send-Text $Prompt }
            }
            'voice ready' { $voice.Enabled = $true; $state.voiceReady = $true }
            'voice unavailable' { $hints.SetToolTip($inputBox,'Local voice unavailable. Use Win+H or type.') }
        }
        if ($message.id -ne $state.id) { continue }
        switch ($message.event) {
            'working' { Show-Status 'Working. You can send a follow-up.' $true }
            'transcribing' { Show-Status 'Transcribing...' $true }
            'transcript' {
                if ($message.text -match '^(?:(?:please )?stop(?: working)?|cancel)[.!]?$') { Show-Status 'Stopped' $true }
                else { Show-Status $message.text $true }
            }
            'step' { Show-Status ('Working: ' + $message.step) $true }
            'completed' {
                $summary = if ($message.app -eq 'calculator' -and $null -ne $message.value) {
                    'Calculator shows ' + $message.value
                } elseif ($message.app -eq 'notepad' -and $null -ne $message.value) {
                    'Notepad text verified'
                } elseif ($message.value) { $message.value } else { 'Window ready' }
                Show-Status $summary $true
                if ($speaker) { $null = $speaker.SpeakAsync($summary) }
                $r = $message.bounds
                if ($r -and $r.width -gt 0 -and $r.height -gt 0) {
                    $subject = [Drawing.Rectangle]::new($r.x,$r.y,$r.width,$r.height)
                    $null = $callout.Present($summary,$subject,$pill.Bounds)
                }
            }
            'failed' { Show-Status $message.message $true }
        }
    }
})

try {
    $null = $child.Start()
    $state.read = $child.StandardOutput.ReadLineAsync()
    $tick.Start()
    [Windows.Forms.Application]::Run($pill)
} finally {
    $tick.Dispose()
    $callout.Dispose()
    $hints.Dispose()
    $menu.Dispose()
    if ($speaker) { $speaker.Dispose() }
    if ($state.recording) { $state.recording.Dispose() }
    if (!$child.HasExited) {
        $child.StandardInput.Close()
        if (!$child.WaitForExit(2500)) { $child.Kill() }
    }
    $child.Dispose()
}
