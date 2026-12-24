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
}
