@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="stop" goto stop
if not defined UE_ROOT set "UE_ROOT=D:\workspace\ue5\UE_5.9"
set "EDITOR=%UE_ROOT%\Engine\Binaries\Win64\UnrealEditor.exe"
if not exist "%EDITOR%" (echo Set UE_ROOT to UE 5.9 & exit /b 1)
curl.exe --noproxy "*" --max-time 2 -fs -H "Origin: http://127.0.0.1:8081" http://127.0.0.1:18763/health >nul 2>nul && exit /b 0
powershell.exe -NoProfile -Command "if(Get-CimInstance Win32_Process -Filter 'Name=''UnrealEditor.exe''' | Where-Object { $_.CommandLine.Contains('-LinxunWeb') }) {exit 1}"
if errorlevel 1 exit /b 0
start "" "%EDITOR%" "%~dp0Linxun.uproject" /Game/Maps/LinxunValley -game -LinxunMirror -LinxunWeb -RenderOffscreen -windowed -ResX=320 -ResY=180 -NoSplash -NoP4 -NoSound -ModelContextProtocolPort=18781 -ExecCmds="t.MaxFPS 60,t.IdleWhenNotForeground 0,r.ScreenPercentage 100" -log=LinxunWeb.log
exit /b
:stop
powershell.exe -NoProfile -Command "$project=(Resolve-Path 'Linxun.uproject').Path; Get-CimInstance Win32_Process -Filter 'Name=''UnrealEditor.exe''' | Where-Object { $_.CommandLine.Contains($project) -and $_.CommandLine.Contains('-LinxunWeb') } | ForEach-Object { New-Item -ItemType File -Force -Path ('Saved/stop-web-'+$_.ProcessId) | Out-Null }"
