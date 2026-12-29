import {bindControls,t as tr,text} from './support-language.js';
bindControls('main h1,#user,#refresh,#new,#metrics,#queueTitle,#clear,#search,#filters span,#queue select,#queue option,#extra label,#pages,#prev,#next,#detail,footer span,#modal h2,#exit,#modal label,#submit');
const $=id=>document.getElementById(id);
const states={new:'New',working:'In progress',resolved:'Resolved',closed:'Closed'};
const priorities={urgent:'Urgent',normal:'Normal',low:'Low'};
const kinds={claim:'claimed the ticket',resolve:'proposed a resolution',close:'closed the ticket',reopen:'reopened the ticket'};
const slaNames={pending:'Due by ',overdue:'Overdue',met:'On time',late:'Late'};
const drafts = new Map();
const pending = new Set();
const pageSize = 25;
const filters = {q:'search', state:'filter', priority:'priorityFilter', scope:'scope', needs_reply:'needsReply', sla:'sla', sort:'sort'};
let profiles, active, offset = 0, searchTimer, queueRequest, detailRequest, detailReady;
const user = () => $('user').value;
const mobile = () => matchMedia('(max-width: 850px)').matches;
function element(tag,text,cls=''){
  const node=document.createElement(tag);node.className=cls;
  if(text!==undefined) node.textContent=text;
  return node;
}
function line(...children){const node=element('div',undefined,'line');node.append(...children);return node;}
const label=t=>element('span',tr(states[t.state]),'badge '+t.state);
const person=id=>profiles[id]?.[0]||tr('Unassigned');
const displayTime=sec=>new Date(sec*1000).toLocaleString(text('en-GB','ru-RU'),{hour:'2-digit',minute:'2-digit',day:'numeric',month:'short'});
const isAgent=()=>profiles[$('user').value][1]==='agent';
const sla=t=>tr(slaNames[t.sla])+(t.sla==='pending'?displayTime(t.deadline):'');
function notify(message='',error=false){
  $('status').hidden=!message;$('status').className=error?'bad':'';
  $('status').dataset.message=message;
  $('status').textContent=tr(message);
}
async function request(path, data, signal) {
  const res = await fetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {'X-User':user(), 'Content-Type':'application/json'},
    body: data ? JSON.stringify(data) : undefined,
    signal
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    const fallback = res.status === 422 ? 'Check field lengths and remove blank values.' : 'Unable to load data. Please try again.';
    const err = new Error(body?.message || fallback);
    err.code = body?.code;
    throw err;
  }
  return body;
}

function button(text, id, action, cls='') {
  const btn = element('button', tr(text), cls);
  if (id) btn.id = id;
  btn.onclick = action;
  return btn;
}

function panel(node, message, retry, action) {
  const box = element('div', undefined, 'empty');
  box.setAttribute('role', retry ? 'alert' : 'status');
  box.append(element('p', tr(message)));
  if (retry) box.append(button('Try again', retry, action));
  node.replaceChildren(box);
}

function buildMetrics() {
  const stats=[
    ['Total','total','#5447bb','#ece9ff','M4 5h16v14H4z M4 10h16 M9 10v9'],
    ['New','new','#aa5823','#ffeadc','M3 14l4-9h10l4 9v5H3z M3 14h6l1 2h4l1-2h6'],
    ['In progress','working','#286497','#dceeff','M12 3a9 9 0 1 0 9 9 M12 7v5l4 2 M16 3l5 4 M21 3l-5 4'],
    ['Needs reply','waiting','#17685e','#d6f5ec','M4 4h16v13H9l-5 4z M8 9h8 M8 13h4'],
    ['Overdue replies','overdue','#a83f37','#ffe5e1','M12 3 2 20h20z M12 10v3 M12 16v.2']
  ];

  for (const [title,key,color,soft,path] of stats) {
    const btn = button(undefined, '', () => {
      resetFilters();
      if (key === 'overdue') $('sla').value = key;
      else if (key === 'waiting') $('needsReply').value = 'true';
      else if (key !== 'total') $('filter').value = key;
      expandFilters(key === 'overdue' || key === 'waiting');
      applyFilters();
    }, 'line');
    btn.dataset.metric = key;
    const item = element('span');
    item.append(element('small', tr(title)), element('strong', '–'));
    const icon = element('span', undefined, 'icon');
    icon.style.setProperty('--color',color);
    icon.style.setProperty('--soft',soft);
    icon.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
    btn.append(item,icon);
    $('metrics').append(btn);
  }
}

function expandFilters(open) {
  $('filters').setAttribute('aria-expanded', String(open));
  $('extra').hidden = !open;
}

function resetFilters() {
  for (const id of Object.values(filters)) $(id).value = id === 'sort' ? 'newest' : '';
  offset = 0;
}

function queryParams() {
  const params = new URLSearchParams();
  for (const [name,id] of Object.entries(filters)) {
    const value = $(id).value.trim();
    if (value && (name !== 'sort' || value !== 'newest') && (name !== 'scope' || isAgent())) params.set(name,value);
  }
  return params;
}

function waitLabel(t) {
  const time = element('time',tr('Waiting since ')+displayTime(t.waiting_since),'waiting');
  time.dateTime = new Date(t.waiting_since * 1000).toISOString();
  time.title = tr('Earliest customer message still awaiting a reply');
  return time;
}

function renderList(items, total) {
  $('count').textContent = total > pageSize ? (offset+1)+'–'+(offset+items.length)+text(' of ',' из ')+total : text(total+' '+(total===1?'ticket':'tickets'),'Заявок: '+total);
  $('pages').hidden = total <= pageSize;
  $('prev').disabled = offset === 0;
  $('next').disabled = offset + pageSize >= total;
  $('page').textContent = text('Page ','Стр. ')+(offset/pageSize+1)+text(' of ',' из ')+Math.ceil(total/pageSize);
  if (!items.some(t => t.id === active)) active = items[0]?.id;
  $('list').replaceChildren();
  for (const t of items) {
    const btn = button(undefined, '', async event => {
      notify();
      if (active !== t.id) {
        active = t.id;
        selectTicket();
      }
      // The selected row may still be loading from an automatic queue selection.
      const current = detailRequest;
      await detailReady;
      if (current.signal.aborted || active !== t.id) return;
      if (mobile() || !event.detail) showDetail();
      else if ($('detail').getBoundingClientRect().top < 0) $('detail').scrollIntoView();
    }, 'entry');
    btn.dataset.id = t.id;
    btn.setAttribute('aria-controls','detail');
    btn.onkeydown = event => {
      const row = {ArrowDown:btn.nextElementSibling, ArrowUp:btn.previousElementSibling,
                   Home:$('list').firstElementChild, End:$('list').lastElementChild}[event.key];
      if (!row) return;
      event.preventDefault();
      row.focus();
    };
    const who = element('small','#'+t.id+'  ·  '+person(t.author));
    const priority = element('small','',t.priority);
    priority.append(element('span','','dot'),tr(priorities[t.priority]));
    btn.append(line(who,label(t)),element('b',t.title),line(priority,element('small',sla(t),t.sla)));
    if (t.waiting_since != null) btn.append(waitLabel(t));
    $('list').append(btn);
  }
  if (!items.length) panel($('list'), 'No tickets found');
}

function showDetail() {
  $('detail').focus({preventScroll:true});
  $('detail').scrollIntoView({block:'start'});
}

function selectTicket() {
  detailReady = loadTicket();
  return detailReady;
}

async function loadTicket() {
  detailRequest?.abort();
  detailRequest = new AbortController();
  const {signal} = detailRequest;
  $('detail').inert = false;
  for (const entry of $('list').querySelectorAll('button')) {
    const selected = entry.dataset.id === String(active);
    entry.setAttribute('aria-pressed', String(selected));
    if (selected) {
      // Keep the row visible without moving the document or stealing input focus.
      const bounds = $('list').getBoundingClientRect();
      const row = entry.getBoundingClientRect();
      if (row.top < bounds.top) $('list').scrollTop += row.top - bounds.top;
      if (row.bottom > bounds.bottom) $('list').scrollTop += row.bottom - bounds.bottom;
    }
  }
  if (!active) return panel($('detail'), 'Try another filter or clear your search.');
  panel($('detail'), 'Loading ticket…');
  try {
    const t = await request('tickets/'+active, null, signal);
    if (!signal.aborted) renderTicket(t);
  } catch (e) {
    if (!signal.aborted) panel($('detail'), e.message, 'retryDetail', selectTicket);
  }
}

async function refresh() {
  clearTimeout(searchTimer);
  queueRequest?.abort();
  detailRequest?.abort();
  queueRequest = new AbortController();
  const {signal} = queueRequest;
  $('detail').inert = false;
  const params = queryParams();
  $('clear').hidden = !params.size;
  const n = ['scope','priority','sla','needs_reply'].filter(key => params.has(key)).length;
  $('filters').querySelector('span').textContent = tr('Filters')+(n ? ' ('+n+')' : '');
  params.set('limit',pageSize);
  params.set('offset',offset);
  $('pages').hidden = true;
  $('count').textContent = '';
  panel($('list'), 'Loading queue…');
  $('detail').replaceChildren();
  try {
    const data = await request('queue?'+params, null, signal);
    if (signal.aborted) return;
    if (offset > 0 && offset >= data.total) {
      offset = Math.max(0, Math.ceil(data.total/pageSize)-1)*pageSize;
      return refresh();
    }
    for (const btn of $('metrics').children) {
      btn.querySelector('strong').textContent = data.stats[btn.dataset.metric];
    }
    renderList(data.items, data.total);
    await selectTicket();
  } catch (e) {
    if (!signal.aborted) panel($('list'), e.message, 'retryQueue', refresh);
  }
}

function applyFilters() {
  if (!profiles) return;
  notify();
  offset = 0;
  refresh();
}

function switchProfile() {
  sessionStorage.setItem('deskflow.profile', user());
  notify();
  active = null;
  $('new').hidden = isAgent();
  $('scopeLabel').hidden = !isAgent();
  $('avatar').textContent = person(user())[0];
  for (const value of $('metrics').querySelectorAll('strong')) value.textContent = '–';
  return refresh();
}

function renderTicket(t) {
  const view = $('detail');
  const back = button('↑ Back to queue', 'back', () => {
    $('list').querySelector('[aria-pressed=true]')?.focus();
    $('queue').scrollIntoView();
  }, 'link');
  view.replaceChildren(back,line(element('small',text('Ticket #','Заявка №')+t.id+text('  ·  Version ','  ·  Версия ')+t.version),label(t)),element('h2',t.title));
  const fields = element('div',undefined,'fields');
  for (const [name,value] of [['Customer',person(t.author)],['Agent',person(t.assignee)],['Priority',tr(priorities[t.priority])],['First reply',sla(t)]]) {
    const col = element('div');
    col.append(element('small',tr(name)),element('b',value,name==='First reply'?t.sla:''));
    fields.append(col);
  }
  const history = element('ol');
  history.id = 'history';
  history.setAttribute('aria-label',tr('Ticket history'));
  for (const event of t.history) {
    const li = element('li'), date = displayTime(event.happened_at);
    if (event.message) {
      li.className = event.kind==='reply' ? 'bubble agent' : 'bubble';
      li.append(line(element('h3',person(event.actor)),element('small',date)),element('p',event.message));
    } else {
      const action = event.kind==='transfer' ? tr('transferred the ticket to ')+person(event.target) : tr(kinds[event.kind]);
      li.append(element('small',person(event.actor)+' '+action+' · '+date));
    }
    history.append(li);
  }
  view.append(fields);
  if (t.waiting_since != null) view.append(waitLabel(t));
  view.append(history);
  const controls = element('div',undefined,'controls');
  const key = user() + '/' + t.id;
  const action = (text,kind,primary=true) => button(text,kind,() => act(t,kind,key),primary?'primary':'');
  if (isAgent() && t.state==='new') controls.append(action('Claim ticket','claim'));
  const owned = t.assignee===user() && t.state==='working';
  const canComment = t.author===user() && ['new','working'].includes(t.state);
  if (owned || canComment) {
    const input = element('textarea');
    input.rows = 3;
    input.id = owned ? 'answer' : 'commentText';
    input.maxLength = 1000;
    input.placeholder = tr(owned ? 'Write a reply to the customer' : 'Add details for the support team');
    input.setAttribute('aria-label',tr(owned ? 'Reply to customer' : 'Comment'));
    input.value = drafts.get(key) || '';
    input.oninput = () => {
      if (input.value) drafts.set(key,input.value);
      else drafts.delete(key);
    };
    view.append(input);
    controls.append(owned ? action('Send reply','reply') : action('Add comment','comment'));
    if (owned && t.first_response !== null && t.waiting_since === null) controls.append(action('Resolve','resolve',false));
  }
  if (t.author===user() && t.state==='resolved') {
    controls.append(action('Accept resolution','close'),action('Reopen','reopen',false));
  }
  if (controls.childElementCount) view.append(controls);
  if (owned) {
    const target = element('select');
    target.id = 'target';
    for (const [id,[name,role]] of Object.entries(profiles)) {
      if (role==='agent' && id!==user()) target.add(new Option(name,id));
    }
    if (target.length) {
      const caption = element('label',tr('Transfer to'));
      caption.htmlFor = 'target';
      const transfer = line(caption,target,action('Transfer','transfer',false));
      transfer.classList.add('transfer');
      view.append(transfer);
    }
  }
  view.inert = pending.has(key);
}

async function act(t,kind,key) {
  if (pending.has(key)) return;
  const data = {kind,version:t.version};
  const actor = user();
  if (kind==='transfer') data.target = $('target').value;
  if (kind==='reply' || kind==='comment') {
    const input = $(kind==='reply'?'answer':'commentText');
    data.message = input.value.trim();
    if (!data.message) {
      input.focus();
      return notify('Enter a '+kind+' before sending.', true);
    }
  }
  pending.add(key);
  $('detail').inert = true;
  let error;
  try {
    await request('tickets/'+t.id+'/actions',data);
    if (data.message) drafts.delete(key);
  } catch (e) {
    error = e;
  } finally {
    pending.delete(key);
  }
  if (actor !== user()) return;
  const stillSelected = active === t.id;
  if (stillSelected) {
    $('detail').inert = false;
    notify(error ? error.message : 'Changes saved.', Boolean(error));
  }
  if (!error || error.code==='stale') {
    const loading = refresh();
    const currentQueue = queueRequest;
    await loading;
    if (stillSelected && !currentQueue.signal.aborted && user()===actor &&
        document.activeElement === document.body) {
      $(active ? 'detail' : 'queueTitle').focus({preventScroll:true});
    }
  }
}

function pageBy(delta) {
  offset += delta * pageSize;
  notify();
  refresh();
  $('queueTitle').focus();
}

$('new').onclick = () => {
  $('create').reset();
  $('error').textContent = '';
  $('modal').showModal();
};
$('exit').onclick = () => $('modal').close();
$('modal').oncancel = e => { if ($('submit').disabled) e.preventDefault(); };
$('create').onsubmit = async e => {
  e.preventDefault();
  const data = {title:$('title').value,priority:$('priority').value,message:$('message').value};
  const fields = Array.from(e.currentTarget.elements);
  for (const field of fields) field.disabled = true;
  try {
    const t = await request('tickets',data);
    $('modal').close();
    resetFilters();
    expandFilters(false);
    active = t.id;
    notify('Ticket created.');
    const loading = refresh();
    const currentQueue = queueRequest;
    loading.then(() => {
      if (!currentQueue.signal.aborted && mobile() && active === t.id) showDetail();
    });
  } catch (e) {
    $('error').textContent = tr(e.message);
  } finally {
    for (const field of fields) field.disabled = false;
  }
};

$('refresh').onclick = async () => {
  notify();
  if (!profiles) return init();
  const loading = refresh();
  const currentQueue = queueRequest;
  await loading;
  if (!mobile() && !currentQueue.signal.aborted && document.activeElement === $('refresh')) {
    $('list').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
};
$('filters').onclick = () => expandFilters($('extra').hidden);
$('clear').onclick = () => {
  resetFilters();
  expandFilters(false);
  $('search').focus();
  applyFilters();
};
$('prev').onclick = () => pageBy(-1);
$('next').onclick = () => pageBy(1);
$('search').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFilters,250);
};
$('search').onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) applyFilters();
};
for (const select of $('queue').querySelectorAll('select')) select.onchange = applyFilters;
$('user').onchange = () => {
  resetFilters();
  expandFilters(false);
  switchProfile();
};

async function init() {
  $('refresh').disabled = true;
  $('scopeLabel').hidden = true;
  panel($('list'),'Loading profiles…');
  try {
    const catalog = await request('catalog');
    profiles = catalog.users;
    for (const [key,[name,role]] of Object.entries(profiles)) {
      $('user').add(new Option(name+' · '+tr(role==='agent'?'Agent':'Customer'),key));
    }
    for (const key of ['normal','urgent','low']) {
      const minutes = catalog.limits[key];
      const duration = minutes >= 120 && minutes%60===0 ? minutes/60+text(' hours',' ч') : minutes+text(' min',' мин');
      const option = new Option(tr(priorities[key])+' · '+duration,key);
      option.dataset.minutes = minutes;
      $('priority').add(option);
    }
    const params = new URLSearchParams(location.search);
    const profile = params.get('profile');
    $('user').value = Object.hasOwn(profiles,profile) ? profile : 'mark';
    const target = params.get('ticket');
    if (/^[1-9]\d{0,18}$/.test(target) && !$('search').value) $('search').value = '#'+target;
    $('user').disabled = false;
    buildMetrics();
    const loading = switchProfile();
    const initialRequest = queueRequest;
    if (target || params.has('profile')) {
      history.replaceState(null,'','/');
      await loading;
      if (!initialRequest.signal.aborted && String(active) === target && mobile()) showDetail();
    }
  } catch (e) {
    panel($('list'),'Profiles unavailable. Use Refresh to try again.');
  } finally {
    $('refresh').disabled = false;
  }
}
window.addEventListener('deskflow:language', () => {
  if (!profiles) return;
  for (const option of $('user').options) {
    const [name,role] = profiles[option.value];
    option.text = name+' · '+tr(role==='agent'?'Agent':'Customer');
  }
  for (const option of $('priority').options) {
    const minutes = Number(option.dataset.minutes);
    const duration = minutes >= 120 && minutes%60===0 ? minutes/60+text(' hours',' ч') : minutes+text(' min',' мин');
    option.text = tr(priorities[option.value])+' · '+duration;
  }
  $('status').textContent = tr($('status').dataset.message || '');
  $('metrics').replaceChildren();
  buildMetrics();
  refresh();
});
init();
