"""Local flight console transport. Only the game thread touches UE objects."""
import os, json, math, pathlib, queue, struct, time, traceback
from http.server import BaseHTTPRequestHandler
import unreal as u

ROOT=pathlib.Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir()))
ORIGINS={'http://localhost:8081','http://127.0.0.1:8081'}

def numbers(values,n):
    return isinstance(values,list) and len(values)==n and all(
        type(x) in (float,int) and math.isfinite(x) and abs(x)<10000 for x in values)

def validate(pkt):
    poses=pkt['poses']
    if not isinstance(poses,list) or len(poses)!=31 or pkt['preset'] not in ('clear','cloudy','fog','rain','gust'):
        raise ValueError()
    for p in poses:
        if len(p)!=12 or not numbers(p[:8]+p[9:],11) or not isinstance(p[8],str) or len(p[8])>20:raise ValueError()
    if type(pkt['selected'])!=int or not 1<=pkt['selected']<=31:raise ValueError()
    if not 1<=len(pkt['views'])<=3:raise ValueError()
    for view in pkt['views']:
        if not numbers(view,9):raise ValueError()
        x,y,z,roll,pitch,yaw,fov,width,hide=view
        if not 5<=fov<=155 or type(width)!=int or width not in (320,640,1280,1920) or type(hide)!=int or not 0<=hide<=31:raise ValueError()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def allowed(self):
        if self.headers.get('Origin') not in ORIGINS:
            self.send_error(403)
            return False
        return True
    def reply(self,body,kind='application/octet-stream',code=200):
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin',self.headers['Origin'])
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type',kind)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if not self.allowed():return
        if self.path=='/trunks':return self.reply((ROOT/'Content/Python/trunks.json').read_bytes(),'application/json')
        if self.path=='/health':return self.reply(b'UE5','text/plain')
        self.send_error(404)
    def do_POST(self):
        if not self.allowed():return
        if self.path!='/render':return self.send_error(404)
        self.connection.settimeout(2)
        try:
            n=int(self.headers.get('Content-Length',0))
            if not 0<n<32768:raise ValueError()
            pkt=json.loads(self.rfile.read(n))
            validate(pkt)
        except (ValueError,TypeError,KeyError,IndexError,OSError):
            return self.reply(b'Bad frame',code=400)
        out=queue.Queue(1)
        try:
            self.server.jobs.put_nowait((pkt,out,time.monotonic()))
            body=out.get(timeout=3)
            self.reply(body,code=200 if body else 500)
        except (queue.Empty,queue.Full):self.reply(b'Busy',code=503)
        except OSError:pass

class WebRenderer:
    def __init__(self,flight):
        self.flight=flight
        self.jobs=queue.Queue(1)
        self.captures={}
        self.frames=0
        self.stop_file=ROOT/'Saved'/('stop-web-'+str(os.getpid()))
        self.stop_file.unlink(missing_ok=True)
        self.path=ROOT/'Saved'/('web-frame-'+str(os.getpid())+'.jpg')
        self.options=u.ImageWriteOptions()
        self.options.set_editor_properties(dict(format=u.DesiredImageFormat.JPG,compression_quality=91,async_=False,overwrite_file=True))
        flight.hud.set_visibility(False)
        flight.feed.server.jobs=self.jobs
        flight.feed.server.RequestHandlerClass=Handler
        u.log('LINXUN WEB ready http://127.0.0.1:18763')
    def capture(self,view,main):
        x,y,z,roll,pitch,yaw,fov,width,hide=view
        f=self.flight
        key=(main,width)
        if key not in self.captures:
            api=u.get_default_object(u.GameplayStatics)
            transform=u.Transform()
            a=api.call_method('BeginDeferredActorSpawnFromClass',(f.world,u.SceneCapture2D,transform,u.SpawnActorCollisionHandlingMethod.ALWAYS_SPAWN,None))
            api.call_method('FinishSpawningActor',(a,transform))
            c=a.get_component_by_class(u.SceneCaptureComponent2D)
            rt=u.RenderingLibrary.create_render_target2d(f.world,width,width*9//16,u.TextureRenderTargetFormat.RTF_RGBA8)
            rt.target_gamma=2.2
            c.set_editor_properties(dict(texture_target=rt,capture_every_frame=False,capture_on_movement=False,
                always_persist_rendering_state=main,capture_source=u.SceneCaptureSource.SCS_FINAL_COLOR_LDR))
            self.captures[key]=(c,rt)
        c,rt=self.captures[key]
        hidden=[]
        if hide:
            a=f.fleet[hide-1]
            hidden=[a,*a.get_attached_actors(reset_array=True,recursively_include_attached_actors=True)]
        c.fov_angle=fov
        c.clear_hidden_components()
        for actor in hidden:c.hide_actor_components(actor)
        c.set_world_location_and_rotation(u.Vector(x*100,y*100,z*100),u.Rotator(roll,pitch,yaw),False,True)
        c.capture_scene()
        self.path.unlink(missing_ok=True)
        u.ImageWriteBlueprintLibrary.export_to_disk(rt,str(self.path),self.options)
        data=self.path.read_bytes()
        if not data.startswith(b'\xff\xd8'):raise ValueError('JPEG export failed')
        return struct.pack('>I',len(data))+data
    def step(self,dt):
        if self.stop_file.exists() and '-LinxunWeb' in u.SystemLibrary.get_command_line():
            self.stop_file.unlink()
            self.path.unlink(missing_ok=True)
            u.SystemLibrary.execute_console_command(self.flight.world,'quit')
            return
        try:pkt,out,start=self.jobs.get_nowait()
        except queue.Empty:return
        if time.monotonic()-start>2.8:return
        try:
            f=self.flight
            f.id=pkt['selected']
            f.feed.packet=(time.monotonic(),pkt)
            f.step(min(.15,time.monotonic()-getattr(self,'last_step',start)))
            self.last_step=time.monotonic()
            result=b''.join(self.capture(v,i==0) for i,v in enumerate(pkt['views']))
            self.frames+=1
            out.put_nowait(result)
        except Exception:
            out.put_nowait(b'')
            u.log_error(traceback.format_exc())
