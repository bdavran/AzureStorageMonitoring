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

.PARAMETER ListPools
Only lists the agent pools that this account can see. Reads no server and publishes nothing.

.PARAMETER Scheduled
For the scheduled task, which starts every minute. Measures only when the interval is over or when
"Measure now" was pressed in Azure DevOps. Otherwise it ends at once.

.EXAMPLE
.\StorageMonitor.ps1 -Check
#>
[CmdletBinding()]
param([string]$ConfigPath, [switch]$Check, [switch]$ListPools, [switch]$Scheduled)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'config.json' }

foreach ($file in 'Config', 'Servers', 'Disks', 'Linux', 'AzureDevOps', 'Schedule', 'Run') { . (Join-Path $PSScriptRoot "lib/$file.ps1") }

# Windows PowerShell 5.1 starts with old protocols, and it can write arrays as {"value":[],"Count":0}.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Remove-TypeData -TypeName System.Array -ErrorAction Ignore

try {
    $config = Read-MonitorConfig -Path $ConfigPath
    if ($ListPools) {
        $visible = @(Get-AgentPools -Config $config | Sort-Object -Property name)
        Write-Host "$($visible.Count) agent pool(s) visible to this account:"
        foreach ($pool in $visible) { Write-Host "  $($pool.name) (id $($pool.id))" }
        exit 0
    }
    if ($Scheduled) {
        $statePath = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $ConfigPath).ProviderPath) 'last-run.txt'
        if (-not (Test-RunDue -Config $config -StatePath $statePath)) { exit 0 }
        Save-RunTime -StatePath $statePath
    }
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
    foreach ($note in $result.notes) { Write-Host "INFO    $note" }
    $toGb = { param($Bytes) if ($null -ne $Bytes) { [Math]::Round($Bytes / 1GB, 1) } }
    $rows = foreach ($server in $result.servers) {
        foreach ($disk in $server.disks) {
            $used = $null
            if ($null -ne $disk.freeBytes) { $used = [int][Math]::Ceiling(100 * ($disk.totalBytes - $disk.freeBytes) / $disk.totalBytes) }
            elseif ($null -ne $disk.freePercent) { $used = 100 - $disk.freePercent }
            [pscustomobject]@{
                Server     = $server.name
                IP         = $server.ip
                Source     = $server.source
                Disk       = $disk.path
                Status     = $disk.status
                'Used %'   = $used
                'Free %'   = $disk.freePercent
                'Free GB'  = & $toGb $disk.freeBytes
                'Total GB' = & $toGb $disk.totalBytes
            }
        }
    }
    # A fixed width, because a remote or redirected console can report a width of zero.
    Write-Host ($rows | Format-Table -AutoSize | Out-String -Width 150)
}
else {
    foreach ($step in $failed) { Write-Host "FAILED  $($step.name): $($step.message)" }
}
Exit-Run -Code ([int]($failed.Count -gt 0))
