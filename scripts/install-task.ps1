# Registers the scheduled task that keeps the panel server running (at logon and every 5 minutes;
# a second copy exits on its own). Run once after cloning, or after moving the repo.
param([string]$TaskName = "Pitwall panel")
$ErrorActionPreference = "Stop"
$node = (Get-Command node).Source
$server = Join-Path $PSScriptRoot "..\server\server.mjs" | Resolve-Path
$action = New-ScheduledTaskAction -Execute "conhost.exe" -Argument "--headless `"$node`" `"$server`""
$triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)))
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
"Task '$TaskName' now runs $server"
