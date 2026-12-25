BeforeAll {
    foreach ($file in 'Servers', 'AzureDevOps', 'Schedule') { . "$PSScriptRoot/../lib/$file.ps1" }
    $config = [pscustomobject]@{ intervalMinutes = 60; publishTo = @('https://ado.example/A', 'https://ado.example/B') }
}

Describe 'Test-RunDue' {
    BeforeEach {
        $state = Join-Path $TestDrive "$([Guid]::NewGuid()).txt"
        Mock Get-StoredDocument { $null }
    }

    It 'runs the first time, and when the file is damaged or from the future' {
        Test-RunDue -Config $config -StatePath $state | Should -BeTrue
        Set-Content $state 'broken'
        Test-RunDue -Config $config -StatePath $state | Should -BeTrue
        Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddHours(5))
        Test-RunDue -Config $config -StatePath $state | Should -BeTrue
    }

    It 'without a request it runs <Minutes> minutes later: <Due>' -ForEach @(@{ Minutes = 59; Due = $false }, @{ Minutes = 60; Due = $true }) {
        Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-$Minutes))
        Test-RunDue -Config $config -StatePath $state | Should -Be $Due
    }

    Context 'with a request in the second collection' {
        BeforeEach {
            Mock Get-StoredDocument { [pscustomobject]@{ requestId = 'new' } } -ParameterFilter { $CollectionUrl -like '*/B' -and $Id -eq '_request' }
            Mock Get-StoredDocument { [pscustomobject]@{ handledRequest = 'old' } } -ParameterFilter { $CollectionUrl -like '*/B' -and $Id -eq '_summary' }
        }

        It 'runs before the hour is over' {
            Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-6))
            Test-RunDue -Config $config -StatePath $state | Should -BeTrue
        }

        It 'waits five minutes after the last run and asks nobody until then' {
            Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-4))
            Test-RunDue -Config $config -StatePath $state | Should -BeFalse
            Should -Invoke Get-StoredDocument -Times 0
        }

        It 'does not run again for a request that was handled' {
            Mock Get-StoredDocument { [pscustomobject]@{ handledRequest = 'new' } } -ParameterFilter { $CollectionUrl -like '*/B' -and $Id -eq '_summary' }
            Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-6))
            Test-RunDue -Config $config -StatePath $state | Should -BeFalse
        }

        It 'still serves it when the first collection cannot be read' {
            Mock Get-StoredDocument { throw 'refused' } -ParameterFilter { $CollectionUrl -like '*/A' }
            Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-6))
            Test-RunDue -Config $config -StatePath $state | Should -BeTrue
        }
    }

    It 'reports a collection that cannot be read' {
        Mock Get-StoredDocument { throw 'refused' }
        Save-RunTime -StatePath $state -Time ([DateTime]::UtcNow.AddMinutes(-6))
        { Test-RunDue -Config $config -StatePath $state } | Should -Throw '*refused*'
    }
}

Describe 'Get-MeasureRequest' {
    It 'accepts <Value> as <Expected>' -ForEach @(
        @{ Value = 'abc-123'; Expected = 'abc-123' }, @{ Value = ''; Expected = $null }
        @{ Value = 'a b'; Expected = $null }, @{ Value = ('x' * 65); Expected = $null }
    ) {
        Mock Get-StoredDocument { [pscustomobject]@{ requestId = $Value } }
        Get-MeasureRequest -CollectionUrl 'https://ado.example/A' | Should -Be $Expected
    }
}

Describe 'Exit-Run' {
    It 'ends the process while a read is still stuck' {
        $file = Join-Path $TestDrive 'stuck.ps1'
        Set-Content $file @"
. '$PSScriptRoot/../lib/Disks.ps1'
. '$PSScriptRoot/../lib/Schedule.ps1'
`$stuck = [pscustomobject]@{ name = 'T'; port = 1; reader = '[Threading.Tasks.Task]::Delay(20000).Wait()' }
`$null = Read-ServerDisks -Servers 'x' -TimeoutSeconds 1 -GraceSeconds 0 -Methods `$stuck -Probe '`$true'
Write-Host 'output'
Exit-Run -Code 3
"@
        $started = Get-Date
        $output = & (Get-Process -Id $PID).Path -NoProfile -File $file
        $LASTEXITCODE | Should -Be 3
        $output | Should -Be 'output'
        ((Get-Date) - $started).TotalSeconds | Should -BeLessThan 12
    }
}

Describe 'Install-Task.ps1' {
    It 'registers one task that runs every minute and never twice at once' {
        function New-ScheduledTaskAction { param($Execute, $Argument) $script:action = "$Execute $Argument" }
        function New-ScheduledTaskTrigger { param([switch]$Once, $At, $RepetitionInterval, $RepetitionDuration) $script:every = $RepetitionInterval }
        function New-ScheduledTaskSettingsSet { param($MultipleInstances, $ExecutionTimeLimit) $script:instances = $MultipleInstances }
        function Register-ScheduledTask { param($TaskName, $Action, $Trigger, $Settings, $User, $Password, [switch]$Force) $script:registered = "$TaskName|$User|$Password" }
        Mock Get-Credential { New-Object pscredential 'CORP\monitor', (ConvertTo-SecureString 'pw' -AsPlainText -Force) }
        . "$PSScriptRoot/../Install-Task.ps1" 6>$null
        $script:registered | Should -Be 'Storage Monitor|CORP\monitor|pw'
        $script:every.TotalMinutes | Should -Be 1
        $script:instances | Should -Be 'IgnoreNew'
        $script:action | Should -BeLike 'powershell.exe *-File "*StorageMonitor.ps1" -Scheduled'
    }
}
