param(
    [ValidateSet('start', 'stop', 'status')]
    [string]$Command = 'status',

    [int]$Port = 9751,

    [switch]$NoBrowser,

    [string]$StateFile = ''
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CtlScript = Join-Path $ScriptDir 'agy-ctl.mjs'

if (-not (Test-Path -LiteralPath $CtlScript)) {
    [Console]::Error.WriteLine("[agy-lens-zh-tw] ERROR: Missing launcher script: $CtlScript")
    exit 1
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    [Console]::Error.WriteLine('[agy-lens-zh-tw] ERROR: node.exe not found on PATH.')
    exit 1
}

$NodeArgs = @($CtlScript, $Command, '--port', "$Port")
if ($NoBrowser) {
    $NodeArgs += '--no-browser'
}
if ($StateFile) {
    $NodeArgs += @('--state-file', $StateFile)
}

& $NodeCmd.Source @NodeArgs
exit $LASTEXITCODE
