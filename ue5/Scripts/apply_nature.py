"""Apply the CC0 environment pass to an existing LinxunValley level."""
import pathlib,runpy,unreal as u
root=pathlib.Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir()))
base=runpy.run_path(str(root/'Scripts/build_scene.py'),run_name='linxun_base')
read,build,actor,log=[base[k] for k in ('read','build','actor','log')]
A,L,E,tools=[base[k] for k in ('A','L','E','tools')]
V,R=u.Vector,u.Rotator
N='/Game/Nature'
lib=u.MaterialEditingLibrary
data=read('Nature')
def texture(key):
    path=N+'/T_'+key
    if E.does_asset_exist(path):return E.load_asset(path)
    src=root/'BuildData'/'Haven'/(key+'.jpg')
    if not src.exists():src=root.parent/'assets/nature/trees'/(key+'.jpg')
    task=u.AssetImportTask()
    task.set_editor_properties(dict(filename=str(src),destination_path=N,automated=True,save=False,replace_existing=True))
    tools.import_asset_tasks([task])
    tx=task.get_objects()[0]
    assert E.rename_asset(tx.get_path_name(),path)
    if key.endswith(('nor_dx','Bark_n')):
        tx.set_editor_property('srgb',False)
        tx.set_editor_property('compression_settings',u.TextureCompressionSettings.TC_NORMALMAP)
        if key.endswith('Bark_n'):tx.set_editor_property('flip_green_channel',True)
    if key.endswith(('_Alpha','_a')):tx.set_editor_property('srgb',False)
    E.save_loaded_asset(tx,False)
    return tx

def make(name):
    path=N+'/M_'+name
    m=E.load_asset(path) if E.does_asset_exist(path) else tools.create_asset('M_'+name,N,u.Material,u.MaterialFactoryNew())
    lib.delete_all_material_expressions(m)
    m.set_editor_property('two_sided',True)
    if name in data['library'].values():m.set_editor_property('used_with_instanced_static_meshes',True)
    counter=[0]
    def expr(t,**props):
        i=counter[0];counter[0]+=1
        e=lib.create_material_expression(m,getattr(u,'MaterialExpression'+t),-2050+(i%7)*260,(i//7)*330)
        if props:e.set_editor_properties(props)
        return e
    def link(a,b,pin):
        a,out=a if isinstance(a,tuple) else (a,'')
        assert lib.connect_material_expressions(a,out,b,pin),(a,out,b,pin)
    def prop(a,key):
        a,out=a if isinstance(a,tuple) else (a,'')
        assert lib.connect_material_property(a,out,getattr(u.MaterialProperty,'MP_'+key)),key
    def scalar(n):return expr('Constant',r=n)
    def rgb(r,g,b):return expr('Constant3Vector',constant=u.LinearColor(r,g,b,1))
    def op(t,a,b):
        e=expr(t);link(a,e,'A');link(b,e,'B');return e
    def mul(a,b):return op('Multiply',a,b)
    def lerp(a,b,w):
        e=op('LinearInterpolate',a,b);link(w,e,'Alpha');return e
    def clamp(v):
        e=expr('Saturate');link(v,e,'');return e
    def uv(s):return expr('TextureCoordinate',u_tiling=s,v_tiling=s)
    def tex(key,coords=None):
        e=expr('TextureSample',texture=texture(key))
        if key.endswith(('nor_dx','Bark_n')):e.set_editor_property('sampler_type',u.MaterialSamplerType.SAMPLERTYPE_NORMAL)
        elif key.endswith(('_Alpha','_a')):e.set_editor_property('sampler_type',u.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
        if coords is not None:link(coords,e,'UVs')
        return e
    vert=expr('VertexColor')
    normal=None;rough=.82
    if name=='DistantTrees':
        tx=expr('TextureSample',texture=E.load_asset('/Game/Generated/canopy'))
        m.set_editor_property('blend_mode',u.BlendMode.BLEND_MASKED)
        m.set_editor_property('opacity_mask_clip_value',.29)
        pos=expr('WorldPosition')
        cam=expr('CameraPositionWS')
        near=clamp(mul(op('Subtract',op('Distance',pos,cam),scalar(10500)),scalar(.00022)))
        # Only the two dense groves have solid meshes at every trunk.
        masks=[]
        for x,y,z,r in [(168,516,28,212),(367,329,33,138)]:
            distance=op('Distance',pos,rgb(x*100,y*100,z*100))
            masks.append(clamp(mul(op('Subtract',distance,scalar(r*100)),scalar(.00065))))
        keep=op('Max',near,mul(*masks))
        prop(mul((tx,'A'),keep),'OPACITY_MASK')
        col=mul(mul(vert,tx),rgb(.94,1.31,1.24))
        prop(mul(col,scalar(.08)),'EMISSIVE_COLOR')
    elif name=='Valley':
        # Vertex red encodes the open meadow / woodland blend in terrain.js export.
        meadow=clamp(mul(op('Subtract',(vert,'R'),scalar(.078)),scalar(4.3)))
        forest=tex('forest_ground_04_Diffuse',uv(1.75))
        leaf=tex('leafy_grass_Diffuse',uv(1.1))
        rock=tex('rocky_terrain_02_Diffuse',uv(.53))
        slope=op('DotProduct',expr('VertexNormalWS'),rgb(0,0,1))
        steep=clamp(mul(op('Subtract',scalar(.95),slope),scalar(6.5)))
        interp=expr('VertexInterpolator');link(steep,interp,'')
        macro=tex('forest_ground_04_Diffuse',uv(.029))
        variation=op('Add',scalar(.66),mul((macro,'G'),scalar(2.4)))
        moss=mul(leaf,rgb(.52,1.03,.82))
        floor=mul(forest,rgb(.48,.91,.85))
        col=mul(lerp(lerp(floor,moss,meadow),rock,interp),variation)
        normal=lerp(tex('leafy_grass_nor_dx',uv(1.1)),tex('rocky_terrain_02_nor_dx',uv(.53)),interp)
    elif name in ['Utility','Apron']:
        pos=expr('WorldPosition')
        mask=expr('ComponentMask',r=True,g=True,b=False,a=False);link(pos,mask,'')
        coords=mul(mask,scalar(.0019))
        aggregate=tex('asphalt_02_Diffuse',coords)
        base=mul(vert,op('Add',scalar(.25),mul(aggregate,scalar(2.6))))
        paint=clamp(mul(op('Subtract',(vert,'R'),scalar(.39)),scalar(3.2)))
        col=lerp(base,vert,paint)
        normal=tex('asphalt_02_nor_dx',coords)
    elif name=='Road':
        col=lerp(mul(tex('asphalt_02_Diffuse',uv(2)),rgb(.55,.59,.63)),vert,clamp(mul((vert,'R'),scalar(1.45))))
        normal=tex('asphalt_02_nor_dx',uv(2))
    elif name=='Cottage':
        tiles=tex('clay_roof_tiles_02_Diffuse',uv(3.0))
        walls=tex('white_plaster_02_Diffuse',uv(2.0))
        warm=clamp(mul(op('Subtract',(vert,'R'),(vert,'G')),scalar(5.5)))
        col=mul(vert,mul(lerp(walls,tiles,warm),rgb(1.9,1.85,1.7)))
        normal=lerp(tex('white_plaster_02_nor_dx',uv(2)),tex('clay_roof_tiles_02_nor_dx',uv(3)),warm)
    elif name=='Lake':
        a=expr('Panner',speed_x=.026,speed_y=.009);link(uv(.32),a,'Coordinate')
        b=expr('Panner',speed_x=-.014,speed_y=.018);link(uv(.69),b,'Coordinate')
        wave=lerp(tex('asphalt_02_nor_dx',a),tex('asphalt_02_nor_dx',b),scalar(.48))
        normal=lerp(rgb(0,0,1),wave,scalar(.28))
        col=lerp(rgb(.009,.077,.085),rgb(.047,.208,.22),expr('Fresnel',exponent=2.2))
        rough=.19
    else:
        tree=name.startswith(('fir','pine','young'))
        leaf=name.endswith('Leaf') or name in ('fern_02','grass_medium_02')
        col=tex(name if tree else name+'_Diffuse')
        if leaf:
            alpha=('firLeaf' if name=='youngLeaf' else name)+'_a' if tree else name+'_Alpha'
            m.set_editor_property('blend_mode',u.BlendMode.BLEND_MASKED)
            m.set_editor_property('opacity_mask_clip_value',.31)
            prop((tex(alpha),'R'),'OPACITY_MASK')
            col=mul(col,rgb(.63,.98,.89))
            prop(mul(col,scalar(.105)),'EMISSIVE_COLOR')
        elif tree:normal=tex(name+'_n')
        else:normal=tex(name+'_nor_dx')
    prop(col,'BASE_COLOR');prop(scalar(rough),'ROUGHNESS')
    if normal:prop(normal,'NORMAL')
    assert E.save_loaded_asset(m,False)
    return m

def instanced(label,mesh,rows,distance,shadow):
    subsystem=u.get_engine_subsystem(u.SubobjectDataSubsystem)
    fn=u.SubobjectDataBlueprintFunctionLibrary
    a=actor(u.Actor,'Habitat_'+label,folder='Natural detail')
    def add(parent,cls):
        h,reason=subsystem.add_new_subobject(u.AddNewSubobjectParams(parent_handle=parent,new_class=cls))
        obj=fn.get_associated_object(fn.get_data(h))
        if not obj:raise RuntimeError(str(reason))
        return h,obj
    parent=subsystem.k2_gather_subobject_data_for_instance(a)[0]
    a.root_component.set_mobility(u.ComponentMobility.STATIC)
    _,c=add(parent,u.HierarchicalInstancedStaticMeshComponent)
    a.root_component.set_mobility(u.ComponentMobility.STATIC)
    c.set_mobility(u.ComponentMobility.STATIC)
    c.set_static_mesh(mesh)
    c.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
    c.set_cast_shadow(shadow)
    c.set_cull_distances(0,distance*100)
    ts=[u.Transform(location=V(x*100,y*100,z*100),rotation=R(0,0,angle),scale=V(scale,scale,high)) for x,y,z,angle,scale,high in rows]
    c.add_instances(ts,False,False,False)
    assert c.get_instance_count()==len(rows)
    log(label,len(rows))
def main():
    level='/Game/Maps/LinxunValley'
    assert L.load_level(level)
    assets=data['library']
    mats={n:make(n) for n in sorted(set(assets.values())|{'Valley','Lake','Road','Cottage','DistantTrees','Utility','Apron'})}
    log('nature materials ready')
    build.__globals__.update(G=N,mats=mats)
    for a in A.get_all_level_actors():
        label=a.get_actor_label()
        if label.startswith('Habitat_'):
            A.destroy_actor(a)
        elif label.startswith(('Valley_','Lodge_','AccessRoads','RiverAndLake','Forest_')):
            c=a.static_mesh_component
            if label.startswith('Forest_'):
                c.set_material(0,mats['DistantTrees'])
                c.set_cast_shadow(True)
                continue
            key='Valley' if label.startswith('Valley_') else 'Cottage' if label.startswith('Lodge_') else 'Road' if label=='AccessRoads' else 'Lake'
            c.set_material(0,mats[key])
        elif label=='Substation':
            a.static_mesh_component.set_material(0,mats['Utility'])
        elif label=='FlightStations':
            a.static_mesh_component.set_material(0,mats['Apron'])
        elif label=='Morning sun':
            a.set_actor_rotation(R(0,-31,-17),False)
            a.light_component.set_light_color(u.LinearColor(1,.94,.87,1))
            a.light_component.set_editor_property('dynamic_shadow_distance_movable_light',65000.)
        elif label=='Sky light':a.light_component.set_intensity(1.12)
        elif label=='Valley haze':
            fog=a.get_component_by_class(u.ExponentialHeightFogComponent)
            fog.set_editor_property('fog_density',.0028)
            fog.set_editor_property('fog_inscattering_luminance',u.LinearColor(.32,.49,.59,1))
    if not any(a.get_actor_label()=='Cumulus' for a in A.get_all_level_actors()):
        cloud=actor(u.VolumetricCloud,'Cumulus')
        component=cloud.get_component_by_class(u.VolumetricCloudComponent)
        component.set_editor_property('layer_bottom_altitude',1.8)
        component.set_editor_property('layer_height',3.2)
    for label,mat in assets.items():
        mesh=build(dict(name=label,mat=mat))
        tree=label.startswith('T')
        rows=data['instances']['Tree'+label[1] if tree else label]
        dist=175 if tree else 60 if mat=='grass_medium_02' else 95 if mat=='fern_02' else 1150 if mat=='rock_face_01' else 340
        instanced(label,mesh,rows,dist,mat!='grass_medium_02')
    assert L.save_current_level()
    log('Nature saved',len(A.get_all_level_actors()))
main()
