export const t = (en,ru) => document.documentElement.lang === 'ru' ? ru : en;
export const date = sec => new Date(sec*1000).toLocaleString(t('en-GB','ru-RU'),{dateStyle:'medium',timeStyle:'short'});
export const priorities = ['P0','P1','P2','P3'];
export const results = ['passed','failed','blocked','skipped','pending'];
export const severity = ['critical','high','medium','low'];
export const transitions = {open:['in_progress'],in_progress:['fixed'],fixed:['retest'],retest:['closed','reopened'],reopened:['in_progress'],closed:[]};
export function label(key) {
  const values = {
    passed:['Passed','Пройден'],failed:['Failed','Провален'],blocked:['Blocked','Заблокирован'],
    skipped:['Skipped','Пропущен'],pending:['Pending','Не проверен'],open:['Open','Открыт'],
    in_progress:['In progress','В работе'],fixed:['Fixed','Исправлен'],retest:['Retest','Повторная проверка'],
    closed:['Closed','Закрыт'],reopened:['Reopened','Открыт повторно'],critical:['Critical','Критическая'],
    high:['High','Высокая'],medium:['Medium','Средняя'],low:['Low','Низкая'],
    manual:['Manual','Вручную'],run:['Test run','Прогон'],playground:['QA Playground','QA Playground'],
    finished:['Finished','Завершён'],active:['Active','В процессе'],
    dashboard:['Dashboard','Сводка'],analytics:['Analytics','Аналитика'],
    cases:['Test cases','Тест-кейсы'],runs:['Test runs','Прогоны'],defects:['Defects','Дефекты']
  };
  return Object.hasOwn(values,key) ? t(...values[key]) : key;
}

export function el(tag,props={},...children) {
  const item = document.createElement(tag);
  for (const [k,v] of Object.entries(props)) {
    if(k.startsWith('aria-') || k.startsWith('data-')) item.setAttribute(k,v);
    else item[k] = v;
  }
  item.append(...children.flat().filter(c=>c!==null && c!==undefined));
  return item;
}
export const div = (className,...children) => el('div',{className},...children);
export const text = value => el('span',{},value);
export const link = (href,title,props={}) => el('a',{href:'#'+href,...props},title);
export const btn = (id,title,onclick,cls='') => el('button',{id,type:'button',onclick,className:cls},title);
export const badge = key => el('span',{className:'tag '+key},label(key));
// Translating an open editor must keep its original optimistic-lock version.
export function snapshot(element,record) {
  element.dataset.snapshot = record.version;
  element.originalRecord = record;
  return element;
}
export const card = (...children) => div('panel',...children);
export const row = (...children) => div('row',...children);
export const heading = (title,...actions) => div('headline',el('h1',{id:'recordTitle',tabIndex:-1},title),row(...actions));
export const back = key => link(key,'← '+label(key),{className:'back'});
export const empty = title => div('emptyState',title);
export const info = (title,value) => div('info',el('h3',{},title),el('p',{},value||'—'));
export const field = (title,control,wide=false) => el('label',{className:wide?'wide':''},title,control);
export const input = (name,value,maxLength,required=true) => el('input',{name,value,maxLength,required});
export const area = (name,value='',required=true,maxLength=4000) => el('textarea',{name,value,required,maxLength,rows:3});
export function select(name,options,value,aria,id=name) {
  const control = el('select',{id,name,'aria-label':aria});
  for(const entry of options) {
    const [key,title] = Array.isArray(entry) ? entry : [entry,label(entry)];
    control.add(new Option(title,key));
  }
  if(value!=null) control.value = value;
  return control;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',{
    refresh:'M20 5v6h-6 M20 11a8 8 0 1 0-1 6',trend:'M3 17l7-7 4 4 7-8 M15 6h6v6',
    alert:'M12 3 2 20h20z M12 10v3 M12 16v.2',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',
    add:'M12 5v14 M5 12h14',run:'M6 4v16l13-8z',search:'M16 16l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
    download:'M4 16v4h16v-4 M12 3v12 M7 10l5 5 5-5',
    edit:'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',list:'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1'
  }[name]);
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.append(path);
  return svg;
}

export function showError(err) {
  const box = document.getElementById('error');
  const messages = {
    stale:t('This record changed. Copy your edits before reloading the latest version.','Запись изменилась. Скопируйте свои правки перед обновлением страницы.'),
    duplicate:t('A defect is already linked to this result.','К этому результату уже привязан дефект.'),
    state:t('This action is unavailable in the current state.','Действие недоступно в текущем состоянии.'),
    missing:t('Record not found.','Запись не найдена.'),
    invalid:t('Check the values and fill in all required fields.','Проверьте значения и заполните обязательные поля.')
  };
  box.replaceChildren(messages[err.code]||t('Could not complete the request.','Не удалось выполнить запрос.'),
    btn('reload',t('Reload','Обновить'),()=>location.reload()));
  box.hidden=false;
  box.scrollIntoView({block:'nearest'});
}

export async function api(path,method='GET',data) {
  const response = await fetch('/api/qa/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const body = await response.json();
  if(!response.ok) throw Object.assign(new Error(body.message),{code:response.status===422?'invalid':body.code});
  return body;
}

export function form(id,saveId,title,controls,action,cancel) {
  const save = el('button',{id:saveId,className:'accent',type:'submit'},title);
  const target = el('form',{id},...controls,row(save,cancel));
  target.onsubmit = async event => {
    event.preventDefault();
    if(save.disabled) return;
    const data = Object.fromEntries(new FormData(target));
    document.getElementById('error').hidden=true;
    save.disabled=true;
    try {
      await action(data,target);
    } catch(err) {
      if(target.isConnected) showError(err);
    } finally {save.disabled=false;}
  };
  return target;
}
export function caseBody(c) {
  return div('caseBody',row(el('b',{},c.code),badge(c.priority),text(c.module),text('v'+c.version)),
    info(t('Preconditions','Предусловия'),c.pre), info(t('Steps','Шаги'),c.steps),
    info(t('Expected result','Ожидаемый результат'),c.expected),
    c.test ? info(t('Linked test','Связанный тест'),c.test) : null);
}
