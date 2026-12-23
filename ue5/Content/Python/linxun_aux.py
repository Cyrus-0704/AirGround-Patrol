"""One GPU render target carries the scheduled vehicle cameras, independently of the viewport."""
import unreal as u

class Aux:
    def __init__(self,f):
        self.flight=f
        self.rt=u.RenderingLibrary.create_render_target2d(f.world,1280,736,u.TextureRenderTargetFormat.RTF_RGBA8)
        self.rt.target_gamma=2.2
        self.targets={}
        api=u.get_default_object(u.GameplayStatics)
        transform=u.Transform()
        self.actor=api.call_method('BeginDeferredActorSpawnFromClass',(f.world,u.SceneCapture2D,transform,u.SpawnActorCollisionHandlingMethod.ALWAYS_SPAWN,None))
        api.call_method('FinishSpawningActor',(self.actor,transform))
        self.camera=self.actor.get_component_by_class(u.SceneCaptureComponent2D)
        self.camera.set_editor_properties(dict(capture_every_frame=False,capture_on_movement=False,
            always_persist_rendering_state=False,capture_source=u.SceneCaptureSource.SCS_FINAL_COLOR_LDR))
        self.producer=u.new_object(u.PixelStreaming2VideoProducerRenderTarget,outer=f.cam)
        self.producer.set_editor_property('Target',self.rt)
        self.component=u.new_object(u.PixelStreaming2StreamerComponent,outer=f.cam)
        self.component.set_editor_properties(dict(StreamerId='Fleet',SignallingServerURL='ws://127.0.0.1:18764',StreamFPSOverride=30,VideoProducer=self.producer))
        self.component.start_streaming()
        u.log('LINXUN PS auxiliary '+self.component.get_id())

    def capture(self,v,seq):
        x,y,z,r,p,yaw,fov,width,hide=v
        f=self.flight
        c=self.camera
        if width not in self.targets:
            rt=u.RenderingLibrary.create_render_target2d(f.world,width,width*9//16,u.TextureRenderTargetFormat.RTF_RGBA8)
            rt.target_gamma=2.2
            self.targets[width]=rt
        target=self.targets[width]
        c.texture_target=target
        c.fov_angle=fov
        c.clear_hidden_components()
        if hide:
            a=f.fleet[hide-1]
            for actor in [a,*a.get_attached_actors(reset_array=True,recursively_include_attached_actors=True)]:
                c.hide_actor_components(actor)
        c.set_world_location_and_rotation(u.Vector(x*100,y*100,z*100),u.Rotator(r,p,yaw),False,True)
        c.capture_scene()
        # A guard band outside the image carries the sequence and its complement.
        # The receiver crops it before encoding and rejects damaged or expired tags.
        canvas,_,context=u.RenderingLibrary.begin_draw_canvas_to_render_target(f.world,self.rt)
        V=u.Vector2D
        try:
            canvas.draw_texture(target,V(0,16),V(1280,720),V(0,0),blend_mode=u.BlendMode.BLEND_OPAQUE)
            for i in range(32):
                b=((seq>>(i%16))&1)^(i//16)
                canvas.draw_texture(None,V(i*40,0),V(40,16),V(0,0),render_color=u.LinearColor(b,b,b,1),blend_mode=u.BlendMode.BLEND_OPAQUE)
        finally:
            u.RenderingLibrary.end_draw_canvas_to_render_target(f.world,context)
