BeforeAll {
    . "$PSScriptRoot/../lib/Config.ps1"
    function Read-Text([string]$Text) {
        $path = Join-Path $TestDrive 'config.json'
        [IO.File]::WriteAllText($path, $Text)
        Read-MonitorConfig -Path $path
    }
    $url = '"collectionUrl": "https://ado.example/Main"'
}

Describe 'Read-MonitorConfig' {
    It 'fills in every default' {
        $config = Read-Text "{ $url }"
        $config.warningFreePercent | Should -Be 15
        $config.criticalFreePercent | Should -Be 10
        $config.timeoutSeconds | Should -Be 15
        $config.staleAfterHours | Should -Be 3
        $config.pools.Count | Should -Be 0
        $config.publishTo | Should -Be @('https://ado.example/Main')
    }

    It 'keeps given values and removes trailing slashes' {
        $config = Read-Text '{ "collectionUrl": "https://ado.example/Main/", "publishTo": ["https://ado.example/Other/"], "pools": "Default" }'
        $config.collectionUrl | Should -Be 'https://ado.example/Main'
        $config.publishTo | Should -Be @('https://ado.example/Other')
        , $config.pools | Should -BeOfType [array]
    }

    It 'refuses <Name>' -ForEach @(
        @{ Name = 'a missing address'; Text = '{}'; Message = '*collectionUrl*' }
        @{ Name = 'an address without protocol'; Text = '{ "collectionUrl": "ado.example/Main" }'; Message = '*collectionUrl*' }
        @{ Name = 'an unencrypted address'; Text = '{ "collectionUrl": "http://ado.example/Main" }'; Message = '*https*' }
        @{ Name = 'an address with a password'; Text = '{ "collectionUrl": "https://me:secret@ado.example/Main" }'; Message = '*collectionUrl*' }
        @{ Name = 'an address with a query'; Text = '{ "collectionUrl": "https://ado.example/Main?a=b" }'; Message = '*collectionUrl*' }
        @{ Name = 'a pool listed twice'; Text = '{ "collectionUrl": "https://a/b", "pools": ["Default", "default"] }'; Message = '*more than once*default*' }
        @{ Name = 'broken JSON'; Text = '{ "collectionUrl": '; Message = '*not valid JSON*' }
        @{ Name = 'an unknown setting'; Text = '{ "collectionUrl": "https://a/b", "warningPercent": 5 }'; Message = '*Unknown setting*warningPercent*' }
        @{ Name = 'critical above warning'; Text = '{ "collectionUrl": "https://a/b", "criticalFreePercent": 20 }'; Message = '*criticalFreePercent*' }
        @{ Name = 'a threshold above 100'; Text = '{ "collectionUrl": "https://a/b", "warningFreePercent": 101 }'; Message = '*warningFreePercent*' }
        @{ Name = 'a threshold that is text'; Text = '{ "collectionUrl": "https://a/b", "warningFreePercent": "many" }'; Message = '*warningFreePercent*' }
        @{ Name = 'a timeout of zero'; Text = '{ "collectionUrl": "https://a/b", "timeoutSeconds": 0 }'; Message = '*timeoutSeconds*' }
    ) {
        { Read-Text $Text } | Should -Throw $Message
    }

    It 'names the file that does not exist' {
        { Read-MonitorConfig -Path (Join-Path $TestDrive 'absent.json') } | Should -Throw '*absent.json*'
    }
}

Describe 'config.sample.json' {
    It 'is a valid configuration' {
        { Read-MonitorConfig -Path "$PSScriptRoot/../config.sample.json" } | Should -Not -Throw
    }
}
