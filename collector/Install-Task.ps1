#Requires -RunAsAdministrator
<#
.SYNOPSIS
Creates the scheduled task "Storage Monitor" on this management server.

.DESCRIPTION
The task starts StorageMonitor.ps1 -Scheduled every minute. It measures once per interval, or when
someone presses "Measure now" in Azure DevOps. Windows asks for the account that reads the servers
and stores its password in the Task Scheduler, not in a file of this product.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot 'StorageMonitor.ps1'
$account = Get-Credential -Message 'Windows account that reads the servers, for example DOMAIN\user'

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$target`" -Scheduled"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$null = Register-ScheduledTask -TaskName 'Storage Monitor' -Action $action -Trigger $trigger -Settings $settings -User $account.UserName -Password $account.GetNetworkCredential().Password -Force
Write-Host 'The scheduled task "Storage Monitor" is ready. The first measurement starts within a minute.'
