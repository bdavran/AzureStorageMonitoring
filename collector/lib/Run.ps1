function New-Step {
    param([string]$Name, [bool]$Ok, [string]$Message)
    [pscustomobject]@{ name = $Name; ok = $Ok; message = $Message }
}

function New-ServerDocument {
    param($Server, $Reading, [string]$Now, $Config)

    $measured = $null -ne $Reading -and $null -eq $Reading.error
    $source = if ($measured) { $Reading.source } else { $null }
    $measuredAt = if ($measured) { $Now } else { $null }
    $found = @()
    if ($measured) {
        $found = @($Reading.disks | ForEach-Object { ConvertTo-DiskReading -Disk $_ -Config $Config })
    }
    elseif ($Server.pipeline) {
        # Keeps the time of the pipeline and the error, so an old result never passes for a new one.
        $source = 'Pipeline'
        $measuredAt = $Server.pipeline.measuredAt
        $found = @($Server.pipeline.disks | ForEach-Object { ConvertTo-PipelineReading -Disk $_ -Config $Config })
    }
    $disks = @($found |
            Where-Object { -not (Test-DiskExcluded -Server $Server.name -Path $_.path -Config $Config) } |
            Sort-Object -Property @{ Expression = { $null -eq $_.freePercent } }, freePercent, path)
    [pscustomobject]@{
        id            = $Server.name
        name          = $Server.name
        ip            = if ($Reading.ip) { $Reading.ip } elseif ($Server.pipeline.ip) { $Server.pipeline.ip } else { $null }
        pools         = @($Server.pools)
        os            = $Server.os
        supported     = $Server.supported
        lastAttemptAt = if ($Reading) { $Now } else { $null }
        measuredAt    = $measuredAt
        source        = $source
        error         = if ($Reading) { $Reading.error } else { $null }
        disks         = $disks
    }
}

function Publish-Results {
    param([object[]]$Servers, $Summary, [string]$CollectionUrl, [string]$HandledRequest)
    $Summary = $Summary.PSObject.Copy()
    if ($HandledRequest) { $Summary.handledRequest = $HandledRequest }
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

    # Read before measuring: a request that arrives during the run gets a run of its own.
    $requests = @{}
    foreach ($url in $Config.publishTo) {
        try { $requests[$url] = Get-MeasureRequest -CollectionUrl $url }
        catch { $warnings += "The request of the page could not be read from ${url}: $($_.Exception.Message)" }
    }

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

    $supported = @($merged.servers | Where-Object { $_.supported })
    $windows = @($supported | Where-Object { $_.os -ne 'Linux' } | ForEach-Object { $_.name })
    $linux = @($supported | Where-Object { $_.os -eq 'Linux' } | ForEach-Object { $_.name })
    $readings = Read-ServerDisks -Servers $windows -TimeoutSeconds $Config.timeoutSeconds
    if ($linux.Count -gt 0) {
        $answers = Read-ServerDisks -Servers $linux -TimeoutSeconds $Config.timeoutSeconds -Methods @(Get-LinuxMethods -Config $Config)
        foreach ($name in $linux) { $readings[$name] = $answers[$name] }
    }
    $servers = @($merged.servers | ForEach-Object {
            New-ServerDocument -Server $_ -Reading $readings[$_.name] -Now $now -Config $Config
        })
    foreach ($server in $servers | Where-Object { -not $_.supported }) {
        $result = if ($server.measuredAt) { "showing the pipeline result measured $($server.measuredAt)" } else { 'the disk pipeline has no result for it' }
        $hint = if ($server.os -eq 'Linux') { ' (set sshUser and sshKeyFile to read it)' } else { '' }
        $notes += "$($server.name): $($server.os) server, not read remotely$hint, $result"
    }
    foreach ($server in $servers | Where-Object { $_.supported }) {
        $message = if ($server.error) { "$($server.error.reason): $($server.error.detail)" } else { "$($server.disks.Count) disk(s) via $($server.source)" }
        if ($server.source -eq 'Pipeline') { $message += " Showing the last pipeline result, measured $($server.measuredAt)." }
        $steps += New-Step -Name "Read $($server.name)" -Ok ($null -eq $server.error) -Message $message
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
        handledRequest  = $null
        servers         = @($servers | ForEach-Object { $_.id })
        warnings        = @($warnings)
    }
    foreach ($url in $Config.publishTo) { $steps += Publish-Results -Servers $servers -Summary $summary -CollectionUrl $url -HandledRequest $requests[$url] }

    [pscustomobject]@{ servers = $servers; summary = $summary; steps = $steps; notes = $notes }
}
