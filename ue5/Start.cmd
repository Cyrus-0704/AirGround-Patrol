@echo off
setlocal
cd /d "%~dp0"
if not defined UE_ROOT set "UE_ROOT=D:\workspace\ue5\UE_5.9"
set "EDITOR=%UE_ROOT%\Engine\Binaries\Win64\UnrealEditor.exe"
if not exist "%EDITOR%" (
  echo Set UE_ROOT to your Unreal Engine 5.9 folder.
  pause
  exit /b 1
)
set "MODE=-LinxunLive"
if /i "%~1"=="mirror" set "MODE=-LinxunMirror"
if /i "%~1"=="demo" set "MODE="
if /i "%~1"=="editor" (
  start "" "%EDITOR%" "%~dp0Linxun.uproject"
  exit /b
)
if "%MODE%"=="-LinxunLive" (
  where node.exe >nul 2>nul || (
    echo Node.js 22+ is required for live control. Starting the baked sequence.
    set "MODE="
  )
)
start "" "%EDITOR%" "%~dp0Linxun.uproject" /Game/Maps/LinxunValley -game -fullscreen -UseDesktopResolutionForFullscreen -ResX=2560 -ResY=1600 -NoSplash -NoP4 -ExecCmds="t.MaxFPS 60,r.ScreenPercentage 100" %MODE%
