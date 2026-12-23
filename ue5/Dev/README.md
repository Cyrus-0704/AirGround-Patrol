# 1 号机常驻开发环境

在仓库根目录用 PowerShell 执行。需要 UE 5.9 自带的 Python 和 Node.js 22+。默认安装目录为 D:\workspace\ue5\UE_5.9，其他路径可设置 UE_ROOT。无需另装 Python 包。

## 常用流程

```powershell
.\ue5\Dev.cmd
# 首次启动等关卡加载完成
.\ue5\Dev.cmd status
.\ue5\Dev.cmd play
.\ue5\Dev.cmd get UAV-01
.\ue5\Dev.cmd reload-flight
.\ue5\Dev.cmd stop
.\ue5\Dev.cmd shot lake
.\ue5\Dev.cmd shot base --native
```

双击 Dev.cmd 也能启动。重复启动会检查同一工程的开发编辑器。保持窗口打开即可，关闭后不会自动拉起。命令通过 Saved/LinxunDev 目录和编辑器主线程通信，不需要开放局域网端口。编辑器弹窗会阻塞命令。

- **play** 在常驻编辑器里启动飞行。内嵌视口跟随布局，status 的 size 显示实际像素。stop 仅结束桥接启动的播放。若用工具栏自行播放，请先手动停止再执行 play。
- **debug** 另开固定 1920×1080 游戏窗口，**native** 另开桌面原生分辨率全屏窗口，本机为 2560×1600。两者都从已保存的关卡启动，支持 Node 自动热重载。用窗口关闭按钮或 Alt+F4 退出。只需固定尺寸截图时直接用 shot。
- **workers** 查看本机该项目的开发进程和版本。保存 Scripts/simulation.mjs、controls.mjs 或 Dev/hot.mjs 的 paths 中列出的依赖会自动重载。reload-flight 从编辑器播放会话发起并等待版本更新。reload-all 可从独立窗口外发出请求。两个命令都使用项目共享的 reload.flag，会通知所有开发实例。
- 新 Worker 先恢复快照并试跑，成功后切换。加载或试跑失败保留旧版本，检查 workers 的 error 及 Saved/dynamics.log。迁移设备状态、速度、手动控制及仿真时钟。复杂调度、避让和寻路的内部状态可能重新计算。修改热更新框架 hot.mjs 或入口 dynamics.mjs 需重开播放。
- 修改 Content/Python/linxun_dev.py 后执行 reload-bridge。更改 init_unreal.py、linxun_mailbox.py 或引擎插件需重开编辑器。常规 Start.cmd 保持原有运行方式。

## 编辑与验证

停止编辑器内播放后使用下列命令。位置单位为厘米，旋转按 Roll、Pitch、Yaw 输入角度。patch 只更新唯一匹配标签的指定属性，支持编辑器 Ctrl+Z。save 会保存当前关卡的所有待保存修改。下面的 patch 是示例，按需执行。

```powershell
.\ue5\Dev.cmd list UAV
.\ue5\Dev.cmd get UAV-01
node ue5/Dev/client.mjs patch UAV-01 '{"location":[15360,51050,2120]}'
.\ue5\Dev.cmd status
.\ue5\Dev.cmd save
.\ue5\Dev.cmd import assets/nature/asphalt_02.jpg Verification
.\ue5\Dev.cmd shot forest
```

- shot 支持 base、lake、forest、overhead、current 或唯一 CameraActor 标签。预设保存在 Dev/cameras.json，依次为 XYZ、Roll、Pitch、Yaw。每次读取最新文件。输出为 Saved/LinxunDev 下的 PNG，默认 1920×1080，附加 --native 输出 2560×1600。使用临时场景捕获相机和 70 度视场角，不含游戏 HUD，曝光和时域效果可能与实时视口不同。
- import 从 assets、ue5/BuildData 或 ue5/Dev/Imports 导入到 /Game/DevImports/组名，默认组为 Local。导入立即写入资产文件。文件名和组名使用英文字母、数字和下划线。源文件 SHA256 与缓存相同且输出存在时跳过。模型的外部贴图需要单独处理。Verification 为本地测试组，不提交。
- 故障排查先看 Saved/Logs/Linxun.log、Saved/dynamics.log。Saved 下的会话、快照和日志无需提交。

## 回归测试

```powershell
node ue5/Dev/test_hot.mjs
node ue5/Scripts/test_dynamics.mjs
node ue5/Scripts/test_controls.mjs
```

热重载测试在临时目录模拟语法错误和恢复，不修改运行中的项目源文件。
