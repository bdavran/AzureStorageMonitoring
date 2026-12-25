BeforeAll {
    foreach ($file in 'Servers', 'Disks', 'AzureDevOps', 'Run') { . "$PSScriptRoot/../lib/$file.ps1" }
    $config = [pscustomobject]@{
        collectionUrl = 'https://ado.example/Main'; publishTo = @('https://ado.example/Main'); pools = @()
        additionalServers = @('EXTRA'); excludeServers = @(); excludeDisks = @('WEB/E:')
        warningFreePercent = 15; criticalFreePercent = 10; timeoutSeconds = 30; staleAfterHours = 3
    }
    function Agent([string]$Computer, [string]$Os) {
        [pscustomobject]@{ pool = 'Default'; agent = [pscustomobject]@{ name = $Computer
                systemCapabilities = [pscustomobject]@{ 'Agent.ComputerName' = $Computer; 'Agent.OS' = $Os } } }
    }
    function Keys($Object) { @($Object.PSObject.Properties.Name | Sort-Object) }
}

Describe 'Invoke-StorageMonitor' {
    BeforeEach {
        $script:published = New-Object System.Collections.ArrayList
        Mock Get-PoolAgents { [pscustomobject]@{ agents = @((Agent 'WEB' 'Windows_NT'), (Agent 'LNX' 'Linux')); warnings = @('pool warning'); notes = @('pool note'); poolCount = 1; readablePools = 1 } }
        Mock Read-ServerDisks {
            @{
                WEB   = [pscustomobject]@{ ip = '10.0.0.5'; error = $null; disks = @(
                        [pscustomobject]@{ DeviceID = 'A:'; Size = $null; FreeSpace = $null }
                        [pscustomobject]@{ DeviceID = 'C:'; Size = 100; FreeSpace = 50 }
                        [pscustomobject]@{ DeviceID = 'D:'; Size = 100; FreeSpace = 5 }
                        [pscustomobject]@{ DeviceID = 'E:'; Size = 100; FreeSpace = 1 }
                        [pscustomobject]@{ DeviceID = 'B:'; Size = 100; FreeSpace = 50 }) }
                EXTRA = [pscustomobject]@{ ip = $null; error = [pscustomobject]@{ reason = 'Access denied'; detail = 'no' }; disks = @() }
            }
        }
        Mock Publish-Document { $null = $script:published.Add([pscustomobject]@{ url = $CollectionUrl; document = $Document }) }
    }

    It 'publishes every server and the summary last' {
        $result = Invoke-StorageMonitor -Config $config
        $script:published.document.id | Should -Be @('EXTRA', 'LNX', 'WEB', '_summary')
        $result.summary.servers | Should -Be @('EXTRA', 'LNX', 'WEB')
        $result.summary.warnings | Should -Be @('pool warning')
        $result.notes | Should -Contain 'pool note'
        Should -Invoke Read-ServerDisks -ParameterFilter { ($Servers -join ',') -eq 'EXTRA,WEB' }
    }

    It 'leaves excluded disks out and lists the fullest disk first' {
        $web = (Invoke-StorageMonitor -Config $config).servers | Where-Object { $_.id -eq 'WEB' }
        $web.disks.path | Should -Be @('D:', 'B:', 'C:', 'A:')
        $web.ip | Should -Be '10.0.0.5'
    }

    It 'never gives an unreachable server a measurement time' {
        $servers = (Invoke-StorageMonitor -Config $config).servers
        ($servers | Where-Object { $_.id -eq 'EXTRA' }).measuredAt | Should -Be $null
        ($servers | Where-Object { $_.id -eq 'EXTRA' }).lastAttemptAt | Should -Match '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$'
        ($servers | Where-Object { $_.id -eq 'LNX' }).lastAttemptAt | Should -Be $null
    }

    It 'still measures the added servers when the pools cannot be read' {
        Mock Get-PoolAgents { throw 'HTTP 401' }
        $result = Invoke-StorageMonitor -Config $config
        $result.summary.servers | Should -Be @('EXTRA')
        $result.summary.warnings | Should -BeLike '*HTTP 401*'
        ($result.steps | Where-Object { $_.name -eq 'Find servers' }).ok | Should -BeFalse
    }

    It 'goes on with the next collection when one refuses the data' {
        $two = $config.PSObject.Copy()
        $two.publishTo = @('https://ado.example/Closed', 'https://ado.example/Main')
        Mock Publish-Document { throw 'HTTP 403' } -ParameterFilter { $CollectionUrl -like '*Closed' }
        $result = Invoke-StorageMonitor -Config $two
        $script:published.Count | Should -Be 4
        @($result.steps | Where-Object { $_.name -like 'Publish*' }).ok | Should -Be @($false, $true)
    }

    It 'reports a failed step when there is nothing to measure' {
        Mock Get-PoolAgents { [pscustomobject]@{ agents = @(); warnings = @(); notes = @(); poolCount = 1; readablePools = 1 } }
        $none = $config.PSObject.Copy()
        $none.additionalServers = @()
        $result = Invoke-StorageMonitor -Config $none
        ($result.steps | Where-Object { $_.name -eq 'Find servers' }).ok | Should -BeFalse
    }

    It 'produces the shape agreed with the page' {
        $fixture = Get-Content "$PSScriptRoot/../../fixtures/monitor-data.v1.json" -Raw | ConvertFrom-Json
        $null = Invoke-StorageMonitor -Config $config
        $summary = $script:published.document | Where-Object { $_.id -eq '_summary' }
        $web = $script:published.document | Where-Object { $_.id -eq 'WEB' }
        Keys $summary | Should -Be (Keys ($fixture | Where-Object { $_.id -eq '_summary' }))
        Keys $web | Should -Be (Keys $fixture[0])
        Keys $web.disks[0] | Should -Be (Keys $fixture[0].disks[0])
        $json = $web | ConvertTo-Json -Depth 8 -Compress
        $json | Should -Match '"pools":\["Default"\]'
        $json | Should -Match '"disks":\[\{'
        $json | Should -Match '"history":\[\]'
    }
}
