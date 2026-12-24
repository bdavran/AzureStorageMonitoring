$script:ConfigDefaults = [ordered]@{
    collectionUrl       = ''
    publishTo           = @()
    pools               = @()
    additionalServers   = @()
    excludeServers      = @()
    excludeDisks        = @()
    warningFreePercent  = 15
    criticalFreePercent = 10
    timeoutSeconds      = 30
    staleAfterHours     = 3
}

function Assert-NumberInRange {
    param([string]$Name, $Value, [double]$Minimum, [double]$Maximum)
    $isNumber = $Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]
    if (-not $isNumber -or $Value -lt $Minimum -or $Value -gt $Maximum) {
        throw "$Name must be a number from $Minimum to $Maximum."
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
    if ($values.collectionUrl -notmatch '^https?://[^/]+/.+') {
        throw 'collectionUrl must be the address of a collection, for example https://your-server/YourCollection'
    }
    foreach ($url in $values.publishTo) {
        if ($url -notmatch '^https?://[^/]+/.+') { throw "publishTo contains an invalid address: $url" }
    }

    Assert-NumberInRange -Name 'warningFreePercent' -Value $values.warningFreePercent -Minimum 0 -Maximum 100
    Assert-NumberInRange -Name 'criticalFreePercent' -Value $values.criticalFreePercent -Minimum 0 -Maximum 100
    Assert-NumberInRange -Name 'timeoutSeconds' -Value $values.timeoutSeconds -Minimum 1 -Maximum 600
    Assert-NumberInRange -Name 'staleAfterHours' -Value $values.staleAfterHours -Minimum 1 -Maximum 720
    if ($values.criticalFreePercent -gt $values.warningFreePercent) {
        throw 'criticalFreePercent must not be greater than warningFreePercent.'
    }
    [pscustomobject]$values
}
