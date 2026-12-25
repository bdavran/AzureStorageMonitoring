# The only command that ever runs on a Linux server, the same query as in the existing disk pipeline.
# INSTALL.md limits the SSH key to exactly this command.
$script:LinuxDiskCommand = 'env LC_ALL=C df -kPl -x tmpfs -x devtmpfs -x squashfs -x iso9660'

$script:LinuxReader = @'
param($Server, $TimeoutSeconds, $Options)

function Fail([string]$Reason, [string]$Detail) {
    $exception = New-Object System.Exception ($Detail -replace '\s+', ' ')
    throw (New-Object System.Management.Automation.ErrorRecord $exception, "SSH:$Reason", 'NotSpecified', $null)
}

# The name comes from the agent. ssh must never read it as an option.
if ($Server -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { Fail 'Measurement failed' "$Server is not a valid server name." }

$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $Options.client
$info.Arguments = @(
    '-n -T -o BatchMode=yes -o IdentitiesOnly=yes -o LogLevel=ERROR -o StrictHostKeyChecking=accept-new'
    "-o ConnectTimeout=$TimeoutSeconds"
    '-o "UserKnownHostsFile=\"{0}\""' -f ($Options.knownHosts -replace '\\', '/')
    '-i "{0}"' -f ($Options.keyFile -replace '\\', '/')
    "-l $($Options.user) -- $Server $($Options.command)"
) -join ' '
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.RedirectStandardError = $true
try { $process = [System.Diagnostics.Process]::Start($info) }
catch { Fail 'SSH client not found' $_.Exception.Message }
try {
    $process.StandardInput.Close()
    $output = $process.StandardOutput.ReadToEndAsync()
    $errors = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
        $process.Kill()
        Fail 'Timed out' "No answer within $TimeoutSeconds seconds."
    }
    $lines = @($output.Result -split '\r?\n' | Where-Object { $_.Trim() })
    $message = $errors.Result.Trim()
    $exitCode = $process.ExitCode
}
finally { $process.Dispose() }

# ssh reports its own failures with 255. df can end with 1 and still list all other file systems.
if ($exitCode -eq 255) {
    $reason = switch -Regex ($message) {
        'Load key|UNPROTECTED|bad permissions|invalid format|not accessible' { 'SSH key cannot be used'; break }
        'IDENTIFICATION HAS CHANGED|Host key verification failed' { 'Server identity has changed'; break }
        'Permission denied' { 'Access denied'; break }
        'Could not resolve' { 'Server name cannot be resolved'; break }
        'timed out|refused|No route' { 'SSH did not answer'; break }
        default { 'Measurement failed' }
    }
    Fail $reason $message
}
$header = 0
while ($header -lt $lines.Count -and $lines[$header] -notmatch '^Filesystem\s.*Mounted on$') { $header++ }
if ($header -ge $lines.Count) { Fail 'Measurement failed' "The answer is not a list of disks. $($lines | Select-Object -First 1) $message" }

foreach ($line in $lines | Select-Object -Skip ($header + 1)) {
    if ($line -notmatch '^.+?\s+\d+\s+(\d+)\s+(-?\d+)\s+(?:\d+%|-)\s+(/.*)$') { Fail 'Measurement failed' "Unexpected line from df: $line" }
    # Like the percentage of df: the part that is reserved for root counts as neither used nor free.
    $free = [Math]::Max(0, [long]$Matches[2])
    [pscustomobject]@{ DeviceID = $Matches[3]; Size = ([long]$Matches[1] + $free) * 1024; FreeSpace = $free * 1024 }
}
'@

function Get-LinuxMethods {
    param([Parameter(Mandatory)]$Config)
    [pscustomobject]@{
        name = 'SSH'; port = 22; reader = $script:LinuxReader
        options = [pscustomobject]@{
            client = 'ssh'; user = $Config.sshUser; keyFile = $Config.sshKeyFile
            knownHosts = $Config.sshKnownHostsFile; command = $script:LinuxDiskCommand
        }
    }
}
