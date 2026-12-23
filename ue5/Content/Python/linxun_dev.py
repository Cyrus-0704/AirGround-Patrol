"""Reloadable, bounded editor operations. No arbitrary Python or shell commands."""
import unreal as u
import math,time,os,pathlib,json,hashlib,struct
def levels():return u.get_editor_subsystem(u.LevelEditorSubsystem)
def editor():return u.get_editor_subsystem(u.UnrealEditorSubsystem)
def world():
    w=editor().get_game_world() if levels().is_in_play_in_editor() else editor().get_editor_world()
    if not w:raise RuntimeError('World is transitioning, retry shortly')
    return w
def actors():
    if levels().is_in_play_in_editor():return u.GameplayStatics.get_all_actors_of_class(world(),u.Actor)
    return u.get_editor_subsystem(u.EditorActorSubsystem).get_all_level_actors()
def one(label):
    matches=[a for a in actors() if a.get_actor_label()==label]
    if len(matches)!=1:raise ValueError(f'{label!r}: {len(matches)} actors, expected one')
    return matches[0]
def vec(x):
    if not isinstance(x,list) or len(x)!=3 or not all(isinstance(v,(float,int)) and math.isfinite(v) for v in x):raise ValueError('Expected 3 finite numbers')
    return x
def info(a):
    p=a.get_actor_location();r=a.get_actor_rotation();s=a.get_actor_scale3d()
    return dict(label=a.get_actor_label(),location=[p.x,p.y,p.z],rotation=[r.roll,r.pitch,r.yaw],scale=[s.x,s.y,s.z])
def update(state,dt):
    if not state.get('play'):return
    w=editor().get_game_world()
    if not w or not levels().is_in_play_in_editor():
        if state['flight']:
            state['flight'].feed.close();state['flight']=None;state['play']=False;state['owned']=False
        return
    if not state['flight']:
        if not w.get_path_name().endswith('_LinxunValley.LinxunValley'):raise RuntimeError('Unexpected play world')
        if not u.GameplayStatics.get_player_controller(w,0):return
        if state.get('web'):
            import importlib,linxun_web
            importlib.reload(linxun_web)
            state['flight']=state['flight_class'](w,True)
            state['flight'].web=linxun_web.WebRenderer(state['flight'])
            return
        os.environ['LINXUN_DEV_HOT']='1'
        try:state['flight']=state['flight_class'](w,False)
        finally:os.environ.pop('LINXUN_DEV_HOT',None)
    getattr(state['flight'],'web',state['flight']).step(dt)
def run(state,msg):
    op=msg['op'];args=msg.get('args',{})
    l=levels()
    if op=='status':
        f=state['flight']
        pc=u.GameplayStatics.get_player_controller(world(),0) if l.is_in_play_in_editor() else None
        return dict(webFrames=f.web.frames if hasattr(f,'web') else None,size=list(pc.get_viewport_size()) if pc else None,error=state.get('error'),managed=bool(state.get('owned')),map=world().get_path_name(),actors=len(actors()),pie=l.is_in_play_in_editor(),
                    flight=f.feed.packet[1].get('dev') if f and f.feed.packet else None,
                    viewport=str(l.get_active_viewport_config_key()),dirty=[x.get_name() for x in u.EditorLoadingAndSavingUtils.get_dirty_map_packages()])
    if op=='list':return [a.get_actor_label() for a in actors() if args.get('filter','').lower() in a.get_actor_label().lower()]
    if op=='get':return info(one(args['label']))
    if op=='reload-flight':
        f=state['flight']
        if not f or hasattr(f,'web') or not f.feed.packet:raise RuntimeError('Start dev play first')
        old=f.feed.packet[1]['dev']['revision']
        attempt=f.feed.packet[1]['dev'].get('attempt',0)
        (state['box']/'reload.flag').write_text(str(time.time_ns()))
        def check():
            d=f.feed.packet[1]['dev']
            if d.get('attempt',0)>attempt and d.get('error'):raise RuntimeError(d['error'])
            return d if d['revision']>old else None
        return check
    if op=='stop':
        if not state.get('owned'):raise ValueError('No bridge-managed play session')
        state['owned']=state['play']=False
        if state['flight']:state['flight'].feed.close();state['flight']=None
        if l.is_in_play_in_editor():l.editor_request_end_play()
        return lambda: 'stopped' if not l.is_in_play_in_editor() else None
    if op in ('web','play'):
        if not l.is_in_play_in_editor():
            if not world().get_path_name().startswith('/Game/Maps/LinxunValley.'):raise ValueError('Open LinxunValley first')
            state['web']=op=='web'
            state['error']=None
            settings=l.get_play_settings()
            settings.set_editor_properties(dict(new_window_width=1920,new_window_height=1080,center_new_window=True,play_number_of_clients=1))
            l.editor_request_begin_play_with_settings(settings)
            state['owned']=state['play']=True
            state['start']=time.monotonic()
        elif not state.get('play'):raise ValueError('Stop user-started PIE manually first')
        elif state.get('web')!=(op=='web'):raise ValueError('Stop the previous play session first')
        def ready():
            if state.get('error'):raise RuntimeError(state['error'])
            if hasattr(state['flight'],'web'):return 'web ready'
            if state['flight'] and state['flight'].feed.packet:return 'playing'
            if not state.get('play') or time.monotonic()-state['start']>20:
                state['play']=False
                if state['flight']:state['flight'].feed.close();state['flight']=None
                raise RuntimeError('Play failed or stopped. Check Saved/dynamics.log and stop the session.')
        return ready
    if l.is_in_play_in_editor():raise ValueError('Stop PIE before editing the source level')
    if op in ('patch','check-patch'):
        a=one(args['label'])
        before=info(a)
        if op=='check-patch':
            # Exercise the same transform path on a disposable actor, never the source.
            sub=u.get_editor_subsystem(u.EditorActorSubsystem)
            temp=sub.spawn_actor_from_class(u.SceneCapture2D,a.get_actor_location(),a.get_actor_rotation(),transient=True)
            try:
                pos=before['location'][:]
                pos[2]+=10
                result=patch(temp,dict(label=temp.get_actor_label(),location=pos))
                if result['after']['location']!=pos:raise RuntimeError('Transform was not applied')
                return result
            finally:sub.destroy_actor(temp)
        return patch(a,args)
    if op=='save':return l.save_current_level()
    if op=='shot':
        presets=json.loads((state['root']/'Dev/cameras.json').read_text(encoding='utf8'))
        key=args.get('camera','base')
        size=[2560,1600] if args.get('native') else [1920,1080]
        dest=state['box']/('shot-'+str(time.time_ns())+'.png')
        if key in presets:
            v=presets[key]
            pos,rot=u.Vector(*v[:3]),u.Rotator(*v[3:])
        elif key=='current':
            pos,rot=l.get_level_viewport_camera_info(l.get_active_viewport_config_key())
        else:
            a=one(key)
            if not isinstance(a,u.CameraActor):raise ValueError('Not a camera')
            pos,rot=a.get_actor_location(),a.get_actor_rotation()
        cap=u.get_editor_subsystem(u.EditorActorSubsystem).spawn_actor_from_class(u.SceneCapture2D,pos,rot,transient=True)
        try:
            comp=cap.get_component_by_class(u.SceneCaptureComponent2D)
            rt=u.RenderingLibrary.create_render_target2d(world(),*size,u.TextureRenderTargetFormat.RTF_RGBA8)
            comp.set_editor_properties(dict(texture_target=rt,capture_every_frame=False,capture_on_movement=False,
                                           always_persist_rendering_state=True,fov_angle=70.,capture_source=u.SceneCaptureSource.SCS_FINAL_COLOR_LDR))
            for _ in range(3):comp.capture_scene()
            u.RenderingLibrary.export_render_target(world(),rt,str(dest.parent),dest.name)
            # Some UE builds append zero padding beyond the PNG terminator.
            header=dest.read_bytes()
            end=header.rfind(bytes.fromhex('0000000049454e44ae426082'))
            if end<0:raise ValueError('Incomplete PNG')
            if end+12<len(header):dest.write_bytes(header[:end+12])
            actual=list(struct.unpack('>II',header[16:24]))
            if actual!=size:raise ValueError(actual)
            return dict(file=str(dest),size=actual,camera=key)
        finally:
            u.get_editor_subsystem(u.EditorActorSubsystem).destroy_actor(cap)
    if op=='import':return import_asset(state,args)
    raise ValueError('Unknown editor command '+op)

def import_asset(state,args):
    import re
    src=pathlib.Path(args['file']).resolve(strict=True)
    root=state['root']
    if not any(src.is_relative_to(p.resolve()) for p in (root.parent/'assets',root/'BuildData',root/'Dev/Imports')):
        raise ValueError('Place source in assets, ue5/BuildData or ue5/Dev/Imports')
    if src.suffix.lower() not in ('.png','.jpg','.jpeg','.tga','.fbx','.glb','.exr','.hdr'):
        raise ValueError('Unsupported source')
    group=args.get('group','Local')
    if not all(re.fullmatch('[a-zA-Z0-9_]+',s) for s in (group,src.stem)):
        raise ValueError('Use letters, digits or underscore for group and asset names')
    folder='/Game/DevImports/'+group
    path=folder+'/'+src.stem
    cache=state['box']/'imports.json'
    records=json.loads(cache.read_text()) if cache.exists() else {}
    with src.open('rb') as f:digest=hashlib.file_digest(f,'sha256').hexdigest()
    old=records.get(path)
    asset=u.EditorAssetLibrary
    if old and old.get('source',str(src))!=str(src):raise ValueError('Different source uses this name, choose another group')
    if old and old['sha256']==digest and all(asset.does_asset_exist(x) for x in old['outputs']):
        return dict(cached=True,**old)
    if not old and asset.does_asset_exist(path):raise ValueError('Refusing to overwrite unmanaged asset')
    task=u.AssetImportTask()
    task.set_editor_properties(dict(filename=str(src),destination_path=folder,destination_name=src.stem,
                                   automated=True,save=True,replace_existing=bool(old),replace_existing_settings=False))
    u.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    outputs=[x.get_path_name() for x in task.get_objects()]
    if not outputs:raise RuntimeError('No assets imported. Check UE output log.')
    entry=dict(source=str(src),sha256=digest,outputs=outputs)
    records[path]=entry
    cache.write_text(json.dumps(records,indent=2))
    return dict(cached=False,**entry)

def patch(a,args):
    before=info(a)
    keys=set(args)-{'label'}
    if not keys or keys-{'location','rotation','scale'}:raise ValueError('Allowed: location, rotation, scale')
    for k in keys:vec(args[k])
    with u.ScopedEditorTransaction('Linxun: '+args['label']):
        a.modify()
        if 'location' in keys or 'rotation' in keys:
            a.set_actor_location_and_rotation(u.Vector(*args.get('location',before['location'])),u.Rotator(*args.get('rotation',before['rotation'])),False,True)
        if 'scale' in keys:a.set_actor_scale3d(u.Vector(*args['scale']))
    levels().editor_invalidate_viewports()
    return dict(before=before,after=info(a))
