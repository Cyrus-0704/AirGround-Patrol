"""Run with Python 3 outside the editor."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'Content/Python'))
from linxun_pose import PoseBuffer

def packet(t,selected=1,hide=0):
    x=24*t
    yaw=(359+50*t)%360
    return dict(selected=selected,poses=[[x,2,3,0,0,yaw,0,0,'AUTO',90,12,24] for _ in range(31)],
                views=[[x-11,2,6,0,-10,yaw,70,1920,hide]])

buffer=PoseBuffer()
for i in range(61):
    t=i/60
    if i%3!=1:buffer.push(t,packet(t))
    _,frame,cut=buffer.read(t)
    assert cut==(i==0)
    assert abs(frame['poses'][0][0]-frame['views'][0][0]-11)<1e-7
    if i>2:
        assert abs(frame['poses'][0][0]-previous-.4)<1e-7
        assert abs((frame['views'][0][5]-angle+180)%360-180)<1
    previous=frame['poses'][0][0]
    angle=frame['views'][0][5]
for t,selected,hide in [(1.01,2,0),(1.02,2,2),(1.5,2,2)]:
    p=packet(t,selected,hide)
    buffer.push(t,p)
    assert buffer.read(t)==(t,p,True)
print('PASS uneven cadence, relative pose, yaw wrap, switch, first person and reconnect')
