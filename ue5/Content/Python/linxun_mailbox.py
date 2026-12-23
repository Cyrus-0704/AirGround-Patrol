"""Single editor session, local file mailbox. All UObject access stays on Slate's thread."""
import atexit, importlib, json, os, pathlib, time, traceback, uuid
import unreal as u
ROOT=pathlib.Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir()))
BOX=ROOT/'Saved'/'LinxunDev'
BOX.mkdir(exist_ok=True,parents=True)
SESSION=uuid.uuid4().hex
def write(p,data):
    temp=p.with_suffix('.tmp')
    temp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
    os.replace(temp,p)
def reply(req,ok,result):
    write(BOX/(req.stem+'.reply'),dict(ok=ok,result=result,pid=os.getpid(),session=SESSION))
def start(flight_class):
    global handle
    import linxun_dev
    state={'root':ROOT,'box':BOX,'flight_class':flight_class,'session':SESSION,'flight':None}
    pending=None
    last=0
    def tick(dt):
        nonlocal pending,last,linxun_dev
        now=time.monotonic()
        try:
            try:
                linxun_dev.update(state,dt)
            except Exception:
                state['error']=traceback.format_exc()
                state['play']=False
                u.log_error(state['error'])
                flight=state.pop('flight',None)
                state['flight']=None
                if flight:flight.feed.close()
            if now-last<.07:return
            last=now
            if pending:
                req,fn,expiry=pending
                result=fn()
                if result is None and now<expiry:return
                pending=None
                reply(req,result is not None,result if result is not None else 'Timed out waiting for editor task')
                return
            for req in BOX.glob('*.request'):
                try:
                    msg=json.loads(req.read_text(encoding='utf8'))
                    if msg.get('session')!=SESSION or msg['until']<time.time():
                        req.unlink(missing_ok=True)
                        continue
                    req.unlink()
                    if msg['op']=='reload-bridge':
                        linxun_dev=importlib.reload(linxun_dev)
                        result='reloaded'
                    else:result=linxun_dev.run(state,msg)
                    if callable(result):pending=(req,result,now+90)
                    else:reply(req,True,result)
                except Exception:
                    reply(req,False,traceback.format_exc())
                break
        except Exception:
            if pending:
                reply(pending[0],False,traceback.format_exc())
                pending=None
            if now-state.get('reported',-10)>5:
                u.log_error(traceback.format_exc())
                state['reported']=now
    def close():
        if state['flight']:state['flight'].feed.close()
        if (BOX/'session.json').exists() and json.loads((BOX/'session.json').read_text())['session']==SESSION:
            (BOX/'session.json').unlink(missing_ok=True)
    handle=u.register_slate_post_tick_callback(tick)
    atexit.register(close)
    write(BOX/'session.json',dict(session=SESSION,pid=os.getpid()))
    u.log('LINXUN DEV ready '+SESSION)
