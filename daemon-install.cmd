@echo off
setlocal
set "NODEEXE=C:\Users\pc\.workbuddy\binaries\node\versions\22.23.4-6\node.exe"
if not exist "%NODEEXE%" (
  for /f "delims=" %%i in ('where node 2^>nul') do (
    set "NODEEXE=%%i"
    goto :found
  )
)
:found
if not exist "%NODEEXE%" (
  echo Node.js not found. Install Node.js or fix the NODEEXE path.
  pause
  exit /b 1
)
echo Using: %NODEEXE%
"%NODEEXE%" --max-old-space-size=128 "%~dp0scripts\daemon-ctl.mjs" install
pause
