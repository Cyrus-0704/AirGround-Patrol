"""Build low-cost canopy clusters from Poly Haven's full needle geometry."""
from pathlib import Path
import numpy as np, json, fast_simplification as fs
base=Path(__file__).resolve().parents[1]/'BuildData'
root=base/'Haven'
def source(name,model):
    doc=json.loads((root/(name+'.gltf')).read_text())
    def attr(i):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']]
        return np.memmap(root/(name+'.bin'),dtype={5126:'<f4',5125:'<u4',5123:'<u2'}[a['componentType']],mode='r',offset=v.get('byteOffset',0)+a.get('byteOffset',0),shape=(a['count'],{'SCALAR':1,'VEC3':3,'VEC2':2}[a['type']]))
    for p in doc['meshes'][model]['primitives']:
        yield p['material'],attr(p['attributes']['POSITION']),attr(p['indices']).reshape(-1,3)
def pack(points,faces,uv,tint):
    return {'v':np.column_stack([points,tint,uv]).round(6).tolist(),'t':faces.tolist()}
def wood(parts,h,budget):
    vs=[];ts=[];off=0
    for m,p,t in parts:
        if m==2:continue
        vs.append(p);ts.append(t.astype('int32')+off);off+=len(p)
    v=np.concatenate(vs)[:,[0,2,1]].astype('float64')
    f=np.concatenate(ts)
    v,rev=np.unique(v.round(5),axis=0,return_inverse=True)
    f=rev[f].astype('int32')
    if budget>=2000:
        v,f=fs.simplify(v,f,target_count=budget,agg=7)
        # Split triangle corners at duplicate/non-manifold junctions in the scan.
        tri=v[f]
        good=np.linalg.norm(np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]),axis=1)>1.e-7
        tri=tri[good]
        v=tri.reshape(-1,3)
        f=np.arange(len(v)).reshape(-1,3)
    if budget<2000:
        # Keep a tapered stem and radial limbs even at mid distance.
        v=[];f=[]
        def rod(a,b,r,sides):
            a=np.array(a);b=np.array(b)
            axis=b-a;axis/=np.linalg.norm(axis)
            perp=np.cross(axis,[1,0,0]);perp/=np.linalg.norm(perp)
            second=np.cross(axis,perp)
            start=len(v)
            for x,width in [(a,r),(b,r*.17)]:
                for k in range(sides):
                    angle=k*2*np.pi/sides
                    v.append(x+width*(perp*np.cos(angle)+second*np.sin(angle)))
            for k in range(sides):
                nxt=(k+1)%sides
                f.extend([[start+k,start+k+sides,start+nxt],[start+nxt,start+k+sides,start+nxt+sides]])
        rod([0.,0.,-.03*h],[0.,0.,h*.992],.018*h,8)
        branches=parts[0][1]
        for j in range(50 if budget>500 else 14):
            z=.23+.74*j/(50 if budget>500 else 14);a=j*2.39996
            target=np.array([.22*np.cos(a),.22*np.sin(a),z])*h
            samples=branches[::8][:,[0,2,1]]
            tip=samples[np.argmin(((samples-target)**2).sum(1))]
            rod([0.,0.,tip[2]-.035*h],tip,.004*h,3)
        v=np.asarray(v);f=np.asarray(f)
    uv=np.column_stack([(v[:,0]+v[:,1])*.82,v[:,2]*.49])
    return pack(v/h,f,uv,np.ones_like(v))
def crown(points,h,species,cell,seed):
    rng=np.random.default_rng(seed)
    # Spatially sample real twig centroids. Orient paired sprays along each branch.
    p=points[::7][:,[0,2,1]].astype('float64')
    k=np.floor(p/cell).astype('int32')
    _,idx=np.unique(k,axis=0,return_index=True)
    x=p[idx];n=len(x)
    a=np.arctan2(x[:,1],x[:,0])+rng.uniform(-.48,.48,n)
    pitch=rng.uniform(-.44,.48,n)+np.clip((x[:,2]/h-.84)*4,0,.9)
    axis=np.column_stack([np.cos(a)*np.cos(pitch),np.sin(a)*np.cos(pitch),np.sin(pitch)])
    right=np.column_stack([-np.sin(a),np.cos(a),np.zeros(n)])
    up=np.cross(axis,right)
    length=rng.uniform(1.75,2.7,n)*cell
    width=length*(.48 if species=='fir' else .34)
    if species=='fir':left,top,rightuv,bottom=.307,.395,.648,.795
    else:left,top,rightuv,bottom=.005,.012,.231,.433
    vs=[];uv=[];fc=[];shade=[]
    shade0=rng.uniform(.68,1.08,n)*(.68+.38*x[:,2]/h)
    for j in range(2):
        rot=rng.uniform(-.33,.33,n)+(-.68 if not j else .78)
        cross=right*np.cos(rot[:,None])+up*np.sin(rot[:,None])
        offset=len(vs)*n
        for sign,t in [(-1,-.53),(1,-.53),(1,.47),(-1,.47)]:
            vs.append(x+axis*(length*t)[:,None]+cross*(width*sign)[:,None])
            uv.append(np.tile([left if sign<0 else rightuv,top if t>0 else bottom],(n,1)))
            shade.append(np.column_stack([shade0,shade0,np.zeros(n)]))
        for tri in [(0,2,1),(0,3,2)]:fc.append(np.arange(n)[:,None]+offset+np.array(tri)*n)
    return pack(np.concatenate(vs)/h,np.concatenate(fc),np.concatenate(uv),np.concatenate(shade))
def far(kind):
    data=json.loads((base/('Grove'+str(kind)+'.json')).read_text())
    for p in data['v']:p[5]=1
    trunk=[];faces=[]
    for z,r in [(-.02,.009),(.75,.002)]:
        for i in range(4):
            a=i*np.pi/2;trunk.append([r*np.cos(a),r*np.sin(a),z,1,1,1,i/4,z])
    for i in range(4):
        k=(i+1)%4;faces.extend([[i,i+4,k],[k,i+4,k+4]])
    return [{'v':trunk,'t':faces},data]
for species,model,kind in [('pine',0,6),('pine',1,7),('pine',2,8),('fir',0,0),('fir',1,1),('fir',2,2)]:
    parts=list(source(species+'_tree_01',model))
    points=next(p for m,p,t in parts if m==2)
    h=float(np.max(points[:,1]))
    lods=[]
    for cell,budget in [(.023,7900),(.055,1150),(.104,230)]:
        lods.append([wood(parts,h,budget),crown(points,h,species,h*cell,kind+40)])
    lods.append(far(kind))
    print(kind,[[len(m['t']) for m in lod] for lod in lods],flush=True)
    (base/('Conifer'+str(kind)+'.json')).write_text(json.dumps(lods,separators=(',',':')))
