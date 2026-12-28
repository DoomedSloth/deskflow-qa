import {names, snapshot, stamp} from './scenarios.js';

const root = '/api/lab';
export class Lab {
  session = null;
  history = [];

  async request(method, path, body, actor) {
    const current = this.session;
    const url = root + (current ? '/' + encodeURIComponent(current.id) : '') + path;
    const start = performance.now();
    const headers = {};
    if (actor) headers['X-User'] = actor;
    if (body) headers['Content-Type'] = 'application/json';
    const entry = {
      method, route:root+(current ? '/{id}' : '')+path, actor:names[actor] || 'System',
      request:body ?? null, before:current ? stamp(current.now)+' · '+snapshot(current.ticket) : 'No session', status:'Offline', response:null
    };
    try {
      const res = await fetch(url,{method,headers,body:JSON.stringify(body)});
      entry.status = res.status;
      const data = res.status === 204 ? null : await res.json();
      entry.response = !res.ok && current ?
        JSON.parse(JSON.stringify(data).replaceAll(current.id,'[redacted]')) : data;
      if (res.ok && data?.mode) {
        this.session = data;
        entry.response = {...data,id:'[redacted]'};
      } else if (res.ok && data?.history) {
        this.session = {...current,ticket:data};
      }
      if (!res.ok && !['answer','stale'].includes(data?.code)) {
        const error = new Error(entry.response?.message || 'HTTP '+res.status+'. Please try again.');
        error.status = res.status;
        throw error;
      }
      return {data,status:res.status};
    } finally {
      entry.ms = Math.round(performance.now()-start);
      entry.after = this.session ? stamp(this.session.now)+' · '+snapshot(this.session.ticket) : 'No session';
      this.history.push(entry);
    }
  }

  async start(mode) {
    if (this.session) {
      try {
        await this.request('DELETE','');
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      this.session = null;
    }
    this.history = [];
    await this.request('POST','',{mode});
  }

  async advance(seconds) {
    // The clock accepts fixed increments. Two 15-minute calls model the half hour.
    if (seconds === 1800) {
      await this.advance(900);
      return this.advance(900);
    }
    return this.request('POST','/clock',{seconds});
  }

  action(actor,kind,message) {
    const {id,version} = this.session.ticket;
    return this.request('POST','/tickets/'+id+'/actions',{kind,version,message},actor);
  }

  async race() {
    const before = this.session.ticket;
    // Never reset while a second claim could still update this session.
    const pair = await Promise.allSettled(['mark','nina'].map(actor => this.action(actor,'claim')));
    const failure = pair.find(item=>item.status==='rejected');
    if (failure) throw failure.reason;
    const outcomes = pair.map(item=>item.value);
    const {data:{ticket}} = await this.request('GET','');
    const claims = ticket.history.filter(e => e.kind === 'claim');
    const agents = ['mark','nina'];
    const winner = agents[outcomes.findIndex(r=>r.status===200)];
    const verified = !!winner && ticket.assignee === winner &&
      outcomes.some(r=>r.status===409 && r.data.code==='stale') &&
      ticket.version === before.version + 1 && ticket.history.length === before.history.length + 1 &&
      claims.length === 1 && claims[0].actor === winner && claims[0].version === ticket.version;
    const cards = agents.map((actor,i) => ({
      actor,won:actor===winner, text:'HTTP '+outcomes[i].status+' · '+(outcomes[i].data.code || 'Claimed')
    }));
    const actual = cards.map(c=>names[c.actor]+' '+c.text).join(', ')+'. '+
      (verified ? names[winner]+' won. GET verified one claim.' : 'GET did not confirm a single valid claim.')+
      ' Before: '+snapshot(before)+'. After: '+snapshot(ticket)+'.';
    return {cards,actual};
  }

  async execute(kind,id) {
    if (kind === 'race') return this.race();
    let result;
    if (kind === 'create') {
      result = await this.request('POST','/tickets',{
        title:'Export failed', priority:id==='DF-01' ? 'urgent' : 'normal',
        message:'My report will not download.'
      },'ira');
    } else if (typeof kind === 'number') {
      result = await this.advance(kind);
    } else if (kind === 'reply' || kind === 'follow') {
      result = await this.action('mark','reply',kind==='reply' ? 'I am checking the export.' : 'Please try again.');
    } else {
      result = await this.action(kind==='reopen' ? 'ira' : 'mark',kind);
    }
    const reason = result.data.code ? ' ('+result.data.code+')' : '';
    return {actual:'HTTP '+result.status+reason+' · '+snapshot(this.session.ticket)};
  }
}
