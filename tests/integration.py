"""Local process, H.264 and control tests. The loopback HTTP fixture is never used by patrol itself."""
import base64
from contextlib import ExitStack
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import socket
import struct
import subprocess
import tempfile
import threading
import time
from recording import frames

ROOT = Path(__file__).resolve().parents[1]
ADDR = "127.0.0.1"
FIXTURE = (ROOT / "tests/keyframe.h264").read_bytes()
ROLES = []


def check_ports():
    for port in [8080,8081,9001,9002,9003,9004]:
        with socket.socket() as sock:
            if sock.connect_ex((ADDR,port)) == 0:
                raise RuntimeError(f"Port {port} occupied; stop live patrol roles before integration tests.")


class ModelFixture(BaseHTTPRequestHandler):
    calls = []
    bad = False
    screened = []
    descriptions = []
    bad_description = False

    def log_message(self,*args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.end_headers()

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/screen":
            assert set(payload)=={"image","mission"}
            self.screened.append(payload["mission"])
            assert base64.b64decode(payload["image"]).startswith(b"\xff\xd8")
            label = {"forest":"smoke","power":"normal"}.get(payload["mission"])
            if label is None:
                self.send_error(503)
                return
            candidate=label!="normal"
            self.reply(dict(label=label,mission=payload["mission"],candidate=candidate,
                            score=.86 if candidate else .001))
            return
        assert self.path == "/v1/chat/completions"
        schema=payload["response_format"]["json_schema"]["schema"]
        if "description" in schema["properties"]:
            assert payload["max_tokens"]==56 and schema["required"]==["description"]
            assert set(schema["properties"])=={"description"} and not schema["additionalProperties"]
            photo,prompt=payload["messages"][0]["content"]
            raw=base64.b64decode(photo["image_url"]["url"].split(",")[1], validate=True)
            self.descriptions.append((hashlib.sha256(raw).hexdigest(),prompt["text"]))
            content=self.bad_description or json.dumps({"description":"画面中部可以看到烟雾。"})
            ModelFixture.reply(self,{"choices":[{"message":{"content":content},"finish_reason":"stop"}]})
            return
        assert payload["max_tokens"]==24 and not payload["chat_template_kwargs"]["enable_thinking"]
        parts = payload["messages"][0]["content"]
        assert len(parts)==2 and parts[0]["type"]=="image_url" and parts[1]["type"]=="text"
        assert set(payload) == {"model","temperature","max_tokens","chat_template_kwargs",
                                "response_format","messages"}
        raw = base64.b64decode(parts[0]["image_url"]["url"].split(",")[1])
        assert raw.startswith(b"\xff\xd8") and raw.endswith(b"\xff\xd9")
        self.calls.append(hashlib.sha256(raw).hexdigest())
        schema = payload["response_format"]["json_schema"]["schema"]
        assert set(schema["properties"])=={"event"} and schema["required"]==["event"]
        assert schema["additionalProperties"] is False
        choices = schema["properties"]["event"]["enum"]
        event = "tilted" if "tilted" in choices else "landslide" if "landslide" in choices else "smoke"
        if "person" in choices: event="person"
        if "tiger" in choices: event="tiger"
        content = json.dumps({"event":event})
        self.reply({"choices":[{"message":{"content":self.bad or content},"finish_reason":"stop"}],
                    "usage":{"completion_tokens":6}})

    def reply(self,data):
        body=json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class WS:
    """Small synchronous test peer with no dependency on a specific Python WebSocket library."""
    def __init__(self,port,path="/ws"):
        start=time.monotonic()
        while True:
            try:
                self.sock=socket.create_connection((ADDR,port),timeout=3)
                break
            except OSError:
                if time.monotonic()-start>10:
                    raise
                time.sleep(.06)
        self.file=self.sock.makefile("rb")
        key=base64.b64encode(os.urandom(16)).decode()
        request=(f"GET {path} HTTP/1.1\r\nHost: localhost:{port}\r\n"
                 f"Origin: http://localhost:{port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n"
                 f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
        self.sock.sendall(request.encode())
        line=self.file.readline()
        assert b" 101 " in line,line
        while self.file.readline() not in (b"\r\n",b""):
            pass

    def close(self):
        self.file.close()
        self.sock.close()

    def send(self,obj,fragment=False):
        op=2 if isinstance(obj,bytes) else 1
        data=obj if op==2 else json.dumps(obj).encode()
        parts=[data[:11],data[11:]] if fragment else [data]
        for i,piece in enumerate(parts):
            flags=(0x80 if i==len(parts)-1 else 0) | (op if not i else 0)
            n=len(piece)
            hdr = bytes([flags,n+128]) if n<126 else struct.pack(">BBH",flags,254,n) if n<=65535 else struct.pack(">BBQ",flags,255,n)
            mask=os.urandom(4)
            self.sock.sendall(hdr+mask+bytes(c^mask[k%4] for k,c in enumerate(piece)))

    def read(self):
        op,n=struct.unpack("!BB",self.file.read(2))
        assert op in (129,130),op
        if n==126:
            n=struct.unpack("!H",self.file.read(2))[0]
        elif n==127:
            n=struct.unpack("!Q",self.file.read(8))[0]
        data=self.file.read(n)
        return json.loads(data) if op==129 else data

    def expect(self,kind,timeout=6,**fields):
        until=time.monotonic()+timeout
        last=None
        while time.monotonic()<until:
            self.sock.settimeout(max(.05,until-time.monotonic()))
            last=self.read()
            if last["type"]==kind and all(last.get(k)==v for k,v in fields.items()):
                return last
        raise AssertionError((kind,fields,str(last)[:180]))


def stop(proc):
    if proc.poll() is None:
        proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(6)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise
    assert proc.returncode==0,(proc.args,proc.returncode)


def launch(role,*extras):
    proc=subprocess.Popen([str(ROOT/"patrol"),role,*extras],cwd=ROOT,stdout=logfile,stderr=subprocess.STDOUT,
                          env={**os.environ,"PATROL_API":api,"PATROL_INFLIGHT":"3",
                               "PATROL_SCREEN_API":api.split("/v1/")[0]+"/screen"})
    ROLES.append(proc)
    return proc


def msg(cmd,id=1,**args):
    return dict(type="CONTROL",cmd=cmd,id=id,**args)


def camera(id,seq,mission="forest",codec="avc1.42001f",key=True,manual=True,data=FIXTURE,**fields):
    info=dict(run_id="contract-test",uav_id=id,frame_id=seq,timestamp=int(time.time()*1000),
              position=[32,85,83],rotation=[0,-8,6],keyframe=key,codec=codec,mission=mission,
              width=640,height=360,fps=64,payload_len=len(data))
    if manual:
        info["capture"]=True
    info.update(fields)
    meta=json.dumps(info).encode()
    return struct.pack(">I",len(meta))+meta+data


def inference_trace(peer,id,frame,mission="forest",manual=True,failed=False):
    task=f"contract-test-U{id}-F{frame}"
    sampled=None
    stages=["sampled","queued"]+([] if manual else ["screening"])+["inferencing","failed" if failed else "completed"]
    for stage in stages:
        update=peer.expect("AI_PROGRESS",task_id=task)
        assert update["stage"]==stage and "image" not in update and "prompt" not in update
        assert update["source"]=="H264_IDR" and update["mode"]=="SHADOW"
        assert update["manual"] is manual and update["capture"] is manual
        assert update["id"]==update["uav_id"]==id and update["frame_id"]==frame
        assert update["mission"]==mission and update["model"] and update["at"]>0
        if sampled is None:
            sampled=update["timestamp"]
        assert update["timestamp"]==sampled
    result=peer.expect("AI",task_id=task)
    assert result["timestamp"]==sampled and result["manual"] is manual
    assert result["image"] and result["prompt"] and result["model"]==update["model"]
    assert result["source"]=="H264_IDR" and result["http_status"]==200
    assert result["wait_ms"]==update["wait_ms"] and result["ms"]==update["ms"]
    if failed:
        assert result["error"]==update["reason"]
    else:
        assert result["completion_tokens"]==6 and result["evidence"]
    return result


def exercise(recording):
    with ExitStack() as resources:
        def ws(port,path="/ws"):
            peer=WS(port,path)
            resources.callback(peer.close)
            return peer
        gateway=launch("gateway","--record",recording)
        airplane=launch("flight")
        compute=launch("compute")
        local,ground=ws(8081),ws(8080)
        uplink,downlink=ws(8081,"/video"),ws(8080,"/video")
        heartbeat={"type":"TELEMETRY","run_id":"contract-test","uavs":[{"id":1}]}
        local.expect("STATUS",gateway=True)
        local.send(heartbeat,fragment=True)
        ground.expect("STATUS",compute=True,flight=True)
        ground.send({"type":"FLIGHT_PING","time":701})
        ground.expect("FLIGHT_PONG",time=701)
        print("PASS three roles, WebSocket fragmentation and flight RTT")
        for command in ["SPAWN_SMOKE","SPAWN_FIRE","CLEAR_EVENT","TOGGLE_SLIDE","TOGGLE_TOWER",
                        "CAPTURE","AUTO_PATROL","HOVER","RETURN_HOME"]:
            ground.send(msg(command))
            local.expect("CONTROL",cmd=command)
        for sender,side in [(local,"local"),(ground,"remote")]:
            sender.send(msg("CAMERA_ROTATE",2))
            local.expect("CONTROL",cmd="CAMERA_ROTATE",id=2,owner=side)
        print("PASS camera reset from both consoles preserves the selected aircraft and source")
        ground.send(msg("TAKE_CONTROL",31))
        local.expect("CONTROL",cmd="TAKE_CONTROL",id=31)
        local.send(dict(heartbeat,rovers=[dict(id=31,mode="DIVERT")]))
        local.expect("CONTROL",cmd="RELEASE_CONTROL",id=31)
        ground.send(msg("TAKE_CONTROL",31))
        ground.expect("NOTICE")
        local.send(dict(heartbeat,rovers=[dict(id=31,mode="AUTO")]))
        ground.expect("TELEMETRY",rovers=[dict(id=31,mode="AUTO")])
        print("PASS ground vehicle control and forced lease release on low battery")
        ground.send(msg("SET_WEATHER",preset="rain",speed=8,direction=135))
        local.expect("CONTROL",cmd="SET_WEATHER",preset="rain",speed=8,direction=135)
        local.send(msg("SET_WEATHER",preset="gust",speed=13,direction=85))
        local.expect("CONTROL",cmd="SET_WEATHER",preset="gust",speed=13,direction=85)
        for v,a in [(-1,90),(19,0),(2,360),("5",80)]:
            ground.send(msg("SET_WEATHER",preset="clear",speed=v,direction=a))
            ground.expect("NOTICE")
        print("PASS weather from both consoles and wind range checks")
        # Simulate different offsets and clock rates across Windows and WSL.
        for sender,side,skew in [(local,"local",-9000),(ground,"remote",18000)]:
            epoch=int(time.time()*1000)+skew
            started=time.monotonic()
            sender.send(msg("TAKE_CONTROL",time=epoch))
            token=local.expect("CONTROL",cmd="TAKE_CONTROL",owner=side)["lease"]
            sender.send(msg("MANUAL_MOVE",lease=token,seq=1,time=epoch-1000))
            sender.send(msg("MANUAL_MOVE",lease=token,seq=2,time=epoch+1000))
            for n in range(3,115):
                if n%15==0:
                    local.send(heartbeat)
                if n==80:
                    time.sleep(.75)  # A Wi-Fi gap should brake motion but retain the lease.
                stamp=epoch+int((time.monotonic()-started)*(900 if side=="local" else 1100))
                sender.send(msg("MANUAL_MOVE",lease=token,seq=n,time=stamp))
                move=local.expect("CONTROL",id=1,owner=side)
                assert move["cmd"]=="MANUAL_MOVE" and move["seq"]==n,move
                time.sleep(.05)
            sender.send(msg("RELEASE_CONTROL",lease=token))
            local.expect("CONTROL",cmd="RELEASE_CONTROL",lease=token)
            local.send(heartbeat)
        print("PASS both pilots >6s with clock drift, a 750ms stall and stale/future rejection")
        local.send(msg("TAKE_CONTROL",time=int(time.time()*1000)-4000))
        token=local.expect("CONTROL",cmd="TAKE_CONTROL",owner="local")["lease"]
        local.expect("STATUS",local_input=True)
        for seq in range(1,15):
            local.send(msg("LOCAL_INPUT",lease=token,seq=seq))
            local.send(heartbeat)
            time.sleep(.18)
        local.send(msg("CAMERA_ROTATE",lease=token))
        assert local.expect("CONTROL",id=1)["cmd"]=="CAMERA_ROTATE"
        local.send(msg("RELEASE_CONTROL",lease=token))
        local.expect("CONTROL",cmd="RELEASE_CONTROL",lease=token)
        print("PASS independent local input without movement echo")
        ground.send(msg("TAKE_CONTROL"))
        order=local.expect("CONTROL",cmd="TAKE_CONTROL",owner="remote")
        lease=order["lease"]
        assert lease>0
        local.send(msg("TAKE_CONTROL"))
        local.expect("NOTICE")
        local.send(msg("TAKE_CONTROL",2))
        local.expect("CONTROL",cmd="TAKE_CONTROL",id=2,owner="local")
        stamp=int(time.time()*1000)
        for seq,token,epoch in [(1,lease+1,stamp),(2,lease,stamp-9000),(3,lease,stamp)]:
            ground.send(msg("MANUAL_MOVE",seq=seq,lease=token,time=epoch,keys=["KeyW","ShiftLeft"]))
        valid=local.expect("CONTROL",cmd="MANUAL_MOVE")
        assert valid["seq"]==3 and valid["keys"]==["KeyW","ShiftLeft"]
        ground.send(msg("MANUAL_MOVE",seq=3,lease=lease,time=stamp,keys=["ControlLeft"]))
        released=local.expect("CONTROL",timeout=3,id=1)
        assert released["cmd"]=="RELEASE_CONTROL"
        assert 1650<=time.time()*1000-stamp<2400
        print("PASS exclusive control, different aircraft, stale lease/sequence, manual silence release")
        model=ground.expect("MODEL",service="online",mode="SHADOW",enabled=True)
        assert model["online"] and model["queued"]+model["inflight"]==model["pending"]
        assert len(model["next_sample_ms"])==31 and model["screen_enabled"]
        local.send(heartbeat)
        for mode,expected,id in [("forest","smoke",1),("power","tower",2),("slide","debris",3),
                                 ("wildlife","tiger",7),("rescue","person",26),("wildlife","tiger",27),("rescue","person",31)]:
            p=camera(id,15,mode)
            uplink.send(p,fragment=True)
            assert downlink.read()==p
            response=inference_trace(ground,id,15,mode)
            assert response["event"]==expected
            assert (response["run_id"],response["id"],response["frame_id"])==("contract-test",id,15)
            jpeg=base64.b64decode(response["image"])
            assert hashlib.sha256(jpeg).hexdigest()==ModelFixture.calls[-1]
            assert response["route"]=="manual" and not ModelFixture.screened
        print("PASS air/ground H.264, JPEG, five mission schemas, manual bypass and evidence association")
        # Skip a sequence; the incomplete GOP must be dropped for both consumers.
        uplink.send(camera(1,17,key=False))
        uplink.send(camera(1,18,key=True))
        restored=downlink.read()
        prefix=struct.unpack(">I",restored[:4])[0]
        assert json.loads(restored[4:4+prefix])["frame_id"]==18
        ground.expect("AI",frame_id=18)
        ModelFixture.bad='{"event":"normal"'
        # Reuse the JPEG decoded from our H.264 fixture, without an external image set.
        uplink.send(camera(1,19,codec="jpeg",data=jpeg))
        encoded=downlink.read()
        prefix=struct.unpack(">I",encoded[:4])[0]
        converted=json.loads(encoded[4:4+prefix])
        assert converted["codec"].startswith("avc1.") and converted["fps"]==64
        result=inference_trace(ground,1,19,failed=True)
        assert result["event"]=="unknown" and result.get("error")
        ModelFixture.bad=False
        print("PASS gap recovery, local JPEG to H.264 fallback, invalid model reply handling")
        ground.send(dict(type="SIM",cmd="LOAD",count=100000))
        ground.expect("CLUSTER",count=100000,mode="SIMULATION")
        calls=len(ModelFixture.calls)
        skipped=camera(2,20)
        uplink.send(skipped)
        assert downlink.read()==skipped
        note=ground.expect("AI_PROGRESS",id=2,frame_id=20,stage="skipped",mode="SIMULATION")
        assert note["reason"] and note["manual"] and "image" not in note
        assert "next_sample_ms" not in ground.expect("MODEL",mode="SIMULATION",enabled=False)
        assert len(ModelFixture.calls)==calls
        ground.send(dict(type="SIM",cmd="FAULT",scope="rack",index=3))
        rack=ground.expect("CLUSTER",failed=100)
        assert rack["idle"]+rack["running"]==9900
        ground.send(dict(type="SIM",cmd="RESTORE"))
        ground.expect("CLUSTER",failed=0)
        stop(compute)
        ground.expect("STATUS",compute=False)
        p=camera(3,25)
        uplink.send(p)
        assert downlink.read()==p
        compute=launch("compute")
        ground.expect("STATUS",compute=True)
        # Wait for the staggered startup deadlines of the first three cameras.
        while any(ground.expect("MODEL",service="online")["next_sample_ms"][:3]):
            pass
        uplink.send(camera(1,31,manual=False))
        assert inference_trace(ground,1,31,manual=False)["route"]=="candidate"
        before=len(ModelFixture.calls)
        uplink.send(camera(2,31,"power",manual=False))
        result=ground.expect("AI",id=2,frame_id=31)
        assert result["route"]=="filtered" and result["event"]=="unflagged" and result["ms"]==0
        assert "http_status" not in result and len(ModelFixture.calls)==before
        uplink.send(camera(3,31,"slide",manual=False))
        assert inference_trace(ground,3,31,"slide",manual=False)["route"]=="fallback"
        assert len(ModelFixture.calls)==before+1
        ground.expect("MODEL",screened=2,filtered=1,forwarded=1,fallback=1,direct=0,success=2)
        for frame,bad in enumerate(['{"event":"normal","event":"fire"}','{"event":"person"}',
                                    '{"event":"smoke"} extra','{"event":"normal","note":1}'],32):
            ModelFixture.bad=bad
            uplink.send(camera(1,frame))
            result=inference_trace(ground,1,frame,failed=True)
            assert result["event"]=="unknown" and result["review"]
        ModelFixture.bad=False
        print("PASS negative, candidate, service failure, counters and strict JSON rejection")
        print("PASS manual and periodic model progress, skipped simulation requests and reconnect")
        print("PASS fault injection, compute restart and live video during AI outage")
        stop(airplane)
        ground.expect("STATUS",flight=False)
        stop(compute)
    stop(gateway)
    with open(recording,"rb") as f:
        for _,source,packet in frames(f):
            if source!=0:
                continue
            size=struct.unpack(">I",packet[:4])[0]
            assert json.loads(packet[4:4+size])["frame_id"] != 17, "A discarded delta entered the recording"
    playback=launch("gateway","--replay",recording)
    for port in [8081,9001,9002,9003,9004]:
        with socket.socket() as sock:
            assert sock.connect_ex((ADDR,port))!=0
    with ExitStack() as resources:
        view=WS(8080)
        resources.callback(view.close)
        view.expect("STATUS",replay=True)
        # The recording includes both sustained-control exercises before the first frame.
        view.expect("AI_PROGRESS",timeout=30,stage="inferencing",manual=True,frame_id=15)
        view.expect("AI",event="smoke")
        view.expect("REPLAY_RESET",timeout=12)
        view.expect("AI_PROGRESS",timeout=30,stage="completed",manual=True,frame_id=15)
        view.expect("AI",event="smoke")
    stop(playback)
    print("PASS filtered GOP, replay reset and second loop without other roles")
    assert all(proc.returncode==0 for proc in ROLES)


if __name__=="__main__":
    check_ports()
    server=ThreadingHTTPServer((ADDR,0),ModelFixture)
    api=f"http://127.0.0.1:{server.server_port}/v1/chat/completions"
    threading.Thread(target=server.serve_forever,daemon=True).start()
    scratch=ROOT/".work"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temp, (scratch/"test-services.log").open("wb") as logfile:
        try:
            exercise(str(Path(temp)/"replay.agp"))
        finally:
            for proc in ROLES:
                if proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=8)
            server.shutdown()
            server.server_close()
