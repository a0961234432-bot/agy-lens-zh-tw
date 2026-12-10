@echo off
setlocal
cd /d "%~dp0.."
set "PYW_EXE="
for /f "usebackq delims=" %%I in (`python -c "import sys, pathlib; p = pathlib.Path(sys.executable).resolve(); pw = p.parent / 'pythonw.exe'; print(pw if pw.exists() else '')" 2^>nul`) do set "PYW_EXE=%%I"
if defined PYW_EXE (
    start "" "%PYW_EXE%" "%~dp0windowless.pyw" --start %*
) else (
    where pythonw >nul 2>nul
    if %errorlevel%==0 (
        start "" pythonw "%~dp0windowless.pyw" --start %*
    ) else (
        where python >nul 2>nul
        if %errorlevel%==0 (
            start "" /B python "%~dp0windowless.pyw" --start %*
        ) else (
            node "%~dp0agy-ctl.mjs" start %*
        )
    )
)
echo [agy-lens-zh-tw] Starting AGY Monitor (AGY監測) at http://127.0.0.1:9751 ...
endlocal
