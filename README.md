# 林巡 · AirGround Patrol 1.2

林巡是一套 Linux C 综合编程实验。三架虚拟无人机从同一座 6 km × 6 km 山谷出发，实时回传各自的 H.264 画面。地面站可接管飞行、复核模型判断、查看真实 GPU 负载，也可以在独立的万卡仿真器里做调度实验。

**Windows 11 三机部署**　[共同准备与 1 号机启动](docs/三机部署.md) · [2 号机算力端](docs/2号机-算力端.md) · [3 号机指挥端](docs/3号机-指挥端.md)

先启动 3 号机网关，再让 1、2 号机分别接入。三台选择同一方案。

| 使用场景 | 3 号机 | 1、2 号机连接地址 |
|---|---|---|
| [同一局域网](docs/3号机-指挥端.md#方案-a同一局域网) | WSL2 镜像网络，按来源放行端口 | 3 号机的局域网 IPv4 |
| [Tailscale 异地组网](docs/三机部署.md#方案-btailscale-异地组网) | 网关只监听回环，通过 Tailscale Serve 转发 TCP | 3 号机的 Tailscale IPv4 |

首次从 GitHub 下载时，按各自角色安装依赖并编译。只有 2 号机需要下载推理模型。Tailscale 方案尚未做三台异地电脑实测。下方单机菜单适用于已经配好环境的电脑。

![三维巡检沙盘和 02 号机的视觉大模型分析](docs/screens/v12-overview.png)

## 在这台电脑上运行

双击 [启动林巡.cmd](启动林巡.cmd)，选 **1** 启动实时系统，选 **2** 查看新版离线回放。若服务已开，选 **3** 单独打开飞行窗，选 **4** 单独打开指挥窗。此入口使用 Windows 默认 WSL 发行版。若有多个发行版，下面的命令可以直接指定 Ubuntu 22.04。

建议 Windows 用户用专用窗口驾驶。分发包内有 x64 版 `desktop/PatrolWindow.exe`，它仅对当前林巡窗口关闭浏览器快捷键，使用本机 Edge WebView2 运行时。窗口配置保存在项目的 `.work/webview2/`。从源码构建可用 PowerShell 运行 `.\scripts\desktop\build.ps1`，首次需获取已固定版本和校验值的微软 SDK。1、2 选项在有该程序时自动打开窗口。

以下命令使用 1 号机现有的项目路径和已安装的依赖。GitHub 源码版可直接用浏览器访问页面，专用窗口需要按上方步骤另行构建。若此电脑已有服务运行，可直接打开下方页面。

**单机运行三个角色**

```powershell
wsl.exe -d Ubuntu-22.04 --cd 'F:\Linux-C\第三次实验\AirGround-Patrol' --exec bash scripts/run.sh local
```

打开 [1 号机飞行模拟台](http://localhost:8081/) 和 [3 号机地面指挥中心](http://localhost:8080/)。建议用两个并排的 Edge 或 Chrome 窗口，保持飞行页可见。首次启动模型需要加载权重并编译计算内核，日志在 `.work/model-server.log`。看到地面站「算力端」和模型状态亮起后再做识别。Ctrl+C 结束该命令启动的服务。

新版运行截图包括 [起降基地](docs/screens/v11-base.png)、[远程驾驶](docs/screens/v11-lake-hud.png)、[沉浸驾驶](docs/screens/v11-immersive.png)、[降雨巡航](docs/screens/v11-rain.png)、[机架故障](docs/screens/v11-twin.png) 和 [实验分析](docs/screens/v11-analysis.png)。请勿重复打开同一角色，最后连接的页面会接管该角色。

**只运行回放**

```powershell
wsl.exe -d Ubuntu-22.04 --cd 'F:\Linux-C\第三次实验\AirGround-Patrol' --exec bash scripts/run.sh replay
```

打开 [地面指挥中心](http://localhost:8080/)。默认循环播放 [约 38 秒的新版实测记录](recordings/demo-v12.agp)，可看三维走廊、三路视频、手动送检、模型结果和返航。回放时仍可旋转沙盘、选择可见航道和查看原图，驾驶、送检和故障指令禁用。回放只需网关，和实时系统共用 8080 端口，应分别启动。用 `bash scripts/run.sh replay recordings/demo-v11.agp` 查看上一版天气和机架故障，或指定 `recordings/demo.agp` 播放 1.0 基线。

## 三维沙盘与飞行走廊

左键拖动旋转，右键或 Shift 加拖动平移，滚轮缩放。点机队卡片跟随对应机位，点「恢复全图」复位。可切换至 2D。三维沙盘为了看清地势，将垂直方向放大到 1.85 倍，遥测和飞行约束始终按实际仿真米数计算。

- 航线两侧各 **90 米**，常规段离地 **45–125 米**。起降台附近下限逐渐降低，水域按水面计算。靠近侧壁会限制向外的速度，仍可沿航道移动。切换巡检任务时，若飞机在新航道外，会生成从原机位到新航线入口的临时转场段。返航沿航道回到起降台。
- 在沙盘左下角、驾驶页上方或飞行台右上角点「航道」，可跟随当前机、自选任意组合、全部显示或隐藏。勾选航道不改变驾驶权。比如驾驶 02 时可同时看 [01 和 03 的航道](docs/screens/v12-custom.png)。沙盘和驾驶小地图共享选择，1 号机可独立设置。隐藏仅影响画面。
- 飞行台左下角显示到当前目标的水平距离和正北起算的方位角，箭头相对当前观察视角。目标在画面内时用菱形标出，地图同步突出该航点。手动驾驶经过航点也会更新编号，恢复巡航时接续当前目标。返航最后一段显示本机起降平台。
- 航道与仪表不会进入 H.264 画面或模型输入。实测回放中的 [UAV-02 第 972 帧](docs/screens/v12-detail.png) 由 2 号机从视频解码，Qwen3.5-0.8B 用 498 ms 返回疑似烟火。点「视觉大模型」里的送检图可查看原图、帧号、模型回答、耗时和分析指令。只有真实推理和影子调度模式执行图片分析。

## 现场演示

1. 在地面站的地图左上角选择「森林巡检」，点「烟雾」和「明火」。到飞行台点「全队自动巡航」。起飞后留意 02、03 两路机载视频。异常能否看清取决于云台方向、距离、遮挡和取帧时刻。
2. 点「AI 分析」会请求所选无人机的下一张独立关键帧。点事件行查看实际送检的 JPEG、来源帧号、任务编号、提示词、模型依据、真实耗时和虚拟分配。在详情里确认或标记误报，复核标记保存在当前浏览器。地图标记对应拍摄机位。
3. 先清除上次异常，再选「电网巡检」或「泥石流灾后巡检」。选择任务会更新三架机的巡检航线。已在巡航的飞机飞向新路线，待起飞的飞机由「全队自动巡航」启动。点「模拟杆塔倾斜」或「模拟泥石流」观察现场变化，切换方向验证遮挡。电网模型检查画面中主要杆塔的倾斜外观，灾后模型检查泥石堆积候选。
4. 点一路视频进入「远程驾驶」并接管。从飞行台也能本地接管。操作完成后按 H 悬停、P 恢复自动巡航或 R 返航。每架无人机同一时刻归一个控制端。失焦释放驾驶权，连续 500 ms 收不到有效手动指令即进入悬停止动。
5. 打开「算力集群」，选调度策略，点「任务洪峰 · 10 万」。有大量卡运行时注入机架故障，点红色机架查看 25 台服务器的 100 张虚拟卡。点击恢复设备，观察重排任务和完成数。切回「影子调度」继续分析机载画面。
6. 打开「实验分析」，点「运行四策略对比」，从下拉框切换 1,000、5,000 和 10,000 张卡，或同时查看 12 组结果。「导出记录」导出浏览器当前的统计快照。

两端点击天气按钮可切换晴朗、多云、浓雾、降雨和阵风。调节基础风速及风的来向后点「应用到全场」。同一刻不同机位的局部风速随地理位置、高度和阵风变化。风会改变机身倾斜、侧向偏移和烟柱运动，也会影响风向袋、树梢、草、水纹和雨丝。气象和飞机均为教学仿真。

远控画面保留完整机载取景，航向带随镜头转动，地速与离地高度分列两侧。下方可看归航方向、距离、升降速度、镜头俯角、机身倾角、解码帧率和延迟。可单独隐藏 HUD 或小地图，切换沉浸驾驶。画面断流时不能接管，驾驶过程中断流将释放驾驶权。

万卡数字孪生展示 2 号机仿真器中的 4 个区域、20 个集群和 100 个机架。可旋转、缩放、双击机架聚焦，点选下方 25 台服务器中的 GPU 后，在左栏针对该卡、服务器、机架或集群注入故障。上方显示当前占用，右侧曲线显示本轮累计统计。实机显卡的数值在实验分析页单独显示。

![同一沙盘展示全部走廊](docs/screens/v12-all.png)

### 键位

| 操作 | 按键 |
|---|---|
| 选择无人机 | 1 / 2 / 3 |
| 前后、左右平移 | W / S、A / D |
| 左转、右转 | Q / E |
| 水平加速 | 按住 Shift 并使用移动键 |
| 上升、下降 | 空格 / Ctrl，C 也可下降 |
| 释放控制 | Esc |
| 云台转向、俯仰 | 方向键 |
| 切换飞行台视角 | V |
| 悬停、返航、巡航 | H / R / P |

手动水平速度上限为 22 m/s，按住 Shift 时为 44 m/s。机身随加速、减速和转弯改变俯仰与横滚，云台部分稳像。进入悬停后会先制动再回平。平移起飞时先爬升到巡检离地高度。靠近起降坪时可使用「返航」自动降落。

键盘和标准 Xbox 手柄同时可用。手柄仅作用于前台的飞行模拟台或远程驾驶页，界面不显示手柄提示。若浏览器尚未识别手柄，在该窗口按一下手柄键，再松开使摇杆回中。

| 操作 | Xbox |
|---|---|
| 起飞 | 左杆向右、右杆向左同时保持 3 秒，再松开回中，自动爬升至约 50 m |
| 前后、左右平移 | 左摇杆 |
| 调整视角 | 右摇杆 |
| 视角回正 | 按下右摇杆（R3），对准当前机头，恢复向下 35° 的巡检俯角 |
| 机头左转、右转 | LB、RB |
| 上升、下降 | A、B |
| 加速、减速 | RT、LT，扳机按下程度控制速度，LT 到底刹停 |
| 自动巡航、返航 | Y、X |

飞行中主动拨杆可申请接管无人机。已有另一端控制时不会抢占，手柄驾驶中断开手柄会释放控制并悬停。

**普通浏览器中先看锁定提示**。点击接管时网页会申请全屏和键盘锁。出现「已锁定飞行键」后，Ctrl + W 可同时下降、前进。若浏览器拒绝，按 C + W，避免 Ctrl + W 关闭标签页。失焦、切换无人机或断线时会释放驾驶权。详见 [Chrome 键盘锁说明](https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock)。

## 三台电脑部署

本节的命令适用于局域网。异地请按 [Tailscale 步骤](docs/三机部署.md#方案-btailscale-异地组网)启动，3 号机只绑定 `127.0.0.1`。

将同一份源码复制到三台电脑。在各自的 Ubuntu 项目根目录执行命令。本机的 `.deps/`、`.work/` 和 `models/` 独立保存，分发包不携带虚拟环境或模型权重。新电脑使用下列步骤安装。

### 3 号机 · 网络总端与大屏

```bash
sudo apt-get update
sudo apt-get install -y build-essential libjson-c-dev libcivetweb-dev
bash scripts/build.sh ROLE=gateway
bash scripts/run.sh gateway 0.0.0.0
```

在 3 号机浏览器打开 [http://localhost:8080](http://localhost:8080)。三方网络协议仅使用 TCP 9001–9004。绑定 `0.0.0.0` 会监听所有可用网络接口，局域网联调时也可将它换成 Linux 可绑定的指定内网 IPv4 地址。Web 页面绑定本机回环地址。多个飞行页面同时打开时，最新连接的页面获得控制。

### 1 号机 · 飞行模拟与视频发送

```bash
sudo apt-get update
sudo apt-get install -y build-essential libjson-c-dev libcivetweb-dev libavcodec-dev libavutil-dev libswscale-dev
bash scripts/build.sh ROLE=flight
bash scripts/run.sh flight 192.168.1.103
```

将示例地址 `192.168.1.103` 换成 3 号机实际的局域网 IP。在 1 号机浏览器打开 [http://localhost:8081](http://localhost:8081)。默认三路 1280×720，目标每路 60 FPS 以上，采集节拍上限约 64 FPS。单路编码目标 6.4 Mbps，三路合计约 19.2 Mbps，另需协议和突发流量余量。带宽或性能受限时可切到 360p 高帧率、720p 15 FPS 或 360p 10 FPS。浏览器缺少可用编码器时，由 1 号机 Linux 程序本地转成 H.264，软件回退的实际速度受 CPU 限制。

### 2 号机 · 真实推理与虚拟集群

```bash
sudo apt-get update
sudo apt-get install -y build-essential libjson-c-dev libavcodec-dev libavutil-dev libswscale-dev libcurl4-openssl-dev python3 python3-pip curl
nvidia-smi
bash scripts/build.sh ROLE=compute
bash scripts/setup_ai.sh
bash scripts/run.sh compute 192.168.1.103
```

同样替换 3 号机地址。安装脚本使用独立 Python 3.12 和 vLLM 0.35.0，模型保存在项目的 `models/Qwen3.5-0.8B`。首次安装需要联网，预留至少 25 GB 磁盘空间。若已在 8000 端口启动本地兼容模型服务，运行脚本将复用该服务。默认每个 HTTP 请求携带一张图，最多同时提交 3 个独立请求，由 vLLM 连续合批。可通过 `PATROL_INFLIGHT=1 bash scripts/run.sh compute 192.168.1.103` 改成单并发。

在已有兼容 PyTorch、Torchvision、Transformers 和 Accelerate 的 Python 环境中，可用 `PATROL_BACKEND=transformers` 启动串行备用服务。运行记录中的 vLLM 合批测试单独统计。

### 局域网与 WSL2

- 三台电脑校准系统时钟。视频延时使用发送端采集时刻与浏览器实际解码时刻之差，跨机时受时钟偏差影响。飞行端往返使用单个浏览器的时钟。
- 仅在正式连接前测试端口。1 号机检查 3 号机的 TCP 9001、9002，2 号机检查 9003、9004。新连接会替换同端口的旧连接。WSL2 默认 NAT 不一定直接接受局域网连接，详见 [3 号机网络设置](docs/3号机-指挥端.md)。
- 统一版本在 Ubuntu 22.04 x86-64 验证。若要编译一份支持全部角色的可执行程序，安装上述依赖的合集后运行 `bash scripts/build.sh`。正式入口为 `./patrol flight`、`./patrol compute`、`./patrol gateway`。使用 `./patrol --roles` 检查当前二进制包含的角色。

## 测试与维护

- `bash scripts/build.sh test` 在空闲端口上执行仿真与三角色接口回归。接口回归使用独立的临时 HTTP 测试响应，验证图像关联和异常处理。
- `python3 -B tests/isolated_network.py` 在 Linux 临时用户网络空间内建立三套网络栈和两条虚拟链路，逐条测试断开后恢复通信。它需要 `iproute2`、`util-linux` 以及允许创建用户命名空间的 Linux 环境。
- `node tests/flight.mjs` 检查姿态和航线，`node tests/weather.mjs` 检查阵风起降和水面高度，`node tests/controls.mjs` 检查键盘、迟到授权和断流释放。Node 仅用于测试。
- `node tests/corridor.mjs`、`node tests/hud.mjs`、`node tests/gamepad.mjs` 分别检查限飞、仪表方向和双输入控制。运行飞行页时可在开发者工具执行 `tests/trees.js` 测量四种树的投影连续性。
- `node tests/waypoints.mjs` 检查三机九条航线的逐点顺序、短航段、手动接管、巡航恢复、返航和跨正北的指向。
- `python3 -B tests/recording.py recordings/demo-v12.agp` 检查回放中的压缩帧、模型原图对应关系与仿真资源守恒。8080 端口空闲时，运行 `python3 -B tests/replay.py` 可验证整轮播放速度和每路数据一致性。
- 安装了 FFmpeg 命令行工具时，运行 `python3 -B tests/image_match.py`，对照每条回放记录中实际 H.264 关键帧与送检 JPEG 的灰度误差。
- 在启动真实模型且暂停其他请求的条件下，用 `python3 -B machine2/benchmark/batching.py`、`python3 -B machine2/benchmark/benchmark.py`、`python3 -B machine2/benchmark/scenarios.py` 和 `python3 -B machine2/benchmark/holdout.py` 依次复跑并发、A/B/C、任务对照和新增机位测试。每轮保留独立的原始响应日志，页面读取最近一次完成的汇总。
- [三机接口与故障排查](docs/维护手册.md) · [1.2 实测](docs/V1.2验收.md) · [1.1 实测](docs/V1.1验收.md) · [原始基线](docs/验收记录.md) · [模型、纹理及开源组件来源](docs/素材与软件来源.md)
