BeforeAll {
    . "$PSScriptRoot/../lib/AzureDevOps.ps1"
    $config = [pscustomobject]@{ collectionUrl = 'https://ado.example/My Collection'; pools = @() }
}

Describe 'Get-AgentPools' {
    It 'asks for automation pools and leaves out hosted and deployment pools' {
        Mock Invoke-RestMethod {
            [pscustomobject]@{ value = @(
                    [pscustomobject]@{ id = 1; name = 'Default'; isHosted = $false; poolType = 'automation' }
                    [pscustomobject]@{ id = 2; name = 'Azure Pipelines'; isHosted = $true; poolType = 'automation' }
                    [pscustomobject]@{ id = 3; name = 'Targets'; isHosted = $false; poolType = 'deployment' })
            }
        }
        @(Get-AgentPools -Config $config).name | Should -Be @('Default')
        Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
            $Uri -eq 'https://ado.example/My Collection/_apis/distributedtask/pools?poolType=automation&api-version=6.0'
        }
    }

    It 'refuses an answer that is not a list' {
        Mock Invoke-RestMethod { [pscustomobject]@{ message = 'odd' } }
        { Get-AgentPools -Config $config } | Should -Throw '*list of agent pools*'
    }
}

Describe 'Get-PoolAgents' {
    BeforeEach {
        Mock Invoke-RestMethod {
            switch -Wildcard ($Uri) {
                '*/pools[?]*' {
                    [pscustomobject]@{ value = @(
                            [pscustomobject]@{ id = 1; name = 'Default'; isHosted = $false }
                            [pscustomobject]@{ id = 3; name = 'Release'; isHosted = $false })
                    }
                }
                '*/pools/1/*' {
                    [pscustomobject]@{ value = @(
                            [pscustomobject]@{ name = 'a'; enabled = $true; status = 'online' }
                            [pscustomobject]@{ name = 'b'; enabled = $true; status = 'offline' }
                            [pscustomobject]@{ name = 'c'; enabled = $false; status = 'online' })
                    }
                }
                '*/pools/3/*' { throw 'no access' }
            }
        }
    }

    It 'keeps offline agents, leaves disabled ones out and goes on when one pool is closed' {
        $result = Get-PoolAgents -Config $config
        $result.agents.agent.name | Should -Be @('a', 'b')
        $result.agents.pool | Should -Be @('Default', 'Default')
        $result.poolCount | Should -Be 2
        $result.readablePools | Should -Be 1
        $result.warnings | Should -BeLike '*Release*no access*'
        $result.notes | Should -BeLike '*Default / c*disabled*'
        Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
            $Uri -eq 'https://ado.example/My Collection/_apis/distributedtask/pools/1/agents?includeCapabilities=true&api-version=6.0'
        }
    }

    It 'reads only the chosen pools, warns about a missing one and names the others' {
        $chosen = [pscustomobject]@{ collectionUrl = $config.collectionUrl; pools = @('default', 'Typo') }
        $result = Get-PoolAgents -Config $chosen
        $result.agents.Count | Should -Be 2
        $result.poolCount | Should -Be 2
        $result.warnings | Should -BeLike '*Typo*'
        ($result.notes -join ' ') | Should -BeLike '*not in the settings*Release*'
    }

    It 'fails when not a single pool can be read' {
        { Get-PoolAgents -Config ([pscustomobject]@{ collectionUrl = $config.collectionUrl; pools = @('Release') }) } |
            Should -Throw '*no access*'
        { Get-PoolAgents -Config ([pscustomobject]@{ collectionUrl = $config.collectionUrl; pools = @('Typo') }) } |
            Should -Throw '*None of the pools*'
    }
}

Describe 'Invoke-AdoRequest' {
    It 'only ever uses the Windows account' {
        Mock Invoke-RestMethod { [pscustomobject]@{} }
        $null = Invoke-AdoRequest -Uri 'https://ado.example/x'
        Should -Invoke Invoke-RestMethod -ParameterFilter { $UseDefaultCredentials -and -not $Headers.ContainsKey('Authorization') }
    }

    It 'names the Windows account when access is refused' {
        Mock Invoke-RestMethod {
            if ($Uri -like '*/_apis/connectionData') {
                return [pscustomobject]@{ authenticatedUser = [pscustomobject]@{ providerDisplayName = 'CORP\monitor' } }
            }
            $failure = New-Object System.Exception 'Refused'
            $failure | Add-Member -NotePropertyName Response -NotePropertyValue ([pscustomobject]@{ StatusCode = 403 })
            throw $failure
        }
        { Invoke-AdoRequest -Uri 'https://ado.example/Main/_apis/x' } | Should -Throw '*Refused*CORP\monitor*'
        Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter { $Uri -eq 'https://ado.example/Main/_apis/connectionData' }
    }

    Context 'when Azure DevOps answers slowly at first' {
        BeforeEach { $script:calls = 0; $script:slow = 2; $script:status = 'Timeout' }
        BeforeAll {
            Mock Write-Host {}
            Mock Invoke-RestMethod {
                $script:calls++
                if ($script:calls -le $script:slow) { throw (New-Object System.Net.WebException 'too late', ([System.Net.WebExceptionStatus]$script:status)) }
                [pscustomobject]@{ value = 1 }
            }
        }

        It 'tries again and says so' {
            (Invoke-AdoRequest -Uri 'https://ado.example/Main/_apis/x').value | Should -Be 1
            $script:calls | Should -Be 3
            Should -Invoke Write-Host -Times 2 -Exactly
        }

        It 'gives up after three attempts' {
            $script:slow = 9
            { Invoke-AdoRequest -Uri 'https://ado.example/Main/_apis/x' } | Should -Throw '*too late*3 attempts*'
            $script:calls | Should -Be 3
        }

        It 'does not repeat other failures' {
            $script:status = 'ConnectFailure'
            { Invoke-AdoRequest -Uri 'https://ado.example/Main/_apis/x' } | Should -Throw '*too late*'
            $script:calls | Should -Be 1
        }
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

Describe 'Get-StoredDocument' {
    It 'reads one document of this extension' {
        Mock Invoke-RestMethod { [pscustomobject]@{ requestId = 'a' } }
        (Get-StoredDocument -CollectionUrl 'https://ado.example/Main' -Id '_request').requestId | Should -Be 'a'
        Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
            $Method -eq 'Get' -and $Uri -like 'https://ado.example/Main/*/Collections/MonitorV1/Documents/_request[?]api-version=*'
        }
    }

    It 'returns nothing for a missing document but passes on other errors' {
        $script:status = 404
        Mock Invoke-RestMethod {
            $failure = New-Object System.Exception 'Refused'
            $failure | Add-Member -NotePropertyName Response -NotePropertyValue ([pscustomobject]@{ StatusCode = $script:status })
            throw $failure
        }
        Get-StoredDocument -CollectionUrl 'https://ado.example/Main' -Id '_request' | Should -Be $null
        $script:status = 403
        { Get-StoredDocument -CollectionUrl 'https://ado.example/Main' -Id '_request' } | Should -Throw '*Refused*'
    }
}
