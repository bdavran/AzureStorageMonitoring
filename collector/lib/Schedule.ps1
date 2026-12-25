# The scheduled task starts the script every minute. This file decides whether it has to measure.
$script:RequestPauseMinutes = 5

# The "Measure now" button of the page stores this id. It is only compared, never executed.
function Get-MeasureRequest {
    param([Parameter(Mandatory)][string]$CollectionUrl)
    $id = "$((Get-StoredDocument -CollectionUrl $CollectionUrl -Id '_request').requestId)"
    if ($id -match '^[\w-]{1,64}$') { $id }
}

# Compares ids and not times, because the clock of the browser may be wrong.
function Test-MeasureRequested {
    param([Parameter(Mandatory)]$Config)
    $firstError = $null
    foreach ($url in $Config.publishTo) {
        try {
            $request = Get-MeasureRequest -CollectionUrl $url
            if ($request -and $request -ne (Get-StoredDocument -CollectionUrl $url -Id '_summary').handledRequest) { return $true }
        }
        catch { if (-not $firstError) { $firstError = $_.Exception.Message } }
    }
    if ($firstError) { throw "The requests of the page could not be read: $firstError" }
    $false
}

function Save-RunTime {
    param([Parameter(Mandatory)][string]$StatePath, [DateTime]$Time = [DateTime]::UtcNow)
    [IO.File]::WriteAllText($StatePath, (ConvertTo-IsoTime -Time $Time))
}

function Get-MinutesSinceRun {
    param([Parameter(Mandatory)][string]$StatePath)
    try {
        $text = [IO.File]::ReadAllText($StatePath).Trim()
        $last = [DateTime]::ParseExact($text, 'yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AssumeUniversal, AdjustToUniversal')
        $minutes = ([DateTime]::UtcNow - $last).TotalMinutes
        if ($minutes -ge 0) { return $minutes }
    }
    catch { Write-Verbose 'There is no usable time of the last run.' }
    [double]::PositiveInfinity
}

# The pause also applies when publishing fails, so a request can never cause run after run.
function Test-RunDue {
    param([Parameter(Mandatory)]$Config, [Parameter(Mandatory)][string]$StatePath)
    $minutes = Get-MinutesSinceRun -StatePath $StatePath
    if ($minutes -ge $Config.intervalMinutes) { return $true }
    if ($minutes -lt $script:RequestPauseMinutes) { return $false }
    Test-MeasureRequested -Config $Config
}

# A read that cannot be stopped would keep the process open, and the scheduled task would skip its next starts.
# Only for a process that was started for this script: it must not close the window of a user.
function Exit-Run {
    param([int]$Code)
    if ([Environment]::GetCommandLineArgs() -contains '-File') { [Environment]::Exit($Code) }
    exit $Code
}
