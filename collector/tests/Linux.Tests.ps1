BeforeAll {
    foreach ($file in 'Disks', 'Linux') { . "$PSScriptRoot/../lib/$file.ps1" }
    $config = [pscustomobject]@{ sshUser = 'monitor'; sshKeyFile = 'C:\a b\key'; sshKnownHostsFile = 'C:\a b\known_hosts' }
}

Describe 'reading a Linux server over SSH' -Skip:($env:OS -eq 'Windows_NT') {
    BeforeAll {
        # Stands in for ssh: records its arguments and answers by server name.
        $client = Join-Path $TestDrive 'ssh'
        [IO.File]::WriteAllText($client, @'
#!/bin/sh
for a in "$@"; do printf '%s\n' "$a"; done > "$0.$$.args"
head='Filesystem 1024-blocks Used Available Capacity Mounted on'
case "$*" in
  *GOOD*) echo "$head"; echo '/dev/sda1 1000 500 400 56% /'; echo '/dev/mapper/vg-data 1000 1000 0 100% /my data';;
  *PARTIAL*) echo "$head"; echo '/dev/sda1 1000 500 400 56% /'; echo 'df: /x: Permission denied' >&2; exit 1;;
  *NOISE*) echo "Welcome"; echo "$head"; echo '/dev/sda1 1000 500 400 56% /';;
  *ODD*) echo "$head"; echo 'what is this';;
  *OTHER*) echo 'This account is currently not available.';;
  *DENIED*) echo 'monitor@denied: Permission denied (publickey).' >&2; exit 255;;
  *BADKEY*) echo 'Load key "k": bad permissions' >&2; echo 'x: Permission denied (publickey).' >&2; exit 255;;
  *CHANGED*) echo 'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!' >&2; echo 'Host key verification failed.' >&2; exit 255;;
  *SLOW*) exec sleep 30;;
esac
'@.Replace("`r", ''))
        chmod +x $client
        $methods = @(Get-LinuxMethods -Config $config)
        $methods[0].options.client = $client
        $names = 'GOOD', 'PARTIAL', 'NOISE', 'ODD', 'OTHER', 'DENIED', 'BADKEY', 'CHANGED', 'SLOW', '-oProxyCommand=x', 'A;B'
        $started = Get-Date
        $result = Read-ServerDisks -Servers $names -TimeoutSeconds 2 -Methods $methods -Probe '$true' -Resolver '"10.0.0.7"'
        $elapsed = ((Get-Date) - $started).TotalSeconds
        $calls = @(Get-ChildItem "$client.*.args" | ForEach-Object { Get-Content $_ -Raw })
    }

    It 'reads the disks with the percentage that df shows' {
        $result['GOOD'].error | Should -Be $null
        $result['GOOD'].source | Should -Be 'SSH'
        $result['GOOD'].disks.DeviceID | Should -Be @('/', '/my data')
        $result['GOOD'].disks[0].FreeSpace | Should -Be (400 * 1024)
        # 500 of 900 usable blocks: the part reserved for root counts as neither used nor free.
        $result['GOOD'].disks[0].Size | Should -Be (900 * 1024)
        $result['GOOD'].disks[1].FreeSpace | Should -Be 0
    }

    It 'accepts a list when df could not look at one file system, and skips a greeting' {
        $result['PARTIAL'].disks.Count | Should -Be 1
        $result['NOISE'].disks.Count | Should -Be 1
    }

    It 'gives the reason for <Server>' -ForEach @(
        @{ Server = 'DENIED'; Reason = 'Access denied' }
        @{ Server = 'BADKEY'; Reason = 'SSH key cannot be used' }
        @{ Server = 'CHANGED'; Reason = 'Server identity has changed' }
        @{ Server = 'SLOW'; Reason = 'Timed out' }
        @{ Server = 'ODD'; Reason = 'Measurement failed' }
        @{ Server = 'OTHER'; Reason = 'Measurement failed' }
    ) {
        $result[$Server].error.reason | Should -Be $Reason
        $result[$Server].disks.Count | Should -Be 0
    }

    It 'never waits longer than the time limit' { $elapsed | Should -BeLessThan 15 }

    It 'never passes a name to ssh that could be an option or a command' {
        $result['-oProxyCommand=x'].error.detail | Should -BeLike '*not a valid server name*'
        $result['A;B'].error.detail | Should -BeLike '*not a valid server name*'
        $calls.Count | Should -Be 9
        $calls -join '' | Should -Not -BeLike '*ProxyCommand*'
    }

    It 'never asks for a password and only runs df' {
        $lines = ($calls | Where-Object { $_ -like '*GOOD*' }) -split "`n"
        $lines | Should -Contain 'BatchMode=yes'
        $lines | Should -Contain 'C:/a b/key'
        $lines | Should -Contain 'UserKnownHostsFile="C:/a b/known_hosts"'
        ($lines -join ' ') | Should -BeLike '* -- GOOD env LC_ALL=C df -kPl *'
    }

    It 'says so when ssh is not installed' {
        $missing = @(Get-LinuxMethods -Config $config)
        $missing[0].options.client = Join-Path $TestDrive 'absent'
        $answer = Read-ServerDisks -Servers 'GOOD' -TimeoutSeconds 2 -Methods $missing -Probe '$true' -Resolver '"10.0.0.7"'
        $answer['GOOD'].error.reason | Should -Be 'SSH client not found'
    }

    It 'names SSH when the port is closed' {
        $answer = Read-ServerDisks -Servers 'GOOD' -TimeoutSeconds 2 -Methods $methods -Probe '$false' -Resolver '"10.0.0.7"'
        $answer['GOOD'].error.reason | Should -Be 'SSH did not answer'
    }
}
