BeforeAll {
    foreach ($file in 'Servers', 'Disks', 'Linux', 'AzureDevOps', 'Schedule', 'Run') { . "$PSScriptRoot/../lib/$file.ps1" }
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
                WEB   = [pscustomobject]@{ ip = '10.0.0.5'; source = 'WMI'; error = $null; disks = @(
                        [pscustomobject]@{ DeviceID = 'A:'; Size = $null; FreeSpace = $null }
                        [pscustomobject]@{ DeviceID = 'C:'; Size = 100; FreeSpace = 50 }
                        [pscustomobject]@{ DeviceID = 'D:'; Size = 100; FreeSpace = 5 }
                        [pscustomobject]@{ DeviceID = 'E:'; Size = 100; FreeSpace = 1 }
                        [pscustomobject]@{ DeviceID = 'B:'; Size = 100; FreeSpace = 50 }) }
                EXTRA = [pscustomobject]@{ ip = $null; source = $null; error = [pscustomobject]@{ reason = 'Access denied'; detail = 'no' }; disks = @() }
            }
        }
        Mock Get-MeasureRequest { 'request-7' }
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
        $web.source | Should -Be 'WMI'
    }

    It 'never gives an unreachable server a measurement time' {
        $servers = (Invoke-StorageMonitor -Config $config).servers
        ($servers | Where-Object { $_.id -eq 'EXTRA' }).measuredAt | Should -Be $null
        ($servers | Where-Object { $_.id -eq 'EXTRA' }).lastAttemptAt | Should -Match '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$'
        ($servers | Where-Object { $_.id -eq 'LNX' }).lastAttemptAt | Should -Be $null
    }

    It 'marks the request that was there before the run as handled' {
        $null = Invoke-StorageMonitor -Config $config
        ($script:published.document | Where-Object { $_.id -eq '_summary' }).handledRequest | Should -Be 'request-7'
    }

    It 'measures and warns when the request cannot be read' {
        Mock Get-MeasureRequest { throw 'refused' }
        $result = Invoke-StorageMonitor -Config $config
        $result.servers.Count | Should -Be 3
        ($result.summary.warnings -join ' ') | Should -BeLike '*refused*'
        ($script:published.document | Where-Object { $_.id -eq '_summary' }).handledRequest | Should -Be $null
    }

    It 'reads Linux servers over SSH once a user is set' {
        $withSsh = $config.PSObject.Copy()
        foreach ($name in 'sshUser', 'sshKeyFile', 'sshKnownHostsFile') { $withSsh | Add-Member -NotePropertyName $name -NotePropertyValue 'x' }
        Mock Read-ServerDisks { @{ LNX = [pscustomobject]@{ ip = '10.0.0.7'; source = 'SSH'; error = $null; disks = @([pscustomobject]@{ DeviceID = '/'; Size = 100; FreeSpace = 5 }) } } } -ParameterFilter { $Methods.name -eq 'SSH' }
        $result = Invoke-StorageMonitor -Config $withSsh
        $server = $result.servers | Where-Object { $_.id -eq 'LNX' }
        $server.supported | Should -BeTrue
        $server.source | Should -Be 'SSH'
        $server.disks[0].status | Should -Be 'critical'
        ($result.servers | Where-Object { $_.id -eq 'WEB' }).source | Should -Be 'WMI'
        Should -Invoke Read-ServerDisks -Times 1 -Exactly -ParameterFilter { ($Servers -join ',') -eq 'LNX' -and $Methods.name -eq 'SSH' }
        Should -Invoke Read-ServerDisks -Times 1 -Exactly -ParameterFilter { ($Servers -join ',') -eq 'EXTRA,WEB' -and -not $Methods }
    }

    Context 'with a Linux server' {
        BeforeEach {
            $linux = Agent 'LNX' 'Linux'
            Mock Get-PoolAgents { [pscustomobject]@{ agents = @($linux); warnings = @(); notes = @(); poolCount = 1; readablePools = 1 } }
        }

        It 'shows the pipeline result without connecting to the server or reporting a failure' {
            $linux.agent | Add-Member -NotePropertyName userCapabilities -NotePropertyValue ([pscustomobject]@{
                    DiskMeasuredAt = '2026-12-20T08:00:00Z'; ServerIP = '10.0.0.9'
                    DiskDetails    = '[{"name":"/","usedPercent":52},{"name":"/data","usedPercent":94},{"name":"/skip","usedPercent":99}]' })
            $withRule = $config.PSObject.Copy()
            $withRule.excludeDisks = @('LNX//skip')
            $result = Invoke-StorageMonitor -Config $withRule
            $server = $result.servers | Where-Object { $_.id -eq 'LNX' }
            $server.source | Should -Be 'Pipeline'
            $server.measuredAt | Should -Be '2026-12-20T08:00:00Z'
            $server.ip | Should -Be '10.0.0.9'
            $server.error | Should -Be $null
            $server.disks.path | Should -Be @('/data', '/')
            $result.steps.name | Should -Not -Contain 'Read LNX'
            ($result.notes -join ' ') | Should -BeLike '*LNX*Linux*2026-12-20T08:00:00Z*'
            Should -Invoke Read-ServerDisks -Times 0 -ParameterFilter { $Servers -contains 'LNX' }
        }

        It 'says so when the pipeline has no result' {
            $result = Invoke-StorageMonitor -Config $config
            ($result.servers | Where-Object { $_.id -eq 'LNX' }).measuredAt | Should -Be $null
            ($result.notes -join ' ') | Should -BeLike '*LNX*Linux*no result*'
        }
    }

    Context 'when a server cannot be read directly' {
        BeforeEach {
            $agent = Agent 'WEB' 'Windows_NT'
            $agent.agent | Add-Member -NotePropertyName userCapabilities -NotePropertyValue ([pscustomobject]@{
                    DiskMeasuredAt = '2026-12-20T08:00:00Z'
                    DiskDetails    = '[{"name":"C:","usedPercent":52},{"name":"D:","usedPercent":94},{"name":"E:","usedPercent":99}]' })
            Mock Get-PoolAgents { [pscustomobject]@{ agents = @($agent); warnings = @(); notes = @(); poolCount = 1; readablePools = 1 } }
        }

        It 'shows the last pipeline result with its own time and still says what failed' {
            Mock Read-ServerDisks {
                $failure = [pscustomobject]@{ reason = 'WinRM and WMI did not answer'; detail = 'closed' }
                @{ WEB = [pscustomobject]@{ ip = '10.0.0.5'; source = $null; disks = @(); error = $failure }
                    EXTRA = [pscustomobject]@{ ip = $null; source = $null; disks = @(); error = $failure } }
            }
            $result = Invoke-StorageMonitor -Config $config
            $web = $result.servers | Where-Object { $_.id -eq 'WEB' }
            $web.source | Should -Be 'Pipeline'
            $web.measuredAt | Should -Be '2026-12-20T08:00:00Z'
            $web.error.reason | Should -Be 'WinRM and WMI did not answer'
            $web.disks.path | Should -Be @('D:', 'C:')
            $web.disks.freePercent | Should -Be @(6, 48)
            $step = $result.steps | Where-Object { $_.name -eq 'Read WEB' }
            $step.ok | Should -BeFalse
            $step.message | Should -BeLike '*pipeline*2026-12-20T08:00:00Z*'
            $extra = $result.servers | Where-Object { $_.id -eq 'EXTRA' }
            $extra.source | Should -Be $null
            $extra.measuredAt | Should -Be $null
        }

        It 'prefers its own reading over the pipeline' {
            $web = (Invoke-StorageMonitor -Config $config).servers | Where-Object { $_.id -eq 'WEB' }
            $web.source | Should -Be 'WMI'
            $web.measuredAt | Should -Not -Be '2026-12-20T08:00:00Z'
        }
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
