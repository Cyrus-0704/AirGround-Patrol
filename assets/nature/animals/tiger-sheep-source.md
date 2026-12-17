# 虎与羊的模型及动画

## Tiger.glb

[Running Tiger](https://sketchfab.com/3d-models/running-tiger-fc2c7fd74dd04e39935803b884c77258) 由 [Amil (francescolima74)](https://sketchfab.com/francescolima74) 创作，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。来自 [Allen Institute for AI 的 Objaverse 公开分发文件](https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-101/fc2c7fd74dd04e39935803b884c77258.glb)，仅更改文件名。作者、来源和许可也保留在 GLB 的 `asset.extras` 内。

该模型含 4,650 个三角面、47 个骨骼关节、内嵌 PNG 纹理和原作者的原地奔跑动画 `Run`。文件 SHA-256 为 `6e152d1d98c6149d4241c292bf21cbc9e8ab16f81a456ea1515d174f7f7d1e40`。

## Sheep.glb

[Quaternius 的 Farm Animal Pack](https://quaternius.com/packs/farmanimal.html) 使用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。原文件来自 [OpenGameArt 的 LowPoly Animated Farm Animal Pack](https://opengameart.org/content/lowpoly-animated-farm-animal-pack) 中的 `Blends/Sheep.blend`，同包提供 `License.txt` 和 `OBJ/Sheep.mtl`。

用 Blender 5.3.1 将网格做两级 Catmull–Clark 细分和平滑着色，按同包 MTL 的漫反射值恢复黑白材质，再导出 Y 轴朝上的 GLB。保留 24 个骨骼关节和原作者的 `Idle`、`WalkSlow`、`Walk`、`Run`、`Jump`、`Death` 六组骨骼动作。细分后的文件含 10,112 个三角面。文件 SHA-256 为 `c803acdfba9b2d6a1dacf6cb4ef6924b7c3a6427332098dbac179b22485f8e1f`。
