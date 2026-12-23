"""Build the Linxun map with UE 5.9 Python and Geometry Script."""
import json, math, os, pathlib, traceback
import unreal as u
P=pathlib.Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir()))
DATA=P/'BuildData'
G='/Game/Generated'
V,R=u.Vector,u.Rotator
E=u.EditorAssetLibrary
A=u.get_editor_subsystem(u.EditorActorSubsystem)
L=u.get_editor_subsystem(u.LevelEditorSubsystem)
tools=u.AssetToolsHelpers.get_asset_tools()
def read(name):
    return json.loads((DATA/(name+'.json')).read_text(encoding='utf8'))
scene=read('scene')
def log(*args):u.log('LINXUN '+' '.join(map(str,args)))
def actor(cls,label,xyz=(0,0,0),rot=(0,0,0),folder='Environment'):
    a=A.spawn_actor_from_class(cls,V(*(x*100 for x in xyz)),R(*rot))
    if not a:raise RuntimeError(label)
    a.set_actor_label(label)
    a.set_folder_path(folder)
    return a
def texture(name):
    path=G+'/'+name
    if E.does_asset_exist(path):return E.load_asset(path)
    task=u.AssetImportTask()
    src=P.parent/'assets'/'nature'/('trees/canopy.png' if name=='canopy' else name+'.jpg')
    task.set_editor_properties(dict(filename=str(src),destination_path=G,automated=True,save=True,replace_existing=True))
    tools.import_asset_tasks([task])
    tex=E.load_asset(path)
    if not tex:raise RuntimeError(str(src))
    return tex
def material(name):
    path=G+'/M_'+name
    if E.does_asset_exist(path):return E.load_asset(path)
    m=tools.create_asset('M_'+name,G,u.Material,u.MaterialFactoryNew())
    m.set_editor_property('two_sided',True)
    lib=u.MaterialEditingLibrary
    def expr(kind,x,y):return lib.create_material_expression(m,getattr(u,'MaterialExpression'+kind),x,y)
    def prop(node,output,dest):
        assert lib.connect_material_property(node,output,getattr(u.MaterialProperty,'MP_'+dest)),dest
    def connect(a,b,port,channel=''):
        assert lib.connect_material_expressions(a,channel,b,port),port
    color=expr('VertexColor',-820,0)
    if name in ['Canopy','Ground']:
        tex=expr('TextureSample',-830,210)
        tex.set_editor_property('texture',texture('canopy' if name=='Canopy' else 'aerial_grass_rock'))
        mul=expr('Multiply',-520,0)
        connect(color,mul,'A');connect(tex,mul,'B','RGB')
        if name=='Canopy':
            m.set_editor_property('blend_mode',u.BlendMode.BLEND_MASKED)
            m.set_editor_property('opacity_mask_clip_value',.24)
            prop(tex,'A','OPACITY_MASK')
        gain=expr('Multiply',-300,0)
        gain.set_editor_property('const_b',2.1 if name=='Canopy' else 2.7)
        connect(mul,gain,'A')
        color=gain
    prop(color,'','BASE_COLOR')
    rough=expr('Constant',-240,310)
    rough.set_editor_property('r',.23 if name=='Water' else .76)
    prop(rough,'','ROUGHNESS')
    if name=='Water':
        noise=expr('TextureSample',-860,530)
        noise.set_editor_property('texture',texture('rock_face_03'))
        pan=expr('Panner',-1100,530)
        pan.set_editor_properties(dict(speed_x=.007,speed_y=.014))
        connect(pan,noise,'UVs')
        f=expr('Multiply',-540,520);connect(noise,f,'A','R');f.set_editor_property('const_b',.11)
        prop(f,'','EMISSIVE_COLOR')
    # The editor compiles these graphs on first launch.
    assert E.save_loaded_asset(m,False)
    return m
def build(part):
    name=part['name']
    path=G+'/SM_'+name
    if E.does_asset_exist(path):return E.load_asset(path)
    data=read(name)
    b=u.GeometryScriptSimpleMeshBuffers()
    v=data['v']
    # Rotate the glTF forward axis (-south) onto the UE actor's local +X.
    if name in ('Aircraft','Rover'):
        b.vertices=[V(-p[1]*100,p[0]*100,p[2]*100) for p in v]
    else:b.vertices=[V(p[0]*100,p[1]*100,p[2]*100) for p in v]
    b.triangles=[u.IntVector(*t) for t in data['t']]
    b.vertex_colors=[u.LinearColor(*p[3:6],1) for p in v]
    b.uv0=[u.Vector2D(*p[6:8]) for p in v]
    dm=u.DynamicMesh()
    dm.append_buffers_to_mesh(b)
    if dm.get_triangle_count()<.99*len(data['t']):raise ValueError(name)
    opt=u.GeometryScriptCreateNewStaticMeshAssetOptions()
    opt.enable_recompute_normals=True
    opt.enable_recompute_tangents=True
    opt.enable_collision=part['mat']=='Ground'
    if opt.enable_collision:opt.collision_mode=u.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE
    mesh,outcome=u.GeometryScript_NewAssetUtils.create_new_static_mesh_asset_from_mesh(dm,path,opt)
    if not mesh:raise ValueError((name,outcome))
    mesh.set_material(0,mats[part['mat']])
    assert E.save_loaded_asset(mesh,False)
    return mesh
def static(name,label,loc=(0,0,0),yaw=0,folder='Structures',mobile=False):
    a=actor(u.StaticMeshActor,label,loc,(0,0,yaw),folder)
    if mobile:a.set_mobility(u.ComponentMobility.MOVABLE)
    c=a.static_mesh_component
    c.set_static_mesh(meshes[name])
    if name.startswith('Forest'):c.set_cast_shadow(False)
    return a
def animate(seq,a,poses,step):
    binding=seq.add_possessable(a)
    section=binding.add_track(u.MovieScene3DTransformTrack).add_section()
    section.set_range(0,end+1)
    channels=section.get_all_channels()
    for i,p in enumerate(poses):
        frame=u.FrameNumber(i*step)
        for c,val in zip(channels,p):
            c.add_key(frame,float(val),interpolation=u.MovieSceneKeyInterpolation.LINEAR)
    for c in channels[6:]:c.set_default(1.)
    return binding
def camera_pose(p):
    x,y,z,roll,pitch,yaw=p
    r=math.radians(yaw)
    return [(x-12*math.cos(r))*100,(y-12*math.sin(r))*100,(z+5.1)*100,0,-15,yaw]
def main():
    global mats,meshes,end
    level='/Game/Maps/LinxunValley'
    if E.does_asset_exist(level):raise RuntimeError('Back up and move the existing map before rebuilding')
    assert L.new_level(level)
    log('level ready')
    mats={k:material(k) for k in ['Solid','Ground','Canopy','Water']}
    log('materials ready')
    meshes={}
    for i,p in enumerate(scene['parts']):
        name=p['name']
        meshes[name]=build(p)
        if p['place']:static(name,name,folder=p['folder'])
        if i%8==0:log('mesh',i,name)
    for i,p in enumerate(scene['buildings']):static('Lodge','Lodge_%03d'%i,p[:3],p[3],'Settlements')
    sun=actor(u.DirectionalLight,'Morning sun',(0,0,930),(0,-34,132))
    sun.light_component.set_mobility(u.ComponentMobility.MOVABLE)
    sun.light_component.set_intensity(5.4)
    sun.light_component.set_light_color(u.LinearColor(1,.89,.72,1))
    sun.light_component.set_editor_property('atmosphere_sun_light',True)
    actor(u.SkyAtmosphere,'Atmosphere')
    sky=actor(u.SkyLight,'Sky light',(0,0,820)).light_component
    sky.set_mobility(u.ComponentMobility.MOVABLE)
    sky.set_intensity(1.2)
    sky.set_editor_property('real_time_capture',True)
    fog=actor(u.ExponentialHeightFog,'Valley haze',(0,0,42)).get_component_by_class(u.ExponentialHeightFogComponent)
    fog.set_editor_property('fog_density',.0045)
    fog.set_editor_property('fog_height_falloff',.095)
    fog.set_editor_property('start_distance',12000.)
    fog.set_editor_property('fog_inscattering_luminance',u.LinearColor(.47,.64,.8,1))
    actor(u.PlayerStart,'Survey start',(140,536,32),(0,-14,-41))
    seq=tools.create_asset('LS_Patrol',G,u.LevelSequence,u.LevelSequenceFactoryNew())
    seq.set_display_rate(u.FrameRate(30,1))
    end=scene['duration']*30
    seq.set_playback_start(0);seq.set_playback_end(end)
    seq.set_view_range_start(0);seq.set_view_range_end(scene['duration'])
    step=30//scene['rate']
    for tr in scene['tracks']:
        p=tr['keys'][0]
        a=static('Aircraft' if tr['id']<=26 else 'Rover',tr['name'],p[:3],p[5],'Fleet',True)
        animate(seq,a,([x*100,y*100,z*100,-r,pitch,yaw] for x,y,z,r,pitch,yaw in tr['keys']),step)
        if tr['id']<=26:
            rule=u.AttachmentRule.KEEP_RELATIVE
            for i,(dx,dy) in enumerate([(-1,-1),(-1,1),(1,-1),(1,1)]):
                blade=static('Rotor',tr['name']+'_Rotor'+str(i),(dx*1.29,dy*1.55,.386),0,'Fleet',True)
                assert blade.attach_to_actor(a,'None',rule,rule,rule,False)
                spin=seq.add_possessable(blade).add_track(u.MovieScene3DTransformTrack).add_section()
                spin.set_range(0,end+1)
                channels=spin.get_all_channels()
                for ch,v in zip(channels,[dx*129,dy*155,38.6,0,0,0,1,1,1]):ch.set_default(v)
                for f in [0,end]:
                    channels[5].add_key(u.FrameNumber(f),float(35*i+f*dx*dy*47),interpolation=u.MovieSceneKeyInterpolation.LINEAR)
    log('fleet keyed')
    poses=[camera_pose(k) for k in scene['tracks'][0]['keys']]
    cam=actor(u.CameraActor,'UAV-01 Follow',[v/100 for v in poses[0][:3]],poses[0][3:],'Cameras')
    cam.camera_component.set_field_of_view(70.)
    cam.camera_component.set_editor_property('constrain_aspect_ratio',False)
    # Camera-local text stays in world units so it scales with the viewport.
    hud=actor(u.TextRenderActor,'Flight readout',(.95,-.598,.269),(0,0,180),'Cameras')
    text=hud.get_component_by_class(u.TextRenderComponent)
    text.set_mobility(u.ComponentMobility.MOVABLE)
    text.set_world_size(1.94)
    src=text.get_material(0)
    log('text source',src)
    label_mat=tools.duplicate_asset('M_Readout',G,src)
    label_mat.set_editor_property('shading_model',u.MaterialShadingModel.MSM_UNLIT)
    bright=u.MaterialEditingLibrary.create_material_expression(label_mat,u.MaterialExpressionConstant3Vector,-230,-300)
    bright.set_editor_property('constant',u.LinearColor(1.5,2.1,2.2,1))
    assert u.MaterialEditingLibrary.connect_material_property(bright,'',u.MaterialProperty.MP_EMISSIVE_COLOR)
    assert E.save_loaded_asset(label_mat,False)
    text.set_text_material(label_mat)
    text.set_text('LINXUN   /   UAV-01     +     PATROL')
    text.set_text_render_color(u.Color(235,251,252,255))
    text.set_cast_shadow(False)
    snap=u.AttachmentRule.KEEP_RELATIVE
    assert hud.attach_to_actor(cam,'None',snap,snap,snap,False)
    band=actor(u.StaticMeshActor,'Instrument strip',(.982,-.332,.288),(0,0,0),'Cameras')
    band.set_mobility(u.ComponentMobility.MOVABLE)
    band.static_mesh_component.set_static_mesh(E.load_asset('/Engine/BasicShapes/Cube'))
    band.static_mesh_component.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
    band.static_mesh_component.set_cast_shadow(False)
    band.set_actor_scale3d(V(.002,.642,.052))
    assert band.attach_to_actor(cam,'None',snap,snap,snap,False)
    for label,tint,y,w in [('Slate',(.006,.018,.026),-.332,.642),('Mint',(.025,.85,.56),-.649,.006)]:
        matpath=G+'/M_'+label
        mat=E.load_asset(matpath) if E.does_asset_exist(matpath) else None
        if not mat:
            mat=tools.create_asset('M_'+label,G,u.Material,u.MaterialFactoryNew())
            mat.set_editor_property('shading_model',u.MaterialShadingModel.MSM_UNLIT)
            c=u.MaterialEditingLibrary.create_material_expression(mat,u.MaterialExpressionConstant3Vector,-240,0)
            c.set_editor_property('constant',u.LinearColor(*tint,1))
            u.MaterialEditingLibrary.connect_material_property(c,'',u.MaterialProperty.MP_EMISSIVE_COLOR)
            E.save_loaded_asset(mat,False)
        if label=='Mint':
            stripe=actor(u.StaticMeshActor,'Status accent',(.979,y,.288),(0,0,0),'Cameras')
            stripe.set_mobility(u.ComponentMobility.MOVABLE)
            stripe.static_mesh_component.set_static_mesh(E.load_asset('/Engine/BasicShapes/Cube'))
            stripe.static_mesh_component.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
            stripe.static_mesh_component.set_cast_shadow(False)
            stripe.set_actor_scale3d(V(.002,w,.052))
            assert stripe.attach_to_actor(cam,'None',snap,snap,snap,False)
        (band if label=='Slate' else stripe).static_mesh_component.set_material(0,mat)
    binding=animate(seq,cam,poses,step)
    cuts=seq.add_track(u.MovieSceneCameraCutTrack)
    cut=cuts.add_section()
    cut.set_range(0,end)
    cut.set_camera_binding_id(seq.get_portable_binding_id(seq,binding))
    assert E.save_loaded_asset(seq,False)
    player=actor(u.LevelSequenceActor,'Patrol playback')
    player.set_sequence(seq)
    ps=player.get_editor_property('playback_settings')
    ps.auto_play=True
    ps.loop_count=u.MovieSceneSequenceLoopCount(-1)
    player.set_editor_property('playback_settings',ps)
    assert L.save_current_level()
    log('SUCCESS',level,len(A.get_all_level_actors()),scene['treeCount'],len(seq.get_bindings()))
try:
    if __name__ != "linxun_base":main()
except Exception:
    u.log_error(traceback.format_exc())
    raise
