function Get-Capability {
    param($Agent, [string]$Name)
    if ($Agent.systemCapabilities) { "$($Agent.systemCapabilities.$Name)".Trim() } else { '' }
}

# Turns agents into machines: one machine often runs several agents, in several pools.
function Merge-Servers {
    param([object[]]$Agents, [Parameter(Mandatory)]$Config)

    $servers = @{}
    $warnings = @()
    $add = {
        param([string]$Name, [string]$Os, [string]$Pool)
        # Invariant: a Turkish server would otherwise turn "i" into a dotted capital I.
        $id = $Name.Trim().ToUpperInvariant()
        if (-not $id -or $Config.excludeServers -contains $id) { return }
        if (-not $servers.ContainsKey($id)) {
            $servers[$id] = [pscustomobject]@{ name = $id; pools = @(); os = $Os; supported = $false }
        }
        $server = $servers[$id]
        if ($Pool -and $server.pools -notcontains $Pool) { $server.pools += $Pool }
        if ($Os -eq '' -or $Os -eq 'Windows_NT') { $server.supported = $true }
    }

    foreach ($entry in $Agents) {
        $computer = Get-Capability -Agent $entry.agent -Name 'Agent.ComputerName'
        if (-not $computer) {
            $warnings += "Agent $($entry.agent.name) in pool $($entry.pool) has not reported its computer name."
            continue
        }
        & $add $computer (Get-Capability -Agent $entry.agent -Name 'Agent.OS') $entry.pool
    }
    foreach ($name in $Config.additionalServers) { & $add $name '' '' }

    [pscustomobject]@{
        servers  = @($servers.Values | Sort-Object -Property name)
        warnings = $warnings
    }
}
