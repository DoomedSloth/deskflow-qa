import {cases, names, stamp, time, owner, evidence, report} from './scenarios.js';
import {Lab} from './lab-api.js';

import {bindControls,t as tr,text as lang,russian} from './support-language.js';

bindControls('header a[href="/"],main h1,main h2,main h3,main label,main button,main [aria-label],#challenge p,#notes,#previous small,#custom,footer span,footer a');
const $ = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
const lab = new Lab();
let id = 'TC-042', mode = 'stable', index = 0, busy = false;
let manual = false;
let records = {}, steps = [], actual = '', cards = [], outcome = '', start = 0;
const descriptions = {
  stable:'Test the standard ticket workflow in an isolated session.',
  buggy:'Explore four known defects in the ticket workflow.',
  challenge:'Investigate one hidden defect. Switching scenarios keeps the same challenge.'
};
const record = () => records[id] ??= {notes:'',verdict:''};

function node(tag,text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

function renderInspector() {
  $('count').textContent = lang(lab.history.length+(lab.history.length===1 ? ' request' : ' requests'),'Запросов: '+lab.history.length);
  const log = $('log');
  if (log.childElementCount > lab.history.length || log.lastChild?.entry !== lab.history[0]) {
    log.replaceChildren();
  }
  for (const entry of lab.history.slice(log.childElementCount)) {
    const row = node('details','');
    row.entry = entry;
    const label = node('summary','');
    const status = node('strong',entry.status);
    if (entry.status >= 400) status.className = 'rejected';
    label.append(status,entry.method+' '+entry.route, node('small',(entry.actor==='System' ? lang('System','Система') : entry.actor)+' · '+entry.ms+lang(' ms',' мс')));
    row.append(label,node('pre',evidence(entry)));
    log.prepend(row);
  }
}

function renderState() {
  const session = lab.session;
  const t = session?.ticket;
  $('clock').textContent = time(session?.now);
  $('date').textContent = session ? new Date(session.now*1000).toLocaleDateString(lang('en-GB','ru-RU'),{
    day:'numeric', month:'long', year:'numeric', timeZone:'UTC'
  }) : '';
  if (!t) {
    $('ticket').replaceChildren(node('p',lang('Run the first step to create a ticket.','Выполните первый шаг, чтобы создать заявку.')));
    return;
  }
  const list = node('dl','');
  for (const [label,key,value] of [
    ['State','state',t.state],['Agent','assignee',owner(t)],['Version','version',t.version],
    ['Priority','priority',t.priority],['Due UTC','deadline',time(t.deadline)],
    ['First reply','firstResponse',time(t.first_response)],['SLA','sla',t.sla],
    ['Events','events',t.history.length]
  ]) {
    const row = node('div',''), field = node('dd',tr(value));
    field.id = key;
    row.append(node('dt',tr(label)),field);
    list.append(row);
  }
  const history = node('details','');
  history.id = 'sqliteHistory';
  history.open = $('sqliteHistory')?.open ?? false;
  const events = node('ol','');
  for (const event of t.history) {
    events.append(node('li',['v'+event.version,tr(event.kind),names[event.actor],time(event.happened_at)+' UTC'].join(' · ')));
  }
  history.append(node('summary',tr('SQLite history')),events);
  $('ticket').replaceChildren(node('p','#'+t.id+' · '+t.title),list,history);
}

function render() {
  const item = cases[id];
  const finished = index >= item.steps.length;
  const blocked = !$('errorBox').hidden;
  for (const button of all('main button, main select')) button.disabled = busy || blocked;
  $('retry').disabled = $('fresh').disabled = busy;
  $('step').disabled = $('run').disabled = busy || blocked || finished;
  $('custom').hidden = !manual;
  $('previous').hidden = !!steps.length || !record().previous;
  $('download').disabled = (!steps.length && !record().previous) || busy || !lab.session;
  $('createDefect').hidden = !finished || record().verdict !== 'Fail';
  $('guess').disabled = $('check').disabled = busy || blocked || Boolean(outcome);
  $('description').textContent = tr(descriptions[mode]);
  $('challenge').hidden = mode !== 'challenge';
  $('result').textContent = outcome ? (outcome.correct ? lang('Correct.','Верно.') : lang('Incorrect.','Неверно.'))+
    lang(' The defect was ',' Скрытый дефект — ')+outcome.defect+'.' : '';
  for (const btn of all('[data-mode]')) btn.setAttribute('aria-pressed',String(btn.dataset.mode===mode));
  for (const btn of all('[data-case]')) {
    const key = btn.dataset.case;
    btn.setAttribute('aria-pressed',String(key===id));
    const mark = btn.querySelector('span');
    mark.dataset.verdict = records[key]?.verdict || '';
    mark.textContent = tr(mark.dataset.verdict);
    btn.querySelector('b').textContent = tr(cases[key].title);
  }
  $('caseId').textContent = id;
  $('progress').textContent = lang(index+' of '+item.steps.length+' steps','Шагов: '+index+' из '+item.steps.length);
  $('title').textContent = tr(item.title);
  $('summary').textContent = tr(item.summary);
  $('expected').textContent = tr(item.expected);
  $('actual').textContent = actual ? observation(actual) : lang('Waiting for the first step.','Ожидается первый шаг.');
  $('race').hidden = id !== 'TC-042';
  for (const card of all('[data-agent]')) {
    const result = cards.find(c=>c.actor===card.dataset.agent);
    card.querySelector('small').textContent = result ? observation(result.text) : lang('Ready','Готово');
    card.classList.toggle('winner',!!result?.won);
  }
  $('steps').replaceChildren(...item.steps.map(([,text],i) => {
    const li = node('li',tr(text));
    if (i===index) li.setAttribute('aria-current','step');
    if (i<index) li.className = 'done';
    return li;
  }));
  for (const verdict of ['Pass','Fail']) {
    $(verdict.toLowerCase()).setAttribute('aria-pressed',String(record().verdict===verdict));
  }
  renderState();
  renderInspector();
}

async function task(fn) {
  if (busy) return;
  busy = true;
  $('errorBox').hidden = true;
  const focus = document.activeElement;
  render();
  try {
    await fn();
  } catch (error) {
    const restart = !lab.session || error.status===404 || error.status===429 || error.status===409;
    $('problem').textContent = tr(error.message);
    $('retry').textContent = tr(restart ? 'Start new session' : 'Restart scenario');
    $('retry').onclick = () => task(()=>restart ? begin(mode) : reset(id));
    $('errorBox').hidden = false;
    $('errorBox').scrollIntoView({block:'nearest'});
  } finally {
    busy = false;
    render();
    if (!$('errorBox').hidden) $('retry').focus({preventScroll:true});
    else if (document.activeElement===document.body && focus?.tagName==='BUTTON') {
      (focus.disabled ? $('pass') : focus).focus({preventScroll:true});
    }
  }
}

function clearRun(key) {
  id = key;
  steps = [];
  manual = false;
  index = 0;
  cards = [];
  actual = '';
  start = lab.history.length;
  $('notes').value = record().notes;
}

async function begin(next) {
  await lab.start(next);
  mode = next;
  records = {};
  outcome = '';
  $('guess').selectedIndex = 0;
  clearRun(id);
}
async function reset(key) {
  if (steps.length) record().previous = {steps,actual,log:lab.history.slice(start)};
  await lab.request('POST','/reset');
  clearRun(key);
}
async function advance(allSteps) {
  do {
    const [kind,label] = cases[id].steps[index];
    const result = await lab.execute(kind,id);
    if (result.cards) cards = result.cards;
    actual = result.actual;
    steps.push(label+' — '+stamp(lab.session.now)+' · '+actual);
    index++;
    render();
  } while (allSteps && index<cases[id].steps.length);
}

for (const [key,item] of Object.entries(cases)) {
  const button = node('button','');
  button.dataset.case = key;
  button.append(node('small',key),node('span',''),node('b',item.title));
  button.onclick = () => { if (key!==id) task(()=>reset(key)); };
  $('scenarios').append(button);
  if (key.startsWith('DF')) $('guess').add(new Option(key+' · '+tr(item.title),key));
}
for (const button of all('[data-mode]')) {
  button.onclick = () => { if (button.dataset.mode!==mode) task(()=>begin(button.dataset.mode)); };
}
for (const button of all('[data-seconds]')) {
  button.onclick = () => task(async () => {
    manual = true;
    const result = await lab.execute(Number(button.dataset.seconds),id);
    actual = result.actual;
    steps.push('Advance clock '+button.textContent+' — '+stamp(lab.session.now)+' · '+actual);
  });
}
$('step').onclick = () => task(()=>advance(false));
$('run').onclick = () => task(()=>advance(true));
$('reset').onclick = () => task(()=>reset(id));
$('fresh').onclick = () => task(()=>begin(mode));
$('check').onclick = () => task(async () => {
  const {data} = await lab.request('POST','/check',{case_id:$('guess').value});
  outcome = data;
});
$('notes').oninput = () => { record().notes = $('notes').value; };
for (const verdict of ['Pass','Fail']) {
  $(verdict.toLowerCase()).onclick = () => {
    record().verdict = record().verdict===verdict ? '' : verdict;
    render();
  };
}
$('createDefect').onclick = () => {
  const item = cases[id];
  if (busy || index !== item.steps.length || record().verdict !== 'Fail') return;
  const codes = {'TC-042':'M52','DF-01':'M53','DF-02':'M54','DF-03':'M55','DF-04':'M56'};
  const draft = {
    case_code:codes[id], source:'playground', severity:id==='DF-04'?'medium':'high', priority:'P1',
    title:id+' · '+tr(item.title), expected:tr(item.expected),
    steps:[mode, ...steps.map((s,i)=>(i+1)+'. '+tr(s.split(' — ')[0]))].join('\n').slice(0,8000),
    actual:[observation(actual),record().notes].filter(Boolean).join('\n').replaceAll(lab.session.id,'[redacted]').slice(0,8000)
  };
  sessionStorage.setItem('deskflow.defectDraft', JSON.stringify(draft));
  location.assign('/workspace#defects/new');
};
$('download').onclick = () => {
  const run = steps.length ? {steps,actual,log:lab.history.slice(start)} : record().previous;
  const text = report({id,mode,...record(),...run});
  const url = URL.createObjectURL(new Blob([lab.session ? text.replaceAll(lab.session.id,'[redacted]') : text],{type:'text/markdown;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'DeskFlow-'+id+'-'+mode+'.md';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
window.addEventListener('pagehide',event=>{
  if (!event.persisted && lab.session) {
    fetch('/api/lab/'+encodeURIComponent(lab.session.id),{method:'DELETE',keepalive:true}).catch(()=>{});
  }
});
// Only the lab's generated observations use this format. Keep HTTP payloads and notes intact.
function observation(value) {
  if (!russian()) return value;
  return value.replace(' won. GET verified one claim.', ' — заявка назначена. GET подтвердил одно назначение.')
    .replace('GET did not confirm a single valid claim.', 'GET не подтвердил одно назначение.')
    .replace('Before: ', 'До: ').replace('After: ', 'После: ').replace('Claimed','Назначено')
    .replaceAll('first reply ', 'первый ответ ').replaceAll('Unassigned','Не назначен')
    .replace(/(\d+) events?/g, 'событий: $1')
    .replace(/\b(new|working|resolved|closed|pending|late|met|overdue)\b/g,tr);
}
window.addEventListener('deskflow:language', () => {
  for (const option of $('guess').options) option.text = option.value+' · '+tr(cases[option.value].title);
  $('log').replaceChildren();
  render();
});
task(()=>begin(mode));
