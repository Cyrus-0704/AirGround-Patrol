"""Bake Poly Haven LOD1 fir models as a four-species, three-elevation view atlas."""
from pathlib import Path
import math
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
world = bpy.context.scene
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
world.render.engine = "CYCLES"
world.render.threads_mode = "FIXED"
world.render.threads = 6
world.render.film_transparent = True
world.render.image_settings.file_format = "PNG"
world.render.image_settings.color_mode = "RGBA"
world.render.resolution_percentage = 100
world.cycles.samples = 8
world.cycles.max_bounces = 2
world.cycles.transparent_max_bounces = 18
world.cycles.use_denoising = False
world.view_settings.view_transform = "AgX"
world.view_settings.look = "AgX - Medium High Contrast"
world.view_settings.exposure = 0.4
world.world.use_nodes = True
background = world.world.node_tree.nodes.get("Background")
background.inputs[0].default_value = (0.78, 0.9, 1.0, 1.0)
background.inputs[1].default_value = 0.88
bpy.ops.object.light_add(type="SUN", location=(-12, -7, 15))
sun = bpy.context.object
sun.rotation_euler = Vector((0.62, 0.37, -1.0)).to_track_quat("-Z", "Y").to_euler()
sun.data.energy = 3.3
sun.data.angle = math.radians(9)
sun.data.color = (1, .89, .72)
bpy.ops.object.camera_add(location=(0, -30, 0), rotation=(math.pi/2, 0, 0))
world.camera = bpy.context.object
world.camera.data.type = "ORTHO"
world.camera.data.ortho_scale = 4
world.render.resolution_x = 2048
world.render.resolution_y = 1536
# Fit each tree inside one tile. Three elevations keep the silhouette readable overhead.
for column, (kind, suffix) in enumerate([
        ("fir_tree_01", "a"), ("fir_tree_01", "b"),
        ("fir_tree_01", "c"), ("fir_sapling_medium", "a")]):
    path = ROOT / ".work" / "nature" / kind / (kind + ".blend")
    with bpy.data.libraries.load(str(path)) as (_, targets):
        targets.objects = [f"{kind}_{suffix}_LOD1"]
    tree = targets.objects[0]
    scene = bpy.context.scene.collection
    for row, elevation in enumerate((0, 36, 75)):
        ob = tree.copy()
        scene.objects.link(ob)
        ob.hide_viewport = False
        ob.hide_render = False
        ob.hide_set(False)
        ob.location = (0, 0, 0)
        ob.rotation_euler = (0, 0, 0)
        bpy.context.view_layer.update()
        scale = .93 / ob.dimensions.z
        ob.scale *= scale
        ob.rotation_euler.x = math.radians(elevation)
        bpy.context.view_layer.update()
        center = ob.matrix_world @ (sum((Vector(v) for v in ob.bound_box),Vector()) / 8)
        ob.location = Vector((column - 1.5, 0, 1 - row)) - center
world.render.filepath = str(ROOT / "assets/nature/firs.png")
bpy.ops.render.render(write_still=True)

# A strip of scanned grass clumps for the foreground around the landing pads.
for ob in list(world.objects):
    if ob.type == 'MESH':
        bpy.data.objects.remove(ob, do_unlink=True)
kind = "grass_medium_01"
path = ROOT / ".work" / "nature" / kind / (kind + ".blend")
with bpy.data.libraries.load(str(path)) as (_, targets):
    targets.objects = [f"{kind}_{suffix}_LOD0" for suffix in ("large_a", "large_b", "tall_a", "mid_b")]
for i, ob in enumerate(targets.objects):
    world.collection.objects.link(ob)
    ob.hide_viewport = ob.hide_render = False
    ob.hide_set(False)
    ob.location = (0, 0, 0)
    bpy.context.view_layer.update()
    ob.scale *= .94 / max(ob.dimensions)
    bpy.context.view_layer.update()
    center = ob.matrix_world @ (sum((Vector(v) for v in ob.bound_box),Vector()) / 8)
    ob.location = Vector((i - 1.5,0,0)) - center
world.render.resolution_x = 1024
world.render.resolution_y = 256
world.render.filepath = str(ROOT / "assets/nature/grass.png")
bpy.ops.render.render(write_still=True)
