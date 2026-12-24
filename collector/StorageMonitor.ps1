<#
.SYNOPSIS
Reads the free disk space of all agent servers and shows it in Azure DevOps.

.DESCRIPTION
Reads only. It changes nothing on the monitored servers and starts no pipeline.
Runs with the Windows account that starts it, so that no password has to be stored.

.PARAMETER ConfigPath
Settings file. Default: config.json next to this script.

.PARAMETER Check
Also prints the result of every step and all disks. Use it to test an installation.

.EXAMPLE
.\StorageMonitor.ps1 -Check
#>
[CmdletBinding()]
param([string]$ConfigPath, [switch]$Check)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'config.json' }

foreach ($file in 'Config', 'Servers', 'Disks', 'AzureDevOps', 'Run') { . (Join-Path $PSScriptRoot "lib/$file.ps1") }

# Windows PowerShell 5.1 starts with old protocols, and it can write arrays as {"value":[],"Count":0}.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Remove-TypeData -TypeName System.Array -ErrorAction Ignore

try {
    $config = Read-MonitorConfig -Path $ConfigPath
    $result = Invoke-StorageMonitor -Config $config
}
catch {
    Write-Host "FAILED  $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

$failed = @($result.steps | Where-Object { -not $_.ok })
if ($Check) {
    foreach ($step in $result.steps) {
        if ($step.ok) { Write-Host "OK      $($step.name): $($step.message)" -ForegroundColor Green }
        else { Write-Host "FAILED  $($step.name): $($step.message)" -ForegroundColor Red }
    }
    foreach ($warning in $result.summary.warnings) { Write-Host "WARNING $warning" -ForegroundColor Yellow }
    $rows = foreach ($server in $result.servers) {
        foreach ($disk in $server.disks) {
            [pscustomobject]@{
                Server     = $server.name
                Disk       = $disk.path
                Status     = $disk.status
                'Free %'   = $disk.freePercent
                'Free GB'  = if ($null -ne $disk.freeBytes) { [Math]::Round($disk.freeBytes / 1GB, 1) }
                'Total GB' = if ($null -ne $disk.totalBytes) { [Math]::Round($disk.totalBytes / 1GB, 1) }
            }
        }
    }
    # A fixed width, because a remote or redirected console can report a width of zero.
    Write-Host ($rows | Format-Table -AutoSize | Out-String -Width 150)
}
else {
    foreach ($step in $failed) { Write-Host "FAILED  $($step.name): $($step.message)" }
}
exit [int]($failed.Count -gt 0)
