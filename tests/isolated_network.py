"""Exercise all three Linux roles on private virtual links. No host interfaces are changed."""
from contextlib import ExitStack, contextmanager
import ctypes
import hashlib
import base64
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time

from integration import ModelFixture, WS, ROOT, camera, msg, stop

CLONE_NEWNET = 0x40000000
LIBC = ctypes.CDLL(None, use_errno=True)
LIBC.setns.argtypes = [ctypes.c_int,ctypes.c_int]
LIBC.setns.restype = ctypes.c_int


@contextmanager
def namespace(pid):
    """Only the calling thread enters this namespace. Sockets keep their creating namespace."""
    home = os.open("/proc/thread-self/ns/net",os.O_RDONLY)
    new = os.open(f"/proc/{pid}/ns/net",os.O_RDONLY)
    try:
        if LIBC.setns(new, CLONE_NEWNET):
            raise OSError(ctypes.get_errno(),"setns")
        yield
    finally:
        ret = LIBC.setns(home, CLONE_NEWNET)
        os.close(home)
        os.close(new)
        if ret:
            raise OSError(ctypes.get_errno(),"restore network namespace")


def ip(*args):
    subprocess.run(["ip",*args],check=True)


def peer(stack,index):
    # A bound stdin keeps the private stack alive until its children have been reaped.
    keeper = stack.enter_context(subprocess.Popen(["unshare","--net","cat"],stdin=subprocess.PIPE,
                                                   stdout=subprocess.DEVNULL))
    stack.callback(keeper.stdin.close)
    target = Path(f"/proc/{keeper.pid}/ns/net")
    start = time.monotonic()
    while target.stat().st_ino == Path("/proc/self/ns/net").stat().st_ino:
        if keeper.poll() is not None or time.monotonic()-start>3:
            raise RuntimeError("Could not create isolated peer")
        time.sleep(.01)
    name = f"link{index}"
    iface = f"peer{index}"
    addr = f"10.91.{index}"
    ip("link","add",name,"type","veth","peer","name",iface)
    ip("link","set",iface,"netns",str(keeper.pid))
    ip("addr","add",addr+".1/30","dev",name)
    ip("link","set",name,"up")
    with namespace(keeper.pid):
        ip("link","set","lo","up")
        ip("addr","add",addr+".2/30","dev",iface)
        ip("link","set",iface,"up")
    return keeper.pid,addr+".1",name


def main():
    if sys.argv[1:]!=["--inside"]:
        os.environ["PATROL_PARENT_NET"]=str(Path("/proc/self/ns/net").stat().st_ino)
        os.execvp("unshare",["unshare","--user","--map-root-user","--net",
                              sys.executable,"-B",str(Path(__file__).resolve()),"--inside"])
    # Never configure the calling machine, even if invoked by hand with --inside.
    original=os.environ.pop("PATROL_PARENT_NET",None)
    if (not original or str(Path("/proc/self/ns/net").stat().st_ino)==original
            or {name for _,name in socket.if_nameindex()}!={"lo"}):
        raise RuntimeError("An empty private network namespace is required")
    ip("link","set","lo","up")
    work = ROOT / ".work"
    work.mkdir(exist_ok=True)
    evidence = {}
    with ExitStack() as stack:
        log=stack.enter_context((work/"isolated-roles.log").open("wb"))
        flight, server1, wire1 = peer(stack,1)
        compute, server2, wire2 = peer(stack,2)
        def start(role,host,endpoint=None):
            env=os.environ.copy()
            if endpoint:
                env["PATROL_API"]=endpoint
            binary=env.get("PATROL_TEST_"+role.upper(),str(ROOT/"patrol"))
            process=subprocess.Popen([binary,role,"--host",host],cwd=ROOT,env=env,stdout=log,stderr=log)
            stack.callback(stop,process)

        def ws(port,path="/ws"):
            w=WS(port,path)
            stack.callback(w.close)
            return w
        start("gateway","0.0.0.0")
        console=ws(8080)
        view=ws(8080,"/video")
        with namespace(compute):
            http=ThreadingHTTPServer(("127.0.0.1",0),ModelFixture)
            threading.Thread(target=http.serve_forever,daemon=True).start()
            stack.callback(http.server_close)
            stack.callback(http.shutdown)
            start("compute",server2,f"http://127.0.0.1:{http.server_port}/v1/chat/completions")
        with namespace(flight):
            start("flight",server1)
            sim=ws(8081)
            frames=ws(8081,"/video")
        sim.expect("STATUS",gateway=True,compute=True)
        def heartbeat():
            sim.send(dict(type="TELEMETRY",run_id="contract-test",uavs=[{"id":1}]))
            console.expect("TELEMETRY",run_id="contract-test")
        def check_frame(seq):
            pkt=camera(1,seq)
            frames.send(pkt)
            assert view.read()==pkt
            obs=console.expect("AI",id=1,frame_id=seq)
            assert hashlib.sha256(base64.b64decode(obs["image"])).hexdigest()==ModelFixture.calls[-1]
        heartbeat()
        check_frame(101)
        evidence.update(network_stacks=3,links=2,video_identical=True,jpeg_matched=True,
                        model="isolated HTTP contract fixture")
        print("PASS 3 private network stacks, two veth links, TCP H.264 payload and decoded JPEG",flush=True)
        console.send(msg("TAKE_CONTROL"))
        lease=sim.expect("CONTROL",cmd="TAKE_CONTROL")["lease"]
        console.send(msg("MANUAL_MOVE",lease=lease,seq=1,keys=["KeyW","ShiftLeft"],time=int(time.time()*1000)))
        assert sim.expect("CONTROL",cmd="MANUAL_MOVE")["keys"]==["KeyW","ShiftLeft"]
        # Test the two links independently; only 3's private endpoints are switched.
        for link in [wire2, wire1]:
            lost=time.monotonic()
            ip("link","set",link,"down")
            if link==wire2:
                # Produce real traffic while the compute end is unavailable.
                sent=0
                until=time.monotonic()+12
                while time.monotonic()<until:
                    sent+=1
                    sim.send(dict(type="TELEMETRY",run_id="contract-test",uavs=[{"id":1}]))
                    pkt=camera(2,sent)
                    frames.send(pkt)
                    assert view.read()==pkt
                    status=console.expect("STATUS",timeout=2)
                    if not status["compute"]:
                        assert status["flight"]
                        break
                else:
                    raise AssertionError("Compute link did not time out")
                evidence['frames_received_during_compute_outage']=sent
            else:
                console.expect("STATUS",flight=False,timeout=9)
            offline=time.monotonic()
            ip("link","set",link,"up")
            if link==wire1:
                until=time.monotonic()+12
                while time.monotonic()<until:
                    sim.send(dict(type="TELEMETRY",run_id="contract-test",uavs=[{"id":1}]))
                    status=console.expect("STATUS",timeout=3)
                    if status["flight"]: break
                else: raise AssertionError("Flight link did not recover")
            else:
                console.expect("STATUS",compute=True,timeout=12)
            heartbeat()
            check_frame(102 if link==wire2 else 103)
            evidence[link]={"offline_after_ms":round((offline-lost)*1000),
                            "restored_and_checked_ms":round((time.monotonic()-offline)*1000)}
            print("PASS",link,evidence[link],flush=True)
    print(json.dumps(evidence,ensure_ascii=False),flush=True)


if __name__=="__main__":
    main()
