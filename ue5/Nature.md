# 林巡山谷场景素材

[原版巡航截图](BeforeNature.png) · [新版巡航截图](Patrol.png) · [起降场截图](Apron.png)

## 来源

本次下载的 14 组素材来自 Poly Haven，按 [CC0](https://polyhaven.com/license) 提供。项目内的 UE 资产存放在 Content/Nature。下列链接指向各自的原始素材、作者和其他分辨率。

| 位置 | 使用的素材 |
|---|---|
| 林下和基地周边 | [Fern 02](https://polyhaven.com/a/fern_02)、[Grass Medium 02](https://polyhaven.com/a/grass_medium_02) |
| 河岸、湖岸和山坡 | [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)、[Rock Face 01](https://polyhaven.com/a/rock_face_01)、[Boulder 01](https://polyhaven.com/a/boulder_01) |
| 谷地与山体 | [Forest Ground 04](https://polyhaven.com/a/forest_ground_04)、[Leafy Grass](https://polyhaven.com/a/leafy_grass)、[Rocky Terrain 02](https://polyhaven.com/a/rocky_terrain_02) |
| 村屋、道路与起降坪 | [Clay Roof Tiles 02](https://polyhaven.com/a/clay_roof_tiles_02)、[White Plaster 02](https://polyhaven.com/a/white_plaster_02)、[Asphalt 02](https://polyhaven.com/a/asphalt_02) |
| 维护设施 | [Concrete Road Barrier](https://polyhaven.com/a/concrete_road_barrier)、[Power Box 01](https://polyhaven.com/a/power_box_01)、[Portable Generator](https://polyhaven.com/a/portable_generator) |

三维树木来自仓库自带的 [linxun-forest.glb](../assets/nature/trees/linxun-forest.glb) 中的 T2、T4、T8，沿用[原作说明和许可](../docs/素材与软件来源.md)。原有无人机的 CC BY 4.0 署名仍须随项目保留。

## 性能和范围

重点林区在森林基地与东北出发航段。14,972 棵树使用分开的树干和树冠实例，其他地区使用抽样近景增强。为节省显存使用 1K 材质和按距离裁剪的分层实例。草丛只在基地附近密集布置，远处仍会看到简化植被。湖面采用两层平移法线，水体轮廓沿用原地形。原 Web 版和传给 AI 的视频没有换用这些材质。

## 重建

打开已提交的工程不需要下载。完整重建见 [README](README.md)。获取源素材时使用 Python 3 标准库向 Poly Haven 查询 1K 文件列表，按文件大小和发布方提供的 MD5 核对下载完整性。源文件缓存位于 BuildData/Haven。导出脚本使用 Node.js 和仓库自带的 Three.js 加载 glTF。若替换源网格或纹理，重建前请在工程外保留备份，使用不含旧 Content/Nature 的干净副本。不要同时在编辑器中打开关卡并运行重建脚本。
