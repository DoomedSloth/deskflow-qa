import {t,label} from './workspace-kit.js';

export const outcomes=['passed','failed','blocked','skipped'];
export const categories=['regression','fix','added','removed','changed','revision','unchanged'];
export function category(key) {
  return t(...{
    regression:['Regression','Регрессия'],fix:['Fix','Исправление'],added:['Added','Добавлен'],
    removed:['Removed','Исключён'],changed:['Changed','Другой результат'],
    revision:['Revision','Изменена версия'],unchanged:['Unchanged','Без изменений'],
    single:['Result','Результат']
  }[key]);
}
export function rate(release) {
  if(!release) return null;
  const {passed,failed}=release.counts;
  return passed+failed ? 100*passed/(passed+failed) : null;
}
const rounded=n=>Number(n.toFixed(1)).toLocaleString(t('en-GB','ru-RU'));
export const percent=r=>rate(r)===null ? '—' : rounded(rate(r))+'%';
export function delta(base,target) {
  if(rate(base)===null || rate(target)===null) return '—';
  const diff=rate(target)-rate(base);
  return (diff>=0.05?'+':'')+rounded(Math.abs(diff)<0.05?0:diff)+t(' pp',' п. п.');
}

function classify(a,b) {
  if(!a) return 'added';
  if(!b) return 'removed';
  if(a.status==='passed' && b.status==='failed') return 'regression';
  if(a.status==='failed' && b.status==='passed') return 'fix';
  if(a.status!==b.status) return 'changed';
  return a.version===b.version?'unchanged':'revision';
}

export function compare(base,target) {
  const index=r=>new Map((r?.items||[]).map(item=>[item.case_id,item]));
  const before=index(base), after=index(target);
  const items=[];
  for(const id of new Set([...before.keys(),...after.keys()])) {
    const a=before.get(id), b=after.get(id);
    items.push({a,b,current:b||a,kind:base?classify(a,b):'single',
      revised:Boolean(a && b && a.version!==b.version)});
  }
  return items.sort((x,y)=>categories.indexOf(x.kind)-categories.indexOf(y.kind));
}

export function modules(target) {
  const groups=new Map();
  for(const item of target.items) {
    if(!groups.has(item.module)) groups.set(item.module,{module:item.module,total:0,failed:0,blocked:0,passed:0,skipped:0});
    const group=groups.get(item.module);
    group.total++;
    group[item.status]++;
  }
  return [...groups.values()].sort((a,b)=>b.failed-a.failed || b.blocked-a.blocked || b.total-a.total);
}

export function download(base,target,items) {
  const result=i=>i ? label(i.status)+' · v'+i.version+' · #'+i.run_id : t('Absent','Отсутствует');
  const safe=value=>String(value).replace(/[\r\n]+/g,' ')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/[\\!\[\]()*_`]/g,c=>'\\'+c);
  const lines=['# DeskFlow · '+t('Release analytics','Аналитика релизов'),'',
    '## '+t('Results','Результаты'),''];
  for(const r of [base,target].filter(Boolean)) {
    lines.push('### '+safe(r.release),'',t('Completed runs','Завершено прогонов')+' · '+r.run_count,
      '',t('Pass rate','Доля успешных')+' · '+percent(r),'',
      ...outcomes.map(k=>'- '+label(k)+' · '+r.counts[k]),'');
  }
  if(base) lines.push(t('Difference','Разница')+' · '+delta(base,target),'');
  lines.push(t('Latest result per case in each release. Rate = passed / (passed + failed).',
    'Последний результат кейса в каждом релизе. Доля = пройденные / (пройденные + проваленные).'),'',
    '## '+t('Cases','Кейсы'),'');
  for(const {a,b,current:c,kind,revised} of items) {
    lines.push('### '+safe(c.code)+' · '+safe(c.title),'',safe(c.module)+' · '+category(kind)+
      (revised && kind!=='revision'?' · '+category('revision'):''),'',
      (base?result(a)+' → ':'')+result(b),'');
  }
  const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;
  a.download='DeskFlow-analytics.md';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
