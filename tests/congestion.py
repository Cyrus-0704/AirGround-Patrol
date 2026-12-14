"""Run in an isolated Linux network namespace with only loopback up."""
from contextlib import ExitStack, closing
import json
import os
import socket
import struct
import subprocess
import time

from integration import ADDR, ROOT, WS, camera, msg, stop


def packet(stream):
    prefix = stream.read(4)
    assert len(prefix) == 4, "video connection closed during congestion"
    size, = struct.unpack("!I", prefix)
    assert 4 < size <= 4 * 1024 * 1024, "lost video packet boundary"
    data = stream.read(size)
    assert len(data) == size, "truncated video packet"
    return data


def main():
    if {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("Run inside unshare --net with loopback enabled")
    with ExitStack() as stack:
        listeners = []
        for port in (9001, 9002):
            sock = stack.enter_context(socket.socket())
            if port == 9001:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8192)
            sock.settimeout(5)
            sock.bind((ADDR, port))
            sock.listen()
            listeners.append(sock)
        binary = os.getenv("PATROL_TEST_FLIGHT", str(ROOT / "patrol"))
        stack.callback(stop, subprocess.Popen([binary, "flight"], cwd=ROOT))
        video, control = [stack.enter_context(s.accept()[0]) for s in listeners]
        video.settimeout(2)
        stream = stack.enter_context(video.makefile("rb"))
        pilot = stack.enter_context(closing(WS(8081)))
        uplink = stack.enter_context(closing(WS(8081, "/video")))

        # Stop draining video long enough to fill the sender and expire queued frames.
        frames = {i: camera(1, i, manual=False) for i in range(1, 257)}
        for frame in frames.values():
            uplink.send(frame)
        time.sleep(.25)
        command = json.dumps(msg("CAMERA_ROTATE", 2)).encode()
        control.sendall(struct.pack("!I", len(command)) + command)
        pilot.expect("CONTROL", timeout=.4, cmd="CAMERA_ROTATE", id=2)

        # A partial packet must finish before newer frames on this same TCP connection.
        last = count = 0
        fresh = camera(1, 257, manual=False)
        while True:
            frame = packet(stream)
            if frame == fresh:
                break
            size, = struct.unpack("!I", frame[:4])
            seq = json.loads(frame[4:4+size])["frame_id"]
            assert seq > last and frame == frames[seq], "reordered or damaged video"
            last = seq
            count += 1
            uplink.send(fresh)
        assert 0 < count < len(frames), "expected stale frames to be dropped"
        print("PASS control during congestion, same video socket, intact recovery frame")


if __name__ == "__main__":
    main()
