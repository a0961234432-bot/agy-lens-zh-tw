@echo off
setlocal
cd /d "%~dp0.."
where python >nul 2>nul
if %errorlevel%==0 (
    python "%~dp0windowless.pyw" --stop %*
) else (
    node "%~dp0agy-ctl.mjs" stop %*
)
endlocal
