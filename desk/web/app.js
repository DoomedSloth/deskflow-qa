'use strict';
const $=id=>document.getElementById(id);
const states={new:'New',working:'In progress',resolved:'Resolved',closed:'Closed'};
const priorities={urgent:'Urgent',normal:'Normal',low:'Low'};
const kinds={claim:'claimed the ticket',resolve:'proposed a resolution',close:'closed the ticket',reopen:'reopened the ticket'};
const slaNames={pending:'Due by ',overdue:'Overdue',met:'On time',late:'Late'};
let profiles, tickets=[], active, revision=0;
function element(tag,text,cls=''){
  const node=document.createElement(tag);node.className=cls;
  if(text!==undefined) node.textContent=text;
  return node;
}
function line(...children){const node=element('div',undefined,'line');node.append(...children);return node;}
const label=t=>element('span',states[t.state],'badge '+t.state);
const person=id=>profiles[id]?.[0]||'Unassigned';
const displayTime=sec=>new Date(sec*1000).toLocaleString('en-GB',{hour:'2-digit',minute:'2-digit',day:'numeric',month:'short'});
const isAgent=()=>profiles[$('user').value][1]==='agent';
const sla=t=>slaNames[t.sla]+(t.sla==='pending'?displayTime(t.deadline):'');
function notify(message='',error=false){
  $('status').hidden=!message;$('status').className=error?'bad':'';
  $('status').textContent=message;
}
async function request(path,data){
  const res=await fetch('/api/'+path,{method:data?'POST':'GET',headers:{'X-User':$('user').value,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
  const body=await res.json();
  if(!res.ok){
    const err=new Error(body.message||'Check the field lengths and enter more than just spaces.');
    err.code=body.code;throw err;
  }
  return body;
}
function metrics(){
  const stats=[
    ['Total',tickets.length,'#5447bb','#ece9ff','M4 5h16v14H4z M4 10h16 M9 10v9'],
    ['New',tickets.filter(t=>t.state==='new').length,'#aa5823','#ffeadc','M3 14l4-9h10l4 9v5H3z M3 14h6l1 2h4l1-2h6'],
    ['In progress',tickets.filter(t=>t.state==='working').length,'#286497','#dceeff','M12 3a9 9 0 1 0 9 9 M12 7v5l4 2 M16 3l5 4 M21 3l-5 4'],
    ['Overdue replies',tickets.filter(t=>t.sla==='overdue').length,'#a83f37','#ffe5e1','M12 3 2 20h20z M12 10v3 M12 16v.2']
  ];
  $('metrics').replaceChildren();
  for(const [text,n,color,soft,path] of stats){
    const item=element('div'),icon=element('div',undefined,'icon');
    item.append(element('small',text),element('strong',n));
    icon.style.setProperty('--color',color);icon.style.setProperty('--soft',soft);
    icon.innerHTML='<svg fill="none" width="23" height="23" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="'+path+'"/></svg>';
    $('metrics').append(line(item,icon));
  }
}
function renderList(){
  const rows=tickets.filter(t=>!$('filter').value||t.state===$('filter').value);
  if(!rows.some(t=>t.id===active))active=rows[0]?.id;
  $('list').replaceChildren();
  for(const t of rows){
    const btn=element('button',undefined,'entry');
    btn.setAttribute('aria-pressed',String(t.id===active));
    const who=element('small','#'+t.id+'  ·  '+person(t.author));
    const priority=element('small','',t.priority);
    priority.append(element('span','','dot'),priorities[t.priority]);
    btn.append(line(who,label(t)),element('b',t.title),line(priority,element('small',sla(t),t.sla)));
    btn.onclick=()=>{notify();active=t.id;select().then(()=>{if(innerWidth<850)$('detail').scrollIntoView();});};
    $('list').append(btn);
  }
  if(!rows.length)$('list').append(element('p','No tickets found','empty'));
}
function renderTicket(t){
  const view=$('detail');
  view.replaceChildren(line(element('small','Ticket #'+t.id+'  ·  Version '+t.version),label(t)),element('h2',t.title));
  const fields=element('div',undefined,'fields');
  for(const [name,value] of [['Customer',person(t.author)],['Agent',person(t.assignee)],['Priority',priorities[t.priority]],['First reply',sla(t)]]){
    const col=element('div');
    col.append(element('small',name),element('b',value,name==='First reply'?t.sla:''));
    fields.append(col);
  }
  const history=element('ol');history.id='history';
  for(const event of t.history){
    const li=element('li'),date=displayTime(event.happened_at);
    if(event.message){
      li.className=event.kind==='reply'?'bubble agent':'bubble';
      li.append(line(element('h3',person(event.actor)),element('small',date)),element('p',event.message));
    }else li.append(element('small',person(event.actor)+' '+kinds[event.kind]+' · '+date));
    history.append(li);
  }
  const controls=element('div',undefined,'controls');
  view.append(fields,history);
  function button(text,kind,primary=true){
    const btn=element('button',text,primary?'primary':'');
    btn.id=kind;btn.onclick=()=>act(t,kind);controls.append(btn);
  }
  if(isAgent()&&t.state==='new')button('Claim ticket','claim');
  if(t.assignee===$('user').value&&t.state==='working'){
    const reply=element('textarea');reply.rows=3;reply.id='answer';reply.maxLength=1000;
    reply.placeholder='Write a reply to the customer';reply.setAttribute('aria-label','Reply to customer');
    reply.style.marginBottom='12px';view.append(reply);
    button('Send reply','reply');
    if(t.first_response!==null)button('Resolve','resolve',false);
  }
  if(!isAgent()&&t.state==='resolved'){
    button('Accept resolution','close');button('Reopen','reopen',false);
  }
  view.append(controls);
}
async function select(){
  const turn=++revision; renderList();
  if(!active)return $('detail').replaceChildren(element('p','Choose another status or create a ticket.','empty'));
  try{
    const t=await request('tickets/'+active);
    if(turn===revision) renderTicket(t);
  }catch(e){if(turn===revision)notify(e.message,true);}
}
async function refresh(){
  const turn=++revision;
  $('new').hidden=isAgent();$('avatar').textContent=person($('user').value)[0];
  $('detail').replaceChildren();$('list').replaceChildren();$('metrics').replaceChildren();
  try{
    const data=await request('tickets');
    if(turn!==revision)return;
    tickets=data;metrics();await select();
  }catch(e){if(turn===revision)notify(e.message,true);}
}
async function act(t,kind){
  const data={kind,version:t.version};
  if(kind==='reply'){
    data.message=$('answer').value.trim();
    if(!data.message)return notify('Enter a reply before sending.',true);
  }
  $('detail').inert=true;
  try{
    await request('tickets/'+t.id+'/actions',data);
    notify('Changes saved.');
    await refresh();
  }catch(e){notify(e.message,true);if(e.code==='stale')await refresh();}
  finally{$('detail').inert=false;}
}
$('new').onclick=()=>{$('create').reset();$('error').textContent='';$('modal').showModal();};
$('exit').onclick=()=>$('modal').close();
$('create').onsubmit=async e=>{
  e.preventDefault();$('submit').disabled=true;
  try{
    const t=await request('tickets',{title:$('title').value,priority:$('priority').value,message:$('message').value});
    $('modal').close();$('filter').value='';active=t.id;notify('Ticket created.');await refresh();
  }catch(e){$('error').textContent=e.message;}
  finally{$('submit').disabled=false;}
};
$('refresh').onclick=()=>{notify();refresh();};
$('filter').onchange=()=>{notify();select();};
$('user').onchange=()=>{notify();$('filter').value='';active=null;refresh();};
async function init(){
  profiles=(await request('catalog')).users;
  for(const [key,[name,role]] of Object.entries(profiles)){
    $('user').add(new Option(name+' · '+(role==='agent'?'Agent':'Customer'),key));
  }
  $('user').value='mark';await refresh();
}
init().catch(e=>notify(e.message,true));
