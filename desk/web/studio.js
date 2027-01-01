import {Studio,operations,views,example,endpoint} from './studio-api.js';

const lab=new Studio();
const $=id=>document.getElementById(id);
const t=(en,ru)=>document.documentElement.lang==='ru'?ru:en;
const pretty=value=>JSON.stringify(value,null,2);
const modes=document.querySelectorAll('[data-mode]');
let busy=false, current=null, dirty=false, error='', retry=null;
let demoVersion=null;
let operation='create', key, requestedMode='stable';
const messages={
  network:['Could not complete the request. Refresh the session state before resending.','Ошибка запроса. Обновите состояние сеанса перед повторной отправкой.'],
  expired:['Session expired. Start a new session to continue.','Сеанс истёк. Начните новый сеанс.'],
  capacity:['All sessions are busy. Try again later.','Все сеансы заняты. Повторите попытку позже.'],
  json:['Invalid JSON. Check the request body.','Некорректный JSON. Проверьте тело запроса.'],
  demo:['Demo interrupted. Inspect the response and reset before trying again.','Пример прерван. Изучите ответ и выполните сброс.']
};

function node(tag,text) {
  const element=document.createElement(tag);
  element.textContent=text;
  return element;
}

function translate() {
  for(const item of document.querySelectorAll('[data-ru]')) {
    item.dataset.en??=item.textContent;
    item.textContent=t(item.dataset.en,item.dataset.ru);
  }
  for(const [id,options] of [['operation',operations],['view',views]]) {
    const select=$(id);
    const previous=select.value;
    select.replaceChildren(...Object.entries(options).map(([k,value])=>new Option(t(...value),k)));
    if(previous) select.value=previous;
  }
  document.title=t('API Studio','Студия API')+' · DeskFlow';
  $('export').title=t('Export session results as JSON','Скачать результаты сеанса в JSON');
  $('export').setAttribute('aria-label',$('export').title);
  render();
}

function loadRequest(request) {
  operation=request.operation;
  key=request.key;
  $('operation').value=operation;
  $('expected').value=request.expected;
  $('actor').value=request.actor || 'ira';
  $('body').value=operation==='read'?'':pretty(request.body);
  dirty=false;
}

function controls() {
  const disabled=busy || !lab.active;
  for(const control of document.querySelectorAll('main button,main select,main input,main textarea')) control.disabled=disabled;
  for(const button of modes) {
    button.disabled=busy;
    button.setAttribute('aria-pressed',String(button.dataset.mode===lab.mode));
  }
  $('retry').disabled=busy;
  $('export').disabled=busy || !lab.requests.length;
  $('guide').hidden=!!lab.ticket;
  $('demo').disabled=disabled || !!lab.ticket;
  $('actor').disabled=disabled || ['read','clock'].includes(operation);
  $('body').disabled=disabled || operation==='read';
  const {method,suffix}=endpoint(operation,key??lab.ticket?.id);
  $('method').textContent=method;
  $('path').textContent='/api/lab/{id}'+suffix;
  const needsTicket=suffix.includes('{key}');
  $('send').disabled=disabled || needsTicket;
  $('hint').textContent=needsTicket?t('Create a ticket first.','Сначала создайте заявку.'):
    operation==='clock'?t('Seconds: 1, 900, 3600 or 86400','Секунды: 1, 900, 3600 или 86400'):
    operation==='read'?t('GET has no request body.','Запрос GET без тела.'):
    operation==='create'?t('One ticket per session. Reset to create another.','Для новой заявки сначала сбросьте текущую.'):
    t('Load example to use the current version.','Подставьте пример, чтобы использовать текущую версию.');
  $('clock').textContent=lab.now ? new Date(lab.now*1000).toISOString().slice(0,19).replace('T',' ')+' UTC':'—';
  const states={new:'Новая',working:'В работе',resolved:'Предложено решение',closed:'Закрыта'};
  $('ticket').textContent=lab.ticket?t('Ticket #','Заявка №')+lab.ticket.id+' · '+t(lab.ticket.state,states[lab.ticket.state]):t('No ticket','Нет заявки');
  $('version').hidden=!lab.ticket;
  $('ticketVersion').textContent=lab.ticket?.version??'';
  $('error').hidden=!error;
  $('problem').textContent=error?t(...messages[error]):'';
  $('retry').hidden=!retry;
  $('retry').textContent=lab.active?t('Refresh state','Обновить состояние'):t('Start session','Начать сеанс');
  $('studio').setAttribute('aria-busy',String(busy));
}

function response() {
  $('status').textContent=current?.status??'';
  $('elapsed').textContent=current?current.ms+t(' ms',' мс'):'';
  $('match').textContent=current?(current.matched?t('Matched','Совпало'):t('Mismatch','Не совпало'))+' · '+current.expected:'';
  $('match').dataset.match=String(current?.matched);
  $('response').textContent=current ? pretty(current.response) : t('Send a request to see the JSON response.','Отправьте запрос, чтобы увидеть ответ JSON.');
  $('response').scrollTop=0;
}

function history() {
  $('history').replaceChildren();
  for(const entry of lab.requests.slice().reverse()) {
    const item=node('button','');
    item.append(node('b',entry.status),node('span',t(...operations[entry.operation])),
      node('small',entry.actor || '—'),node('small',entry.ms+t(' ms',' мс')));
    item.dataset.match=String(entry.matched);
    item.setAttribute('aria-pressed',String(current===entry));
    item.onclick=()=>{
      if(!discard()) return;
      clearError();
      current=entry;
      loadRequest(entry);
      render();
      $('operation').focus();
    };
    $('history').append(item);
  }
  if(!lab.requests.length) $('history').append(node('small',t('No requests yet.','Пока нет запросов.')));
}

function inspector() {
  const result=lab.inspection;
  $('draftDefect').hidden=!(lab.mode==='buggy' && result?.view==='response' &&
    result.rows.length && demoVersion===result.version && demoVersion!==null);
  $('rows').replaceChildren();
  $('sql').textContent=result?.sql || '—';
  $('count').textContent=result ? t('Rows · ','Строк · ')+result.rows.length:'';
  $('truncated').hidden=!result?.truncated;
  const note=$('audit');
  note.textContent='';
  note.dataset.result='';
  if(!result) return;
  const head=$('rows').createTHead().insertRow();
  for(const name of result.columns) head.append(node('th',name));
  const body=$('rows').createTBody();
  for(const values of result.rows) {
    const row=body.insertRow();
    for(const value of values) {
      const cell=row.insertCell();
      cell.textContent=value??'NULL';
      if(value===null) cell.className='null';
      if(typeof value==='number' && value>1000000000) cell.title=new Date(value*1000).toISOString();
    }
  }
  if(result.ticket_id===null) {
    note.dataset.result='empty';
    note.textContent=t('No ticket yet. Send a create request to populate this database.','Заявки ещё нет. Отправьте запрос на создание.');
  } else if(['ticket','history'].includes(result.view)) {
    note.dataset.result='data';
    note.textContent=t('Ticket #','Заявка №')+result.ticket_id+' · v'+result.version;
  } else {
    const fail=result.rows.length>0;
    note.dataset.result=fail?'fail':'pass';
    note.textContent=fail?t('Mismatch found','Найдено расхождение'):t('Check passed · No discrepancies','Проверка пройдена · Расхождений нет');
    if(fail && result.view==='response') {
      const [,stored,expected]=result.rows[0];
      const time=v=>v==null?'NULL':new Date(v*1000).toISOString().slice(11,19);
      note.textContent+=t(' · Stored ',' · Записано ')+time(stored)+t(', expected ',', ожидается ')+time(expected)+' UTC';
    }
  }
}

function render() {
  response();
  history();
  inspector();
  controls();
}

function discard() {
  return !dirty || confirm(t('Discard your edited request?','Отменить правки запроса?'));
}

function clearError() {
  error='';
  retry=null;
}

async function task(action) {
  if(busy) return;
  const focus=document.activeElement;
  busy=true;
  clearError();
  controls();
  try {
    await action();
  } catch(err) {
    error=Object.hasOwn(messages,err.message)?err.message:'network';
    if(error!=='json' && error!=='demo') lab.inspection=null;
    if(error!=='json' && error!=='demo') {
      retry=lab.active ? recover : ()=>start(requestedMode);
    }
    $('error').hidden=false;
    $('error').scrollIntoView({block:'nearest'});
  } finally {
    busy=false;
    render();
    if(error==='json') $('body').focus();
    else if(document.activeElement===document.body && focus?.isConnected && !focus.disabled) focus.focus({preventScroll:true});
  }
}

async function inspect() {
  await lab.inspect($('view').value);
}

async function start(mode) {
  requestedMode=mode;
  demoVersion=null;
  current=null;
  await lab.start(mode);
  loadRequest(example('create'));
  $('view').value='ticket';
  await inspect();
}

async function recover() {
  current=await lab.send(example('read'));
  await inspect();
}

async function demo() {
  for(const op of ['create','claim','clock','clock','reply','clock','reply']) {
    const request=example(op,lab.ticket);
    if(op==='clock' && lab.ticket.first_response!=null) request.body.seconds=3600;
    if(op==='reply' && lab.ticket.first_response!=null) request.body.message='Your new invoice is available.';
    loadRequest(request);
    current=await lab.send(request);
    if(!current.matched) {
      await inspect();
      throw new Error('demo');
    }
  }
  demoVersion=lab.ticket.version;
  $('view').value='response';
  await inspect();
}

$('draftDefect').onclick=()=>{
  const [,stored,expected]=lab.inspection.rows[0];
  const stamp=sec=>new Date(sec*1000).toISOString().slice(0,19).replace('T',' ')+' UTC';
  const draft={
    case_code:'M55',source:'playground',priority:'P1',severity:'high',
    title:t('DF-03 · Follow-up overwrites first reply time','DF-03 · Второй ответ меняет время первого'),
    steps:t('In API Studio, choose Buggy and run DF-03. Create and claim a normal ticket. Advance 30 minutes, reply, advance an hour and reply again. Check the first reply audit.',
      'В Студии API выберите Buggy и запустите DF-03. Создайте и возьмите заявку с обычным приоритетом. Ответьте через 30 минут и ещё раз через час. Проверьте время первого ответа.'),
    expected:t('Original first reply: ','Первый ответ — ')+stamp(expected),
    actual:t('Stored first reply: ','Сохранённое время — ')+stamp(stored)
  };
  sessionStorage.setItem('deskflow.defectDraft',JSON.stringify(draft));
  location.href='/workspace#defects/new';
};

for(const button of modes) {
  button.onclick=()=>{
    const mode=button.dataset.mode;
    if(lab.active && mode===lab.mode) return;
    if((lab.requests.length || dirty) &&
      !confirm(t('Start a new session and discard this ticket, draft and history?',
        'Начать новый сеанс без текущей заявки, черновика и истории?'))) return;
    task(()=>start(mode));
  };
}
$('operation').onchange=()=>{
  if(!discard()) {
    $('operation').value=operation;
    return;
  }
  loadRequest(example($('operation').value,lab.ticket));
  clearError();
  controls();
};
$('preset').onclick=()=>{
  loadRequest(example(operation,lab.ticket));
  clearError();
  controls();
};
$('body').oninput=()=>{dirty=true;};
$('request').onsubmit=event=>{
  event.preventDefault();
  task(async()=>{
    let body=null;
    if(operation!=='read') {
      try {body=JSON.parse($('body').value);} catch {throw new Error('json');}
    }
    const actor=$('actor').value;
    const request={operation,body,key,actor:operation==='read'||operation==='clock'?null:actor,
      expected:Number($('expected').value)};
    current=await lab.send(request);
    $('body').value=lab.redact($('body').value);
    dirty=false;
    await inspect();
  });
};
$('reset').onclick=()=>{
  if(!discard()) return;
  task(async()=>{
    await lab.reset();
    current=null;
    demoVersion=null;
    loadRequest(example('create'));
    await inspect();
  });
};
$('demo').onclick=()=>{
  if(!lab.ticket && discard()) task(demo);
};
$('view').onchange=$('inspect').onclick=()=>task(inspect);
$('retry').onclick=()=>{
  if(!lab.active && !discard()) return;
  task(retry);
};
$('export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([lab.export()],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='DeskFlow-Studio-'+lab.mode+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
window.addEventListener('deskflow:language',translate);
window.addEventListener('pagehide',event=>{if(!event.persisted) lab.dispose();});
translate();
task(()=>start('stable'));
