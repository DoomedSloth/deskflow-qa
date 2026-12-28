import {cases, names, stamp, time, owner, evidence, report} from './scenarios.js';
import {Lab} from './lab-api.js';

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
  $('count').textContent = lab.history.length+(lab.history.length===1 ? ' request' : ' requests');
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
    label.append(status,entry.method+' '+entry.route, node('small',entry.actor+' · '+entry.ms+' ms'));
    row.append(label,node('pre',evidence(entry)));
    log.prepend(row);
  }
}

function renderState() {
  const session = lab.session;
  const t = session?.ticket;
  $('clock').textContent = time(session?.now);
  $('date').textContent = session ? new Date(session.now*1000).toLocaleDateString('en-GB',{
    day:'numeric', month:'long', year:'numeric', timeZone:'UTC'
  }) : '';
  if (!t) {
    $('ticket').replaceChildren(node('p','Run the first step to create a ticket.'));
    return;
  }
  const list = node('dl','');
  for (const [label,key,value] of [
    ['State','state',t.state],['Agent','assignee',owner(t)],['Version','version',t.version],
    ['Priority','priority',t.priority],['Due UTC','deadline',time(t.deadline)],
    ['First reply','firstResponse',time(t.first_response)],['SLA','sla',t.sla],
    ['Events','events',t.history.length]
  ]) {
    const row = node('div',''), field = node('dd',value);
    field.id = key;
    row.append(node('dt',label),field);
    list.append(row);
  }
  const history = node('details','');
  history.id = 'sqliteHistory';
  history.open = $('sqliteHistory')?.open ?? false;
  const events = node('ol','');
  for (const event of t.history) {
    events.append(node('li',['v'+event.version,event.kind,names[event.actor],time(event.happened_at)+' UTC'].join(' · ')));
  }
  history.append(node('summary','SQLite history'),events);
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
  $('guess').disabled = $('check').disabled = busy || blocked || Boolean(outcome);
  $('description').textContent = descriptions[mode];
  $('challenge').hidden = mode !== 'challenge';
  $('result').textContent = outcome;
  for (const btn of all('[data-mode]')) btn.setAttribute('aria-pressed',String(btn.dataset.mode===mode));
  for (const btn of all('[data-case]')) {
    const key = btn.dataset.case;
    btn.setAttribute('aria-pressed',String(key===id));
    const mark = btn.querySelector('span');
    mark.textContent = mark.dataset.verdict = records[key]?.verdict || '';
  }
  $('caseId').textContent = id;
  $('progress').textContent = index+' of '+item.steps.length+' steps';
  $('title').textContent = item.title;
  $('summary').textContent = item.summary;
  $('expected').textContent = item.expected;
  $('actual').textContent = actual || 'Waiting for the first step.';
  $('race').hidden = id !== 'TC-042';
  for (const card of all('[data-agent]')) {
    const result = cards.find(c=>c.actor===card.dataset.agent);
    card.querySelector('small').textContent = result?.text || 'Ready';
    card.classList.toggle('winner',!!result?.won);
  }
  $('steps').replaceChildren(...item.steps.map(([,text],i) => {
    const li = node('li',text);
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
    $('problem').textContent = error.message;
    $('retry').textContent = restart ? 'Start new session' : 'Restart scenario';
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
  if (key.startsWith('DF')) $('guess').add(new Option(key+' · '+item.title,key));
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
  outcome = (data.correct ? 'Correct.' : 'Incorrect.')+' The defect was '+data.defect+'.';
});
$('notes').oninput = () => { record().notes = $('notes').value; };
for (const verdict of ['Pass','Fail']) {
  $(verdict.toLowerCase()).onclick = () => {
    record().verdict = record().verdict===verdict ? '' : verdict;
    render();
  };
}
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
task(()=>begin(mode));
