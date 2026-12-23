param([ValidateSet('start','stop','legacy','status')][string]$Mode='start')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$project=Join-Path $root 'Linxun.uproject'
$saved=Join-Path $root 'Saved'
$signal=Join-Path $PSScriptRoot 'server.mjs'
$state=Join-Path $saved 'Streaming'
New-Item -ItemType Directory -Force -Path $state | Out-Null
$web=@(Get-CimInstance Win32_Process -Filter "Name='UnrealEditor.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Contains($project) -and $_.CommandLine.Contains('-LinxunWeb')
})
$signaller=$null
if(Test-Path "$state\pid"){
    $num=Get-Content "$state\pid" -Raw
    if($num -match '^\d+$'){
        $candidate=Get-CimInstance Win32_Process -Filter "Name='node.exe' AND ProcessId=$num"
        if($candidate -and $candidate.CommandLine.Contains($signal)){$signaller=$candidate}
    }
}
if($Mode -eq 'stop'){
    foreach($game in $web){
        New-Item -ItemType File -Force -Path "$saved\stop-web-$($game.ProcessId)" | Out-Null
        Wait-Process -Id $game.ProcessId -Timeout 20 -ErrorAction SilentlyContinue
        if(Get-Process -Id $game.ProcessId -ErrorAction SilentlyContinue){throw 'Renderer did not shut down. Check Saved/Logs/LinxunWeb.log.'}
    }
    if($signaller){
        New-Item -ItemType File -Force -Path "$state\stop-$($signaller.ProcessId)" | Out-Null
        Wait-Process -Id $signaller.ProcessId -Timeout 5 -ErrorAction SilentlyContinue
    }
    exit 0
}
if($Mode -eq 'status'){
    Write-Output "Renderer PID $($web.ProcessId) / signalling PID $($signaller.ProcessId)"
    curl.exe --noproxy '*' -fsS --max-time 2 -H 'Origin: http://127.0.0.1:8081' http://127.0.0.1:18763/health
    exit $LASTEXITCODE
}
if(!$env:UE_ROOT){$env:UE_ROOT='D:\workspace\ue5\UE_5.9'}
$editor=Join-Path $env:UE_ROOT 'Engine\Binaries\Win64\UnrealEditor.exe'
if(!(Test-Path $editor)){throw 'Set UE_ROOT to the UE 5.9 installation directory.'}
if($web.Count -and ($web[0].CommandLine.Contains('-LinxunPixel') -ne ($Mode -eq 'start'))){
    throw 'Run Web.cmd stop before changing the renderer.'
}
if(!$web.Count -and (Get-NetTCPConnection -LocalPort 18763 -State Listen -ErrorAction SilentlyContinue)){
    throw 'Port 18763 is in use. Stop the editor web session or mirror first.'
}
if($Mode -eq 'start' -and !$signaller){
    if(!(Test-Path "$PSScriptRoot\node_modules\@epicgames-ps\lib-pixelstreamingsignalling-ue5.8\package.json")){
        & npm.cmd ci --prefix $PSScriptRoot --ignore-scripts --no-audit --no-fund
        if($LASTEXITCODE){throw 'Unable to install signalling dependencies.'}
    }
    $node=Start-Process -FilePath node.exe -ArgumentList ('"'+$signal+'"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput "$saved\signal.out" -RedirectStandardError "$saved\signal.err"
    for($i=0;$i -lt 50;$i++){
        Start-Sleep -Milliseconds 100
        if($node.HasExited){throw 'Signalling failed. See Saved/signal.err.'}
        if((Test-Path "$state\pid") -and (Get-Content "$state\pid" -Raw) -eq "$($node.Id)"){break}
    }
}
if($web.Count){Write-Output 'Linxun renderer already running.';exit 0}
$flags='-game -LinxunMirror -LinxunWeb -LinxunPixel -EnablePlugins=PixelStreaming2 -PixelStreamingConnectionURL=ws://127.0.0.1:18764 -PixelStreamingID=Flight -PixelStreamingEncoderCodec=H264 -PixelStreamingWebRTCFps=60 -PixelStreamingWebRTCStartBitrate=18000000 -PixelStreamingWebRTCMinBitrate=8000000 -PixelStreamingWebRTCMaxBitrate=35000000 -PixelStreamingWebRTCDisableTransmitAudio -RenderOffscreen -windowed -ResX=1920 -ResY=1080 -ForceRes -NoSplash -NoP4 -NoSound -ModelContextProtocolPort=18781 -ExecCmds="t.MaxFPS 60,t.IdleWhenNotForeground 0,r.ScreenPercentage 100" -log=LinxunWeb.log'
if($Mode -eq 'legacy'){$flags='-game -LinxunMirror -LinxunWeb -RenderOffscreen -windowed -ResX=320 -ResY=180 -NoSplash -NoP4 -NoSound -ModelContextProtocolPort=18781 -ExecCmds="t.MaxFPS 60,t.IdleWhenNotForeground 0,r.ScreenPercentage 100" -log=LinxunWeb.log'}
Start-Process -FilePath $editor -ArgumentList ('"'+$project+'" /Game/Maps/LinxunValley '+$flags) -WindowStyle Hidden
