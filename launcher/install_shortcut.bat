@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."

set "PROJ_DIR=%CD%"
set "LAUNCHER_DIR=%~dp0"
if "%LAUNCHER_DIR:~-1%"=="\" set "LAUNCHER_DIR=%LAUNCHER_DIR:~0,-1%"

set "PYW_EXE="
for /f "usebackq delims=" %%I in (`python -c "import sys, pathlib; p = pathlib.Path(sys.executable).resolve(); pw = p.parent / 'pythonw.exe'; print(pw if pw.exists() else p)" 2^>nul`) do set "PYW_EXE=%%I"
if not defined PYW_EXE (
    echo [agy-lens-zh-tw] ERROR: Python executable not found.
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$proj = $env:PROJ_DIR;" ^
  "$launcherDir = $env:LAUNCHER_DIR;" ^
  "$pyw = $env:PYW_EXE;" ^
  "$launcher = Join-Path $launcherDir 'windowless.pyw';" ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "$appTitle = 'AGY' + [char]0x76E3 + [char]0x6E2C;" ^
  "$startMenuDir = Join-Path ([Environment]::GetFolderPath('Programs')) $appTitle;" ^
  "New-Item -ItemType Directory -Force -Path $startMenuDir | Out-Null;" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$nameStart = $appTitle + '.lnk';" ^
  "$nameStop = ([char]0x95DC) + ([char]0x9589) + ' ' + $appTitle + '.lnk';" ^
  "$descStart = ([char]0x555F) + ([char]0x52D5) + ' ' + $appTitle + ' (http://127.0.0.1:9751)';" ^
  "$descStop = ([char]0x95DC) + ([char]0x9589) + ' ' + $appTitle;" ^
  "function New-Shortcut($lnkPath, $argsStr, $iconLoc, $desc) {" ^
  "  $sc = $ws.CreateShortcut($lnkPath);" ^
  "  $sc.TargetPath = $pyw;" ^
  "  $sc.Arguments = $argsStr;" ^
  "  $sc.WorkingDirectory = $proj;" ^
  "  $sc.IconLocation = $iconLoc;" ^
  "  if ($desc) { $sc.Description = $desc };" ^
  "  $sc.Save();" ^
  "  Write-Output ('Created: ' + $lnkPath);" ^
  "}" ^
  "$iconStart = Join-Path $launcherDir 'agy-monitor.ico';" ^
  "if (-not (Test-Path $iconStart)) { $iconStart = '%SystemRoot%\System32\shell32.dll,13' }" ^
  "$iconStop = Join-Path $launcherDir 'agy-monitor-stop.ico';" ^
  "if (-not (Test-Path $iconStop)) { $iconStop = '%SystemRoot%\System32\shell32.dll,27' }" ^
  "New-Shortcut (Join-Path $desktop $nameStart) ('\"' + $launcher + '\" --start') $iconStart $descStart;" ^
  "New-Shortcut (Join-Path $startMenuDir $nameStart) ('\"' + $launcher + '\" --start') $iconStart $descStart;" ^
  "New-Shortcut (Join-Path $startMenuDir $nameStop) ('\"' + $launcher + '\" --stop') $iconStop $descStop;"

endlocal
