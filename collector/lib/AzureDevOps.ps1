$script:DocumentsPath = '_apis/ExtensionManagement/InstalledExtensions/storagekeeper/storagekeeper-monitor/Data/Scopes/Default/Current/Collections/MonitorV1/Documents?api-version=6.0-preview.1'

# Signs in with the Windows account that runs the script. No password or token is stored anywhere.
function Invoke-AdoRequest {
    param([Parameter(Mandatory)][string]$Uri, [byte[]]$PutBody)

    $request = @{
        Uri                   = $Uri
        Method                = 'Get'
        UseDefaultCredentials = $true
        UseBasicParsing       = $true
        Headers               = @{ Accept = 'application/json' }
        TimeoutSec            = 60
    }
    if ($PutBody) {
        $request.Method = 'Put'
        $request.Body = $PutBody
        $request.ContentType = 'application/json; charset=utf-8'
    }
    try {
        $response = Invoke-RestMethod @request
    }
    catch {
        $detail = $_.Exception.Message
        if ($_.ErrorDetails.Message) {
            try { $detail += ' ' + ($_.ErrorDetails.Message | ConvertFrom-Json).message } catch { Write-Verbose 'The error body is not JSON.' }
        }
        throw $detail
    }
    if ($response -is [string] -and $response.TrimStart().StartsWith('<')) {
        throw 'Azure DevOps answered with a web page instead of data. Check collectionUrl and the sign-in of this Windows account.'
    }
    $response
}

function Get-PoolAgents {
    param([Parameter(Mandatory)]$Config)

    $base = "$($Config.collectionUrl)/_apis/distributedtask/pools"
    $pools = @((Invoke-AdoRequest -Uri "${base}?api-version=6.0").value | Where-Object { -not $_.isHosted })
    $agents = @()
    $warnings = @()
    if ($Config.pools.Count -gt 0) {
        foreach ($name in $Config.pools) {
            if ($pools.name -notcontains $name) { $warnings += "Agent pool $name was not found or cannot be read." }
        }
        $pools = @($pools | Where-Object { $Config.pools -contains $_.name })
    }
    foreach ($pool in $pools) {
        try {
            $response = Invoke-AdoRequest -Uri "$base/$($pool.id)/agents?includeCapabilities=true&api-version=6.0"
            foreach ($agent in $response.value) { $agents += [pscustomobject]@{ pool = $pool.name; agent = $agent } }
        }
        catch {
            $warnings += "The agents of pool $($pool.name) could not be read: $($_.Exception.Message)"
        }
    }
    [pscustomobject]@{ agents = $agents; warnings = $warnings }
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
