$script:DocumentsPath = '_apis/ExtensionManagement/InstalledExtensions/storagekeeper/storagekeeper-monitor/Data/Scopes/Default/Current/Collections/MonitorV1/Documents?api-version=6.0-preview.1'

# Access errors are only useful together with the account that was refused.
function Get-SignedInAccount {
    param([string]$CollectionUrl)
    try {
        $connection = Invoke-RestMethod -Uri "$CollectionUrl/_apis/connectionData" -UseDefaultCredentials -UseBasicParsing -TimeoutSec 20
        $user = if ($connection.authorizedUser) { $connection.authorizedUser } else { $connection.authenticatedUser }
        if ($user.providerDisplayName) { return $user.providerDisplayName }
        if ($user.customDisplayName) { return $user.customDisplayName }
    }
    catch { Write-Verbose 'The signed-in account could not be read.' }
    "$env:USERDOMAIN\$env:USERNAME"
}

# The first answer can take most of a minute when Azure DevOps was not used for a while.
$script:RequestTimeoutSeconds = 60
$script:RequestAttempts = 3

# Every request may be repeated: reading changes nothing and writing replaces the same document.
function Invoke-WithRetry {
    param([Parameter(Mandatory)][hashtable]$Request)
    for ($attempt = 1; ; $attempt++) {
        try { return Invoke-RestMethod @Request }
        catch {
            $timedOut = $_.Exception.Status -eq [System.Net.WebExceptionStatus]::Timeout -or $_.Exception -is [System.OperationCanceledException]
            if (-not $timedOut -or $attempt -ge $script:RequestAttempts) { throw }
            Write-Host "Azure DevOps has not answered within $script:RequestTimeoutSeconds seconds. Trying again ($($attempt + 1) of $script:RequestAttempts)..."
        }
    }
}

# Signs in with the Windows account that runs the script. No password or token is stored anywhere.
function Invoke-AdoRequest {
    param([Parameter(Mandatory)][string]$Uri, [byte[]]$PutBody, [switch]$AllowMissing)

    $request = @{
        Uri                   = $Uri
        Method                = 'Get'
        UseDefaultCredentials = $true
        UseBasicParsing       = $true
        Headers               = @{ Accept = 'application/json' }
        TimeoutSec            = $script:RequestTimeoutSeconds
    }
    if ($PutBody) {
        $request.Method = 'Put'
        $request.Body = $PutBody
        $request.ContentType = 'application/json; charset=utf-8'
    }
    try {
        $response = Invoke-WithRetry -Request $request
    }
    catch {
        $status = [int]$_.Exception.Response.StatusCode
        if ($AllowMissing -and $status -eq 404) { return }
        $detail = $_.Exception.Message
        if ($_.Exception.Status -eq [System.Net.WebExceptionStatus]::Timeout) { $detail += " ($script:RequestAttempts attempts of $script:RequestTimeoutSeconds seconds)" }
        if ($_.ErrorDetails.Message) {
            try { $detail += ' ' + ($_.ErrorDetails.Message | ConvertFrom-Json).message } catch { Write-Verbose 'The error body is not JSON.' }
        }
        if ($status -in 401, 403, 404) {
            $detail += " (signed in as $(Get-SignedInAccount -CollectionUrl ($Uri -replace '/_apis/.*$')))"
        }
        throw $detail
    }
    if ($response -is [string] -and $response.TrimStart().StartsWith('<')) {
        throw 'Azure DevOps answered with a web page instead of data. Check collectionUrl and the sign-in of this Windows account.'
    }
    $response
}

function Get-ResponseList {
    param($Response, [string]$What)
    if ($Response -is [array]) { return $Response }
    if ($null -eq $Response -or -not $Response.PSObject.Properties['value']) { throw "Azure DevOps did not answer with a list of $What." }
    $Response.value
}

function Get-AgentPools {
    param([Parameter(Mandatory)]$Config)
    $response = Invoke-AdoRequest -Uri "$($Config.collectionUrl)/_apis/distributedtask/pools?poolType=automation&api-version=6.0"
    Get-ResponseList -Response $response -What 'agent pools' |
        Where-Object { -not $_.isHosted -and $_.poolType -ne 'deployment' -and $_.name -and $_.id -gt 0 }
}

# An offline agent stays in: its server can still be read, and a full disk may be why it is offline.
function Get-PoolAgents {
    param([Parameter(Mandatory)]$Config)

    $agents = @()
    $warnings = @()
    $notes = @()
    $visible = @(Get-AgentPools -Config $Config)
    $pools = $visible
    $poolCount = $visible.Count
    if ($Config.pools.Count -gt 0) {
        $poolCount = $Config.pools.Count
        $pools = @($visible | Where-Object { $Config.pools -contains $_.name })
        foreach ($name in $Config.pools) {
            if ($visible.name -notcontains $name) {
                $warnings += "Agent pool $name was not found. Check its name and whether this account may read it."
            }
        }
        $others = @($visible | Where-Object { $Config.pools -notcontains $_.name })
        if ($others.Count -gt 0) { $notes += "Pools that are not in the settings: $($others.name -join ', ')" }
    }

    $readable = 0
    $firstError = $null
    foreach ($pool in $pools) {
        try {
            $response = Invoke-AdoRequest -Uri "$($Config.collectionUrl)/_apis/distributedtask/pools/$($pool.id)/agents?includeCapabilities=true&api-version=6.0"
            $found = @(Get-ResponseList -Response $response -What 'agents')
            $readable++
        }
        catch {
            if (-not $firstError) { $firstError = $_.Exception.Message }
            $warnings += "The agents of pool $($pool.name) could not be read: $($_.Exception.Message)"
            continue
        }
        foreach ($agent in $found) {
            if ($agent.enabled) { $agents += [pscustomobject]@{ pool = $pool.name; agent = $agent } }
            else { $notes += "$($pool.name) / $($agent.name): skipped, the agent is disabled" }
        }
    }
    if ($readable -eq 0) {
        if ($firstError) { throw $firstError }
        throw 'None of the pools is visible to this account.'
    }
    [pscustomobject]@{
        agents = $agents; warnings = $warnings; notes = $notes; poolCount = $poolCount; readablePools = $readable
    }
}

# Returns nothing when the document does not exist.
function Get-StoredDocument {
    param([Parameter(Mandatory)][string]$CollectionUrl, [Parameter(Mandatory)][string]$Id)
    Invoke-AdoRequest -Uri "$CollectionUrl/$($script:DocumentsPath.Replace('?', "/${Id}?"))" -AllowMissing
}

# Creates or replaces one document in the data store of this extension.
function Publish-Document {
    param([Parameter(Mandatory)][string]$CollectionUrl, [Parameter(Mandatory)]$Document)

    # -1 replaces whatever is stored under this id.
    $payload = [ordered]@{ __etag = -1 }
    foreach ($property in $Document.PSObject.Properties) { $payload[$property.Name] = $property.Value }
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    $null = Invoke-AdoRequest -Uri "$CollectionUrl/$script:DocumentsPath" -PutBody ([Text.Encoding]::UTF8.GetBytes($json))
}
