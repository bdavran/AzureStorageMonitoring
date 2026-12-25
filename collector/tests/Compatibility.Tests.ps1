# The tests run on a newer PowerShell than the Windows PowerShell 5.1 of the management server.
Describe 'Windows PowerShell 5.1' {
    It 'can parse <Name>' -ForEach @(
        Get-ChildItem "$PSScriptRoot/.." -Recurse -Include *.ps1 | Where-Object { $_.Name -notlike '*.Tests.ps1' } |
            ForEach-Object { @{ Name = $_.Name; Path = $_.FullName } }
    ) {
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$null, [ref]$null)
        $tables = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.HashtableAst] }, $true)
        # 5.1 stops with "The hash literal was incomplete" at an if without else inside @{ }.
        $broken = foreach ($pair in $tables.KeyValuePairs) {
            if ($pair.Item2 -is [System.Management.Automation.Language.IfStatementAst] -and -not $pair.Item2.ElseClause) {
                "line $($pair.Item1.Extent.StartLineNumber): $($pair.Item1.Extent.Text)"
            }
        }
        $broken | Should -BeNullOrEmpty
    }
}
