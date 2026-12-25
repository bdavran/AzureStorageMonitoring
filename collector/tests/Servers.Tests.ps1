BeforeAll {
    . "$PSScriptRoot/../lib/Servers.ps1"
    function Agent([string]$Pool, [string]$Computer, [string]$Os = 'Windows_NT') {
        [pscustomobject]@{
            pool  = $Pool
            agent = [pscustomobject]@{
                name               = "$Computer-agent"
                systemCapabilities = [pscustomobject]@{ 'Agent.ComputerName' = $Computer; 'Agent.OS' = $Os }
            }
        }
    }
    function Config([hashtable]$Values = @{}) {
        $config = @{ additionalServers = @(); excludeServers = @() }
        foreach ($key in $Values.Keys) { $config[$key] = $Values[$key] }
        [pscustomobject]$config
    }
}

Describe 'Merge-Servers' {
    It 'counts a machine with several agents once and keeps all its pools' {
        $result = Merge-Servers -Agents @((Agent 'Default' 'web-01'), (Agent 'Release' 'WEB-01'), (Agent 'Default' 'WEB-01')) -Config (Config)
        $result.servers.Count | Should -Be 1
        $result.servers[0].name | Should -BeExactly 'WEB-01'
        $result.servers[0].pools | Should -Be @('Default', 'Release')
        $result.servers[0].supported | Should -BeTrue
    }

    It 'lists other operating systems as not supported' {
        $server = (Merge-Servers -Agents @(Agent 'Default' 'LNX' 'Linux') -Config (Config)).servers[0]
        $server.supported | Should -BeFalse
        $server.os | Should -Be 'Linux'
    }

    It 'adds and excludes servers without looking at case' {
        $config = Config @{ additionalServers = @('sql-01.corp.example', 'Web-01', ' '); excludeServers = @('old-01') }
        $result = Merge-Servers -Agents @((Agent 'Default' 'WEB-01'), (Agent 'Default' 'OLD-01')) -Config $config
        $result.servers.name | Should -Be @('SQL-01.CORP.EXAMPLE', 'WEB-01')
        $result.servers[0].supported | Should -BeTrue
        $result.servers[0].pools.Count | Should -Be 0
    }

    It 'warns about an agent that never reported its computer name' {
        $agent = [pscustomobject]@{ pool = 'Default'; agent = [pscustomobject]@{ name = 'fresh' } }
        $result = Merge-Servers -Agents @($agent) -Config (Config)
        $result.servers.Count | Should -Be 0
        $result.warnings | Should -BeLike '*fresh*'
    }

    It 'accepts an empty agent list' {
        (Merge-Servers -Agents @() -Config (Config)).servers.Count | Should -Be 0
    }

    Context 'results of the disk pipeline' {
        BeforeAll {
            function Measured([string]$Pool, $MeasuredAt, [string]$Details) {
                $entry = Agent $Pool 'WEB-01'
                $entry.agent | Add-Member -NotePropertyName userCapabilities -NotePropertyValue ([pscustomobject]@{
                        DiskDetails = $Details; DiskMeasuredAt = $MeasuredAt; Other = 'x' })
                $entry
            }
            $old = Measured 'A' '2026-12-20T08:00:00.123Z' '[{"name":"C:","usedPercent":10}]'
            $new = Measured 'B' '2026-12-24T08:00:00.123Z' '[{"name":"D:","usedPercent":94},{"name":"C:","usedPercent":52}]'
        }

        It 'takes the newest result of all agents on the machine' {
            foreach ($order in @($old, $new), @($new, $old)) {
                $server = (Merge-Servers -Agents $order -Config (Config)).servers[0]
                $server.pipeline.measuredAt | Should -Be '2026-12-24T08:00:00Z'
                $server.pipeline.disks.name | Should -Be @('D:', 'C:')
                $server.pipeline.disks.usedPercent | Should -Be @(94, 52)
            }
        }

        It 'reads the time whether it arrives as text or as a date' {
            $date = [DateTime]::SpecifyKind([DateTime]'2026-12-24 08:00:00', 'Utc')
            $server = (Merge-Servers -Agents @(Measured 'A' $date '[{"name":"C:","usedPercent":10}]') -Config (Config)).servers[0]
            $server.pipeline.measuredAt | Should -Be '2026-12-24T08:00:00Z'
        }

        It 'ignores <Name>' -ForEach @(
            @{ Name = 'broken details'; At = '2026-12-24T08:00:00Z'; Details = '[{"name":' }
            @{ Name = 'an empty list'; At = '2026-12-24T08:00:00Z'; Details = '[]' }
            @{ Name = 'an impossible percentage'; At = '2026-12-24T08:00:00Z'; Details = '[{"name":"C:","usedPercent":140}]' }
            @{ Name = 'a percentage that is missing'; At = '2026-12-24T08:00:00Z'; Details = '[{"name":"C:"}]' }
            @{ Name = 'a missing time'; At = $null; Details = '[{"name":"C:","usedPercent":10}]' }
            @{ Name = 'an unreadable time'; At = 'yesterday'; Details = '[{"name":"C:","usedPercent":10}]' }
        ) {
            (Merge-Servers -Agents @(Measured 'A' $At $Details) -Config (Config)).servers[0].pipeline | Should -Be $null
        }

        It 'has none for an agent that the pipeline never measured' {
            (Merge-Servers -Agents @(Agent 'A' 'WEB-01') -Config (Config)).servers[0].pipeline | Should -Be $null
        }
    }
}
