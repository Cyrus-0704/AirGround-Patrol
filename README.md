# 林巡 · AirGround Patrol

在 6 km × 6 km 的仿真山谷中，26 架无人机和 5 台探测车执行森林防火、输电线路巡检、泥石流排查、动物巡查和人员搜救。飞行台生成相机画面，指挥中心负责远程驾驶与告警，算力端对关键帧进行图像分类和复核。

[运行飞行台](#运行飞行台) · [三机联调](#三机联调) · [UE5 工程](ue5/README.md) · [操作指南](docs/操作指南.md) · [测试指南](docs/测试指南.md)

![UE5 林巡山谷巡航画面](docs/images/Patrol.png)

## 运行飞行台

只想看场景或练习驾驶时，在 Linux 或 WSL 的 Ubuntu 22.04 中启动 1 号机即可。以下命令从仓库根目录执行。首次运行安装编译依赖。

```bash
sudo apt-get update
sudo apt-get install -y build-essential libjson-c-dev libcivetweb-dev libavcodec-dev libavutil-dev libswscale-dev
bash scripts/run.sh flight
```

打开 [Three.js 飞行台](http://localhost:8081/?renderer=three)，保持该页面运行。单独运行时显示「本地运行 · 指挥端离线」是正常状态。选择 UAV-01，点击「手动驾驶」，用 WASD 移动、Q/E 转向、空格上升、C 下降。按 H 悬停、P 巡航、R 返站。按 Esc 释放控制。

**每个角色只打开一个页面。** 新开的同角色页面会接替旧页面。刷新飞行台会重置仿真进度。停止服务时在启动它的终端按 Ctrl+C。

### 选择渲染引擎

| 入口 | 适用场景 | 运行条件 |
|---|---|---|
| [Three.js](http://localhost:8081/?renderer=three) | 雷暴起火、直升机投水、倒塔、泥石流、动物与人员任务 | 支持 WebGL 2 的浏览器 |
| [UE5](http://localhost:8081/) | 山谷地貌、植被、飞行与多机位视频演示 | Windows、UE 5.9、Node.js 22.12+、npm 和可用的 H.264 编码器 |

飞行台顶部可直接切换引擎，保留当前设备、天气和飞行进度。使用 UE5 时，在 1 号机另开 Windows PowerShell，进入仓库根目录，执行以下命令。首次启动会安装信令依赖。

```powershell
# 按实际安装位置设置引擎根目录
$env:UE_ROOT = 'D:\workspace\ue5\UE_5.9'
.\ue5\Web.cmd
.\ue5\Web.cmd status
```

UE5 模式通过 Pixel Streaming 2 将主画面和轮询机位分别传回网页。网页叠加雨丝和闪电，再按原协议发送设备图传。消防调度和动态巡检目标演示请使用 Three.js。切回 Three.js 后，如需释放后台渲染资源，运行 `.\ue5\Web.cmd stop`。长时间运行 UE5 时曾观察到提交内存持续增长，演示前请留意系统内存余量。

独立飞行、常驻编辑器、热重载与素材重建见 [UE5 使用说明](ue5/README.md) 和 [开发指南](ue5/Dev/README.md)。

## 三机联调

三台电脑使用同一提交。先启动 3 号机，再让 1、2 号机连接它。表中的 `192.168.1.103` 是示例，请替换为 3 号机实际的局域网 IPv4。

| 顺序 | 角色与源码 | Ubuntu 启动命令 | 本机入口 |
|---|---|---|---|
| 1 | 3 号机 · [指挥端](gateway/frontend/)与[网关](common/) | `bash scripts/run.sh gateway 0.0.0.0` | [地面指挥中心](http://localhost:8080/) |
| 2 | 1 号机 · [飞行端](flight/) | `bash scripts/run.sh flight 192.168.1.103` | [飞行模拟台](http://localhost:8081/?renderer=three) |
| 3 | 2 号机 · [算力端](compute/) | `bash scripts/run.sh compute 192.168.1.103` | 终端与指挥中心的「算力集群」 |

- **3 号机**在 Ubuntu 安装 `build-essential libjson-c-dev libcivetweb-dev`。网关监听所有接口时，仅在可信网络内使用，并按来源 IP 限制入站访问。Windows 防火墙和 WSL 网络配置见 [指挥端部署](docs/3号机-指挥端.md)。
- **1 号机**安装上方飞行台依赖。终端应出现 TCP 9001、9002 online，分别传视频和控制遥测。保持飞行台打开，检查指挥中心能否看到 31 台设备和实时画面。
- **2 号机**先按 [算力端部署](docs/2号机-算力端.md) 安装系统依赖，执行 `bash scripts/setup_ai.sh` 准备推理环境与 Qwen 权重。TCP 9003、9004 均在线后，在指挥端点「AI 分析」，核对设备号、帧号、原图和结果。

只验证远程驾驶时，可以只启动 3、1 号机。页面端口 8080、8081 和 UE5 本地服务端口 18763–18765 无需对外开放。正式连接后不要对业务端口重复发起探测连接，以免替换现有会话。完整步骤见 [三机部署](docs/三机部署.md)。

### 单机联调与回放

在同一台电脑装好三个角色的依赖后，执行 `bash scripts/run.sh local`，分别打开飞行台和指挥中心。Windows 用户也可使用 [启动林巡.cmd](启动林巡.cmd)。需要单独的桌面窗口时，在 PowerShell 执行 `.\scripts\desktop\build.ps1`。

回放使用自备的 AGP 文件。先关闭占用 8080 的实时网关，再执行 `bash scripts/run.sh replay recordings/team-01.agp`，打开指挥中心。录制与回放说明见 [维护手册](docs/维护手册.md)。

## 图传与研判

飞行端通过 H.264 发送 31 路设备视频。驾驶时优先采集被接管设备，其他机位低频更新。画质菜单表示上限，实际解码帧率以驾驶页 HUD 为准。若显示「等待新画面」，先确认机位图传持续更新，可将主通道降至 360p 20 FPS。

自动送检先由 CPU 上的 YOLO11n-cls INT8 初筛，再将候选帧送交 Qwen3.5-0.8B。手动「AI 分析」直接调用 Qwen。Three.js 的自动灭火要求同一帧得到双模型明火确认。10,000 张虚拟 GPU 用于调度仿真，实验结果与真实模型推理指标分开统计。

## 仓库导航

| 目录 | 内容 |
|---|---|
| [flight/](flight/) | 飞行台、动力学、驾驶控制、天气、消防和视频编码 |
| [compute/](compute/) | 推理服务、调度仿真、模型评测及 INT8 权重 |
| [gateway/frontend/](gateway/frontend/) | 指挥中心、沙盘、驾驶页、告警与实验面板 |
| [common/](common/) · [configs/](configs/) | C 网络与路由、录像、WebSocket、任务提示词和结果结构 |
| [assets/](assets/) · [art/blender/](art/blender/) | 共享前端模块、运行素材和可编辑 Blender 工程 |
| [ue5/](ue5/) | UE 关卡、模型、材质、Python 桥接与信令服务 |
| [scripts/](scripts/) · [tests/](tests/) | 构建、部署、素材制作与回归测试 |
| [docs/](docs/) · [results/](results/) | 操作说明、[历史验收](docs/validation/)和实验数据 |

旧目录 `machine1`、`machine2`、`machine3` 现对应 `flight`、`compute`、`gateway`。从旧版本升级时请同步整份仓库，重新编译各自角色并刷新页面。不要复用旧可执行文件。模型下载目录 `models/`、本地运行目录 `.work/`、依赖缓存和录像不随 Git 分发。

## 构建与检查

```bash
# 按需选择 flight、compute 或 gateway
bash scripts/build.sh ROLE=flight
./patrol --roles

# 已安装三个角色的依赖且本机业务端口空闲时
bash scripts/build.sh test
python3 -B tests/dispatch.py
```

[键盘与手柄](docs/操作指南.md#键盘和手柄) · [线路规划](docs/线路规划.md) · [测试与评测](docs/测试指南.md) · [素材及许可](docs/素材与软件来源.md) · [UE5 素材](ue5/Nature.md)
