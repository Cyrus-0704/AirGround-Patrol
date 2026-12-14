"""Author the project's original aircraft and village models in Blender, export embedded GLB."""
import math
from pathlib import Path
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1] / "assets/nature"
ROOT.mkdir(exist_ok=True, parents=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)


def material(name, hex_color, metal=0.0, rough=.5):
    m = bpy.data.materials.new(name)
    color = [((int(hex_color[i:i+2], 16)/255 + .055)/1.055)**2.4 for i in (0, 2, 4)] + [1]
    m.diffuse_color = color
    m.metallic = metal
    m.roughness = rough
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = rough
    return m


def finish(obj, mat, bevel=0):
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new("Edge roll", "BEVEL")
        mod.width, mod.segments = bevel, 3
        bpy.ops.object.modifier_apply(modifier=mod.name)
        for poly in obj.data.polygons:
            poly.use_smooth = poly.area < bevel * 2
        normals = obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
        bpy.ops.object.modifier_apply(modifier=normals.name)
    return obj


def box(pos, size, mat, bevel=0, rotation=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    obj = bpy.context.object
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler = rotation
    return finish(obj, mat, bevel)


def tube(a, b, r, mat, vertices=16, bevel=0):
    a, b = Vector(a), Vector(b)
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=r, depth=(a-b).length, location=(a+b)*.5)
    obj = bpy.context.object
    obj.rotation_euler = (b-a).to_track_quat('Z','Y').to_euler()
    return finish(obj, mat, bevel)


def export(name):
    # Merge components by material before shipping to the browser.
    objects = list(bpy.context.scene.objects)
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    body = bpy.context.object
    bpy.context.scene.cursor.location = (0,0,0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    body.name = name
    bpy.ops.export_scene.gltf(filepath=str(ROOT/(name+".glb")), export_format="GLB",
                              export_yup=True, use_selection=True, export_animations=False)
    bpy.ops.object.delete(use_global=False)


shell = material("Ceramic", "e5e7df", .25, .28)
dark = material("Graphite", "242d33", .32, .37)
rubber = material("Feet", "12171a", .04, .82)
metal = material("Machined", "7f919c", .67, .31)
optics = material("Coated glass", "133a57", .45, .12)
accent = material("Aircraft marking", "47e5ca", .08, .28)
# Facing Blender +Y maps to Three.js -Z.
box((0,0,.02),(1.17,1.79,.55),dark,.195)
box((0,.082,.235),(1.14,1.65,.355),shell,.162)
box((0,-.235,.37),(.84,1.14,.164),metal,.06)
box((0,-.235,.385),(.77,1.04,.157),dark,.047)
box((0,-.50,.465),(.48,.07,.011),accent,.005)
box((0,-.88,.03),(.9,.064,.243),rubber,.024)
for x in [-.29,-.17,-.05,.07,.19,.31]:
    box((x,-.919,.027),(.044,.022,.17),metal,.006)
tube((0,.41,.36),(0,.41,.54),.169,metal,24,.015)
tube((0,.41,.534),(0,.41,.596),.172,shell,24,.018)
for k in (-1,1):
    for y in (-.57,.58):
        top=(k*.407,y,-.12)
        bottom=(k*.798,y,-.565)
        tube(top,bottom,.054,dark)
        tube((k*.75,y,-.505),bottom,.071,metal)
    tube((k*.798,-.80,-.563),(k*.798,.86,-.563),.063,rubber,16,.032)
    for y in (-.68,.68):
        box((k*.798,y,-.60),(.164,.222,.084),rubber,.036)
    for n in range(8):
        box((k*.570,-.33+n*.079,.092),(.034,.034,.146),rubber,.012,(.27,0,0))
    tube((k*.36,.862,.093),(k*.36,.928,.093),.092,rubber,24)
    tube((k*.36,.926,.093),(k*.36,.939,.093),.066,optics,24)
    for t in (-1,1):
        x, y = k*1.55, t*1.29
        tube((.39*k,.40*t,0),(x,y,.15),.099,dark,16)
        tube((.4*k,.41*t,.001),(.76*k,.683*t,.049),.127,metal,16,.021)
        tube((1.366*k,1.15*t,.125),(x,y,.15),.113,shell,16,.015)
        tube((x,y,-.044),(x,y,.238),.18,dark,24,.032)
        tube((x,y,.10),(x,y,.159),.185,accent,24,.012)
        tube((x,y,.22),(x,y,.30),.154,metal,24,.014)
        tube((x,y,.30),(x,y,.38),.071,dark,20,.032)
        for i in range(6):
            a = i*math.pi/3
            u,v=x+.121*math.sin(a),y+.121*math.cos(a)
            tube((u,v,.298),(u,v,.309),.016,rubber,6)
    tube((k*.471,-.602,.174),(k*.575,-.724,.521),.023,dark,10)
    tube((k*.575,-.724,.48),(k*.575,-.724,.638),.029,rubber,10)
tube((0,.621,-.131),(0,.621,-.292),.18,metal,24,.012)
box((0,.725,-.365),(.485,.40,.346),dark,.098)
tube((0,.886,-.365),(0,1.005,-.365),.16,metal,32,.014)
tube((0,.991,-.365),(0,1.05,-.365),.151,rubber,32,.008)
tube((0,1.05,-.365),(0,1.064,-.365),.121,optics,32)
export("aircraft")

stucco = material("Lime plaster", "e4dbbf")
roof = material("Roof tiles", "86503a", .06, .81)
timber = material("Timber", "63432d", .02, .86)
stone = material("Field stone", "776e62")
window = material("Windows", "344b54", .06,.31)
box((0,0,1.6),(10,7,3.4),stucco)
box((0,0,-.24),(10.22,7.22,1.26),stone)
for end in (-1,1):
    x=end*5.002
    g = bpy.data.meshes.new("Gable")
    g.from_pydata([(x,-3.5,3.28),(x,0,5.36),(x,3.5,3.28)], [], [(0,1,2),(0,2,1)])
    g.materials.append(stucco)
    bpy.context.collection.objects.link(bpy.data.objects.new("Gable",g))
    box((0,end*2.02,4.15),(11.3,4.84,.21),roof,rotation=(-end*.535,0,0))
    box((0,end*3.98,2.91),(11.4,.18,.24),timber)
    for n in range(-4,5,2):
        if n==0:
            box((n,end*3.53,1.31),(1.28,.1,2.32),timber)
            box((n,end*3.89,.29),(1.67,.79,.24),stone)
        else:
            box((n,end*3.53,1.82),(1.24,.08,1.33),window)
            box((n,end*3.588,1.82),(.065,.05,1.31),timber)
            box((n,end*3.588,1.82),(1.27,.05,.055),timber)
    for y in (-1.7,1.7):
        box((end*5.01,y,1.82),(.06,1.44,1.36),window)
    for i in range(11):
        box((0,end*(.16+i*.37),5.365-i*.219),(11.31,.06,.063),roof)
tube((-5.71,0,5.4),(5.71,0,5.4),.137,roof,8)
box((3.12,.8,5.0),(.62,.62,2.34),stone)
box((3.12,.8,6.21),(.78,.78,.14),timber)
export("cottage")
