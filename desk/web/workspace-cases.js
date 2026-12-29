import {snapshot,t,label,priorities,el,div,link,btn,badge,card,row,heading,back,empty,
  field,input,area,select,icon,api,form,caseBody} from './workspace-kit.js';

const chosen = new Set();
const filters = {q:'',module:'',priority:''};

function catalog(cases,picking) {
  const title = t('New run','Новый прогон');
  const create = link('runs/new',[icon('run'),title],{id:'newRun',className:'action'});
  const selected = el('span',{id:'selection',role:'status'});
  const unselect = btn('unselect',t('Clear selection','Снять выбор'),()=>{ chosen.clear(); render(); },'quiet');
  const search = el('input',{id:'caseSearch',type:'search',value:filters.q,
    placeholder:t('Search cases','Поиск кейсов'),'aria-label':t('Search cases','Поиск кейсов')});
  const modules = [...new Set(cases.map(c=>c.module))].sort().map(m=>[m,m]);
  const module = select('moduleFilter',[['',t('All modules','Все модули')],...modules],filters.module,t('Module','Модуль'));
  const priority = select('priorityFilter',[['',t('All priorities','Все приоритеты')],...priorities],filters.priority,t('Priority','Приоритет'));
  const reset = btn('clearFilters',t('Clear filters','Сбросить'),()=>{
    search.value=module.value=priority.value='';
    render();
    search.focus();
  },'quiet');
  const list = div('catalog');
  const count = el('strong',{id:'caseCount'});
  const all = el('input',{type:'checkbox',id:'selectAll','aria-label':t('Select filtered cases','Выбрать отфильтрованные кейсы')});
  let visible=[];
  const message = el('small',{role:'status'});
  function update() {
    const n=visible.filter(c=>chosen.has(c.id)).length;
    all.checked=!!n && n===visible.length;
    all.indeterminate=!!n && n<visible.length;
    all.disabled=!visible.length;
    selected.textContent=t('Selected','Выбрано')+' · '+chosen.size;
    unselect.hidden=!chosen.size;
    message.textContent=chosen.size>200 ? t('Select up to 200 cases.','Выберите не более 200 кейсов.') : '';
    if(picking) save.disabled=!chosen.size || chosen.size>200;
  }
  function render() {
    Object.assign(filters,{q:search.value,module:module.value,priority:priority.value});
    const term=filters.q.trim().toLowerCase();
    visible=cases.filter(c=>(!filters.module || c.module===filters.module) &&
      (!filters.priority || c.priority===filters.priority) &&
      [c.code,c.title,c.test,c.module].some(s=>s.toLowerCase().includes(term)));
    count.textContent=visible.length+' / '+cases.length;
    list.replaceChildren();
    for(const c of visible) {
      const check=el('input',{type:'checkbox','data-select':c.id,checked:chosen.has(c.id),'aria-label':c.code+' '+c.title});
      check.onchange=()=>{check.checked ? chosen.add(c.id) : chosen.delete(c.id); update();};
      const name=picking ? el('label',{htmlFor:'pick-'+c.id},c.title) : link('cases/'+c.id,c.title);
      check.id='pick-'+c.id;
      const item=div('caseRow',check,el('span',{className:'code'},c.code),name,
        el('span',{className:'moduleName'},c.module),badge(c.priority),el('small',{},'v'+c.version));
      item.dataset.case=c.id;
      list.append(item);
    }
    if(!visible.length) list.append(empty(t('No matching cases. Try clearing filters.','Кейсы не найдены. Попробуйте сбросить фильтры.')));
    update();
  }
  all.onchange=()=>{for(const c of visible) all.checked ? chosen.add(c.id) : chosen.delete(c.id); render();};
  search.oninput=module.onchange=priority.onchange=render;
  const panel=div('panel noPad',div('tools',div('find',icon('search'),search),module,priority,reset),
    div('shelf',row(count,selected,unselect),message),
    div('caseRow tableHeader',all,...[t('ID','Код'),t('Test case','Тест-кейс'),t('Module','Модуль'),t('Priority','Приоритет'),t('Ver.','Вер.')].map(title=>el('span',{},title))),list);
  if(!picking) {
    render();
    return [heading(label('cases'),create,link('cases/new',[icon('add'),t('New case','Новый кейс')],{id:'newCase',className:'action accent'})),panel];
  }
  const runForm=form('runForm','saveRun',t('Start run','Начать прогон'),[
    div('two',field(t('Run name','Название прогона'),input('name','',120)),
      field(t('Release','Версия продукта'),input('release','',60)))
  ],async(data,f)=>{
    const run=await api('runs','POST',{...data,case_ids:[...chosen]});
    if(f.isConnected){chosen.clear();location.hash='runs/'+run.id;}
  },link('cases',t('Cancel','Отмена')));
  const save=runForm.querySelector('button');
  render();
  return [back('runs'),heading(title),card(runForm),panel];
}

function editor(c={}) {
  const dest='cases'+(c.id?'/'+c.id:'');
  return [back('cases'),heading(c.id?t('Edit case','Изменить кейс')+' · '+c.code:t('New test case','Новый тест-кейс')),
    snapshot(card(form('caseForm','saveCase',t('Save case','Сохранить кейс'),[
      field(t('Title','Название'),input('title',c.title||'',160)),
      div('two',field(t('Module','Модуль'),input('module',c.module||'',60)),
        field(t('Priority','Приоритет'),select('priority',priorities,c.priority||'P1',t('Priority','Приоритет')))),
      field(t('Preconditions (optional)','Предусловия (необязательно)'),area('pre',c.pre,false)),
      field(t('Steps','Шаги'),area('steps',c.steps)),
      field(t('Expected result','Ожидаемый результат'),area('expected',c.expected))
    ],async(data,f)=>{
      if(c.id) data.version=c.version;
      const saved=await api(dest,c.id?'PUT':'POST',data);
      if(f.isConnected) location.hash='cases/'+saved.id;
    },link(dest,t('Cancel','Отмена')))),c)];
}

export async function casesPage(id,edit,picking=false,original) {
  if(picking || !id) return catalog(await api('cases'),picking);
  if(id==='new') return editor();
  const c=original || await api('cases/'+id);
  if(edit) return editor(c);
  const run=btn('newRun',[icon('run'),t('New run','Новый прогон')],()=>{
    chosen.clear();chosen.add(c.id);location.hash='runs/new';
  },'accent');
  return [back('cases'),heading(c.title,link('cases/'+id+'/edit',[icon('edit'),t('Edit','Изменить')],{className:'action',id:'editCase'}),run),
    card(caseBody(c)),link('defects/new?case='+id,t('Report a defect','Зарегистрировать дефект'),{className:'action'})];
}
