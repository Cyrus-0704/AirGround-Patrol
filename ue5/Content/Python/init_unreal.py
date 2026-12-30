"""Runtime for the editor's -game mode. No Python dependencies outside UE."""
import unreal as u
import pathlib, subprocess, json, threading, time, math, atexit
from http.server import BaseHTTPRequestHandler, HTTPServer
ROOT=pathlib.Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir()))
CMD=u.SystemLibrary.get_command_line()
V,R=u.Vector,u.Rotator
MOVES=dict(W='KeyW',A='KeyA',S='KeyS',D='KeyD',Q='KeyQ',E='KeyE',C='KeyC',
           SpaceBar='Space',LeftShift='ShiftLeft',LeftControl='ControlLeft',
           Up='ArrowUp',Down='ArrowDown',Left='ArrowLeft',Right='ArrowRight')
MODES=dict(M='TAKE_CONTROL',H='HOVER',P='AUTO_PATROL',R='RETURN_HOME')
WEATHER=['clear','cloudy','fog','rain','gust']
def key(name):
    k=u.Key()
    if not k.import_text(name):raise ValueError(name)
    if k.export_text().lower() != name.lower():raise ValueError(name)
    return k

def name(i):return ('UAV-%02d'%i if i<=26 else 'UGV-%02d'%(i-26))

def valid(data):
    return (isinstance(data,list) and len(data)==31 and
            all(isinstance(p,list) and len(p)==12 and isinstance(p[8],str) and len(p[8])<=20 and
                all(isinstance(v,(int,float)) and math.isfinite(v) and abs(v)<10000 for v in p[:8]+p[9:]) for p in data))

class Feed:
    def __init__(self,mirror):
        self.packet=None
        self.mirror=mirror
        self.process=None
        self.server=None
        self.busy=False
        if mirror:
            feed=self
            class Receiver(BaseHTTPRequestHandler):
                def do_POST(self):
                    if self.path!='/pose' or self.headers.get('Origin') not in ('http://localhost:8081','http://127.0.0.1:8081'):
                        return self.send_error(403)
                    self.connection.settimeout(.5)
                    try:
                        size=int(self.headers.get('Content-Length',0))
                        if not 0<size<32768:raise ValueError
                        packet=json.loads(self.rfile.read(size))
                        if not valid(packet['poses']) or packet.get('preset') not in WEATHER:raise ValueError
                        feed.packet=(time.monotonic(),packet)
                    except (OSError,ValueError,KeyError,TypeError):return self.send_error(400)
                    self.send_response(204)
                    self.send_header('Access-Control-Allow-Origin',self.headers['Origin'])
                    self.end_headers()
                def log_message(self,*args):pass
            self.server=HTTPServer(('127.0.0.1',18763),Receiver)
            threading.Thread(target=self.server.serve_forever,daemon=True).start()
        else:
            self.process=subprocess.Popen(['node',str(ROOT/'Scripts/dynamics.mjs')],cwd=str(ROOT),
                stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(ROOT/'Saved/dynamics.log','w'),
                text=True,encoding='utf8',creationflags=subprocess.CREATE_NO_WINDOW)
            threading.Thread(target=self.read,daemon=True).start()
        atexit.register(self.close)
    def read(self):
        for line in self.process.stdout:
            data=json.loads(line)
            if valid(data['poses']):self.packet=(time.monotonic(),data)
            self.busy=False
    def close(self):
        if self.process and self.process.poll() is None:self.process.terminate()
        if self.server:self.server.shutdown();self.server.server_close()
    def send(self,data):
        if self.mirror:return False
        if self.process.poll() is not None:raise RuntimeError('See Saved/dynamics.log')
        if self.busy:return False
        self.busy=True
        self.process.stdin.write(json.dumps(data)+'\n')
        self.process.stdin.flush()
        return True

class Flight:
    def __init__(self,world,mirror):
        self.world=world
        self.pc=u.GameplayStatics.get_player_controller(world,0)
        actors=lambda cls:u.GameplayStatics.get_all_actors_of_class(world,cls)
        self.cam=actors(u.CameraActor)[0]
        self.units={a.get_actor_label():a for a in actors(u.StaticMeshActor)}
        self.fleet=[self.units[name(i)] for i in range(1,32)]
        self.fog=actors(u.ExponentialHeightFog)[0].get_component_by_class(u.ExponentialHeightFogComponent)
        self.sun=actors(u.DirectionalLight)[0].light_component
        self.hud=actors(u.TextRenderActor)[0].get_component_by_class(u.TextRenderComponent)
        self.keys={k:key(k) for k in [*MOVES,*MODES,'Tab','V','F','B','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Zero']}
        self.blades=[(self.units[name(i)+'_Rotor'+str(j)],i-1,j) for i in range(1,27) for j in range(4)]
        self.sweeps=[self.units['Vista_Sweep_'+name(i)+'_Rotor'+str(j)] for i in range(1,27) for j in range(4)]
        self.in_air=[False]*26
        self.spin=0.
        self.feed=Feed(mirror)
        for a in actors(u.LevelSequenceActor):
            if a.sequence_player:a.sequence_player.stop_at_current_time()
        self.pc.set_view_target_with_blend(self.cam,0.)
        self.pc.set_ignore_move_input(True)
        self.pc.set_ignore_look_input(True)
        self.prev=set()
        self.id=1;self.view=0;self.weather=0;self.last_weather=None
        self.elapsed=0.;self.pending=None;self.last=0;self.frames=0
        self.last_log=0
        u.log('LINXUN runtime ready, 31 actors, mirror='+str(mirror))
    def step(self,dt):
        self.frames+=1
        held={n for n,k in self.keys.items() if self.pc.is_input_key_down(k)}
        edge=held-self.prev;self.prev=held
        if '-LinxunSmoke' in CMD:
            edge={150:{'M'},210:{'H'},245:{'P'},300:{'B'},350:{'V'},400:{'F'},480:{'B','V'},550:{'R'}}.get(self.frames,set())
            if 150<=self.frames<210:held={'W','SpaceBar'}
            if edge:u.log('LINXUN test '+str(edge))
        if '-LinxunDescentTest' in CMD:
            edge={390:{'M'},710:{'H'}}.get(self.frames,set())
            held={'LeftControl'} if 390<=self.frames<710 else set()
            if self.frames in (230,380,480,555,640,730):
                u.log('LINXUN descent sample '+str(self.frames))
                u.SystemLibrary.execute_console_command(self.world,'Shot')
            if self.frames>=770:
                u.SystemLibrary.execute_console_command(self.world,'quit')
                return
        if 'Tab' in edge:self.id=(self.id-1+(-1 if 'LeftShift' in held else 1))%31+1
        if 'B' in edge:self.id=27 if self.id<27 else 1
        for i,n in enumerate('One Two Three Four Five Six Seven Eight Nine Zero'.split()):
            if n in edge:self.id=i+1
        if 'V' in edge:self.view=(self.view+1)%3
        if 'F' in edge:self.weather=(self.weather+1)%len(WEATHER)
        for k,mode in MODES.items():
            if k in edge:self.pending=mode
        self.elapsed+=dt
        if self.feed.send(dict(dt=self.elapsed,id=self.id,view=self.view,keys=[MOVES[k] for k in held if k in MOVES],cmd=self.pending,preset=WEATHER[self.weather])):
            self.elapsed=0;self.pending=None
        if not self.feed.packet or time.monotonic()-self.feed.packet[0]>2:
            if self.frames%60==1:self.hud.set_text('LINXUN    /    WAITING FOR FLIGHT DATA')
            return
        stamp,pkt=self.feed.packet
        self.spin=(self.spin+dt*1450)%360
        for i,p in enumerate(pkt['poses'][:26]):
            airborne=p[10]>1.15
            if airborne!=self.in_air[i]:
                for j in range(4):
                    self.blades[i*4+j][0].static_mesh_component.set_visibility(not airborne)
                    self.sweeps[i*4+j].set_actor_hidden_in_game(not airborne)
                    self.sweeps[i*4+j].static_mesh_component.set_visibility(airborne)
                self.in_air[i]=airborne
        for blade,i,j in self.blades:
            turn=self.spin if pkt['poses'][i][10]>1.15 else 0.
            blade.set_actor_relative_rotation(R(0,0,35*j+(1 if j in [0,3] else -1)*turn),False,True)
        if stamp==self.last:return
        self.last=stamp
        for a,p in zip(self.fleet,pkt['poses']):
            a.set_actor_location_and_rotation(V(*[v*100 for v in p[:3]]),R(-p[3],p[4],p[5]),False,True)
        p=pkt['poses'][self.id-1]
        x,y,z,roll,pitch,yaw,tilt,pan,mode,battery,alt,speed=p
        if '-LinxunPixel' not in CMD:
            rover=self.id>26
            if self.view==1:
                angle=math.radians(yaw)
                h=1.28 if rover else -.52
                loc=V(100*(x+math.cos(angle)*(.89 if rover else 1.96)),100*(y+math.sin(angle)*(.89 if rover else 1.96)),100*(z+h))
                rot=R(0,tilt,yaw+pan)
            elif self.view==2:
                loc=V(x*100,(y+48)*100,(z+165)*100);rot=R(0,-74,-90)
            else:
                dist=5 if rover else 12
                angle=math.radians(yaw)
                eye=max(z+(2.65 if rover else 3.65),pkt.get('floor',-100)+2)
                loc=V((x-dist*math.cos(angle))*100,(y-dist*math.sin(angle))*100,eye*100)
                rot=R(0,-math.degrees(math.atan2(eye-z-(.8 if rover else 0),dist))+8.5,yaw)
            self.cam.set_actor_location_and_rotation(loc,rot,False,True)
        preset=pkt['preset']
        if preset!=self.last_weather:
            self.last_weather=preset
            d,lux={'clear':(.0032,4.5),'cloudy':(.011,3.1),'fog':(.075,2.4),'rain':(.035,1.6),'gust':(.008,4.1)}[preset]
            self.fog.set_fog_density(d)
            self.sun.set_intensity(lux)
        if stamp-getattr(self,'last_hud',0)>.1:
            self.last_hud=stamp
            self.hud.set_text(f'LINXUN   /   {name(self.id)}    {mode}     {alt:05.1f} m    {speed:04.1f} m/s    {battery:.0f}%    {preset.upper()}')
        if stamp-self.last_log>1.5:
            self.last_log=stamp
            u.log('LINXUN %s %s altitude=%.2f m speed=%.2f m/s battery=%.1f%% weather=%s'%(name(self.id),mode,alt,speed,battery,preset))
        if '-LinxunCapture' in CMD and self.frames in (12,90,420,950,1560):
            u.SystemLibrary.execute_console_command(self.world,'Shot')
        if '-LinxunCapture' in CMD and self.frames==60:
            for cv in ['r.AntiAliasingMethod','r.ScreenPercentage','r.TSR.History.ScreenPercentage','r.Tonemapper.Sharpen','r.MaxAnisotropy','r.MotionBlurQuality']:
                u.SystemLibrary.execute_console_command(self.world,cv)
        if '-LinxunCapture' in CMD and self.frames==200:
            u.SystemLibrary.execute_console_command(self.world,'Shot')

def tick(dt):
    global current
    try:
        if current is None:
            world=next((w for w in u.ObjectIterator(u.World) if w.get_path_name()=='/Game/Maps/LinxunValley.LinxunValley'),None)
            if not world or not u.GameplayStatics.get_player_controller(world,0):return
            current=Flight(world,'-LinxunMirror' in CMD)
            if '-LinxunPixel' in CMD:
                from linxun_pixel import PixelRenderer
                current.web=PixelRenderer(current)
            elif '-LinxunWeb' in CMD:
                from linxun_web import WebRenderer
                current.web=WebRenderer(current)
        getattr(current,'web',current).step(dt)
    except Exception:
        import traceback
        u.log_error(traceback.format_exc())
        u.unregister_slate_post_tick_callback(token)
        if current:current.feed.close()
current=None
if '-LinxunLive' in CMD or '-LinxunMirror' in CMD:
    token=u.register_slate_post_tick_callback(tick)

if '-LinxunDev' in CMD and '-game' not in CMD and '-run=' not in CMD.lower():
    import linxun_mailbox
    linxun_mailbox.start(Flight)
