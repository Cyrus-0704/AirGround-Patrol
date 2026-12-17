"""Run separately with unshare -Urn after enabling loopback in the new namespace."""
from contextlib import ExitStack, closing
from http.server import ThreadingHTTPServer
import base64
import hashlib
import itertools
import json
import math
import subprocess
import threading
import time

import integration as lab
from integration import WS, camera, msg


class Fixture(lab.ModelFixture):
    """Control model answers without bypassing either HTTP request or the C parser."""
    first = second = "fire"
    hold = {}

    def reply(self, data):
        if self.path == "/screen":
            data.update(label=self.first, candidate=self.first != "normal")
        else:
            data["choices"][0]["message"]["content"] = json.dumps({"event": self.second})
        if self.path in self.hold:
            arrived, release = self.hold[self.path]
            arrived.set()
            assert release.wait(4)
        super().reply(data)


def exercise(stack):
    for role in ("gateway", "flight", "compute"):
        stack.callback(lab.stop, lab.launch(role))
    def ws(port, path="/ws"):
        return stack.enter_context(closing(WS(port, path)))

    local, ground = ws(8081), ws(8080)
    up, down = ws(8081, "/video"), ws(8080, "/video")
    seq = itertools.count(100)
    def telemetry(epoch=0):
        local.send(dict(type="TELEMETRY", run_id="contract-test", scene={"fire_epoch":epoch}))
        ground.expect("TELEMETRY", scene={"fire_epoch":epoch})

    def mode(name):
        ground.send(dict(type="SIM", cmd="MODE", mode=name))
        ground.expect("CLUSTER", mode=name)

    def pilot(id, quality):
        ground.send(msg("PILOT_VIEW", id, quality=quality))
        local.expect("CONTROL", cmd="PILOT_VIEW", owner="remote", id=id, quality=quality)

    def video(selected):
        # Packets arrive on one ordered stream. A leaked background frame fails this assertion.
        pair = [camera(i, next(seq), manual=False) for i in (1 if selected == 31 else 31, selected or 1)]
        for packet in pair:
            up.send(packet)
        for packet in pair[-1:] if selected else pair:
            assert down.read() == packet

    local.expect("STATUS", gateway=True)
    telemetry()
    ground.expect("STATUS", flight=True, compute=True)
    ground.send(dict(type="FLIGHT_PING", time=917))
    assert abs(ground.expect("FLIGHT_PONG", time=917)["flight_ms"]-time.time()*1000) < 2000
    mode("SIMULATION")
    ground.send(msg("WATCH", 31))
    local.expect("CONTROL", cmd="WATCH", id=31, owner="remote")
    video(None)
    for id, quality in [(31,"360-10"), (1,"720-15"), (1,"720-30"), (31,"360-64"),
                        (26,"720-64"), (26,"current"), (31,"360-20")]:
        pilot(id, quality)
        video(id)
    ground.send(msg("PILOT_VIEW", 1, quality="unsupported"))
    ground.send(msg("WATCH", 1))
    local.expect("CONTROL", cmd="WATCH", id=1)
    video(31)
    # Renew once. The first deadline has passed at 5.4 s, the second at 7 s.
    time.sleep(1.5)
    telemetry()
    pilot(31, "360-20")
    for _ in range(3):
        time.sleep(1.3)
        telemetry()
    video(31)
    time.sleep(1.6)
    telemetry()
    video(None)
    pilot(1, "720-15")
    pilot(1, "off")
    local.expect("CONTROL", cmd="KEYFRAME", all=True)
    video(None)
    pilot(31, "360-20")
    ground.close()
    local.expect("CONTROL", cmd="PILOT_VIEW", id=31, quality="off")
    ground = ws(8080)
    telemetry()
    video(None)
    assert not Fixture.screened and not Fixture.calls
    print("PASS WATCH, pilot quality, switch, renewal, expiry, exit and disconnect")

    mode("SHADOW")
    point = [355.25, 282]
    def verify(result, dispatch):
        assert bool(result.get("dispatch")) == dispatch, result["task_id"]
        # A WATCH marker on the same control path is an ordered barrier: no sleeps
        # or negative socket timeouts, and an extra dispatch cannot go unnoticed.
        ground.send(msg("WATCH", 12))
        if dispatch:
            order = local.expect("CONTROL")
            assert order["cmd"] == "FIRE_RESPONSE" and order["target"] == point
            assert all(order[k] == result[k] for k in ("task_id","run_id","fire_epoch"))
        marker = local.expect("CONTROL")
        assert marker["cmd"] == "WATCH" and marker["id"] == 12, marker

    # Use independent channels so each periodic request is eligible immediately.
    def check(id, first, second, epoch=1, dispatch=False, manual=False, **fields):
        telemetry(epoch)
        before = len(Fixture.descriptions)
        Fixture.first, Fixture.second = first, second
        meta = dict(fire_epoch=epoch, contact=point)
        meta.update(fields)
        if meta["contact"] is None:
            del meta["contact"]
        frame = next(seq)
        up.send(camera(id, frame, manual=manual, **meta))
        result = ground.expect("AI", id=id, frame_id=frame)
        assert result["event"] == second and not result.get("error")
        if not manual:
            assert result["route"] == "candidate" and result["screen_class"] == first
        verify(result, dispatch)
        if result["priority"] == "P3" or result["event"] == "unknown":
            assert "incident_id" not in result
            return
        x,z = meta.get("contact", [result["position"][0], result["position"][2]])
        assert result["incident_point"] == [x,z]
        assert result["location_source"] == ("sighting" if "contact" in meta else "camera")
        # X increases east, Z increases south, and Y is altitude, not northing.
        assert math.isclose(result["latitude"], 30.6-z/111320, rel_tol=0, abs_tol=1e-9)
        assert math.isclose(result["longitude"], 104+x/(111320*math.cos(math.radians(30.6))),
                            rel_tol=0, abs_tol=1e-9)
        if result["incident_id"] == result["task_id"]:
            note=ground.expect("ALERT_NOTE")
            assert all(note[k]==result[k] for k in ("run_id","task_id","incident_id","mission","evidence"))
            assert "image" not in note and "event" not in note
            digest,prompt=Fixture.descriptions[-1]
            assert digest==hashlib.sha256(base64.b64decode(result["image"])).hexdigest()
            assert result["evidence"] in prompt
            if Fixture.bad_description:
                assert note["source"]=="template" and note["description"]==result["evidence"]
            else:
                assert note["source"]=="model" and note["description"]=="画面中部可以看到烟雾。"
            assert len(Fixture.descriptions)==before+1
        else:
            assert len(Fixture.descriptions)==before
        return result["incident_id"]

    fire = check(1, "smoke", "fire")
    smoke = check(2, "fire", "smoke")
    assert fire and smoke and smoke != fire
    check(3, "fire", "normal")
    assert check(4, "fire", "fire", contact=None) == fire
    check(5, "fire", "fire", contact=[3100,100])
    check(6, "fire", "fire", run_id="old-run")
    check(7, "fire", "fire", fire_epoch=9)
    assert check(8, "fire", "fire", dispatch=True) == fire
    assert check(9, "both", "both") == fire
    assert check(10, "fire", "both", epoch=2, dispatch=True) != fire
    check(11, "both", "fire", epoch=3, dispatch=True)
    check(12, "both", "both", epoch=4, dispatch=True)
    check(13, "fire", "fire", epoch=5, manual=True)
    assert check(1, "fire", "smoke", manual=True, contact=[357,285]) == smoke
    Fixture.bad_description='{"description":'
    assert check(2, "fire", "smoke", manual=True, contact=None, position=[-331,79,-145]) != smoke
    Fixture.bad_description='{"description":"画面中有爆炸引发的火灾。"}'
    check(2, "fire", "smoke", manual=True, contact=None, position=[-756,79,-145])
    Fixture.bad_description=False
    Fixture.second="fire"
    print("PASS incident reuse, first-frame attachment, model note, template fallback and location conversion")
    print("PASS same-frame double confirmation, disagreement, missing point, old run/epoch, duplicate and manual bypass")

    # Hold one answer inside Qwen and a second frame inside YOLO while switching mode.
    infer = Fixture.hold["/v1/chat/completions"] = threading.Event(), threading.Event()
    screen = threading.Event(), threading.Event()
    try:
        up.send(camera(14, 500, manual=False, contact=point, fire_epoch=5))
        assert infer[0].wait(3)
        calls = len(Fixture.calls)
        Fixture.hold["/screen"] = screen
        up.send(camera(15, 501, manual=False, contact=point, fire_epoch=5))
        assert screen[0].wait(3)
        mode("SIMULATION")
        screen[1].set()
        ground.expect("AI_PROGRESS", id=15, frame_id=501, stage="skipped")
        assert len(Fixture.calls) == calls
        infer[1].set()
        late = ground.expect("AI", id=14, frame_id=500, event="fire")
        assert "incident_id" not in late
        verify(late, False)
        print("PASS no dispatch from late Qwen result and no post-switch submission from YOLO")
    finally:
        screen[1].set()
        infer[1].set()


if __name__ == "__main__":
    lab.check_ports()
    with ThreadingHTTPServer((lab.ADDR, 0), Fixture) as server, ExitStack() as resources:
        lab.logfile = subprocess.DEVNULL
        lab.api = f"http://{lab.ADDR}:{server.server_port}/v1/chat/completions"
        threading.Thread(target=server.serve_forever, daemon=True).start()
        resources.callback(server.shutdown)
        exercise(resources)
