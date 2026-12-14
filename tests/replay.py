"""Verify that one complete high-rate replay matches the recorded video and timing."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import subprocess
import time

from integration import ROOT, WS, check_ports, stop
from recording import frames


def read_control(channel):
    status = channel.expect('STATUS', replay=True)
    assert not status['compute']
    count = 0
    while True:
        message = channel.read()
        if message['type'] == 'AI':
            count += 1
        if message['type'] == 'REPLAY_RESET':
            return count


def verify(path):
    check_ports()
    expected = sha256()
    count = results = 0
    with path.open('rb') as source:
        for stamp, origin, data in frames(source):
            if origin == 0:
                if not count:
                    first_ms = stamp
                last_ms = stamp
                count += 1
                expected.update(data)
            elif origin == 3 and json.loads(data)['type']=='AI':
                results += 1
    actual = sha256()
    server = subprocess.Popen([ROOT/'patrol','gateway','--replay',path],
                              cwd=ROOT,stdout=subprocess.DEVNULL)
    try:
        control, video = WS(8080), WS(8080,'/video')
        with ThreadPoolExecutor(max_workers=1) as worker:
            loop = worker.submit(read_control,control)
            for i in range(count):
                data = video.read()
                if not i:
                    first = time.monotonic()
                actual.update(data)
            elapsed = round((time.monotonic()-first)*1000)
            assert actual.digest() == expected.digest()
            assert abs(elapsed-(last_ms-first_ms)) < 500, 'Replay drift exceeds 500 ms'
            assert loop.result(timeout=6)==results
            control.expect('WORLD',timeout=3)
            assert isinstance(video.read(),bytes)
        video.close()
        control.close()
    finally:
        stop(server)
    print(json.dumps(dict(frames=count,ai=results,duration_ms=last_ms-first_ms,
        playback_ms=elapsed,sha256=actual.hexdigest(),byte_match=True,loop_reset=True)))


if __name__ == '__main__':
    verify(ROOT/'recordings/demo-v12.agp')
