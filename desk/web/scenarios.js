const create = ['create','Irina opens a ticket'];
const claim = ['claim','Mark claims the ticket'];
const reply = ['reply','Mark sends the first reply'];
const resolve = ['resolve','Mark proposes a resolution'];

export const cases = {
  'TC-042': {
    title:'Claim race', summary:'Mark and Nina try to claim the same ticket using the same version.',
    steps:[create,['race','Send both claims in parallel and read back the ticket']],
    expected:'One claim returns HTTP 200 and the other 409 (stale). The winner owns version 2 with exactly one claim event.'
  },
  'DF-01': {
    title:'Deadline boundary', summary:'Check an urgent ticket at the exact 15-minute first reply deadline.',
    steps:[['create','Irina opens an urgent ticket'],claim,[900,'Advance 15 minutes'],reply],
    expected:'A first reply at or before the deadline is on time (met). Later replies are late.'
  },
  'DF-02': {
    title:'Resolution rules', summary:'Try to resolve an assigned ticket before sending a reply.',
    steps:[create,claim,resolve],
    expected:'HTTP 409 (answer). The ticket stays in progress (working) at version 2.'
  },
  'DF-03': {
    title:'Follow-up reply', summary:'Compare the first reply time before and after a second reply.',
    steps:[create,claim,[1800,'Advance 30 minutes'],reply,[3600,'Advance 1 hour'],['follow','Mark sends a follow-up']],
    expected:'The second reply must preserve the original first response time and SLA.'
  },
  'DF-04': {
    title:'Reopen ticket', summary:'Inspect ownership after the customer reopens a resolved ticket.',
    steps:[create,claim,reply,resolve,['reopen','Irina reopens the ticket']],
    expected:'The ticket returns to working. Mark remains assigned and earlier events stay in the history.'
  }
};

export const names = {ira:'Irina', mark:'Mark', nina:'Nina'};
export const time = value => value == null ? '—' : new Date(value * 1000).toISOString().slice(11,19);
export const stamp = sec => new Date(sec*1000).toISOString().slice(0,19).replace('T',' ')+' UTC';
export const owner = ticket => names[ticket.assignee] || 'Unassigned';

export function snapshot(ticket) {
  if (!ticket) return 'No ticket';
  return [ticket.state,'v'+ticket.version,owner(ticket),'SLA '+ticket.sla,
          'first reply '+time(ticket.first_response),ticket.history.length+(ticket.history.length===1 ? ' event' : ' events')].join(' · ');
}

export function evidence(item) {
  const pretty = obj => JSON.stringify(obj,null,2);
  return [
    'Before: '+item.before, 'After: '+item.after,
    'Request', pretty(item.request), 'Response', pretty(item.response)
  ].join('\n');
}

export function report({id,mode,steps,notes,verdict,actual,log}) {
  const scenario = cases[id];
  const lines = [
    '# '+id+' · '+scenario.title, '', 'Mode: '+mode, '', 'Verdict: '+(verdict || 'Not set'),
    '', '## Steps', ...steps.map((s,i) => (i+1)+'. '+s), '',
    '## Expected',scenario.expected,'','## Actual',actual,
    '', '## Notes', notes || 'None', '', '## HTTP history'
  ];
  for (const entry of log) {
    lines.push('', '### '+entry.method+' '+entry.route+' · '+entry.actor+' · HTTP '+entry.status+
      ' · '+entry.ms+' ms', '', '~~~',evidence(entry),'~~~');
  }
  return lines.join('\n')+'\n';
}
