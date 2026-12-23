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
    if key.endswith(('_Alpha','_a','_alpha')):tx.set_editor_property('srgb',False)
    E.save_loaded_asset(tx,False)
    return tx

def make(name):
    path=N+'/M_'+name
    m=E.load_asset(path) if E.does_asset_exist(path) else tools.create_asset('M_'+name,N,u.Material,u.MaterialFactoryNew())
    lib.delete_all_material_expressions(m)
    m.set_editor_property('two_sided',True)
    if name in data['library'].values() or name.startswith(('Pine','Fir')):m.set_editor_property('used_with_instanced_static_meshes',True)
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
        elif key.endswith(('_Alpha','_a','_alpha')):e.set_editor_property('sampler_type',u.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR)
        if coords is not None:link(coords,e,'UVs')
        return e
    vert=expr('VertexColor')
    normal=None;rough=.82
    if name=='Sweep':
        m.set_editor_property('blend_mode',u.BlendMode.BLEND_TRANSLUCENT)
        m.set_editor_property('shading_model',u.MaterialShadingModel.MSM_UNLIT)
        prop(clamp(mul((vert,'R'),scalar(2.45))),'OPACITY')
        prop(lerp(rgb(.012,.017,.024),rgb(.47,.26,.04),(vert,'G')),'EMISSIVE_COLOR')
        assert E.save_loaded_asset(m,False)
        return m
    if name=='Ridge':
        stone=tex('rocky_terrain_02_Diffuse',uv(.32))
        fade=lerp(rgb(.048,.094,.084),rgb(.34,.32,.28),(vert,'R'))
        col=lerp(mul(stone,mul(fade,scalar(3.2))),rgb(.74,.82,.86),(vert,'G'))
        normal=tex('rocky_terrain_02_nor_dx',uv(.32))
    elif name=='Metalwork':
        col=mul(vert,scalar(.72));rough=.44
        prop(scalar(.39),'METALLIC')
    elif name=='Airframe':
        col=mul(vert,rgb(.48,.52,.56))
        rough=.39
        prop(scalar(.24),'METALLIC')
    elif name=='AlpineWater':
        # Intersecting wave trains. Use two different frequencies and directions.
        def train(scale,vx,vy):
            p=expr('Panner',speed_x=vx,speed_y=vy)
            link(uv(scale),p,'Coordinate')
            return tex('rocky_terrain_02_nor_dx',p)
        wave=lerp(train(.92,.032,.009),train(.41,-.016,.031),scalar(.47))
        normal=lerp(rgb(0,0,1),wave,scalar(.34))
        bottom=lerp(rgb(.105,.142,.094),rgb(.018,.122,.115),(vert,'G'))
        deep=lerp(rgb(.003,.035,.048),rgb(.006,.074,.086),(vert,'B'))
        col=lerp(bottom,deep,(vert,'R'))
        rough=.18
        prop(scalar(.32),'SPECULAR')
    elif name in ('FirCrown','PineCrown','FirWood','PineWood'):
        tree='pine_tree_01' if name.startswith('Pine') else 'fir_tree_01'
        variation=lerp(rgb(.52,.67,.67),rgb(1.05,1.02,.85),expr('PerInstanceRandom'))
        if name.endswith('Wood'):
            col=mul(tex(tree+'_bark_diff'),rgb(.8,.76,.72))
            normal=tex(tree+'_bark_nor_dx')
        else:
            m.set_editor_property('blend_mode',u.BlendMode.BLEND_MASKED)
            m.set_editor_property('opacity_mask_clip_value',.22)
            m.set_editor_property('dithered_lod_transition',True)
            far=(vert,'B')
            atlas=expr('TextureSample',texture=E.load_asset('/Game/Generated/canopy'))
            spray=tex(tree+'_twig_diff')
            mask=tex(tree+'_twig_alpha')
            prop(lerp((mask,'R'),(atlas,'A'),far),'OPACITY_MASK')
            twig=mul(mul(spray,(vert,'R')),rgb(.62,.85,.67))
            col=mul(variation,lerp(twig,mul(atlas,rgb(.64,.83,.83)),far))
            prop(mul(col,scalar(.19)),'EMISSIVE_COLOR')
    elif name in ('DistantTrees','Grove'):
        # Backwards compatibility for older generated assets. Never cut holes near the camera.
        atlas=expr('TextureSample',texture=E.load_asset('/Game/Generated/canopy'))
        m.set_editor_property('blend_mode',u.BlendMode.BLEND_MASKED)
        m.set_editor_property('opacity_mask_clip_value',.24)
        prop((atlas,'A'),'OPACITY_MASK')
        col=mul(vert,atlas)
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
        broad=tex('rocky_terrain_02_Diffuse',uv(.013))
        erosion=clamp(mul(op('Subtract',(broad,'R'),scalar(.085)),scalar(4.5)))
        interp=clamp(op('Add',interp,mul(erosion,scalar(.44))))
        variation=op('Add',scalar(.66),mul((macro,'G'),scalar(2.4)))
        moss=mul(leaf,rgb(.47,.85,.77))
        floor=mul(forest,rgb(.3,.64,.65))
        rock=mul(rock,rgb(.58,.65,.71))
        col=mul(lerp(lerp(floor,moss,meadow),rock,interp),variation)
        col=mul(col,lerp(rgb(.69,.78,.85),rgb(1.09,1.02,.92),erosion))
        normal=lerp(tex('leafy_grass_nor_dx',uv(1.1)),tex('rocky_terrain_02_nor_dx',uv(.53)),interp)
    elif name in ['Utility','Apron']:
        pos=expr('WorldPosition')
        mask=expr('ComponentMask',r=True,g=True,b=False,a=False);link(pos,mask,'')
        coords=mul(mask,scalar(.0019))
        aggregate=tex('asphalt_02_Diffuse',coords)
        base=mul(vert,op('Add',scalar(.25),mul(aggregate,scalar(2.6))))
        paint=clamp(mul(op('Subtract',(vert,'R'),scalar(.39)),scalar(3.2)))
        worn=mul(vert,op('Add',scalar(.76),mul(aggregate,scalar(.72))))
        col=lerp(base,worn,paint)
        prop(mul(vert,mul(paint,scalar(.10))),'EMISSIVE_COLOR')
        normal=tex('asphalt_02_nor_dx',coords)
    elif name=='Road':
        col=lerp(mul(tex('asphalt_02_Diffuse',uv(2)),rgb(.55,.59,.63)),vert,clamp(mul((vert,'R'),scalar(1.45))))
        normal=tex('asphalt_02_nor_dx',uv(2))
    elif name=='Cottage':
        tiles=tex('clay_roof_tiles_02_Diffuse',uv(3.0))
        walls=tex('white_plaster_02_Diffuse',uv(2.0))
        warm=clamp(mul(op('Subtract',(vert,'R'),(vert,'G')),scalar(5.5)))
        col=mul(vert,mul(lerp(walls,tiles,warm),rgb(1.36,1.52,1.68)))
        normal=lerp(rgb(0,0,1),tex('clay_roof_tiles_02_nor_dx',uv(3)),warm)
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
            prop(mul(col,scalar(.135)),'EMISSIVE_COLOR')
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
def conifer(kind,mats):
    asset='SM_Conifer'+kind
    path=N+'/'+asset
    if E.does_asset_exist(path):return E.load_asset(path)
    lods=[]
    for level in read('Conifer'+kind):
        dm=u.DynamicMesh()
        dm.enable_material_i_ds()
        for slot,raw in enumerate(level):
            b=u.GeometryScriptSimpleMeshBuffers()
            b.vertices=[V(x*100,y*100,z*100) for x,y,z,*_ in raw['v']]
            b.triangles=[u.IntVector(*t) for t in raw['t']]
            b.vertex_colors=[u.LinearColor(*v[3:6],1) for v in raw['v']]
            b.uv0=[u.Vector2D(*v[6:]) for v in raw['v']]
            dm.append_buffers_to_mesh(b,slot)
        lods.append(dm)
    opt=u.GeometryScriptCreateNewStaticMeshAssetOptions()
    opt.enable_recompute_normals=True
    opt.enable_recompute_tangents=True
    opt.enable_collision=False
    sm,_=u.GeometryScript_NewAssetUtils.create_new_static_mesh_asset_from_mesh_lods(lods,path,opt)
    assert sm and sm.get_num_lods()==4
    species='Pine' if int(kind)>=6 else 'Fir'
    for i,part in enumerate(['Wood','Crown']):sm.set_material(i,mats[species+part])
    edit=u.get_editor_subsystem(u.StaticMeshEditorSubsystem) or u.StaticMeshEditorSubsystem()
    for i in range(1,4):
        reduction=edit.get_lod_reduction_settings(sm,i)
        reduction.set_editor_properties(dict(percent_triangles=1.,percent_vertices=1.,base_lod_model=i))
        edit.set_lod_reduction_settings(sm,i,reduction)
    assert edit.set_lod_screen_sizes(sm,[1,.42,.18,.082])
    log('LOD',asset,[(sm.get_num_sections(i),sm.get_num_triangles(i)) for i in range(4)])
    assert sm.get_num_triangles(3)<=20 and all(sm.get_num_sections(i)==2 for i in range(4))
    assert E.save_loaded_asset(sm,False)
    return sm

def main():
    level='/Game/Maps/LinxunValley'
    assert L.load_level(level)
    assets=data['library']
    mats={n:make(n) for n in sorted(set(assets.values())|set(data['extras'].values())|{'Airframe','Sweep','PineCrown','PineWood','FirCrown','FirWood'}|{'Valley','Lake','Road','Cottage','DistantTrees','Utility','Apron'})}
    log('nature materials ready')
    build.__globals__.update(G=N,mats=mats)
    sweep=build(dict(name='RotorSweep',mat='Sweep'))
    for a in A.get_all_level_actors():
        label=a.get_actor_label()
        if label.startswith(('Habitat_','Vista_')):
            A.destroy_actor(a)
        elif label.startswith('UAV-') and '_Rotor' in label:
            rule=u.AttachmentRule.KEEP_RELATIVE
            disk=actor(u.StaticMeshActor,'Vista_Sweep_'+label,folder='Fleet')
            disk.set_mobility(u.ComponentMobility.MOVABLE)
            disk.static_mesh_component.set_static_mesh(sweep)
            disk.static_mesh_component.set_cast_shadow(False)
            disk.static_mesh_component.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
            disk.set_actor_hidden_in_game(True)
            assert disk.attach_to_actor(a.get_attach_parent_actor(),'None',rule,rule,rule,False)
            disk.set_actor_relative_location(a.root_component.get_editor_property('relative_location'),False,True)
        elif label.startswith('UAV-') and len(label)==6 and isinstance(a,u.StaticMeshActor):
            a.static_mesh_component.set_material(0,mats['Airframe'])
        elif label=='RiverAndLake':
            a.set_actor_hidden_in_game(True)
            a.static_mesh_component.set_visibility(False)
        elif label.startswith(('Valley_','Lodge_','AccessRoads','Forest_')):
            c=a.static_mesh_component
            if label.startswith('Forest_'):
                c.set_visibility(False)
                a.set_actor_hidden_in_game(True)
                continue
            key='Valley' if label.startswith('Valley_') else 'Cottage' if label.startswith('Lodge_') else 'Road'
            c.set_material(0,mats[key])
        elif label=='Substation':
            a.static_mesh_component.set_material(0,mats['Utility'])
        elif label=='FlightStations':
            a.static_mesh_component.set_material(0,mats['Apron'])
        elif label=='Morning sun':
            a.set_actor_rotation(R(0,-32,-12),False)
            a.light_component.set_light_color(u.LinearColor(1,.912,.807,1))
            a.light_component.set_editor_property('dynamic_shadow_distance_movable_light',65000.)
        elif label=='Sky light':a.light_component.set_intensity(1.62)
        elif label=='Valley haze':
            fog=a.get_component_by_class(u.ExponentialHeightFogComponent)
            fog.set_editor_property('fog_density',.0032)
            fog.set_editor_property('fog_inscattering_luminance',u.LinearColor(.32,.49,.59,1))
    if not any(a.get_actor_label()=='Cumulus' for a in A.get_all_level_actors()):
        cloud=actor(u.VolumetricCloud,'Cumulus')
        component=cloud.get_component_by_class(u.VolumetricCloudComponent)
        component.set_editor_property('layer_bottom_altitude',1.8)
        component.set_editor_property('layer_height',3.2)
    for label,mat in data['extras'].items():
        mesh=build(dict(name=label,mat=mat))
        a=actor(u.StaticMeshActor,'Vista_'+label,folder='Landscape detail')
        a.static_mesh_component.set_static_mesh(mesh)
        a.static_mesh_component.set_cast_shadow(mat=='Metalwork')
    for kind,rows in data['forest'].items():
        instanced('Conifer'+kind,conifer(kind,mats),rows,0,True)
    for label,mat in assets.items():
        if label.startswith(('T','Grove')):continue
        mesh=build(dict(name=label,mat=mat))
        rows=data['instances'][label]
        dist=60 if mat=='grass_medium_02' else 95 if mat=='fern_02' else 1150 if mat=='rock_face_01' else 340
        instanced(label,mesh,rows,dist,mat!='grass_medium_02')
    assert L.save_current_level()
    log('Nature saved',len(A.get_all_level_actors()))
main()
