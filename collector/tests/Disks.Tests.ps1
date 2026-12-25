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
        $reader = @'
param($Server, $TimeoutSeconds)
if ($Server -eq 'DEAD') { Start-Sleep -Seconds 60 }
if ($Server -eq 'DENIED') { Write-Error -Message 'Zugriff verweigert' -ErrorId 'HRESULT 0x80070005' -ErrorAction Stop }
if ($Server -eq 'GONE') { throw 'no such host' }
if ($Server -eq 'EMPTY') { return }
[pscustomobject]@{ DeviceID = 'C:'; Size = 100; FreeSpace = 50 }
if ($Server -eq 'TWO') { [pscustomobject]@{ DeviceID = 'D:'; Size = 100; FreeSpace = 50 } }
'@
        $started = Get-Date
        $resolver = 'param($Server) if ($Server -notin "TWO", "GONE") { "fe80::1"; "10.0.0.5" } else { throw "unknown host" }'
        $result = Read-ServerDisks -Servers 'ONE', 'DEAD', 'DENIED', 'EMPTY', 'TWO', 'GONE' -TimeoutSeconds 1 -GraceSeconds 2 -Reader $reader -Resolver $resolver
        $elapsed = ((Get-Date) - $started).TotalSeconds
    }

    It 'measures the others while one server never answers' {
        $elapsed | Should -BeLessThan 20
        $result['ONE'].disks.Count | Should -Be 1
        $result['TWO'].disks.DeviceID | Should -Be @('C:', 'D:')
        $result['ONE'].error | Should -Be $null
        $result['DEAD'].error.reason | Should -Be 'Timed out'
        $result['DEAD'].disks.Count | Should -Be 0
    }

    It 'reports the IPv4 address, also for a server that refuses access' {
        $result['ONE'].ip | Should -Be '10.0.0.5'
        $result['DENIED'].ip | Should -Be '10.0.0.5'
        $result['TWO'].ip | Should -Be $null
        $result['DEAD'].ip | Should -Be $null
    }

    It 'keeps the reason and the original text of an error' {
        $result['DENIED'].error.reason | Should -Be 'Access denied'
        $result['DENIED'].error.detail | Should -Be 'Zugriff verweigert'
    }

    It 'says so when the name does not exist' {
        $result['GONE'].error.reason | Should -Be 'Server name cannot be resolved'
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
        try {
            $env:PSModulePath = "$TestDrive"
            $loaded = Read-ServerDisks -Servers 'ONE' -TimeoutSeconds 5 -Reader '[pscustomobject]@{ DeviceID = "$((Get-Module).Name)"; Size = 1; FreeSpace = 1 }'
        }
        finally { $env:PSModulePath = $modulePath }
        $loaded['ONE'].disks[0].DeviceID | Should -BeLike '*CimStandIn*'
    }

    It 'accepts an empty list' {
        (Read-ServerDisks -Servers @() -TimeoutSeconds 1).Count | Should -Be 0
    }
}
