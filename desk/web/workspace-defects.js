import {snapshot,t,label,priorities,severity,transitions,date,el,div,text,link,badge,card,row,heading,back,empty,
  field,input,area,select,icon,api,form,info} from './workspace-kit.js';

let draft;
function readDraft(restore) {
  if(!restore) draft=null;
  const key='deskflow.defectDraft';
  const raw=sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  if(raw) {
    try {draft=JSON.parse(raw);} catch {draft=null;}
  }
  return draft;
}

async function editor(params,restore) {
  const all=await api('cases');
  const runId=Number(params.get('run'));
  const caseId=Number(params.get('case'));
  const pref=caseId ? null : readDraft(restore);
  let selected=all.find(c=>c.id===caseId || c.code===pref?.case_code);
  let failed;
  if(runId) {
    const run=await api('runs/'+runId);
    failed=run.items.find(item=>item.case.id===caseId && item.status==='failed');
    if(!failed) throw {code:'state'};
    selected=failed.case;
  }
  const source=failed?'run':pref?'playground':'manual';
  const origin=runId ? 'runs/'+runId : 'defects';
  const options=all.map(c=>[c.id,c.code+' · '+c.title]);
  const pick=select('case_id',[['',t('Choose a case','Выберите кейс')],...options],selected?.id||'',t('Test case','Тест-кейс'));
  pick.required=true;
  pick.disabled=!!failed || !!(pref && selected);
  const title=input('title',pref?.title||selected?.title||'',160);
  const priority=select('priority',priorities,pref?.priority||selected?.priority||'P1',t('Priority','Приоритет'));
  const impact=select('severity',severity,pref?.severity||'medium',t('Severity','Серьёзность'));
  const steps=area('steps',pref?.steps||selected?.steps,true,8000);
  const expected=area('expected',pref?.expected||selected?.expected,true,8000);
  const actual=area('actual',pref?.actual||failed?.notes,true,8000);
  pick.onchange=()=>{
    const next=all.find(c=>c.id===Number(pick.value));
    if(!next) return;
    for(const control of [title,steps,expected,priority]) {
      if(!control.value || control.value===selected?.[control.name] || (control===priority && !selected)) {
        control.value=next[control.name];
      }
    }
    selected=next;
  };
  return [back(runId?'runs':'defects'),heading(t('New defect','Новый дефект'),badge(source)),
    card(form('defectForm','saveDefect',t('Create defect','Создать дефект'),[
      field(t('Test case','Тест-кейс'),pick),field(t('Title','Название'),title),
      div('two',field(t('Severity','Серьёзность'),impact),field(t('Priority','Приоритет'),priority)),
      field(t('Steps to reproduce','Шаги воспроизведения'),steps),
      field(t('Expected result','Ожидаемый результат'),expected),
      field(t('Actual result','Фактический результат'),actual)
    ],async(data,f)=>{
      const saved=await api('defects','POST',{...data,case_id:Number(pick.value),source,run_id:runId||null});
      if(f.isConnected){draft=null;location.hash='defects/'+saved.id;}
    },link(origin,t('Cancel','Отмена'))))];
}

function detail(d) {
  const history=el('ol',{id:'history'},...d.history.map(event=>el('li',{},
    row(badge(event.status),el('small',{},'v'+event.version+' · '+date(event.at))),
    event.note ? el('p',{},event.note) : null)));
  const controls=snapshot(card(el('h2',{},t('History','История')),history),d);
  const next=transitions[d.status];
  if(next.length) {
    const transition=select('status',next,next[0],t('Next status','Следующий статус'),'transition');
    const required=d.status==='retest';
    const note=area('note','',required);
    note.id='note';
    controls.append(form('transitionForm','saveTransition',t('Update status','Изменить статус'),[
      field(t('Next status','Следующий статус'),transition),
      field(required?t('Retest notes (required)','Итог проверки (обязательно)'):t('Notes','Заметки'),note)
    ],async(data,f)=>{
      const updated=await api('defects/'+d.id+'/transition','POST',{...data,version:d.version});
      if(f.isConnected) {
        const view=document.getElementById('view');
        view.replaceChildren(...detail(updated));
        view.querySelector('#transition, #recordTitle').focus({preventScroll:true});
      }
    }));
  }
  return [back('defects'),heading(d.title,badge(d.status)),
    row(text('#'+d.id),badge(d.priority),badge(d.severity),badge(d.source),
      link('cases/'+d.case_id,d.case_code),d.run_id?link('runs/'+d.run_id,t('Run','Прогон')+' #'+d.run_id):null),
    div('defectGrid',card(info(t('Steps to reproduce','Шаги воспроизведения'),d.steps),
      info(t('Expected result','Ожидаемый результат'),d.expected),info(t('Actual result','Фактический результат'),d.actual)),controls)];
}

export async function defectsPage(id,params,restore,original) {
  if(id==='new') return editor(params,restore);
  draft=null;
  if(id) return detail(original || await api('defects/'+id));
  const records=await api('defects');
  const filter=select('defectStatus',[['',t('All statuses','Все статусы')],...Object.keys(transitions)],'',t('Status','Статус'));
  const list=div('panel noPad');
  function render() {
    const rows=records.filter(d=>!filter.value || d.status===filter.value).map(d=>div('recordRow',
      div('grow',link('defects/'+d.id,d.title),el('small',{},'#'+d.id+' · '+d.case_code+' · '+date(d.updated_at))),
      row(badge(d.priority),badge(d.severity),badge(d.status))));
    list.replaceChildren(...(rows.length?rows:[empty(t('No defects here.','Дефекты не найдены.'))]));
  }
  filter.onchange=render;
  render();
  return [heading(label('defects'),filter,link('defects/new',[icon('add'),t('New defect','Новый дефект')],{id:'newDefect',className:'action accent'})),list];
}
