"""Fit mission-specific heads on top of a statically quantized YOLO11n-cls backbone."""
from pathlib import Path
import json,hashlib,time,sys,os
import numpy as np
import cv2
import onnxruntime as ort
import onnx
from onnx import helper,numpy_helper
from sklearn.linear_model import LogisticRegression

root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'machine2/inference'))
from screen import THRESHOLD, MOBILE, tensor
# ONNX's native Windows shape inference needs a local ASCII relative path.
os.chdir(root)
work=Path('.work/screen31')
assert work.is_dir() and not (work/'patrol-int8.onnx').exists(), 'Generate images first, then use a clean training directory'
print('Training output',work.resolve(),flush=True)
os.environ.setdefault('YOLO_CONFIG_DIR',str(root/work/'ultralytics'))
os.environ.setdefault('YOLO_OFFLINE','true')
os.environ.setdefault('YOLO_AUTOINSTALL','false')
cv2.setNumThreads(2)
data=work/'samples'
checkpoint=root/'models/yolo11n-cls.pt'
fp=work/'yolo-features.onnx'
backbone=work/'int8-features.onnx'
modelpath=work/'patrol-int8.onnx'
classes={'forest':['normal','smoke','fire','both'],'power':['normal','tilted'],
 'slide':['normal','landslide'],'wildlife':['normal','cow','sheep','wild_boar','tiger','deer','bear'],'rescue':['normal','person']}
def image(p,mission=None):
    bgr=cv2.imdecode(np.frombuffer(p.read_bytes(),np.uint8),cv2.IMREAD_COLOR)
    return tensor(bgr,mission)
def identity(path):
    m,l,i,_=path.stem.split('-')
    return m,l,int(i)
def session(path):
    opt=ort.SessionOptions()
    opt.intra_op_num_threads=2
    return ort.InferenceSession(str(path),opt,providers=['CPUExecutionProvider'])
def visible(p):
    m,l,i,group=p.stem.split('-')
    if l=='normal':return True
    n=data/f'{m}-normal-{i}-{group}.jpg'
    def rgb(f):return cv2.imdecode(np.frombuffer(f.read_bytes(),np.uint8),cv2.IMREAD_COLOR)
    a=rgb(p);b=rgb(n)
    return int(np.sum(np.max(cv2.absdiff(a,b),axis=2)>35))>=40
assert len(list(data.glob('*.jpg')))==6720, 'Incomplete collection of paired frames'
files=[p for p in sorted(data.glob('*.jpg')) if visible(p)]
print('Usable views',len(files),flush=True)
train=[p for p in files if identity(p)[2]<240]
if not fp.exists():
    assert hashlib.sha256(checkpoint.read_bytes()).hexdigest()=='c62d41bf9625777760018bf914d2e6cd472420ccd01706d97a61cb6c82502bd7'
    import torch
    from ultralytics import YOLO
    net=YOLO(checkpoint).model.eval().cpu().fuse().model
    body=torch.nn.Sequential(*list(net)[:-1],net[-1].conv,net[-1].pool,torch.nn.Flatten()).eval()
    with torch.no_grad():
        torch.onnx.export(body,torch.zeros(1,3,224,224),str(fp),input_names=['image'],output_names=['features'],opset_version=17,dynamo=False)
    print('exported',fp.stat().st_size)
if not backbone.exists():
    from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static
    class Calibration(CalibrationDataReader):
        def __init__(self):
            self.files=iter(train[::14])
        def get_next(self):
            p=next(self.files,None)
            return {'image':image(p)} if p else None
    quantize_static(str(fp),str(backbone),Calibration(),quant_format=QuantFormat.QDQ,
        activation_type=QuantType.QInt8,weight_type=QuantType.QInt8,per_channel=True,op_types_to_quantize=['Conv'])
    print('quantized',backbone.stat().st_size)
sess=session(backbone)
cache=work/'features.npz'
if not cache.exists():
    feats=np.vstack([sess.run(None,{'image':image(p)})[0] for p in files])
    np.savez(cache,features=feats,names=[p.name for p in files])
with np.load(cache) as z:
    assert list(z['names'])==[p.name for p in files]
    feats=z['features']
mobile=[i for i,p in enumerate(files) if identity(p)[0] in MOBILE|{'empty'}]
cache=work/'mobile-features.npz'
if not cache.exists():
    samples=np.vstack([sess.run(None,{'image':image(files[i],'wildlife')})[0] for i in mobile])
    np.savez(cache,features=samples,names=[files[i].name for i in mobile])
with np.load(cache) as z:
    assert list(z['names'])==[files[i].name for i in mobile]
    focused=feats.copy()
    focused[mobile]=z['features']
print('embeddings',feats.shape)
m=onnx.load(backbone)
m.graph.output.pop()
all_w=[];all_b=[]
for mission,labels in classes.items():
    rows=[i for i,p in enumerate(files) if identity(p)[0] in (mission,'empty') and identity(p)[2]<240]
    x=(focused if mission in MOBILE else feats)[rows];y=[labels.index(identity(files[i])[1]) for i in rows]
    clf=LogisticRegression(C=2,class_weight='balanced',max_iter=1000,random_state=8).fit(x,y)
    w=clf.coef_.T;b=clf.intercept_
    if len(labels)==2:
        w=np.column_stack([np.zeros_like(w),w]);b=np.array([0,b[0]])
    all_w.append(w);all_b.append(b)
    print(mission,'train',len(rows),'acc',round(clf.score(x,y),3))
W=np.hstack(all_w).astype(np.float32);b=np.hstack(all_b).astype(np.float32)
m.graph.initializer.extend([numpy_helper.from_array(W,'weights'),numpy_helper.from_array(b,'bias')])
m.graph.node.append(helper.make_node('Gemm',['features','weights','bias'],['logits']))
m.graph.output.append(helper.make_tensor_value_info('logits',onnx.TensorProto.FLOAT,[1,len(b)]))
helper.set_model_props(m,{'classes':json.dumps(classes),'model':'YOLO11n-cls INT8','input':'RGB 224x224 /255; see screen.tensor for wildlife and rescue','base_sha256':hashlib.sha256(checkpoint.read_bytes()).hexdigest()})
onnx.checker.check_model(m);onnx.save(m,modelpath)
print('model',modelpath,modelpath.stat().st_size, sum(n.op_type=='QuantizeLinear' for n in m.graph.node))
sess=session(modelpath)
times=[]
def predict(p,mission):
    t=time.perf_counter()
    logits=sess.run(None,{'image':image(p,mission)})[0][0]
    times.append((time.perf_counter()-t)*1000)
    start=0
    for name,labels in classes.items():
        if mission==name:break
        start+=len(labels)
    logits=logits[start:start+len(labels)]
    prob=np.exp(logits-logits.max());prob/=prob.sum()
    return float(prob[1:].sum()),labels[np.argmax(prob)]
rows=[]
for p in files:
    mission,label,i=identity(p)
    if i<240:continue
    for group in ([mission] if mission!='empty' else classes):
        score,top=predict(p,group)
        rows.append(dict(mission=group,photo=p.name,expected=label,score=score,top=top,split='dev' if i<280 else 'test'))
for mission in classes:
    for scope in ['dev','test']:
        pairs=[r for r in rows if r['mission']==mission and r['split']==scope]
        pos=[r for r in pairs if r['expected']!='normal']
        neg=[r for r in pairs if r['expected']=='normal']
        print(mission,scope,'pos',len(pos),'neg',len(neg),'screened TP/FP',sum(r['score']>=THRESHOLD[mission] for r in pos),sum(r['score']>=THRESHOLD[mission] for r in neg),
          'minpos',round(min((r['score'] for r in pos),default=-1),4),'top1 pos',sum(r['top']==r['expected'] for r in pos))
print('p50/p95',np.percentile(times,[50,95]))
(work/'scores.json').write_text(json.dumps(rows,indent=2))
