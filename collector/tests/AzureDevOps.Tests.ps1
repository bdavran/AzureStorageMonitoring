BeforeAll {
    . "$PSScriptRoot/../lib/AzureDevOps.ps1"
    $config = [pscustomobject]@{ collectionUrl = 'https://ado.example/My Collection'; pools = @() }
}

Describe 'Get-PoolAgents' {
    BeforeEach {
        Mock Invoke-RestMethod {
            switch -Wildcard ($Uri) {
                '*/pools[?]*' {
                    [pscustomobject]@{ value = @(
                            [pscustomobject]@{ id = 1; name = 'Default'; isHosted = $false }
                            [pscustomobject]@{ id = 2; name = 'Azure Pipelines'; isHosted = $true }
                            [pscustomobject]@{ id = 3; name = 'Release'; isHosted = $false })
                    }
                }
                '*/pools/1/*' { [pscustomobject]@{ value = @([pscustomobject]@{ name = 'a' }, [pscustomobject]@{ name = 'b' }) } }
                '*/pools/3/*' { throw 'no access' }
            }
        }
    }

    It 'reads the agents of every own pool and goes on when one pool is closed' {
        $result = Get-PoolAgents -Config $config
        $result.agents.agent.name | Should -Be @('a', 'b')
        $result.agents.pool | Should -Be @('Default', 'Default')
        $result.warnings | Should -BeLike '*Release*no access*'
        Should -Invoke Invoke-RestMethod -Times 0 -ParameterFilter { $Uri -like '*/pools/2/*' }
        Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
            $Uri -eq 'https://ado.example/My Collection/_apis/distributedtask/pools/1/agents?includeCapabilities=true&api-version=6.0'
        }
    }

    It 'reads only the chosen pools and names one that does not exist' {
        $chosen = [pscustomobject]@{ collectionUrl = $config.collectionUrl; pools = @('default', 'Typo') }
        $result = Get-PoolAgents -Config $chosen
        $result.agents.Count | Should -Be 2
        $result.warnings | Should -BeLike '*Typo*'
    }
}

Describe 'Invoke-AdoRequest' {
    It 'only ever uses the Windows account' {
        Mock Invoke-RestMethod { [pscustomobject]@{} }
        $null = Invoke-AdoRequest -Uri 'https://ado.example/x'
        Should -Invoke Invoke-RestMethod -ParameterFilter { $UseDefaultCredentials -and -not $Headers.ContainsKey('Authorization') }
    }

    It 'refuses a sign-in page' {
        Mock Invoke-RestMethod { '<html>Sign in</html>' }
        { Invoke-AdoRequest -Uri 'https://ado.example/x' } | Should -Throw '*web page*'
    }
}

Describe 'Publish-Document' {
    It 'sends the document as UTF-8 to the data store of this extension' {
        $script:sent = $null
        Mock Invoke-RestMethod { $script:sent = @{ Uri = $Uri; Method = $Method; Body = $Body; Type = $ContentType }; [pscustomobject]@{} }
        $name = 'S' + [char]0x0130
        Publish-Document -CollectionUrl 'https://ado.example/Main' -Document ([pscustomobject]@{ id = $name; pools = @('Default') })

        $script:sent.Uri | Should -Be 'https://ado.example/Main/_apis/ExtensionManagement/InstalledExtensions/storagekeeper/storagekeeper-monitor/Data/Scopes/Default/Current/Collections/MonitorV1/Documents?api-version=6.0-preview.1'
        $script:sent.Method | Should -Be 'Put'
        $json = [Text.Encoding]::UTF8.GetString($script:sent.Body)
        $json | Should -Match '"pools":\["Default"\]'
        $body = $json | ConvertFrom-Json
        $body.id | Should -Be $name
        $body.__etag | Should -Be -1
    }
}
