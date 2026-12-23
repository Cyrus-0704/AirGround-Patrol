from pathlib import Path
import hashlib,json,urllib.request,concurrent.futures,shutil,time
root=Path(__file__).resolve().parents[1]/'BuildData'/'Haven'
root.mkdir(exist_ok=True,parents=True)
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'LinxunStudentScene/1.0'}),timeout=95)
def download(pair):
    name,entry=pair
    f=root/name
    for attempt in range(3):
        try:
            if not f.exists() or f.stat().st_size!=entry['size']:
                with get(entry['url']) as r,f.with_suffix('.part'+f.suffix).open('wb') as out:
                    shutil.copyfileobj(r,out,1024*1024)
                f.with_suffix('.part'+f.suffix).replace(f)
            with f.open('rb') as src: digest=hashlib.file_digest(src,'md5').hexdigest()
            if digest!=entry['md5']:
                f.rename(f.with_suffix('.invalid'+f.suffix))
                raise ValueError(name)
            print(name,entry['size'],flush=True)
            return
        except Exception as e:
            print(name,str(e)[:100],flush=True)
            if attempt==2:raise
            time.sleep(2)
files={}
for species in ['fir_tree_01','pine_tree_01']:
    with get('https://api.polyhaven.com/files/'+species) as response:info=json.load(response)
    gltf=info['gltf']['2k']['gltf']
    files[species+'.gltf']=gltf
    files[species+'.bin']=gltf['include'][species+'.bin']
    for k in ['twig_diff','twig_alpha','bark_diff','bark_nor_dx']:
        files[species+'_'+k+'.jpg']=info[k]['2k']['jpg']
with concurrent.futures.ThreadPoolExecutor(5) as pool:list(pool.map(download,files.items()))
