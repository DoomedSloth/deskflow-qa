// The only destination is the current local practice session.
export const operations = {
  create:['Create ticket','Создать заявку'], claim:['Claim ticket','Взять заявку'],
  reply:['Reply','Ответить'], transfer:['Transfer','Передать'], resolve:['Resolve','Предложить решение'],
  reopen:['Reopen','Открыть повторно'], comment:['Comment','Добавить комментарий'],
  close:['Close','Закрыть'], clock:['Advance clock','Перевести часы'], read:['Read state','Прочитать состояние']
};
export const views = {
  ticket:['Ticket','Заявка'], history:['Event history','История событий'],
  versions:['Version audit','Проверка версий'], response:['First reply audit','Проверка первого ответа'],
  waiting:['Waiting time audit','Проверка ожидания']
};

export function example(operation,ticket) {
  const agent=ticket?.assignee || 'mark';
  const user=ticket?.author || 'ira';
  const target=agent==='mark'?'nina':'mark';
  const options={
    create:{title:'Missing invoice',priority:'normal',message:'My invoice is missing.'},
    clock:{seconds:900},read:null
  };
  const body=Object.hasOwn(options,operation) ? options[operation] :
    {kind:operation,version:ticket?.version || 1};
  if(operation==='transfer') body.target=target;
  if(operation==='reply') body.message='I will check your invoice.';
  if(operation==='comment') body.message='It was available yesterday.';
  const actor=['read','clock'].includes(operation) ? null :
    ['create','comment','close','reopen'].includes(operation) ? user : agent;
  return {operation,actor,body,expected:operation==='create'?201:200};
}

export function endpoint(operation,key) {
  const method=operation==='read'?'GET':'POST';
  const suffix={create:'/tickets',clock:'/clock',read:''}[operation] ??
    '/tickets/'+(key ?? '{key}')+'/actions';
  return {method,suffix};
}

const root='/api/lab';
export class Studio {
  #id;
  mode='stable';
  ticket=null;
  now=null;
  requests=[];
  inspection=null;

  get active() {return Boolean(this.#id);}

  #url() {return root+'/'+encodeURIComponent(this.#id);}

  async #fetch(method,suffix,body,actor) {
    const headers={};
    if(actor) headers['X-User']=actor;
    if(method==='POST' && body!==undefined) headers['Content-Type']='application/json';
    const start=performance.now();
    const res=await fetch(this.#url()+suffix,{method,headers,body:JSON.stringify(body)});
    const raw=await res.text();
    const data=raw ? JSON.parse(raw.replaceAll(this.#id,'[redacted]')) : null;
    if(res.status===404 && data?.code==='session') {
      this.#id=null;
      throw new Error('expired');
    }
    return {status:res.status,ms:Math.round(performance.now()-start),response:data};
  }

  async start(mode) {
    if(this.active) {
      const res=await fetch(this.#url(),{method:'DELETE'});
      if(!res.ok && res.status!==404) throw new Error('network');
      this.#id=null;
    }
    this.mode=mode;
    this.inspection=null;
    this.ticket=null;
    this.requests=[];
    this.now=null;
    const res=await fetch(root,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode})});
    if(!res.ok) throw new Error(res.status===429?'capacity':'network');
    const data=await res.json();
    this.#id=data.id;
    this.now=data.now;
  }

  async reset() {
    const result=await this.#fetch('POST','/reset');
    if(result.status!==200) throw new Error('network');
    this.ticket=null;
    this.now=result.response.now;
    this.inspection=null;
  }

  redact(text) {
    return this.active ? text.replaceAll(this.#id,'[redacted]') : text;
  }

  async send({operation,actor,body,expected,key=this.ticket?.id}) {
    const {method,suffix}=endpoint(operation,key);
    const result=await this.#fetch(method,suffix,method==='GET'?undefined:body,actor);
    const data=result.response;
    if(result.status>=200 && result.status<300) {
      if(operation==='clock' || operation==='read') {
        this.now=data.now;
        this.ticket=data.ticket;
      } else this.ticket=data;
    }
    const entry={method,path:root+'/{id}'+suffix,operation,key,actor,body,expected,
      ...result,matched:expected===result.status};
    const safeEntry=JSON.parse(this.redact(JSON.stringify(entry)));
    this.requests.push(safeEntry);
    return safeEntry;
  }

  async inspect(view) {
    this.inspection=null;
    const result=await this.#fetch('GET','/inspect?view='+encodeURIComponent(view));
    if(result.status!==200) throw new Error('network');
    this.inspection=result.response;
  }

  export() {
    const data=JSON.stringify({mode:this.mode,requests:this.requests,inspection:this.inspection},null,2);
    return this.redact(data);
  }

  dispose() {
    if(this.active) fetch(this.#url(),{method:'DELETE',keepalive:true}).catch(()=>{});
  }
}
