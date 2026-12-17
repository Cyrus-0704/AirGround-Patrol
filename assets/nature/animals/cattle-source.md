# 黄牛模型与动作

[Cow NPC – Now free to download](https://sketchfab.com/3d-models/cow-npc-now-free-to-download-2ca1db4e890e4b24a68624597e7d2fc8)，作者 [Owlish Media](https://sketchfab.com/nataliekirk)。[Sketchfab 元数据](https://api.sketchfab.com/v3/models/2ca1db4e890e4b24a68624597e7d2fc8) 和 GLB 内嵌许可均标注 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。原始下载来自 [AllenAI Objaverse 收录的小牛模型](https://huggingface.co/datasets/allenai/objaverse/blob/main/glbs/000-034/2ca1db4e890e4b24a68624597e7d2fc8.glb)。

作者说明网格基于 Archive3D 的模型大幅改造，由作者完成骨架、材质和动画。作者页面未提供 Archive3D 原网格的具体链接，无法独立核实更上游的许可。分发本项目时应保留作者、来源、许可证和改动说明。需要完整上游权属证明时，应先联系作者核实。

林巡对模型作了下列适配。

- 保留原 2,986 个三角面、32 根骨骼及原生蒙皮。把旧版高光光泽度扩展改为 GLTFLoader 支持的金属度及粗糙度材质，保留原色贴图与法线贴图。
- 统一为米制、朝局部 +Z，原模型缩放 0.011，转向 +90°，脚底调整 11 mm。外层无需额外转向和缩放。
- 将原 30 FPS 的 C4D Animation Take 分为 Walk（0–70 帧）和 Idle（90–400 帧，包括低头吃草）。保留原关节姿态，使用 [rocketbox-threejs 的循环接缝工具](https://github.com/ch-bas/rocketbox-threejs/blob/333c3e5f5630374454faa00de73c21873d658783/pipeline/loop-seam.mjs) 平滑衔接，工具许可见[随附 MIT 许可](../people/LICENSE-Converter.txt)。
- Walk 每周期 2.3333 秒。依据着地蹄底顶点的中位后移速度估算步幅，积分约 1.65034 m。将时间轴按行进距离重新取样，便于按实际位移播放。模型没有单独的疾奔片段。
- Cattle.glb 的 SHA-256 为 26a2257139baaba2ffba2a956c77b90e5f22f69284eab8c8a36c39e3f1790550。
