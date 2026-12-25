# The only query that ever runs against a Windows server, in the order in which the ways are tried.
# It reads and changes nothing.
$script:ReadMethods = @(
    [pscustomobject]@{ name = 'WinRM'; port = 5985; reader = @'
param($Server, $TimeoutSeconds)
Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' -ComputerName $Server -OperationTimeoutSec $TimeoutSeconds -ErrorAction Stop
'@
    }
    [pscustomobject]@{ name = 'WMI'; port = 135; reader = @'
param($Server, $TimeoutSeconds)
$dcom = New-CimSessionOption -Protocol Dcom
$session = New-CimSession -ComputerName $Server -SessionOption $dcom -OperationTimeoutSec $TimeoutSeconds -ErrorAction Stop
try { Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' -CimSession $session -OperationTimeoutSec $TimeoutSeconds -ErrorAction Stop }
finally { $session.Dispose() }
'@
    }
)

# A closed port is recognised here within seconds instead of using up the time limit of the query.
$script:PortProbe = @'
param($Server, $Port)
$client = New-Object System.Net.Sockets.TcpClient
try {
    $attempt = $client.BeginConnect($Server, $Port, $null, $null)
    if (-not $attempt.AsyncWaitHandle.WaitOne(5000)) { return $false }
    $client.EndConnect($attempt)
    $true
}
catch { $false }
finally { $client.Close() }
'@

$script:AddressResolver = 'param($Server) [Net.Dns]::GetHostAddresses($Server) | ForEach-Object { $_.IPAddressToString }'

$script:FailureReasons = @{
    '0x80070005' = 'Access denied'
    '0x80041003' = 'Access denied'
    '0x80338126' = 'WinRM did not answer'
    '0x80338012' = 'WinRM did not answer'
    '0x800706BA' = 'WMI did not answer'
    '0x80338029' = 'Timed out'
    '0x803380E4' = 'Server is not in a trusted domain'
}

$script:MaximumParallelReads = 32

# Goes by the error code because the message is in the language of the server.
function Get-FailureReason {
    param([string]$ErrorId)
    if ($ErrorId -match '^SSH:([^,]+)') { return $Matches[1] }
    if ($ErrorId -match '0x[0-9a-fA-F]{8}' -and $script:FailureReasons.ContainsKey($Matches[0])) {
        return $script:FailureReasons[$Matches[0]]
    }
    'Measurement failed'
}

function New-Failure {
    param([string]$Reason, [string]$Detail, [string]$Ip)
    [pscustomobject]@{
        ip     = if ($Ip) { $Ip } else { $null }
        source = $null
        disks  = @()
        error  = [pscustomobject]@{ reason = $Reason; detail = $Detail.Trim() }
    }
}

# One reason for all ways that were tried. A server that answered says more than a closed port.
function Get-CombinedReason {
    param([object[]]$Failures)
    $answered = @($Failures | Where-Object { -not $_.closed } |
            ForEach-Object { Get-FailureReason -ErrorId $_.errorId } |
            Where-Object { $_ -notlike '*did not answer' })
    $known = @($answered | Where-Object { $_ -ne 'Measurement failed' })
    if ($known.Count -gt 0) { return $known[0] }
    if ($answered.Count -gt 0) { return $answered[0] }
    "$($Failures.method -join ' and ') did not answer"
}

# Every server gets its own runspace, so one that never answers cannot hold up the others.
function Read-ServerDisks {
    param(
        [string[]]$Servers,
        [Parameter(Mandatory)][int]$TimeoutSeconds,
        [int]$GraceSeconds = 15,
        [object[]]$Methods = $script:ReadMethods,
        [string]$Probe = $script:PortProbe,
        [string]$Resolver = $script:AddressResolver
    )

    $results = @{}
    if ($Servers.Count -eq 0) { return $results }

    $worker = {
        param($Methods, $Probe, $Resolver, $Server, $TimeoutSeconds)
        $output = [pscustomobject]@{ ip = $null; resolved = $true; source = $null; disks = @(); failures = @() }
        try {
            $output.ip = & ([scriptblock]::Create($Resolver)) $Server | Where-Object { $_ -match '^\d+(\.\d+){3}$' } | Select-Object -First 1
        }
        catch { $output.resolved = $false }
        foreach ($method in $Methods) {
            if (-not (& ([scriptblock]::Create($Probe)) $Server $method.port)) {
                $output.failures += [pscustomobject]@{ method = $method.name; closed = $true; errorId = ''; message = "port $($method.port) is closed or blocked." }
                continue
            }
            try {
                $output.disks = @(& ([scriptblock]::Create($method.reader)) $Server $TimeoutSeconds $method.options | Select-Object DeviceID, Size, FreeSpace)
                $output.source = $method.name
                break
            }
            catch {
                $output.failures += [pscustomobject]@{ method = $method.name; closed = $false; errorId = $_.FullyQualifiedErrorId; message = $_.Exception.Message.Trim() }
            }
        }
        $output
    }
    $parallel = [Math]::Min($Servers.Count, $script:MaximumParallelReads)
    # Loaded up front: runspaces that look for the same command at the same time sometimes miss it.
    $state = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
    $cim = Get-Command -Name Get-CimInstance -ErrorAction Ignore
    if ($cim) { $state.ImportPSModule($cim.ModuleName) }
    $pool = [runspacefactory]::CreateRunspacePool(1, $parallel, $state, $Host)
    $pool.Open()
    $jobs = foreach ($server in $Servers) {
        $shell = [powershell]::Create()
        $shell.RunspacePool = $pool
        $null = $shell.AddScript($worker.ToString()).AddArgument($Methods).AddArgument($Probe).AddArgument($Resolver).AddArgument($server).AddArgument($TimeoutSeconds)
        [pscustomobject]@{ server = $server; shell = $shell; handle = $shell.BeginInvoke() }
    }

    $rounds = [Math]::Ceiling($Servers.Count / $parallel)
    $limit = $Methods.Count * $TimeoutSeconds + $GraceSeconds
    $deadline = [DateTime]::UtcNow.AddSeconds($rounds * $limit)
    foreach ($job in $jobs) {
        $remaining = [Math]::Max(0, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
        if (-not $job.handle.AsyncWaitHandle.WaitOne([int]$remaining)) {
            $results[$job.server] = New-Failure -Reason 'Timed out' -Detail "No answer within $limit seconds."
            # Waiting for a hanging call to stop could block for minutes.
            $null = $job.shell.BeginStop($null, $null)
            continue
        }
        $output = $job.shell.EndInvoke($job.handle)[0]
        $job.shell.Dispose()
        $results[$job.server] =
        if (-not $output.source) {
            $reason = if ($output.resolved) { Get-CombinedReason -Failures $output.failures } else { 'Server name cannot be resolved' }
            $detail = ($output.failures | ForEach-Object { "$($_.method): $($_.message)" }) -join ' '
            New-Failure -Reason $reason -Detail $detail -Ip $output.ip
        }
        elseif ($output.disks.Count -eq 0) {
            New-Failure -Reason 'No fixed disk found' -Detail 'The server answered but listed no fixed disk.' -Ip $output.ip
        }
        else {
            [pscustomobject]@{ ip = $output.ip; source = $output.source; disks = $output.disks; error = $null }
        }
    }
    $results
}

function Test-DiskExcluded {
    param([string]$Server, [string]$Path, [Parameter(Mandatory)]$Config)
    $rules = @($Config.excludeDisks | ForEach-Object { $_ -replace '/', '\' })
    $rules -contains "$Server\$($Path -replace '/', '\')"
}

function Get-DiskStatus {
    param([double]$FreePercent, [Parameter(Mandatory)]$Config)
    if ($FreePercent -lt $Config.criticalFreePercent) { 'critical' }
    elseif ($FreePercent -lt $Config.warningFreePercent) { 'warning' }
    else { 'healthy' }
}

# null means "could not be measured". It must never look like an empty or a full disk.
function ConvertTo-DiskReading {
    param([Parameter(Mandatory)]$Disk, [Parameter(Mandatory)]$Config)

    $reading = [pscustomobject]@{
        path = $Disk.DeviceID; totalBytes = $null; freeBytes = $null; freePercent = $null
        status = 'unknown'; history = @()
    }
    if (-not $Disk.Size -or $null -eq $Disk.FreeSpace) { return $reading }

    $percent = 100.0 * $Disk.FreeSpace / $Disk.Size
    $reading.totalBytes = [long]$Disk.Size
    $reading.freeBytes = [long]$Disk.FreeSpace
    $reading.freePercent = [Math]::Round($percent, 2)
    $reading.status = Get-DiskStatus -FreePercent $percent -Config $Config
    $reading
}

# The disk pipeline only stores a rounded percentage. The sizes stay unknown.
function ConvertTo-PipelineReading {
    param([Parameter(Mandatory)]$Disk, [Parameter(Mandatory)]$Config)
    $free = 100 - $Disk.usedPercent
    [pscustomobject]@{
        path = $Disk.name; totalBytes = $null; freeBytes = $null; freePercent = $free
        status = Get-DiskStatus -FreePercent $free -Config $Config; history = @()
    }
}
