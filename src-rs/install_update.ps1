$ErrorActionPreference = 'Stop'
$exe = $env:MANGAREADER_UPDATE_EXE
$stage = $env:MANGAREADER_UPDATE_STAGED
$backup = $stage + '.previous'
$replaced = $false
try {
    $parent = Get-Process -Id ([int]$env:MANGAREADER_UPDATE_PID) -ErrorAction SilentlyContinue
    if ($parent -and -not $parent.WaitForExit(30000)) {
        throw 'Close MangaReader before trying the update again.'
    }
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            [IO.File]::Replace($stage, $exe, $backup)
            $replaced = $true
            break
        } catch [IO.IOException] {
            if ($attempt -eq 19) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
    Start-Process -FilePath $exe -WorkingDirectory ([IO.Path]::GetDirectoryName($exe)) -WindowStyle Normal
    Remove-Item -LiteralPath $backup -ErrorAction SilentlyContinue
} catch {
    $reason = $_.Exception.Message
    if ($replaced -and [IO.File]::Exists($backup)) {
        try { [IO.File]::Replace($backup, $exe, $null) }
        catch { $reason += " Previous EXE: $backup" }
    }
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show($reason, 'MangaReader update')
} finally {
    Remove-Item -LiteralPath $stage -ErrorAction SilentlyContinue
}
