Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = (Get-Location).Path
$processes = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object { $_.CommandLine -like "*$root*" -and $_.CommandLine -notmatch '--type=' }
foreach ($process in $processes) {
  $native = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
  if (-not $native -or -not $native.MainWindowHandle) { Write-Output 'Janela não disponível'; continue }
  $element = [System.Windows.Automation.AutomationElement]::FromHandle($native.MainWindowHandle)
  $items = $element.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  Write-Output "PID $($process.ProcessId), elementos $($items.Count), título $($native.MainWindowTitle)"
  foreach ($item in $items) {
    try {
      $name = $item.Current.Name
      $type = $item.Current.ControlType.ProgrammaticName
      if ($type -notmatch 'Edit|Document|Window' -and $name -match 'Fury|Level|Knight|Druid|Paladin|Sorcerer|Monk|Rubini|Personagens') {
        Write-Output "$type $($name.Substring(0, [Math]::Min(100, $name.Length)))"
      }
    } catch { }
  }
}
