# 林巡山谷场景素材

[原版巡航截图](../docs/images/BeforeNature.png) · [新版巡航截图](../docs/images/Patrol.png) · [起降场截图](../docs/images/Apron.png)

## 来源

下列素材来自 Poly Haven，按 [CC0](https://polyhaven.com/license) 提供。项目内的 UE 资产存放在 Content/Nature。下列链接指向各自的原始素材、作者和其他分辨率。

| 位置 | 使用的素材 |
|---|---|
| 山谷针叶林 | [Fir Tree 01](https://polyhaven.com/a/fir_tree_01)、[Pine Tree 01](https://polyhaven.com/a/pine_tree_01) |
| 林下和基地周边 | [Fern 02](https://polyhaven.com/a/fern_02)、[Grass Medium 02](https://polyhaven.com/a/grass_medium_02) |
| 河岸、湖岸和山坡 | [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)、[Rock Face 01](https://polyhaven.com/a/rock_face_01)、[Boulder 01](https://polyhaven.com/a/boulder_01) |
| 谷地与山体 | [Forest Ground 04](https://polyhaven.com/a/forest_ground_04)、[Leafy Grass](https://polyhaven.com/a/leafy_grass)、[Rocky Terrain 02](https://polyhaven.com/a/rocky_terrain_02) |
| 村屋、道路与起降坪 | [Clay Roof Tiles 02](https://polyhaven.com/a/clay_roof_tiles_02)、[White Plaster 02](https://polyhaven.com/a/white_plaster_02)、[Asphalt 02](https://polyhaven.com/a/asphalt_02) |
| 维护设施 | [Concrete Road Barrier](https://polyhaven.com/a/concrete_road_barrier)、[Power Box 01](https://polyhaven.com/a/power_box_01)、[Portable Generator](https://polyhaven.com/a/portable_generator) |

仓库自带的 [linxun-forest.glb](../assets/nature/trees/linxun-forest.glb) 沿用[原作说明和许可](../docs/素材与软件来源.md)。原有无人机的 CC BY 4.0 署名仍须随项目保留。

## 性能和范围

针叶林采用六种树型，每种包含四级细节。飞行台和设备相机均渲染 UE 关卡。Three.js 兼容入口仍使用原网页素材。

## 重建

直接打开已提交的工程无需重新下载模型。完整重建见 [README](README.md)。下载脚本获取环境素材与 2K 针叶树源文件，按大小和发布方提供的 MD5 核对下载完整性。源文件缓存位于 BuildData/Haven。树模简化脚本需要 NumPy 和 fast-simplification。若替换源网格或纹理，重建前请在工程外保留备份，使用不含旧 Content/Nature 的干净副本。不要同时在编辑器中打开关卡并运行重建脚本。
