# 林巡 · 1 号机 UE 5.9 三维仿真

![UE 实机截图](Patrol.png)

## 运行

在 Windows 上双击 **Start.cmd**。默认寻找 D 盘 workspace 下的 ue5\UE_5.9，也可以设置环境变量 UE_ROOT 指向包含 Engine 的引擎根目录。保留本项目上级目录中的 machine1 和 assets，安装 Node.js 22.12 以上版本，本机已用 24.15 测试。自动起飞后点击窗口使其获得键盘焦点。关闭窗口即可退出。首次加载要编译着色器。

| 操作 | 按键 |
| --- | --- |
| 顺序或逆序切换全部 31 个机位 | Tab 或左 Shift + Tab |
| 选择前 10 架无人机 | 1 到 9、0 |
| 在无人车与无人机之间切换 | B |
| 跟随、机载、俯视 | V |
| 手动接管、悬停或停车、巡航、返航 | M、H、P、R |
| 前后左右、偏航、升降、加速 | WASD、QE、空格和左 Ctrl、左 Shift |
| 云台方向 | 方向键，机载视角可见 |
| 切换晴、多云、雾、雷暴、阵风 | F |

切换设备时，原手动设备会停止移动。无人车通过 W/S 控制前后、A/D 转向。仪表条显示机位、状态、离地高度、速度、电量和天气。飞行控制复用仓库中的 Drone、Rover、airTraffic、swapPlanner 和 dispatcher，风场、地形、站点和航线与网页版共享。引擎内置 Python 通过标准输入输出连接 Node 进程，默认不监听端口。

## 三种入口

- **Start.cmd** 进入实时模拟，独立运行，不需要网关或模型。没有 Node 时回退到 120 秒循环演示。也可在此目录运行 `Start.cmd demo` 单独播放。
- **Editor.cmd** 打开编辑器。关卡为 /Game/Maps/LinxunValley，点击播放查看自动巡航。可编辑序列为 /Game/Generated/LS_Patrol。实时键盘控制由 Start.cmd 的 -game 模式提供，未打包成独立发行程序。
- **Mirror.cmd** 启动同机只读视图。先按仓库部署文档启动 1 号机 Linux 进程，再打开 http://127.0.0.1:8081/?ue=1 。同一台电脑只打开一个飞行台网页，已有飞行台就修改该标签的地址。网页以不超过 20 Hz 的频率向本机 18763 端口发送 31 台设备姿态和天气预设。仅接收本机 8081 页面的请求。等待数据时显示 WAITING FOR FLIGHT DATA。此模式只切镜头，驾驶和气象操作仍由网页控制。未加查询参数时不会发送镜像数据。

## 范围

地形按 10 米格网分成 36 块，包含河道、碧溪湖、村落、九处飞行站、五处车站、输电塔、变电站和松林村冲沟。近景重点区域使用三维冷杉、松树、幼树、蕨类和草簇，远景保留原树冠图集。地表按坡度和林地覆盖混合材质。新增的岩壁、植物和设施只参与画面渲染，不改变原飞行与车辆避障规则。详见 [场景素材与重建说明](Nature.md)。无人机、探测车和房屋使用 assets/nature 下的 GLB，来源与许可见上级 docs 的素材与软件来源及 assets/nature 中的许可文件。天气改变风场、雾密度和光照。场景没有实现降雨粒子、实时火灾和灭火、人员与动物行为、动态泥石流或完整障碍碰撞。原有 31 路 H.264 视频仍来自网页，UE 镜像不向网关推流。

## 重建与测试

关卡、材质和网格已随代码提供，正常使用不需要重建。二进制关卡不宜逐行合并，发生冲突时先保留两边副本，合并脚本后在干净副本重建并验证。重建前关闭工程并把 Content/Generated、Content/Maps/LinxunValley.umap 和 Content/Nature 移到工程外备份，避免复用旧网格或覆盖手工编辑。下面在仓库根目录运行。

```powershell
node ue5/Scripts/export.mjs
$UE = 'D:\workspace\ue5\UE_5.9\Engine\Binaries\Win64\UnrealEditor-Cmd.exe'
& $UE (Resolve-Path ue5/Linxun.uproject).Path -run=pythonscript "-script=$((Resolve-Path ue5/Scripts/build_scene.py).Path)" -nullrhi -unattended -nop4 -nosplash
python ue5/Scripts/fetch_nature.py
node ue5/Scripts/nature.mjs
& $UE (Resolve-Path ue5/Linxun.uproject).Path -run=pythonscript "-script=$((Resolve-Path ue5/Scripts/apply_nature.py).Path)" -nullrhi -unattended -nop4 -nosplash
node ue5/Scripts/test_dynamics.mjs
```

导出脚本采样 20 Hz 物理步进、5 Hz 关键帧。中间网格位于 BuildData。上述命令应在日志中产生 LINXUN SUCCESS。单独启动 Mirror.cmd 后可运行 `node ue5/Scripts/test_mirror.mjs` 注入一帧测试数据，测试前先关掉真实飞行台。实时模式的 Node 错误日志在 Saved/dynamics.log。
