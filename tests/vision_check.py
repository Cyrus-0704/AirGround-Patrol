"""Regression check for identification and response format using fixed existing samples."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import argparse
import json
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'machine2/benchmark'))
from benchmark import MISSIONS, infer

def evaluate(entry):
    mission, label, expected, path = entry
    row = infer(args, MISSIONS[mission]['prompt'], (label, path.name, path.read_bytes()), mission)
    row.update(mission=mission, expected=expected)
    row['correct'] = row['event']==expected or mission=='forest' and row['event']=='fog' and expected=='normal'
    if row['valid']:
        text = json.loads(row['content'])['evidence']
        row['chinese_start'] = '一' <= text[0] <= '龥'
    return row

if __name__=='__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--api',default='http://127.0.0.1:8000/v1/chat/completions')
    p.add_argument('--model',default='Qwen/Qwen3.5-0.8B')
    p.add_argument('--report',type=Path)
    args=p.parse_args()
    jobs=[]
    for mission, classes in {
        'forest':{'normal':'normal','smoke':'smoke','fire':'fire','both':'both','interference':'normal'},
        'power':{'normal':'upright','tower':'tilted'},'slide':{'normal':'normal','blocked':'landslide'}
    }.items():
        dataset='holdout' if mission=='forest' else 'samples'
        for label, expected in classes.items():
            photos=sorted((root/'tests'/dataset/mission/label).glob('*.jpg'))
            if mission!='forest': photos=photos[4:]
            assert len(photos)==(6 if mission=='forest' else 8)
            jobs.extend((mission,label,expected,path) for path in photos)
    with ThreadPoolExecutor(3) as pool:
        rows=list(pool.map(evaluate,jobs))
    for name in MISSIONS:
        sub=[r for r in rows if r['mission']==name]
        print(name,len(sub),'valid',sum(r['valid'] for r in sub),'correct',sum(r['correct'] for r in sub),
              'Chinese',sum(r.get('chinese_start',False) for r in sub))
    if args.report:
        args.report.write_text(json.dumps(rows,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    assert all(r['valid'] for r in rows)
