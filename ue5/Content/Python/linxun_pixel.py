"""Receive the latest local simulation state. Media goes directly from UE to WebRTC."""
import os,json,time,traceback
import unreal as u
from linxun_web import Handler,ROOT,validate
from linxun_aux import Aux
from linxun_pose import PoseBuffer

class PoseHandler(Handler):
    def do_GET(self):
        if self.path=='/health':
            if self.allowed():self.reply(b'PixelStreaming2','text/plain')
        else:super().do_GET()

    def do_POST(self):
        if not self.allowed():return
        if self.path!='/state':return self.reply(b'Use /state',code=404)
        self.connection.settimeout(1)
        try:
            n=int(self.headers.get('Content-Length',0))
            if not 0<n<32768:raise ValueError()
            pkt=json.loads(self.rfile.read(n))
            validate(pkt)
            if type(pkt['seq'])!=int or not 1<=pkt['seq']<=65535:raise ValueError()
            if len(pkt['views'])>2 or pkt['views'][0][8] not in (0,pkt['selected']):raise ValueError()
            if len(pkt['views'])==2 and (not pkt['views'][1][8] or pkt['views'][1][7] not in (640,1280)):raise ValueError()
        except (ValueError,TypeError,KeyError,IndexError,OSError):return self.reply(b'Bad pose',code=400)
        now=time.monotonic()
        if len(pkt['views'])==2:self.server.aux_sample=(now,pkt)
        self.server.latest=(now,pkt)
        self.reply(b'',code=204)

class PixelRenderer:
    def __init__(self,f):
        self.flight=f
        self.stop=ROOT/'Saved'/('stop-web-'+str(os.getpid()))
        self.stop.unlink(missing_ok=True)
        self.server=f.feed.server
        self.server.latest=self.server.aux_sample=None
        self.server.RequestHandlerClass=PoseHandler
        self.last=self.last_aux=self.hidden_id=0
        self.buffer=PoseBuffer()
        self.hidden=[]
        self.camera=f.cam.get_component_by_class(u.CameraComponent)
        for actor in f.cam.get_attached_actors(reset_array=True,recursively_include_attached_actors=True):
            actor.set_actor_hidden_in_game(True)
        self.aux=None
        try:self.aux=Aux(f)
        except Exception:u.log_error(traceback.format_exc())
        u.log('LINXUN Pixel Streaming ready')

    def main_view(self,view):
        f=self.flight
        x,y,z,r,p,yaw,fov,_,hide=view
        if hide!=self.hidden_id:
            for comp in self.hidden:comp.set_visible_in_scene_capture_only(False)
            self.hidden=[]
            if hide:
                root=f.fleet[hide-1]
                for a in [root,*root.get_attached_actors(reset_array=True,recursively_include_attached_actors=True)]:
                    for comp in a.get_components_by_class(u.StaticMeshComponent):
                        comp.set_visible_in_scene_capture_only(True)
                        self.hidden.append(comp)
            self.hidden_id=hide
        f.cam.set_actor_location_and_rotation(u.Vector(x*100,y*100,z*100),u.Rotator(r,p,yaw),False,True)
        self.camera.set_field_of_view(fov)

    def step(self,dt):
        if self.stop.exists():
            self.stop.unlink()
            if self.aux:self.aux.component.stop_streaming()
            u.SystemLibrary.execute_console_command(self.flight.world,'quit')
            return
        sample=self.server.latest
        now=time.monotonic()
        if not sample or now-sample[0]>.2:return
        if sample[0]!=self.last:
            self.last=sample[0]
            self.buffer.push(*sample)
        stamp,pkt,cut=self.buffer.read(now)
        f=self.flight
        f.id=pkt['selected']
        f.feed.packet=(stamp,pkt)
        f.step(dt)
        self.main_view(pkt['views'][0])
        if cut:
            u.GameplayStatics.get_player_camera_manager(f.world,0).set_game_camera_cut_this_frame()
        aux=self.server.aux_sample
        if self.aux and aux and self.last_aux<aux[0]<=self.last:
            self.last_aux,data=aux
            try:self.aux.capture(data['views'][1],data['seq'])
            except Exception:
                u.log_error(traceback.format_exc())
                self.aux=None
