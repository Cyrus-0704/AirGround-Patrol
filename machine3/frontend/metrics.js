import {$,all,text,safe,notify,metric,kpi,num,unit,time,drawTrend} from './ui.js';
import {mountTwin} from './twin.js';

const schedules = {round_robin:'轮询', least_loaded:'最低负载', resource_aware:'资源感知', topology_aware:'拓扑感知'};
const categories = {normal:'正常森林',smoke:'烟雾',fire:'明火',both:'烟雾与明火',interference:'低云与薄雾'};
const rate = (n,d) => d > 0 ? unit(100*n/d,'%',1) : '—';

function table(target,headers,rows,empty) {
  const el = $(target);
  if (!rows.length) {
    el.innerHTML = '<div class="empty">'+safe(empty)+'</div>';
    return;
  }
  el.innerHTML = '<table><thead><tr>'+headers.map(h => '<th>'+safe(h)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(row => '<tr>'+row.map(value => '<td>'+safe(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
}
function graph(parent,name,label,color,suffix,digits = 0) {
  const el = document.createElement('div');
  el.className = 'chartBlock'+(parent === 'metricCharts' ? ' panel' : '');
  el.innerHTML = metric(label,'—')+'<canvas class="spark" aria-label="'+label+'"></canvas>';
  $(parent).append(el);
  const data = [];
  return {name,data,update(value) {
    data.push(Number.isFinite(value) ? value : null);
    if (data.length > 90) data.shift();
    el.querySelector('b').textContent = unit(value,suffix,digits);
    drawTrend(el.querySelector('canvas'),data,color);
  }};
}
export function metrics(send) {
  let sim = null, model = null, bench = null, available = false, replay = false;
  let lastLog = '',lastBench = '';
  const logs = [];
  const graphs = [
    graph('simCharts','utilization','累计可用算力利用率','#54efc6','%',1),
    graph('simCharts','throughput','累计平均吞吐量','#8fc8ff','任务/s',1),
    graph('simCharts','avg_wait_ms','平均等待','#ffc078','ms',1),
    graph('metricCharts','fps','单路平均帧率','#4cdebb','FPS',1),
    graph('metricCharts','mbps','视频下行','#70bfff','Mbps',2),
    graph('metricCharts','delay','视频延迟 P95','#ffc078','ms'),
    graph('metricCharts','rtt','飞行端往返 P95','#aaabff','ms')
  ];
  $('scheduler').innerHTML = Object.entries(schedules).map(([k,s]) => '<option value="'+k+'">'+s+'</option>').join('');
  $('speed').innerHTML = [.25,.5,1,2,4].map(n => '<option value="'+n+'">'+n+'×</option>').join('');
  function command(cmd,extra = {}) {
    if (available && !replay) send({type:'SIM',cmd,...extra});
  }
  for (const id of ['mode','scheduler','speed']) {
    $(id).onchange = e => command(id.toUpperCase(),{[id]:id==='speed' ? Number(e.target.value) : e.target.value});
  }
  const twin = mountTwin(command);
  all('[data-fault]').forEach(btn => btn.onclick = () => {
    const scope = btn.dataset.fault, index = twin.target(scope);
    if (index == null) { notify('等待机架明细'); return; }
    command('FAULT',{scope,index});
  });
  all('[data-load]').forEach(btn => btn.onclick = () => command('LOAD',{count:Number(btn.dataset.load)}));
  all('[data-sim]').forEach(btn => btn.onclick = () => {
    command(btn.dataset.sim);
    if (btn.dataset.sim === 'BENCHMARK') notify('已请求三种规模的四策略对比');
  });
  function enable() {
    all('.simBody button,.simBody select,[data-sim]').forEach(btn => {
      btn.disabled = !available || replay || (btn.dataset.fault && (sim?.mode === 'REAL' || twin.target(btn.dataset.fault)==null)) ||
        (btn.dataset.sim === 'BENCHMARK' && sim?.benchmarking);
    });
    text('analysisStatus', replay ? '运行记录回放' : !available ? '等待算力端连接' :
      sim?.benchmarking ? '对比实验运行中 · '+sim.benchmarks.length+'/12' : '最近 90 秒 · 视频与通信');
  }
  function journal(entry) {
    if (!entry || entry === lastLog) return;
    lastLog = entry;
    logs.unshift({time:time(Date.now()),entry});
    if (logs.length > 80) logs.pop();
    const line = document.createElement('div');
    line.className = 'logline';
    line.innerHTML = '<span class="mono">'+logs[0].time+'</span><span>'+safe(entry)+'</span>';
    const container = $('simLog');
    if (container.classList.contains('empty')) {
      container.classList.remove('empty');
      container.replaceChildren();
    }
    container.prepend(line);
    if (container.childElementCount > 80) container.lastChild.remove();
  }
  function renderCluster() {
    const s = sim || {};
    $('kpis').innerHTML = [
      ['虚拟 GPU',s.total],['运行中',s.running],['空闲',s.idle],['故障',s.failed],['排队任务',s.queued],['已完成任务',s.completed]
    ].map(([label,value]) => kpi(label,num(value))).join('');
    $('simStats').innerHTML = metric('重调度任务',num(s.retried))+metric('待恢复任务',num(s.recovering))+
      metric('恢复时间',unit(s.recovery_ms,'ms',1))+metric('P95 总耗时',unit(s.p95_ms,'ms',1));
    text('simTime',sim ? '仿真时钟 '+unit(s.sim_ms/1000,'s',1) : '等待算力端');
    for (const id of ['mode','scheduler','speed']) {
      if (s[id] != null && document.activeElement !== $(id)) $(id).value = s[id];
    }
    twin.update(sim,available,replay);
  }
  function showBenchmark() {
    const size = Number($('scale').value);
    const rows = (sim?.benchmarks || []).filter(row => !size || size === row.size);
    table('benchmark',['GPU 规模','策略','平均排队','P95 总延迟','利用率','吞吐量','完成任务','调度计算开销'],
      rows.map(b => [num(b.size),schedules[b.scheduler],unit(b.avg_wait_ms,'ms',2),unit(b.p95_ms,'ms',2),
        unit(b.utilization,'%',1),unit(b.throughput,'次/s',1),num(b.completed),unit(b.schedule_ms,'ms',2)]),
      sim?.benchmarking ? '对比实验运行中' : '运行四策略对比后可查看相同输入下的调度结果');
  }
  $('scale').onchange = showBenchmark;
  function showTests() {
    const rows = bench?.abc || [];
    const a = rows.find(t => t.mode === 'A'), c = rows.find(t => t.mode === 'C');
    const growth = a?.p95_ms > 0 && c?.p95_ms != null ? (c.p95_ms/a.p95_ms-1)*100 : null;
    text('delta',growth === null ? '' : '联合推理 P95 变化 '+unit(growth,'%',1)+' · '+(growth<=20?'达标':'超过 20%'));
    table('abc',['场景','CPU','内存','显存','平均推理','推理 P95','仿真调度','失败率'],
      rows.map(b => [({A:'A · 仅推理',B:'B · 仅仿真',C:'C · 联合运行'})[b.mode],unit(b.cpu_pct,'%',1),
        unit(b.ram_mb,'MiB'),unit(b.vram_mb,'MiB'),unit(b.mean_ms,'ms',1),unit(b.p95_ms,'ms',1),unit(b.schedule_ms,'ms',2),
        unit(b.failed_pct,'%',2)]),'等待算力端上报 A / B / C 对照实验');
    text('accuracy',bench?.total ? '总体正确率 '+rate(bench.correct,bench.total) : '');
    table('sample',['场景','样本','有效响应','正确识别','识别正确率'],
      (bench?.groups || []).map(g => [categories[g.label] || g.label,num(g.total),num(g.valid),num(g.correct),rate(g.correct,g.total)]),
      '等待带标注的场景测试结果');
    const cases=(bench?.scenarios?.groups || []).filter(r=>!r.development);
    if(bench?.holdout) cases.unshift(bench.holdout);
    table('holdout',['任务','样本','有效响应','判对','正常画面误报','正确率'],
      cases.map(r=>[({power:'电网杆塔',slide:'泥石流灾后',forest:'森林烟火'})[r.mission],
        num(r.total),num(r.valid),num(r.correct),num(r.normal_flagged),rate(r.correct,r.total)]),
      '等待机位测试数据');
    const runs=bench?.batching;
    text('runtime',runs?.version?.version ? 'vLLM '+runs.version.version : '');
    table('batching',['并发','请求数','服务端并行峰值','合批','吞吐量','平均耗时','P95 延迟'],
      (runs?.runs||[]).map(r=>[num(r.concurrency),num(r.requests),num(r.running_peak),r.batched?'是':'否',
        unit(r.qps,'张/s',2),unit(r.mean_ms,'ms',1),unit(r.p95_ms,'ms',1)]),'等待 vLLM 并发测试数据');
  }
  function showModel() {
    const m = model || {};
    $('modelKpis').innerHTML = [
      ['有效响应率',rate(m.success,m.success+m.failed)],['平均推理',num(m.mean_ms,1),'ms'],['推理 P95',num(m.p95_ms,1),'ms'],
      ['显存占用',num(m.vram_mb),'MiB'],['GPU 利用率',num(m.gpu_pct,1),'%'],['待处理',num(m.pending)]
    ].map(args => kpi(...args)).join('');
  }
  $('exportMetrics').onclick = () => {
    const report = {exported_at:new Date().toISOString(),replay,model,cluster:sim,ai_tests:bench,logs,
      samples_1s:Object.fromEntries(graphs.map(g => [g.name,g.data]))};
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    link.download = 'patrol-'+Date.now()+'.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
  };
  showBenchmark(); showTests(); showModel(); renderCluster(); enable();
  return {
    reset() {
      sim = model = bench = null;
      lastLog = lastBench = '';
      logs.length = 0;
      for (const g of graphs) g.data.length=0;
      $('simLog').classList.add('empty');
      text('simLog','等待回放数据');
      renderCluster(); showBenchmark(); showTests(); showModel();
    },
    status(status) {
      if (!status.compute && !status.replay && (available || replay || sim || model)) {
        sim = null; model = null; lastBench = ''; renderCluster(); showModel(); showBenchmark();
      }
      available = status.compute;
      replay = status.replay;
      twin.update(sim,available,replay);
      enable();
    },
    message(msg) {
      // The gateway keeps the last snapshot for new tabs, even if compute has since disconnected.
      if (!available && !replay && (msg.type === 'MODEL' || msg.type === 'CLUSTER')) return;
      if (msg.type === 'CLUSTER') {
        if (sim && (sim.mode!==msg.mode || sim.sim_ms>msg.sim_ms)) {
          for (const g of graphs.slice(0,3)) g.data.length=0;
        }
        sim = msg;
        const key = JSON.stringify([sim.benchmarking,sim.benchmarks]);
        if (key !== lastBench) { lastBench = key; showBenchmark(); }
        renderCluster();
        enable();
        journal(msg.last);
      }
      if (msg.type === 'PLACEMENT') journal('影子调度 · '+msg.task_id+' → GPU '+msg.gpu+' · 预计 '+unit(msg.ms,'ms',1));
      if (msg.type === 'MODEL') { model = msg; showModel(); }
      if (msg.type === 'BENCH_AI') { bench = msg; showTests(); }
    },
    tick(stats) {
      for (const g of graphs) g.update(stats[g.name] ?? sim?.[g.name]);
    }
  };
}
