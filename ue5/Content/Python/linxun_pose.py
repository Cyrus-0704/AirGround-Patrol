"""Presentation-only interpolation for irregular browser pose updates."""
from collections import deque
from math import dist

def angle(a,b,t):
    return a+((b-a+180)%360-180)*t

class PoseBuffer:
    def __init__(self,delay=.032):
        self.delay=delay
        self.samples=deque(maxlen=12)
        self.cut=False

    def push(self,stamp,packet):
        if self.samples:
            last,old=self.samples[-1]
            if stamp<=last:return
            a,b=old['views'][0],packet['views'][0]
            if (stamp-last>.15 or old['selected']!=packet['selected'] or a[8]!=b[8]
                    or dist(a[:3],b[:3])>12 or abs(a[6]-b[6])>10):
                self.samples.clear()
        if not self.samples:self.cut=True
        self.samples.append((stamp,packet))

    def read(self,now):
        at=now-self.delay
        while len(self.samples)>1 and self.samples[1][0]<=at:self.samples.popleft()
        start,a=self.samples[0]
        cut=self.cut
        self.cut=False
        if len(self.samples)==1 or at<=start:return start,a,cut
        end,b=self.samples[1]
        t=(at-start)/(end-start)
        def blend(p,q):
            return ([p[i]+(q[i]-p[i])*t for i in range(3)]+
                    [angle(p[i],q[i],t) for i in range(3,6)]+p[6:])
        poses=[blend(p,q) for p,q in zip(a['poses'],b['poses'])]
        view=blend(a['views'][0],b['views'][0])
        view[6]+=(b['views'][0][6]-view[6])*t
        return at,dict(a,poses=poses,views=[view]),cut
