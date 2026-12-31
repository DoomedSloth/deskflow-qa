import {snapshot,t,label,results,date,el,div,text,link,btn,badge,card,row,heading,back,empty,
  field,area,select,icon,api,form,caseBody,info,showError} from './workspace-kit.js';
import {casesPage} from './workspace-cases.js';

function counts(run) {
  const values=run.counts;
  const total=Object.values(values).reduce((a,b)=>a+b,0);
  const completed=total-values.pending;
  return div('counts',el('b',{},t('Completed','Выполнено')+' '+completed+' / '+total),
    div('progress',...results.map(key=>el('span',{className:key,style:'width:'+(values[key]/total*100)+'%'}))),
    div('row outcomes',...results.filter(key=>values[key]).map(key=>row(badge(key),text(values[key])))));
}

function exportReport(run) {
  const lines=['# '+run.name,'',t('Release','Версия продукта')+' '+run.release+' · #'+run.id+' · v'+run.version,
    date(run.created_at)+' — '+(run.finished_at ? date(run.finished_at) : label('active')),'',
    ...results.map(k=>'- '+label(k)+' · '+run.counts[k])];
  for(const item of run.items) {
    const c=item.case;
    lines.push('','## '+c.code+' · v'+c.version+' · '+c.title,'',
      label(item.status)+(item.defect_id?' · '+t('Defect','Дефект')+' #'+item.defect_id:''),'',
      t('Notes','Заметки'),'',
      ...(item.notes || '—').split('\n').map(s=>'> '+s));
  }
  const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/markdown;charset=utf-8'}));
  const a=el('a',{href:url,download:'DeskFlow-run-'+run.id+'.md'});
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function comparison(run,others) {
  const options=others.filter(r=>r.id!==run.id).map(r=>[r.id,r.release+' · '+r.name+' (#'+r.id+')']);
  const picker=select('compare',[['',t('Choose baseline','Выберите исходный прогон')],...options],'',t('Compare with','Сравнить с'));
  const box=div('diff');
  box.id='comparison';
  box.setAttribute('aria-live','polite');
  picker.onchange=async()=>{
    const id=picker.value;
    box.replaceChildren();
    if(!id) return;
    box.append(t('Loading…','Загрузка…'));
    try {
      const earlier=await api('runs/'+id);
      if(picker.value!==id || !picker.isConnected) return;
      const map=r=>new Map(r.items.map(item=>[item.case.id,item]));
      const before=map(earlier),after=map(run);
      const items=[];
      for(const key of new Set([...before.keys(),...after.keys()])) {
        const a=before.get(key), b=after.get(key);
        if(a && b && a.case.version===b.case.version && a.status===b.status) continue;
        const c=(b||a).case;
        const state=item=>item ? row(text('v'+item.case.version),badge(item.status)) : text('—');
        items.push(div('difference',link('cases/'+key,c.code+' · '+c.title),
          row(!a ? text(t('Added','Добавлен')) : !b ? text(t('Removed','Исключён')) : null,state(a),text('→'),state(b))));
      }
      box.replaceChildren(el('h3',{},earlier.release+' → '+run.release),
        ...(items.length ? items : [text(t('No changes in cases, versions or results.','Набор кейсов, версии и результаты совпадают.'))]));
    } catch(err) {if(picker.isConnected && picker.value===id){box.replaceChildren();showError(err);}}
  };
  return card(div('split',el('h2',{},t('Compare runs','Сравнение прогонов')),picker),box);
}

function execution(run,others,initial) {
  let selected=run.items.some(i=>i.case.id===initial) ? initial : run.items[0].case.id;
  const container=div('execution');
  const current=()=>run.items.find(item=>item.case.id===selected);
  const show=()=>{
    snapshot(container,run);
    const done=!!run.finished_at;
    const finish=btn('finish',t('Finish run','Завершить прогон'),async()=>{
      finish.disabled=true;
      try {
        run=await api('runs/'+run.id+'/finish','POST',{version:run.version});
        if(container.isConnected) show();
      } catch(err) {if(container.isConnected){finish.disabled=false;showError(err);}}
    },'accent');
    finish.disabled=run.counts.pending>0;
    const report=btn('report',[icon('download'),t('Report .md','Отчёт .md')],()=>exportReport(run));
    const list=div('runItems');
    list.id='runItems';
    for(const item of run.items) {
      const c=item.case;
      const choice=btn('',[row(text(c.code),badge(item.status)),el('b',{},c.title)],()=>{
        selected=c.id;
        show();
        const active=listSelector();
        active.focus({preventScroll:true});
        if(matchMedia('(max-width:740px)').matches) container.querySelector('.runCase').scrollIntoView();
        else active.scrollIntoView({block:'nearest'});
      });
      choice.dataset.item=c.id;
      choice.setAttribute('aria-pressed',String(selected===c.id));
      list.append(choice);
    }
    const item=current();
    const c=item.case;
    const details=div('panel runCase',el('h2',{},c.title),caseBody(c));
    if(done) details.append(row(badge(item.status),text(t('Final result','Итоговый результат'))),info(t('Notes','Заметки'),item.notes));
    else {
      const status=select('status',results,item.status==='pending'?'passed':item.status,t('Result','Результат'));
      const notes=area('notes',item.notes,false);
      notes.id='notes';
      details.append(form('resultForm','saveResult',t('Save result','Сохранить результат'),[
        field(t('Result','Результат'),status),field(t('Notes','Заметки'),notes)
      ],async(data,f)=>{
        const updated=await api('runs/'+run.id+'/results/'+c.id,'PUT',{...data,version:run.version});
        if(container.isConnected) {
          run=updated;
          show();
        }
      }));
    }
    if(item.defect_id) details.append(link('defects/'+item.defect_id,t('Defect','Дефект')+' #'+item.defect_id,{className:'action',id:'linkedDefect'}));
    else if(item.status==='failed') details.append(link('defects/new?run='+run.id+'&case='+c.id,t('Report a defect','Зарегистрировать дефект'),{className:'action',id:'newDefect'}));
    const previous=container.querySelector('#runItems')?.scrollTop||0;
    container.replaceChildren(heading(run.name,report,done?null:finish),
      row(badge(done?'finished':'active'),text(run.release),text('#'+run.id+' · v'+run.version),text(date(run.created_at))),
      card(counts(run)),div('runGrid',list,details),comparison(run,others));
    list.scrollTop=previous;
  };
  const listSelector=()=>container.querySelector('[aria-pressed=true]');
  show();
  return container;
}

export async function runsPage(id,selected,original) {
  if(id==='new') return casesPage(null,false,true);
  const runs=await api('runs');
  if(id) return [back('runs'),execution(original || await api('runs/'+id),runs,selected)];
  const items=runs.map(r=>div('recordRow',div('grow',
    row(link('runs/'+r.id,r.name),badge(r.finished_at?'finished':'active')),
    el('small',{},'#'+r.id+' · '+r.release+' · '+date(r.created_at))),counts(r)));
  return [heading(label('runs'),link('runs/new',[icon('add'),t('New run','Новый прогон')],{id:'newRun',className:'action accent'})),
    div('panel noPad',...(items.length ? items : [empty(t('Choose cases to start your first run.','Выберите кейсы для первого прогона.'))]))];
}
