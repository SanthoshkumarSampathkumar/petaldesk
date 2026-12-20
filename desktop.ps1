$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$scope = [Windows.Automation.TreeScope]
$element = [Windows.Automation.AutomationElement]
$apps = @{
    calculator = @{ Process = 'ApplicationFrameHost','CalculatorApp'; Command = 'calc.exe'; Title = '^Calculator$' }
    notepad = @{ Process = 'Notepad'; Command = 'notepad.exe'; Title = ' - Notepad$' }
}
$adapterFile = Join-Path $PSScriptRoot 'adapters.json'
foreach ($entry in (Get-Content -LiteralPath $adapterFile -Raw | ConvertFrom-Json).PSObject.Properties) {
    if ($apps.ContainsKey($entry.Name)) { throw 'A desktop adapter cannot replace a built-in app.' }
    $adapter = $entry.Value
    if ($adapter.appId -notmatch '^[A-Za-z0-9_.-]+![A-Za-z0-9_.-]+$') { throw 'Adapter must identify a registered Windows app.' }
    $apps[$entry.Name] = @{
        Process = $adapter.processes; Title = $adapter.windowTitle
        AppId = $adapter.appId; Ready = $adapter.ready; Navigation = $adapter.navigation; Actions = $adapter.actions
    }
}
$tabs = @{}

function Find-Windows($app) {
    foreach ($window in $element::RootElement.FindAll($scope::Children,[Windows.Automation.Condition]::TrueCondition)) {
        try {
            $current = $window.Current
            if ($current.NativeWindowHandle -and $current.Name -match $app.Title) {
                $process = Get-Process -Id $current.ProcessId -ErrorAction SilentlyContinue
                if ($process.ProcessName -in $app.Process) { $window }
            }
        } catch [Windows.Automation.ElementNotAvailableException] {}
    }
}

function Wait-For($predicate, [string]$failure) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        try { $value = & $predicate; if ($null -ne $value) { return $value } }
        catch [Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 25
    } while ($clock.ElapsedMilliseconds -lt 3500)
    throw $failure
}

function Open-Window($name, $reuse) {
    $app = $apps[$name]
    $before = @(Find-Windows $app)
    if ($reuse -and $before.Count -eq 1) { return @{ window = $before[0]; launches = 0 } }
    if ($reuse -and $before.Count -gt 1) { throw 'Close extra windows of the requested app before continuing.' }
    if ($name -eq 'notepad' -and $before.Count) { return @{ window = $before[0]; launches = 0 } }
    $handles = @($before | ForEach-Object { $_.Current.NativeWindowHandle })
    if ($app.AppId) {
        Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe') -ArgumentList ('shell:AppsFolder\' + $app.AppId)
    } else {
        Start-Process -FilePath (Join-Path $env:WINDIR "System32/$($app.Command)")
    }
    $fresh = Wait-For {
        Find-Windows $app | Where-Object { $_.Current.NativeWindowHandle -notin $handles } | Select-Object -First 1
    } 'The app was started once, but a new target window could not be verified.'
    return @{ window = $fresh; launches = 1 }
}

function Find-Control($window, [string]$target) {
    $property = $element::AutomationIdProperty
    if ($target -eq 'editor') { $property = $element::ClassNameProperty; $target = 'RichEditD2DPT' }
    $condition = [Windows.Automation.PropertyCondition]::new($property,$target)
    $control = $window.FindFirst($scope::Descendants,$condition)
    if ($control -and $control.Current.IsEnabled) { return $control }
}

function Find-VisibleControl($window, [string]$target) {
    $condition = [Windows.Automation.PropertyCondition]::new($element::AutomationIdProperty,$target)
    $controls = @($window.FindAll($scope::Descendants,$condition) | Where-Object { !$_.Current.IsOffscreen })
    if ($controls.Count -eq 1) { return $controls[0] }
}

function Invoke-Control($control) {
    if (!$control -or !$control.Current.IsEnabled) { throw 'The requested control is unavailable.' }
    $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Open-AdapterPage($window, $app) {
    if (Find-VisibleControl $window $app.Ready) { return }
    if (!$app.Navigation) { return }
    $page = Find-VisibleControl $window $app.Navigation.page
    if (!$page) {
        $menu = Wait-For { Find-VisibleControl $window $app.Navigation.menu } 'The app navigation is unavailable.'
        Invoke-Control $menu
        $page = Wait-For { Find-VisibleControl $window $app.Navigation.page } 'The requested app page is unavailable.'
    }
    $page.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
}

function Test-AdapterState($window,$expectation) {
    $control = Find-VisibleControl $window $expectation.id
    return $control -and $control.Current.Name -ceq $expectation.name
}

function Read-Control($window, $target) {
    $control = Find-Control $window $target
    if (!$control) { return }
    if ($target -eq 'editor') {
        $value = $control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
        return $value.Replace("`r`n","`n").Replace("`r","`n")
    }
    # Calculator exposes a localized prefix followed by the display contents.
    if ($control.Current.Name -match '(-?[0-9][0-9,]*)$') { return $Matches[1].Replace(',','') }
}

function Get-EditorTab($window) {
    $tabControl = Find-Control $window 'Tabs'
    if ($tabControl) {
        $selected = $tabControl.GetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern).Current.GetSelection()
        if ($selected.Count -eq 1) { return ($selected[0].GetRuntimeId() -join '.') }
    }
}

function Get-TargetWindow($request) {
    $window = $element::FromHandle([IntPtr][int]$request.handle)
    if (!$window) { throw 'The selected window was closed.' }
    $app = $apps[$request.app]
    $current = $window.Current
    $process = Get-Process -Id $current.ProcessId -ErrorAction SilentlyContinue
    if (!$app -or $current.Name -notmatch $app.Title -or $process.ProcessName -notin $app.Process) {
        throw 'The selected app window changed. Stopped before acting.'
    }
    if ($request.app -eq 'notepad' -and (Get-EditorTab $window) -ne $tabs[[int]$request.handle]) {
        throw 'The Notepad tab changed. Stopped before writing.'
    }
    return $window
}

function Invoke-Step($window, $step) {
    if ($step.op -in 'set','append','replace') {
        $control = Wait-For { Find-Control $window 'editor' } 'The new Notepad editor did not become available.'
        $current = Read-Control $window 'editor'
        if ($current -cne $step.before) { throw 'Editor contents changed. Stopped before writing.' }
        $control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($step.expect)
    }
}

function Get-WindowBounds($window) {
    $rect = $window.Current.BoundingRectangle
    if (!$rect.IsEmpty) {
        return @{ x = [int]$rect.X; y = [int]$rect.Y; width = [int]$rect.Width; height = [int]$rect.Height }
    }
}

function Inspect-Window([int]$handle) {
    $window = $element::FromHandle([IntPtr]$handle)
    if (!$window) { throw 'The inspected window was closed.' }
    $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
    $names = [System.Collections.Generic.List[string]]::new()
    $queue = [Collections.Generic.Queue[Windows.Automation.AutomationElement]]::new()
    $queue.Enqueue($window)
    $watch = [Diagnostics.Stopwatch]::StartNew()
    for ($visited = 0; $queue.Count -and $visited -lt 80 -and $watch.ElapsedMilliseconds -lt 350; $visited++) {
        $item = $queue.Dequeue()
        $info = $item.Current
        $isButton = $info.ControlType -eq [Windows.Automation.ControlType]::Button -or $info.ClassName -like 'WindowsForms*.BUTTON.*'
        if ($isButton -and !$info.IsOffscreen -and $info.Name) {
            if ($info.AutomationId -notin 'Minimize','Maximize','Restore','Close' -and !$names.Contains($info.Name)) {
                $names.Add($info.Name)
                if ($names.Count -eq 3) { break }
            }
        }
        for ($child = $walker.GetFirstChild($item); $child -and $queue.Count -lt 80; $child = $walker.GetNextSibling($child)) {
            $queue.Enqueue($child)
        }
    }
    $title = $window.Current.Name.Trim()
    if (!$title) { $title = 'Active window' }
    if ($title.Length -gt 48) { $title = $title.Substring(0,45) + '...' }
    $summary = if ($names.Count) { $title + ': ' + ($names -join ', ') } else { $title + ': no named buttons found' }
    if ($summary.Length -gt 100) { $summary = $summary.Substring(0,97) + '...' }
    return @{ value = $summary; bounds = (Get-WindowBounds $window) }
}

[Console]::WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $null
    try {
        $request = ConvertFrom-Json -InputObject $line
        $clock = [Diagnostics.Stopwatch]::StartNew()
        if ($request.step.op -eq 'inspect') {
            $reply = Inspect-Window $request.handle
        } elseif ($request.step.op -eq 'open') {
            $selected = Open-Window $request.step.app ($request.step.app -ne 'notepad')
            $window = $selected.window
            $app = $apps[$request.step.app]
            $target = if ($request.step.app -eq 'calculator') { 'CalculatorResults' } elseif ($app.Ready) { $app.Ready } else { 'editor' }
            if ($app.Ready) { Open-AdapterPage $window $app }
            $null = Wait-For { Find-Control $window $target } 'Could not verify that the target app is ready.'
            if ($target -eq 'editor') {
                $tab = Wait-For { Get-EditorTab $window } 'Could not identify the selected Notepad tab.'
                if ($selected.launches -eq 0 -or (Read-Control $window $target) -cne '') {
                    $add = Find-Control $window 'AddButton'
                    if (!$add) { throw 'Notepad restored a previous tab. Could not open a blank tab.' }
                    $add.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                    $before = $tab
                    $tab = Wait-For {
                        $selected = Get-EditorTab $window
                        if ($selected -and $selected -ne $before -and (Read-Control $window $target) -ceq '') { $selected }
                    } 'Notepad did not select a new blank tab.'
                }
                $tabs[$window.Current.NativeWindowHandle] = $tab
            }
            $reply = @{ handle = $window.Current.NativeWindowHandle; launches = $selected.launches; bounds = (Get-WindowBounds $window) }
        } elseif ($request.step.op -eq 'control') {
            $window = Get-TargetWindow $request
            $actions = $apps[$request.app].Actions
            $action = $actions.PSObject.Properties[$request.step.action].Value
            if (!$action) { throw 'Unknown adapter action.' }
            if (!(Test-AdapterState $window $action.expect)) {
                $button = Wait-For { Find-VisibleControl $window $action.invoke } 'The app action is unavailable.'
                Invoke-Control $button
            }
            $applyMs = $clock.Elapsed.TotalMilliseconds
            $clock.Restart()
            $null = Wait-For { if (Test-AdapterState $window $action.expect) { $true } } 'The expected app state was not observed.'
            $reply = @{ value = $action.summary; applyMs = $applyMs; verifyMs = $clock.Elapsed.TotalMilliseconds; bounds = (Get-WindowBounds $window) }
        } elseif ($request.step.op -eq 'invoke') {
            $window = Get-TargetWindow $request
            $button = Wait-For { Find-Control $window $request.step.button } 'Calculator control unavailable. Use Standard mode.'
            $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            $reply = @{}
        } else {
            $window = Get-TargetWindow $request
            $clock.Restart()
            Invoke-Step $window $request.step
            $applyMs = $clock.Elapsed.TotalMilliseconds
            $clock.Restart()
            $actual = Wait-For {
                $current = Read-Control $window $request.step.target
                if ($current -ceq $request.step.expect) { $current }
            } 'The app did not show the expected result. Stopped before the next step.'
            $reply = @{ applyMs = $applyMs; verifyMs = $clock.Elapsed.TotalMilliseconds; value = $actual; bounds = (Get-WindowBounds $window) }
        }
        $reply.ms = $clock.Elapsed.TotalMilliseconds
    } catch {
        $reply = @{ error = $_.Exception.Message }
    }
    $reply.id = $request.id
    [Console]::WriteLine((ConvertTo-Json -InputObject $reply -Compress -Depth 5))
}
