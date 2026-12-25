function ConvertTo-IsoTime {
    param([DateTime]$Time)
    $Time.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
}

function New-Step {
    param([string]$Name, [bool]$Ok, [string]$Message)
    [pscustomobject]@{ name = $Name; ok = $Ok; message = $Message }
}

function New-ServerDocument {
    param($Server, $Reading, [string]$Now, $Config)

    $measured = $null -ne $Reading -and $null -eq $Reading.error
    $disks = @()
    if ($measured) {
        $disks = @($Reading.disks |
                Where-Object { -not (Test-DiskExcluded -Server $Server.name -Path $_.DeviceID -Config $Config) } |
                ForEach-Object { ConvertTo-DiskReading -Disk $_ -Config $Config } |
                Sort-Object -Property @{ Expression = { $null -eq $_.freePercent } }, freePercent, path)
    }
    [pscustomobject]@{
        id            = $Server.name
        name          = $Server.name
        ip            = if ($Reading) { $Reading.ip } else { $null }
        pools         = @($Server.pools)
        os            = $Server.os
        supported     = $Server.supported
        lastAttemptAt = if ($Reading) { $Now } else { $null }
        measuredAt    = if ($measured) { $Now } else { $null }
        error         = if ($Reading) { $Reading.error } else { $null }
        disks         = $disks
    }
}

function Publish-Results {
    param([object[]]$Servers, $Summary, [string]$CollectionUrl)
    try {
        foreach ($server in $Servers) { Publish-Document -CollectionUrl $CollectionUrl -Document $server }
        # Last, so that the page never lists a server whose document is still missing.
        Publish-Document -CollectionUrl $CollectionUrl -Document $Summary
        New-Step -Name "Publish to $CollectionUrl" -Ok $true -Message "$($Servers.Count) server(s) written"
    }
    catch {
        New-Step -Name "Publish to $CollectionUrl" -Ok $false -Message $_.Exception.Message
    }
}

# One complete run. A failing step is reported and the remaining steps still do what they can.
function Invoke-StorageMonitor {
    param([Parameter(Mandatory)]$Config)

    $now = ConvertTo-IsoTime -Time ([DateTime]::UtcNow)
    $steps = @()
    $warnings = @()
    $notes = @()
    $poolText = ''

    $agents = @()
    $poolError = $null
    try {
        $found = Get-PoolAgents -Config $Config
        $agents = @($found.agents)
        $warnings += $found.warnings
        $notes += $found.notes
        $poolText = ", $($found.readablePools) of $($found.poolCount) pool(s) read"
    }
    catch {
        $poolError = "The agent pools could not be read: $($_.Exception.Message)"
        $warnings += $poolError
    }
    $merged = Merge-Servers -Agents $agents -Config $Config
    $warnings += $merged.warnings
    $steps += if ($poolError) { New-Step -Name 'Find servers' -Ok $false -Message $poolError }
    elseif ($merged.servers.Count -eq 0) { New-Step -Name 'Find servers' -Ok $false -Message 'No server was found in the agent pools.' }
    else { New-Step -Name 'Find servers' -Ok $true -Message "$($merged.servers.Count) server(s) from $($agents.Count) agent(s)$poolText" }

    $names = @($merged.servers | Where-Object { $_.supported } | ForEach-Object { $_.name })
    $readings = Read-ServerDisks -Servers $names -TimeoutSeconds $Config.timeoutSeconds
    $servers = @($merged.servers | ForEach-Object {
            New-ServerDocument -Server $_ -Reading $readings[$_.name] -Now $now -Config $Config
        })
    foreach ($server in $servers | Where-Object { $_.supported }) {
        $steps += if ($server.error) { New-Step -Name "Read $($server.name)" -Ok $false -Message "$($server.error.reason): $($server.error.detail)" }
        else { New-Step -Name "Read $($server.name)" -Ok $true -Message "$($server.disks.Count) disk(s)" }
    }

    $summary = [pscustomobject]@{
        id              = '_summary'
        schemaVersion   = 1
        runAt           = $now
        thresholds      = [pscustomobject]@{
            warningFreePercent  = $Config.warningFreePercent
            criticalFreePercent = $Config.criticalFreePercent
        }
        staleAfterHours = $Config.staleAfterHours
        servers         = @($servers | ForEach-Object { $_.id })
        warnings        = @($warnings)
    }
    foreach ($url in $Config.publishTo) { $steps += Publish-Results -Servers $servers -Summary $summary -CollectionUrl $url }

    [pscustomobject]@{ servers = $servers; summary = $summary; steps = $steps; notes = $notes }
}
