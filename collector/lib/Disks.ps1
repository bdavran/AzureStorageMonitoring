# The only command that ever runs against a monitored server. It reads and changes nothing.
$script:DiskReader = @'
param($Server, $TimeoutSeconds)
Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' -ComputerName $Server -OperationTimeoutSec $TimeoutSeconds -ErrorAction Stop
'@

$script:AddressResolver = 'param($Server) [Net.Dns]::GetHostAddresses($Server) | ForEach-Object { $_.IPAddressToString }'

$script:FailureReasons = @{
    '0x80070005' = 'Access denied'
    '0x80041003' = 'Access denied'
    '0x80338126' = 'WinRM did not answer'
    '0x80338012' = 'WinRM did not answer'
    '0x80338029' = 'Timed out'
    '0x803380E4' = 'Server is not in a trusted domain'
}

$script:MaximumParallelReads = 32

# Goes by the error code because the message is in the language of the server.
function Get-FailureReason {
    param([string]$ErrorId)
    if ($ErrorId -match '0x[0-9a-fA-F]{8}' -and $script:FailureReasons.ContainsKey($Matches[0])) {
        return $script:FailureReasons[$Matches[0]]
    }
    'Measurement failed'
}

function New-Failure {
    param([string]$Reason, [string]$Detail, [string]$Ip)
    [pscustomobject]@{
        ip    = if ($Ip) { $Ip } else { $null }
        disks = @()
        error = [pscustomobject]@{ reason = $Reason; detail = $Detail.Trim() }
    }
}

# Every server gets its own runspace, so one that never answers cannot hold up the others.
function Read-ServerDisks {
    param(
        [string[]]$Servers,
        [Parameter(Mandatory)][int]$TimeoutSeconds,
        [int]$GraceSeconds = 15,
        [string]$Reader = $script:DiskReader,
        [string]$Resolver = $script:AddressResolver
    )

    $results = @{}
    if ($Servers.Count -eq 0) { return $results }

    $worker = {
        param($Reader, $Resolver, $Server, $TimeoutSeconds)
        $ip = $null
        $resolved = $true
        try {
            $ip = & ([scriptblock]::Create($Resolver)) $Server | Where-Object { $_ -match '^\d+(\.\d+){3}$' } | Select-Object -First 1
        }
        catch { $resolved = $false }
        try {
            $disks = @(& ([scriptblock]::Create($Reader)) $Server $TimeoutSeconds | Select-Object DeviceID, Size, FreeSpace)
            [pscustomobject]@{ ip = $ip; resolved = $resolved; disks = $disks; errorId = $null; message = $null }
        }
        catch {
            [pscustomobject]@{ ip = $ip; resolved = $resolved; disks = @(); errorId = $_.FullyQualifiedErrorId; message = $_.Exception.Message }
        }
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
        $null = $shell.AddScript($worker.ToString()).AddArgument($Reader).AddArgument($Resolver).AddArgument($server).AddArgument($TimeoutSeconds)
        [pscustomobject]@{ server = $server; shell = $shell; handle = $shell.BeginInvoke() }
    }

    $rounds = [Math]::Ceiling($Servers.Count / $parallel)
    $deadline = [DateTime]::UtcNow.AddSeconds($rounds * ($TimeoutSeconds + $GraceSeconds))
    foreach ($job in $jobs) {
        $remaining = [Math]::Max(0, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
        if (-not $job.handle.AsyncWaitHandle.WaitOne([int]$remaining)) {
            $results[$job.server] = New-Failure -Reason 'Timed out' -Detail "No answer within $TimeoutSeconds seconds."
            # Waiting for a hanging call to stop could block for minutes.
            $null = $job.shell.BeginStop($null, $null)
            continue
        }
        $output = $job.shell.EndInvoke($job.handle)[0]
        $job.shell.Dispose()
        $results[$job.server] =
        if ($output.message) {
            $reason = if ($output.resolved) { Get-FailureReason -ErrorId $output.errorId } else { 'Server name cannot be resolved' }
            New-Failure -Reason $reason -Detail $output.message -Ip $output.ip
        }
        elseif ($output.disks.Count -eq 0) {
            New-Failure -Reason 'No fixed disk found' -Detail 'The server answered but listed no fixed disk.' -Ip $output.ip
        }
        else {
            [pscustomobject]@{ ip = $output.ip; disks = $output.disks; error = $null }
        }
    }
    $results
}

function Test-DiskExcluded {
    param([string]$Server, [string]$Path, [Parameter(Mandatory)]$Config)
    $rules = @($Config.excludeDisks | ForEach-Object { $_ -replace '/', '\' })
    $rules -contains "$Server\$Path"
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
    $reading.status =
    if ($percent -lt $Config.criticalFreePercent) { 'critical' }
    elseif ($percent -lt $Config.warningFreePercent) { 'warning' }
    else { 'healthy' }
    $reading
}
