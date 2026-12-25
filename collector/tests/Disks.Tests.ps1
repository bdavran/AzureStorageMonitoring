BeforeAll {
    . "$PSScriptRoot/../lib/Disks.ps1"
    $config = [pscustomobject]@{ warningFreePercent = 15; criticalFreePercent = 10; excludeDisks = @() }
    function Disk($Size, $Free) { [pscustomobject]@{ DeviceID = 'C:'; Size = $Size; FreeSpace = $Free } }
}

Describe 'ConvertTo-DiskReading' {
    It 'is <Status> at <Free> of 10000' -ForEach @(
        @{ Free = 999; Status = 'critical' }
        @{ Free = 1000; Status = 'warning' }
        @{ Free = 1499; Status = 'warning' }
        @{ Free = 1500; Status = 'healthy' }
        @{ Free = 0; Status = 'critical' }
    ) {
        $reading = ConvertTo-DiskReading -Disk (Disk 10000 $Free) -Config $config
        $reading.status | Should -Be $Status
        $reading.freeBytes | Should -Be $Free
    }

    It 'does not round a disk out of the critical range' {
        (ConvertTo-DiskReading -Disk (Disk 1000000 99999) -Config $config).status | Should -Be 'critical'
    }

    It 'reports nothing at all for a size of <Size> and free space of <Free>' -ForEach @(
        @{ Size = 0; Free = 0 }, @{ Size = $null; Free = $null }, @{ Size = 100; Free = $null }
    ) {
        $reading = ConvertTo-DiskReading -Disk (Disk $Size $Free) -Config $config
        $reading.status | Should -Be 'unknown'
        $reading.totalBytes | Should -Be $null
        $reading.freeBytes | Should -Be $null
        $reading.freePercent | Should -Be $null
    }
}

Describe 'Test-DiskExcluded' {
    It 'accepts both slashes and any case' {
        $rules = [pscustomobject]@{ excludeDisks = @('web-01\e:', 'SQL-01/F:') }
        Test-DiskExcluded -Server 'WEB-01' -Path 'E:' -Config $rules | Should -BeTrue
        Test-DiskExcluded -Server 'SQL-01' -Path 'F:' -Config $rules | Should -BeTrue
        Test-DiskExcluded -Server 'WEB-01' -Path 'F:' -Config $rules | Should -BeFalse
    }
}

Describe 'Get-FailureReason' {
    It 'explains <Id>' -ForEach @(
        @{ Id = 'HRESULT 0x80070005,Microsoft.Management.Infrastructure.CimCmdlets.GetCimInstanceCommand'; Reason = 'Access denied' }
        @{ Id = 'HRESULT 0x80338126,x'; Reason = 'WinRM did not answer' }
        @{ Id = 'HRESULT 0x803380e4,x'; Reason = 'Server is not in a trusted domain' }
        @{ Id = 'SomethingElse'; Reason = 'Measurement failed' }
        @{ Id = $null; Reason = 'Measurement failed' }
    ) {
        Get-FailureReason -ErrorId $Id | Should -Be $Reason
    }
}

Describe 'Read-ServerDisks' {
    BeforeAll {
        $disk = '[pscustomobject]@{ DeviceID = "C:"; Size = 100; FreeSpace = 50 }'
        $methods = @(
            [pscustomobject]@{ name = 'WinRM'; port = 5985; reader = @"
param(`$Server, `$TimeoutSeconds)
if (`$Server -eq 'DEAD') { Start-Sleep -Seconds 60 }
if (`$Server -in 'DENIED', 'WMIONLY') { Write-Error -Message 'Zugriff verweigert' -ErrorId 'HRESULT 0x80070005' -ErrorAction Stop }
if (`$Server -eq 'GONE') { throw 'no such host' }
if (`$Server -eq 'EMPTY') { return }
$disk
if (`$Server -eq 'TWO') { [pscustomobject]@{ DeviceID = 'D:'; Size = 100; FreeSpace = 50 } }
"@ }
            [pscustomobject]@{ name = 'WMI'; port = 135; reader = @"
param(`$Server, `$TimeoutSeconds)
if (`$Server -in 'DENIED', 'WMIDENIED') { Write-Error -Message 'RPC denied' -ErrorId 'HRESULT 0x80070005' -ErrorAction Stop }
$disk
"@ }
        )
        # Which ports are open: CLOSED has none, FILTERED and WMIDENIED only have WMI.
        $probe = 'param($Server, $Port) -not ($Server -eq "CLOSED" -or ($Server -in "FILTERED", "WMIDENIED" -and $Port -eq 5985) -or ($Server -eq "EMPTY" -and $Port -eq 135))'
        $resolver = 'param($Server) if ($Server -notin "TWO", "GONE") { "fe80::1"; "10.0.0.5" } else { throw "unknown host" }'
        $names = 'ONE', 'DEAD', 'DENIED', 'EMPTY', 'TWO', 'GONE', 'FILTERED', 'WMIONLY', 'CLOSED', 'WMIDENIED'
        $started = Get-Date
        $result = Read-ServerDisks -Servers $names -TimeoutSeconds 1 -GraceSeconds 2 -Methods $methods -Probe $probe -Resolver $resolver
        $elapsed = ((Get-Date) - $started).TotalSeconds
    }

    It 'measures the others while one server never answers' {
        $elapsed | Should -BeLessThan 20
        $result['ONE'].disks.Count | Should -Be 1
        $result['TWO'].disks.DeviceID | Should -Be @('C:', 'D:')
        $result['ONE'].error | Should -Be $null
        $result['DEAD'].error.reason | Should -Be 'Timed out'
        $result['DEAD'].disks.Count | Should -Be 0
        $result['DEAD'].source | Should -Be $null
    }

    It 'uses WMI only when WinRM is closed or refuses' {
        $result['ONE'].source | Should -Be 'WinRM'
        $result['FILTERED'].source | Should -Be 'WMI'
        $result['FILTERED'].disks.Count | Should -Be 1
        $result['FILTERED'].error | Should -Be $null
        $result['WMIONLY'].source | Should -Be 'WMI'
    }

    It 'names both ways when both ports are closed' {
        $result['CLOSED'].error.reason | Should -Be 'WinRM and WMI did not answer'
        $result['CLOSED'].error.detail | Should -BeLike 'WinRM: port 5985*WMI: port 135*'
    }

    It 'gives the reason of the way that answered, and the original text of both' {
        $result['WMIDENIED'].error.reason | Should -Be 'Access denied'
        $result['WMIDENIED'].error.detail | Should -BeLike 'WinRM: port 5985*WMI: RPC denied'
        $result['DENIED'].error.reason | Should -Be 'Access denied'
        $result['DENIED'].error.detail | Should -Be 'WinRM: Zugriff verweigert WMI: RPC denied'
    }

    It 'reports the IPv4 address, also for a server that refuses access' {
        $result['ONE'].ip | Should -Be '10.0.0.5'
        $result['DENIED'].ip | Should -Be '10.0.0.5'
        $result['TWO'].ip | Should -Be $null
        $result['DEAD'].ip | Should -Be $null
    }

    It 'says so when the name does not exist' {
        $result['GONE'].error | Should -Be $null -Because 'WMI still answered'
        $unknown = Read-ServerDisks -Servers 'GONE' -TimeoutSeconds 1 -Methods $methods -Probe '$false' -Resolver $resolver
        $unknown['GONE'].error.reason | Should -Be 'Server name cannot be resolved'
    }

    It 'does not call a server without disks measured' {
        $result['EMPTY'].error.reason | Should -Be 'No fixed disk found'
    }

    It 'loads the module of Get-CimInstance before the parallel reads start' {
        $module = Join-Path $TestDrive 'CimStandIn'
        $null = New-Item -ItemType Directory -Path $module
        Set-Content "$module/CimStandIn.psm1" 'function Get-CimInstance { }'
        Set-Content "$module/CimStandIn.psd1" "@{ ModuleVersion = '1.0'; RootModule = 'CimStandIn.psm1'; FunctionsToExport = 'Get-CimInstance' }"
        $modulePath = $env:PSModulePath
        $loadedModules = [pscustomobject]@{ name = 'WinRM'; port = 1; reader = '[pscustomobject]@{ DeviceID = "$((Get-Module).Name)"; Size = 1; FreeSpace = 1 }' }
        try {
            $env:PSModulePath = "$TestDrive"
            $loaded = Read-ServerDisks -Servers 'ONE' -TimeoutSeconds 5 -Methods $loadedModules -Probe '$true'
        }
        finally { $env:PSModulePath = $modulePath }
        $loaded['ONE'].disks[0].DeviceID | Should -BeLike '*CimStandIn*'
    }

    It 'accepts an empty list' {
        (Read-ServerDisks -Servers @() -TimeoutSeconds 1).Count | Should -Be 0
    }
}

Describe 'the port check' {
    It 'tells an open port from a closed one' {
        $listener = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 0
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
        $check = [scriptblock]::Create($script:PortProbe)
        & $check '127.0.0.1' $port | Should -BeTrue
        $listener.Stop()
        & $check '127.0.0.1' $port | Should -BeFalse
        & $check 'no-such-host.invalid' 135 | Should -BeFalse
    }
}

Describe 'ConvertTo-PipelineReading' {
    It 'keeps the percentage and never invents a size' {
        $reading = ConvertTo-PipelineReading -Disk ([pscustomobject]@{ name = 'D:'; usedPercent = 94 }) -Config $config
        $reading.path | Should -Be 'D:'
        $reading.freePercent | Should -Be 6
        $reading.status | Should -Be 'critical'
        $reading.totalBytes | Should -Be $null
        $reading.freeBytes | Should -Be $null
    }

    It 'is <Status> at <Used> percent used' -ForEach @(
        @{ Used = 91; Status = 'critical' }, @{ Used = 90; Status = 'warning' }, @{ Used = 85; Status = 'healthy' }
    ) {
        (ConvertTo-PipelineReading -Disk ([pscustomobject]@{ name = 'C:'; usedPercent = $Used }) -Config $config).status | Should -Be $Status
    }
}
