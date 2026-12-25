function ConvertTo-IsoTime {
    param([DateTime]$Time)
    $Time.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
}

function Get-Capability {
    param($Agent, [string]$Name)
    if ($Agent.systemCapabilities) { "$($Agent.systemCapabilities.$Name)".Trim() } else { '' }
}

# The existing disk pipeline stores its last result in the user capabilities of the agent.
function Get-PipelineResult {
    param($Agent)
    $values = $Agent.userCapabilities
    if (-not $values -or -not $values.DiskDetails -or -not $values.DiskMeasuredAt) { return }
    try {
        # Newer PowerShell versions already turn the time into a date.
        $time = $values.DiskMeasuredAt
        if ($time -isnot [DateTime]) {
            $time = [DateTime]::Parse($time, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AssumeUniversal, AdjustToUniversal')
        }
        # Assigned first: Windows PowerShell 5.1 would otherwise wrap the list in another one.
        $disks = ConvertFrom-Json -InputObject $values.DiskDetails
        $disks = @($disks)
    }
    catch { return }
    $invalid = @($disks | Where-Object { -not $_.name -or $_.usedPercent -isnot [ValueType] -or $_.usedPercent -lt 0 -or $_.usedPercent -gt 100 })
    if ($disks.Count -eq 0 -or $invalid.Count -gt 0) { return }
    $ip = if ("$($values.ServerIP)" -match '^\d+(\.\d+){3}$') { $values.ServerIP } else { $null }
    [pscustomobject]@{ measuredAt = ConvertTo-IsoTime -Time $time; ip = $ip; disks = $disks }
}

# Turns agents into machines: one machine often runs several agents, in several pools.
function Merge-Servers {
    param([object[]]$Agents, [Parameter(Mandatory)]$Config)

    $servers = @{}
    $warnings = @()
    $add = {
        param([string]$Name, [string]$Os, [string]$Pool, $Pipeline)
        # Invariant: a Turkish server would otherwise turn "i" into a dotted capital I.
        $id = $Name.Trim().ToUpperInvariant()
        if (-not $id -or $Config.excludeServers -contains $id) { return }
        if (-not $servers.ContainsKey($id)) {
            $servers[$id] = [pscustomobject]@{ name = $id; pools = @(); os = $Os; supported = $false; pipeline = $null }
        }
        $server = $servers[$id]
        if ($Pool -and $server.pools -notcontains $Pool) { $server.pools += $Pool }
        if ($Os -eq '' -or $Os -eq 'Windows_NT' -or ($Os -eq 'Linux' -and $Config.sshUser)) { $server.supported = $true }
        # ISO times in UTC sort like text.
        if ($Pipeline -and (-not $server.pipeline -or $Pipeline.measuredAt -gt $server.pipeline.measuredAt)) { $server.pipeline = $Pipeline }
    }

    foreach ($entry in $Agents) {
        $computer = Get-Capability -Agent $entry.agent -Name 'Agent.ComputerName'
        if (-not $computer) {
            $warnings += "Agent $($entry.agent.name) in pool $($entry.pool) has not reported its computer name."
            continue
        }
        & $add $computer (Get-Capability -Agent $entry.agent -Name 'Agent.OS') $entry.pool (Get-PipelineResult -Agent $entry.agent)
    }
    foreach ($name in $Config.additionalServers) { & $add $name '' '' }

    [pscustomobject]@{
        servers  = @($servers.Values | Sort-Object -Property name)
        warnings = $warnings
    }
}
