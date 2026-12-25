$script:ConfigDefaults = [ordered]@{
    collectionUrl       = ''
    publishTo           = @()
    pools               = @()
    additionalServers   = @()
    excludeServers      = @()
    excludeDisks        = @()
    warningFreePercent  = 15
    criticalFreePercent = 10
    timeoutSeconds      = 15
    staleAfterHours     = 3
    intervalMinutes     = 60
    sshUser             = ''
    sshKeyFile          = ''
}

function Assert-NumberInRange {
    param([string]$Name, $Value, [double]$Minimum, [double]$Maximum)
    $isNumber = $Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]
    if (-not $isNumber -or $Value -lt $Minimum -or $Value -gt $Maximum) {
        throw "$Name must be a number from $Minimum to $Maximum."
    }
}

# The Windows account signs in at this address, so it has to be encrypted and unambiguous.
function Assert-CollectionUrl {
    param([string]$Name, [string]$Url)
    $uri = $Url -as [Uri]
    $valid = $uri -and $uri.IsAbsoluteUri -and $uri.Scheme -eq 'https' -and $uri.AbsolutePath.Trim('/') -and
    -not $uri.UserInfo -and -not $uri.Query -and -not $uri.Fragment
    if (-not $valid) {
        throw "$Name must be the https address of a collection, for example https://your-server/YourCollection"
    }
}

function Read-MonitorConfig {
    param([Parameter(Mandatory)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) { throw "Settings file not found: $Path" }
    try {
        $given = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        throw "$Path is not valid JSON: $($_.Exception.Message)"
    }

    $values = [ordered]@{}
    foreach ($name in $script:ConfigDefaults.Keys) { $values[$name] = $script:ConfigDefaults[$name] }
    foreach ($property in $given.PSObject.Properties) {
        if (-not $values.Contains($property.Name)) { throw "Unknown setting in ${Path}: $($property.Name)" }
        if ($null -ne $property.Value) { $values[$property.Name] = $property.Value }
    }
    foreach ($name in 'publishTo', 'pools', 'additionalServers', 'excludeServers', 'excludeDisks') {
        $values[$name] = @($values[$name] | Where-Object { "$_".Trim() } | ForEach-Object { "$_".Trim() })
    }

    $values.collectionUrl = "$($values.collectionUrl)".Trim().TrimEnd('/')
    if ($values.publishTo.Count -eq 0) { $values.publishTo = @($values.collectionUrl) }
    $values.publishTo = @($values.publishTo | ForEach-Object { $_.TrimEnd('/') })
    Assert-CollectionUrl -Name 'collectionUrl' -Url $values.collectionUrl
    foreach ($url in $values.publishTo) { Assert-CollectionUrl -Name 'publishTo' -Url $url }

    $seen = @()
    foreach ($pool in $values.pools) {
        if ($seen -contains $pool) { throw "pools lists a pool more than once: $pool" }
        $seen += $pool
    }

    Assert-NumberInRange -Name 'warningFreePercent' -Value $values.warningFreePercent -Minimum 0 -Maximum 100
    Assert-NumberInRange -Name 'criticalFreePercent' -Value $values.criticalFreePercent -Minimum 0 -Maximum 100
    Assert-NumberInRange -Name 'timeoutSeconds' -Value $values.timeoutSeconds -Minimum 1 -Maximum 600
    Assert-NumberInRange -Name 'staleAfterHours' -Value $values.staleAfterHours -Minimum 1 -Maximum 720
    Assert-NumberInRange -Name 'intervalMinutes' -Value $values.intervalMinutes -Minimum 5 -Maximum 1440
    if ($values.intervalMinutes -gt 60 * $values.staleAfterHours) {
        throw 'intervalMinutes must not be longer than staleAfterHours. Every value would look old before the next run.'
    }
    if ($values.criticalFreePercent -gt $values.warningFreePercent) {
        throw 'criticalFreePercent must not be greater than warningFreePercent.'
    }

    $folder = Split-Path -Parent (Resolve-Path -LiteralPath $Path).ProviderPath
    $values.sshUser = "$($values.sshUser)".Trim()
    $values.sshKeyFile = "$($values.sshKeyFile)".Trim()
    if ($values.sshKeyFile -and -not $values.sshUser) { throw 'sshKeyFile also needs sshUser.' }
    if ($values.sshUser) {
        if ($values.sshUser -notmatch '^[A-Za-z_][A-Za-z0-9_.-]*$') { throw 'sshUser is not a valid Linux user name.' }
        if (-not $values.sshKeyFile) { throw 'sshUser also needs sshKeyFile.' }
        if (-not [IO.Path]::IsPathRooted($values.sshKeyFile)) { $values.sshKeyFile = Join-Path $folder $values.sshKeyFile }
        if (-not (Test-Path -LiteralPath $values.sshKeyFile)) { throw "The SSH key file does not exist: $($values.sshKeyFile)" }
    }
    # Written by ssh: the identity of every Linux server at the first contact.
    $values.sshKnownHostsFile = Join-Path $folder 'known_hosts'
    [pscustomobject]$values
}
