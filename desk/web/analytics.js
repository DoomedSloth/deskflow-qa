import {t,label,el,div,link,btn,card,row,heading,select,icon,api,date,badge,empty,field} from './workspace-kit.js';
import {outcomes,categories,category,percent,delta,compare,modules,download} from './analytics-model.js';

const title=s=>el('h2',{},s);
const small=(...s)=>el('small',{},...s);
const strong=(s,id='')=>el('strong',{id},s);
const text=s=>el('span',{},s);
const formula=()=>t('Pass rate excludes blocked and skipped cases.','Заблокированные и пропущенные кейсы не входят в долю успешных.');
const rule=()=>t('Only the latest result per case in each release counts.','Учтён только последний результат каждого кейса в релизе.');
const newRun=()=>link('runs/new',[icon('add'),t('New run','Новый прогон')],{id:'newRun',className:'action accent'});
const swatch=(key)=>el('i',{className:'swatch '+key,'aria-hidden':'true'});
const legend=counts=>div('chartLegend',...outcomes.map(k=>row(swatch(k),text(label(k)),strong(counts[k]))));
const noData=()=>el('div',{id:'emptyReleases',className:'emptyState'},
  title(t('No completed runs yet','Нет завершённых прогонов')),
  el('p',{},t('Start a run, record the results and finish it to see release metrics.',
    'Создайте прогон, запишите результаты и завершите его, чтобы увидеть показатели релиза.')),
  link('runs/new',t('Choose cases →','Выбрать кейсы →')));
const runLink=i=>link('runs/'+i.run_id+'?case='+i.case_id,
  [badge(i.status),text('v'+i.version+' · #'+i.run_id)],{className:'resultLink'});
const keyCounts=r=>outcomes.map(k=>label(k)+' '+r.counts[k]).join(', ');

function revealSelection() {
  const active=document.querySelector('#trend [aria-pressed=true]');
  if(!active) return;
  const graph=active.parentElement;
  graph.scrollLeft=active.offsetLeft-graph.clientWidth/2+active.offsetWidth/2;
}
window.addEventListener('resize',revealSelection);

function trend(releases,selected,choose) {
  const panel=card(div('split',title(t('Pass rate by release','Доля успешных по релизам')),
    small(t('By completion date','По дате завершения'))));
  const graph=div('barSeries');
  graph.id='trend';
  const foot=div('trendFoot');
  const controls=[];
  const set=r=>{
    controls.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.release===r.release)));
    foot.replaceChildren(row(strong(r.release),small(t('Runs','Прогоны')+' · '+r.run_count)),legend(r.counts));
  };
  for(const r of [...releases].reverse()) {
    const {passed,failed}=r.counts;
    const hint=r.release+' · '+percent(r)+' · '+keyCounts(r);
    const bar=btn('',[strong(percent(r)),div('track',el('i',{style:'height:'+(passed/(passed+failed||1)*100)+'%'})),
      text(r.release)],()=>{set(r);choose?.(r);});
    bar.dataset.release=r.release;
    bar.title=hint;
    bar.setAttribute('aria-label',hint);
    controls.push(bar);
    graph.append(bar);
  }
  set(selected);
  panel.append(graph,foot,small(formula()));
  requestAnimationFrame(revealSelection);
  return panel;
}

function defectChart(d,state) {
  const panel=card();
  const choice=select('distribution',[['severity',t('Severity','Серьёзность')],['status',t('Status','Статус')]],
    state.group||'severity',t('Group defects by','Группировка дефектов'));
  const box=div('donutBlock');
  box.id='severityChart';
  const colors=['#dd6068','#f39a50','#7565d6','#43ae9c','#92a3bb','#5897db'];
  function draw() {
    state.group=choice.value;
    const severity=choice.value==='severity';
    const rows=Object.entries(severity?d.by_severity:d.by_status);
    const total=rows.reduce((sum,[,n])=>sum+n,0);
    const segments=[];
    let pos=0;
    const list=div('donutList');
    for(const [key,n] of rows) {
      const color=colors[segments.length];
      const next=pos+100*n/(total||1);
      segments.push(color+' '+pos+'% '+next+'%');
      pos=next;
      list.append(row(el('i',{className:'swatch',style:'background:'+color}),text(label(key)),strong(n)));
    }
    const ring=div('donut',div('center',strong(total),small(severity?t('Not closed','Не закрыто'):t('Total','Всего'))));
    if(total) ring.style.background='conic-gradient('+segments.join(',')+')';
    box.replaceChildren(ring,list);
  }
  choice.onchange=draw;
  draw();
  panel.append(div('split',title(label('defects')),choice),box,
    link('defects',t('View defects →','К дефектам →')));
  return panel;
}

function dashboard(data,selected,choose,state) {
  const {catalog,active_runs,latest_run:r,defects:d,activity,releases}=data;
  const metric=(href,name,key,value,ico,sub)=>link(href,[
    div('split',text(name),div('tileIcon',icon(ico))),strong(value,key),small(sub)
  ],{className:'metricTile'});
  const metrics=div('metricGrid',
    metric('cases',label('cases'),'catalogTotal',catalog.total,'list',
      [t('With test links · ','Со ссылками на тесты · '),strong(catalog.linked,'catalogLinked'),' · '+(catalog.total?Number((100*catalog.linked/catalog.total).toFixed(1)).toLocaleString(t('en-GB','ru-RU'))+'%':'—')]),
    metric('runs',t('Active runs','Активные прогоны'),'activeRuns',active_runs,'run',
      t('View runs →','К прогонам →')),
    metric('defects',t('Unclosed defects','Незакрытые дефекты'),'openDefects',d.open,'alert',
      [t('Critical · ','Критические · '),strong(d.critical,'criticalDefects')]),
    metric('analytics',t('Latest pass rate','Доля успешных'),'latestRate',percent(releases[0]),'trend',
      releases[0]?.release||t('No release yet','Нет релизов')));
  const feed=el('div',{id:'activity'});
  for(const event of activity) {
    const defect=event.kind==='defect';
    const eventLabel=defect?label(event.status):event.kind==='started'?t('Run started','Прогон начат'):t('Run finished','Прогон завершён');
    feed.append(link((defect?'defects/':'runs/')+event.id,[
      div('tileIcon',icon(defect?'alert':'run')),
      div('eventInfo',strong(event.title),small(eventLabel+' · #'+event.id)),small(date(event.at))
    ],{className:'eventRow'}));
  }
  if(!activity.length) feed.append(empty(t('Run and defect updates will appear here.','Здесь появятся события прогонов и дефектов.')));
  const last=card(title(t('Last completed run','Последний завершённый прогон')));
  last.id='latestRun';
  if(r) {
    const seconds=r.duration_seconds;
    const duration=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    last.append(link('runs/'+r.id,r.name),row(badge('finished'),text(r.release)),
      small(date(r.finished_at)),row(icon('clock'),text(t('Duration','Длительность')),strong(duration)));
  } else last.append(empty(t('No completed runs yet','Нет завершённых прогонов')));
  return [metrics,div('insightGrid',releases.length?trend(releases,selected,choose):card(noData()),defectChart(d,state),
    card(title(t('Recent activity','Последние события')),feed),last)];
}

function releasePanel(data,state,render) {
  const versions=data.releases;
  if(!versions.length) return [noData()];
  const target=versions.find(r=>r.release===state.target);
  const base=versions.find(r=>r.release===state.base);
  const items=compare(base,target);
  const options=versions.map(r=>[r.release,r.release]);
  const from=select('baseRelease',base?options:[['',t('No baseline','Нет базы')]],state.base,t('Baseline','Исходный релиз'));
  from.disabled=!base;
  const to=select('targetRelease',options,target.release,t('Target','Выбранный релиз'));
  function update(key,value) {
    state.custom=true;
    const other=key==='base'?'target':'base';
    if(value===state[other]) state[other]=state[key];
    state[key]=value;
    state.filter=state.module='';
    render();
  }
  from.onchange=()=>update('base',from.value);
  to.onchange=()=>update('target',to.value);
  const top=div('panel releasePick',
    field(t('Baseline','Исходный релиз'),from),field(t('Target','Выбранный релиз'),to),
    div('rateScore',small(t('Pass rate','Доля успешных')),row(strong(percent(base),'baseRate'),text('→'),strong(percent(target),'targetRate'),
      el('span',{id:'delta',className:'tag '+(delta(base,target).startsWith('+')?'passed':delta(base,target).startsWith('-')?'failed':'')},delta(base,target)))),
    btn('exportAnalytics',[icon('download'),t('All cases .md','Все кейсы .md')],()=>download(base,target,items)));
  const metrics=div('insightGrid',trend(versions,target,r=>update('target',r.release)),
    moduleChart(target,state,()=>{filterRows();module.value=state.module;}));
  const keys=base?categories:[];
  const optionsForFilter=keys.map(k=>[k,category(k)+' · '+items.filter(i=>k==='revision'?i.revised:i.kind===k).length]);
  const filter=select('changeFilter',[['',t('All results','Все результаты')],...optionsForFilter],state.filter,t('Change','Изменение'));
  filter.disabled=!base;
  const moduleNames=[...new Set(items.map(i=>i.current.module))].sort();
  if(!moduleNames.includes(state.module)) state.module='';
  const module=select('moduleFilter',[['',t('All modules','Все модули')],...moduleNames.map(k=>[k,k])],state.module,t('Module','Модуль'));
  const box=el('div',{id:'changes'});
  const count=el('small',{'aria-live':'polite'});
  function filterRows() {
    const rows=items.filter(i=>(!state.module || i.current.module===state.module) &&
      (!state.filter || (state.filter==='revision'?i.revised:i.kind===state.filter)));
    count.textContent=rows.length+' / '+items.length;
    box.replaceChildren();
    for(const {a,b,current:c,kind,revised} of rows) {
      const change=div('changeRow',div('caseInfo',link('cases/'+c.case_id,c.code+' · '+c.title),
        small(c.module)),row(base?(a?runLink(a):text(t('Absent','Отсутствует'))):null,base?text('→'):null,b?runLink(b):text(t('Absent','Отсутствует'))),
        div('changeKind',text(category(kind)),revised && kind!=='revision'?small(category('revision')):null));
      change.dataset.case=c.case_id;
      change.dataset.change=kind;
      box.append(change);
    }
    if(!rows.length) box.append(empty(t('No matching cases','Нет подходящих кейсов')));
    for(const button of metrics.querySelectorAll('[data-module]')) {
      button.setAttribute('aria-pressed',String(state.module===button.dataset.module));
    }
  }
  filter.onchange=module.onchange=()=>{
    state.filter=filter.value;
    state.module=module.value;
    filterRows();
  };
  filterRows();
  return [top,metrics,card(div('split',row(title(base?t('Case changes','Изменения кейсов'):label('cases')),count),
    row(module,filter)),small(rule()),box)];
}

function moduleChart(target,state,onSelect) {
  const chart=el('div',{id:'moduleStats'});
  for(const item of modules(target)) {
    const bar=div('moduleBar',...outcomes.map(key=>el('i',{className:key,style:'width:'+100*item[key]/item.total+'%'})));
    const b=btn('',[div('split',text(item.module),strong(item.failed+' / '+item.total)),bar],()=>{
      state.module=state.module===item.module?'':item.module;
      onSelect();
    });
    b.dataset.module=item.module;
    b.title=item.module+' · '+keyCounts({counts:item});
    b.setAttribute('aria-label',b.title);
    chart.append(b);
  }
  return card(title(t('Failures by module','Сбои по модулям')),
    small(t('Failed / total · Select a module to filter','Провалено / всего · Нажмите для фильтрации')),chart);
}

let selection={};
export async function analyticsPage(section,language) {
  const page=el('div',{id:section,className:'insights'});
  const dashboardView=section==='dashboard';
  const state=selection=language ? {...selection} : {filter:'',module:''};
  let data;
  function render() {
    const focus=document.activeElement;
    const restore=page.contains(focus);
    const refresh=btn('refreshAnalytics',[icon('refresh'),t('Refresh','Обновить')],()=>load(refresh));
    const sibling=dashboardView?'analytics':'dashboard';
    page.replaceChildren(heading(label(section),refresh,link(sibling,label(sibling)+' →',{className:'action'}),newRun()));
    if(!data) {
      page.append(empty(t('Metrics unavailable. Refresh to try again.','Данные недоступны. Нажмите «Обновить», чтобы повторить.')));
      return;
    }
    const selected=data.releases.find(r=>r.release===state.target);
    if(dashboardView) page.append(...dashboard(data,selected,r=>{state.custom=true;state.target=r.release;},state));
    else page.append(...releasePanel(data,state,render));
    if(restore) {
      const next=focus.id?page.querySelector('#'+focus.id):page.querySelector('#trend [aria-pressed=true]');
      next?.focus({preventScroll:true});
    }
  }
  async function load(refresh) {
    if(refresh) refresh.disabled=true;
    try {
      data=await api('analytics');
      const releases=data.releases.map(r=>r.release);
      if(!state.custom || !releases.includes(state.target)) {
        state.target=releases[0];
        state.base=releases[1];
      }
      if(!releases.includes(state.base) || state.base===state.target) state.base=releases.find(r=>r!==state.target);
    } catch {
      data=null;
    }
    render();
  }
  await load();
  return [page];
}
