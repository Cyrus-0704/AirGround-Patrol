@echo off
setlocal
chcp 65001 >nul
set "viewer=%~dp0desktop\PatrolWindowV2.exe"
if not exist "%viewer%" if exist "%~dp0desktop\PatrolWindow.exe" set "viewer=%~dp0desktop\PatrolWindow.exe"
echo.
echo    林巡    AirGround Patrol
echo.
echo    [1] 本机运行飞行、算力和指挥三个角色
echo    [2] 离线回放演示，无需启动显卡推理
echo    [3] 仅打开飞行驾驶窗口，需先启动 1 号机服务
echo    [4] 仅打开地面指挥窗口，需先启动 3 号机服务
echo.
choice /c 1234 /n /m "选择 1 至 4 > "
if errorlevel 4 goto ground
if errorlevel 3 goto flight
if errorlevel 2 goto playback
call "%~dp0ue5\Web.cmd"
if exist "%viewer%" (
    start "" "%viewer%" flight
    start "" "%viewer%" gateway
)
wsl.exe --cd "%~dp0." --exec bash scripts/run.sh local
goto end
:playback
if exist "%viewer%" start "" "%viewer%" gateway
wsl.exe --cd "%~dp0." --exec bash scripts/run.sh replay
goto end
:flight
call "%~dp0ue5\Web.cmd"
set "role=flight"
goto window
:ground
set "role=gateway"
:window
if not exist "%viewer%" (
    powershell.exe -NoProfile -File "%~dp0scripts\desktop\build.ps1"
    if errorlevel 1 goto end
)
start "" "%viewer%" %role%
:end
if errorlevel 1 pause
endlocal
