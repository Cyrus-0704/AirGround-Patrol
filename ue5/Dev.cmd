@echo off
setlocal
if /i "%~1"=="debug" goto launch
if /i "%~1"=="native" goto launch
if "%~1"=="" goto launch
node "%~dp0Dev\client.mjs" %*
exit /b
:launch
cd /d "%~dp0"
if not defined UE_ROOT set "UE_ROOT=D:\workspace\ue5\UE_5.9"
set "EDITOR=%UE_ROOT%\Engine\Binaries\Win64\UnrealEditor.exe"
if not exist "%EDITOR%" (echo Set UE_ROOT to UE 5.9 & pause & exit /b 1)
where node.exe >nul 2>nul || (echo Install Node.js 22+ first & exit /b 1)
if /i "%~1"=="debug" goto debug
if /i "%~1"=="native" goto native
powershell.exe -NoProfile -Command "$project=(Resolve-Path 'Linxun.uproject').Path; if(Get-CimInstance Win32_Process -Filter 'Name=''UnrealEditor.exe''' | Where-Object { $_.CommandLine.Contains($project) -and $_.CommandLine.Contains('-LinxunDev') }) {exit 1}"
if errorlevel 1 (echo Linxun editor already running or starting & exit /b 0)
start "" "%EDITOR%" "%~dp0Linxun.uproject" /Game/Maps/LinxunValley -LinxunDev -windowed -ResX=1920 -ResY=1080 -NoSplash -NoP4 -ModelContextProtocolPort=18779 -ExecCmds="t.MaxFPS 45,r.ScreenPercentage 100"
exit /b
:debug
set "DISPLAY=-windowed -ResX=1920 -ResY=1080 -ForceRes"
goto game
:native
set "DISPLAY=-fullscreen -UseDesktopResolutionForFullscreen -ResX=2560 -ResY=1600"
:game
set "LINXUN_DEV_HOT=1"
start "" "%EDITOR%" "%~dp0Linxun.uproject" /Game/Maps/LinxunValley -game -LinxunLive %DISPLAY% -NoSplash -NoP4 -ModelContextProtocolPort=18780 -ExecCmds="t.MaxFPS 60,r.ScreenPercentage 100"
