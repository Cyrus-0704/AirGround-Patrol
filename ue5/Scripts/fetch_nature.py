from pathlib import Path
import hashlib,json,urllib.request,concurrent.futures,time
base=Path(__file__).resolve().parents[1]/'BuildData'/'Haven'
base.mkdir(exist_ok=True,parents=True)
def read(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'LinxunStudentScene/1.0'}),timeout=30) as r:return r.read()
        except OSError:
            if i==3: raise
            time.sleep(i+1)
def fetch(name):
    info=json.loads(read('https://api.polyhaven.com/files/'+name))
    files={}
    if name in ['rock_moss_set_01','fern_02','grass_medium_02','rock_face_01','boulder_01','concrete_road_barrier','power_box_01','portable_generator']:
        g=info['gltf']['1k']['gltf']
        files[name+'.gltf']=g
        files[name+'.bin']=g['include'][name+'.bin']
    for k in ['Diffuse','Alpha','nor_dx']:
        if k not in info:continue
        f=info[k]['1k']['jpg']
        files[name+'_'+k+'.jpg']=f
    for filename,item in files.items():
        p=base/filename
        if not p.exists() or hashlib.md5(p.read_bytes()).hexdigest()!=item['md5']:
            b=read(item['url'])
            if len(b)!=item['size'] or hashlib.md5(b).hexdigest()!=item['md5']:raise ValueError(filename)
            p.write_bytes(b)
        print(filename,p.stat().st_size,flush=True)
with concurrent.futures.ThreadPoolExecutor(5) as ex:
    list(ex.map(fetch,'rock_moss_set_01 fern_02 grass_medium_02 rock_face_01 boulder_01 forest_ground_04 rocky_terrain_02 asphalt_02 leafy_grass clay_roof_tiles_02 white_plaster_02 concrete_road_barrier power_box_01 portable_generator'.split()))
