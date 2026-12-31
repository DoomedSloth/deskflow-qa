const {readFile} = require('node:fs/promises');
const {test, expect, mobile} = require('./start');

async function api(page, path, method='GET', data) {
  const response=await page.request.fetch('/api/qa/'+path,{method,data});
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
const field=(p,name)=>p.locator('#view [name="'+name+'"]');
const code=(cases,id)=>cases.find(c=>c.code===id);

async function startRun(p,name){
  await p.locator('#newRun').click();
  await field(p,'name').fill(name);
  await field(p,'release').fill('1.4');
  await p.locator('#saveRun').click();
  await expect(p.locator('#recordTitle')).toHaveText(name);
  return Number(p.url().split('/').pop());
}
async function transition(p,status,note=''){
  const history=p.locator('#history li');
  const count=await history.count();
  await p.locator('#transition').selectOption(status);
  if(note) await p.locator('#note').fill(note);
  await p.locator('#saveTransition').click();
  await expect(history).toHaveCount(count+1);
}
async function menu(p,href){
  if(await p.locator('#shellMenu').isVisible()) await p.locator('#shellMenu').click();
  await p.locator('#shellNav a[href="'+href+'"]').click();
}

test('U31 Preserve the original case after editing the catalog during a run',async({page:p})=>{
  await menu(p,'/workspace#cases');
  await p.locator('#newCase').click();
  for(const [key,value] of Object.entries({title:'Receipt preview',module:'Billing',steps:'Open a receipt',expected:'Original preview'})){
    await field(p,key).fill(value);
  }
  await p.locator('#saveCase').click();
  await expect(p.locator('#recordTitle')).toHaveText('Receipt preview');
  const detail=p.url();
  const run=await startRun(p,'Snapshot review');
  await p.goto(detail);
  await p.locator('#editCase').click();
  await field(p,'expected').fill('Updated preview');
  await p.locator('#saveCase').click();
  await expect(p.locator('#view')).toContainText('Updated preview');
  await p.goto('/workspace#runs/'+run);
  await expect(p.locator('.runCase')).toContainText('Original preview');
  await expect(p.locator('.runCase')).not.toContainText('Updated preview');
  await expect(p.locator('#finish')).toBeDisabled();
});

test('U32 Compare case revisions, changed outcomes, additions and removals',async({page:p})=>{
  const [a,b,c]=await api(p,'cases');
  const old=await api(p,'runs','POST',{name:'Before',release:'1.3',case_ids:[a.id,b.id]});
  await api(p,'runs/'+old.id+'/results/'+a.id,'PUT',{version:old.version,status:'passed',notes:''});
  const {title,module,priority,pre,steps,version}=a;
  await api(p,'cases/'+a.id,'PUT',{title,module,priority,pre,steps,version,expected:'Revised'});
  const next=await api(p,'runs','POST',{name:'After',release:'1.4',case_ids:[a.id,c.id]});
  await api(p,'runs/'+next.id+'/results/'+a.id,'PUT',{version:next.version,status:'blocked',notes:'No fixture'});
  await p.goto('/workspace#runs/'+next.id);
  await p.locator('#compare').selectOption(String(old.id));
  const diff=p.locator('#comparison .difference');
  await expect(diff).toHaveCount(3);
  const changed=diff.filter({hasText:a.code});
  for(const text of ['v1','v2','Passed','Blocked']) await expect(changed).toContainText(text);
  await expect(diff.filter({hasText:b.code})).toContainText('Removed');
  await expect(diff.filter({hasText:c.code})).toContainText('Added');
});

test('U33 Link a defect to a finished failed result and export a Markdown report',async({page:p})=>{
  const cases=await api(p,'cases');
  const target=code(cases,'M01');
  await p.goto('/workspace#cases');
  await p.locator('#caseSearch').fill('M01');
  await p.locator('[data-select="'+target.id+'"]').check();
  const run=await startRun(p,'Release smoke');
  await p.locator('#status').selectOption('failed');
  await p.locator('#notes').fill('Ticket missing on reload');
  await p.locator('#saveResult').click();
  await p.locator('#finish').click();
  await expect(p.locator('#saveResult')).toHaveCount(0);
  await p.locator('#newDefect').click();
  await expect(field(p,'actual')).toHaveValue('Ticket missing on reload');
  await expect(field(p,'case_id')).toBeDisabled();
  await p.locator('#saveDefect').click();
  await expect(p.locator('#history li')).toHaveCount(1);
  const id=Number(p.url().split('/').pop());
  await p.goto('/workspace#runs/'+run);
  await expect(p.locator('#linkedDefect')).toContainText('#'+id);
  const pending=p.waitForEvent('download');
  await p.locator('#report').click();
  const file=await pending;
  expect(file.suggestedFilename()).toMatch(/\.md$/);
  const body=await readFile(await file.path(),'utf8');
  for(const term of ['Release smoke','1.4','Ticket missing on reload','M01','v1','Failed','Defect #'+id]){
    expect(body).toContain(term);
  }
});

test('U34 Turn a real Buggy failure into a defect and document its retest',async({page:p})=>{
  await p.goto('/playground');
  const created=p.waitForResponse(r=>r.url().endsWith('/api/lab') && r.request().postDataJSON().mode==='buggy');
  await p.locator('[data-mode="buggy"]').click();
  const session=(await (await created).json()).id;
  await p.locator('[data-case="DF-02"]').click();
  await p.locator('#run').click();
  await expect(p.locator('#state')).toHaveText('resolved');
  await expect(p.locator('#createDefect')).toBeHidden();
  await p.locator('#fail').click();
  await p.locator('#createDefect').click();
  await expect(field(p,'actual')).toHaveValue(/resolved/i);
  await expect(field(p,'expected')).toHaveValue(/409/);
  await expect(field(p,'case_id').locator('option:checked')).toContainText('M54');
  expect(await p.evaluate(()=>sessionStorage.getItem('deskflow.defectDraft'))).toBeNull();
  await p.locator('#saveDefect').click();
  await expect(p.locator('#history li')).toHaveCount(1);
  const path='defects/'+p.url().split('/').pop();
  for(const status of ['in_progress','fixed','retest']) await transition(p,status);
  await expect(p.locator('#note')).toHaveAttribute('required','');
  const defectPage=p.url();
  await menu(p,'/playground');
  await p.locator('[data-case="DF-02"]').click();
  await p.locator('#run').click();
  await expect(p.locator('#actual')).toContainText('409 (answer)');
  await p.goto(defectPage);
  await expect(p.locator('#history li')).toHaveCount(4);
  await transition(p,'closed','Verified the 409 response in Stable');
  const saved=await api(p,path);
  expect(saved.source).toBe('playground');
  expect(saved.history.map(h=>h.status)).toEqual(['open','in_progress','fixed','retest','closed']);
  expect(JSON.stringify(saved)).not.toContain(session);
  await expect(p.locator('#history li').last()).toContainText('Verified the 409');
});

test('U35 Reopen a manually recorded defect and retain the failing retest note',async({page:p})=>{
  const [target]=await api(p,'cases');
  await p.goto('/workspace#defects');
  await p.locator('#newDefect').click();
  await field(p,'case_id').selectOption(String(target.id));
  await field(p,'actual').fill('No response');
  await field(p,'severity').selectOption('high');
  await p.locator('#saveDefect').click();
  await expect(p.locator('#history li')).toHaveCount(1);
  for(const status of ['in_progress','fixed','retest']) await transition(p,status);
  await transition(p,'reopened','Still missing a response');
  await transition(p,'in_progress');
  await p.reload();
  await expect(p.locator('#history li')).toHaveCount(6);
  await expect(p.locator('#history')).toContainText('Still missing a response');
});

test('U36 Select filtered cases and return to tickets on a narrow screen',async({page:p})=>{
  await mobile(p);
  await menu(p,'/workspace#cases');
  const target=code(await api(p,'cases'),'M01');
  await expect(p.locator('#shellSearch')).toHaveAttribute('placeholder','Search');
  await p.locator('#caseSearch').fill('M01');
  await p.locator('#moduleFilter').selectOption(target.module);
  await p.locator('#priorityFilter').selectOption(target.priority);
  await expect(p.locator('[data-case]')).toHaveCount(1);
  await p.locator('#selectAll').check();
  await p.locator('#clearFilters').click();
  await expect(p.locator('[data-select]:checked')).toHaveCount(1);
  await startRun(p,'Mobile review');
  await p.locator('#status').selectOption('skipped');
  await p.locator('#saveResult').click();
  await p.locator('#finish').click();
  await expect(p.locator('#saveResult')).toHaveCount(0);
  await mobile(p);
  await menu(p,'/');
  await expect(p.locator('#detail h2')).toBeVisible();
});

test('U37 Keep Russian and dark settings across pages without changing case content',async({page:p})=>{
  const [target]=await api(p,'cases');
  await p.goto('/workspace#cases/'+target.id);
  await expect(p.locator('#recordTitle')).toHaveText(target.title);
  await p.locator('#shellLang').selectOption('ru');
  await expect(p.locator('#editCase')).toContainText('Изменить');
  await expect(p.locator('#recordTitle')).toHaveText(target.title);
  await mobile(p);
  await expect(p.locator('#shellSearch')).toHaveAttribute('placeholder','Поиск');
  await expect(p.locator('#shellSearch')).toHaveAttribute('aria-label','Поиск заявок и записей QA');
  await p.setViewportSize({width:1360,height:900});
  await p.locator('#shellTheme').click();
  await menu(p,'/playground');
  await expect(p.locator('html')).toHaveAttribute('lang','ru');
  await expect(p.locator('html')).toHaveAttribute('data-theme','dark');
  await p.reload();
  await expect(p.locator('#shellLang')).toHaveValue('ru');
  await p.locator('#shellLang').selectOption('en');
  await p.locator('#shellTheme').click();
  await menu(p,'/');
  await expect(p.locator('html')).toHaveAttribute('lang','en');
  await expect(p.locator('html')).toHaveAttribute('data-theme','light');
});

test('U38 Restrict global ticket search to the active customer and open the exact ticket',async({page:p})=>{
  await p.locator('#user').selectOption('ira');
  await expect(p.locator('#detail h2')).toHaveText('Notification settings');
  await menu(p,'/workspace#cases');
  await p.locator('#shellSearch').fill('November report');
  await expect(p.locator('#shellResults')).toContainText('No results');
  await p.locator('#shellSearch').fill('delivery address');
  await p.locator('#shellResults a[href*="ticket=1&profile=ira"]').click();
  await expect(p.locator('#user')).toHaveValue('ira');
  await expect(p.locator('#detail h2')).toContainText('delivery address');
  await expect(p.locator('.entry')).toHaveCount(1);
});

test('U39 Search cases, runs and defects when ticket search is unavailable',async({page:p})=>{
  const a=await api(p,'cases','POST',{title:'Zebra release',module:'Testing',priority:'P2',steps:'Go',expected:'Ready'});
  const run=await api(p,'runs','POST',{name:'Zebra smoke',release:'1.4',case_ids:[a.id]});
  const defect=await api(p,'defects','POST',{case_id:a.id,title:'Zebra report',severity:'low',priority:'P3',
    steps:'Go',expected:'Ready',actual:'Blocked',source:'manual',run_id:null});
  await p.route('**/api/queue?*',route=>route.fulfill({status:503}));
  await p.locator('#shellSearch').fill('Zebra');
  const results=p.locator('#shellResults');
  await expect(results).toContainText('unavailable');
  await expect(results.locator('a')).toHaveCount(3);
  for(const [section,label,item] of [['cases','Test cases',a],['runs','Test runs',run],['defects','Defects',defect]]){
    const link=results.locator('a').filter({hasText:item.title || item.name});
    await expect(link).toBeVisible();
    await expect(link.locator('small')).toHaveText(label+' · '+(item.code || '#'+item.id));
    await expect(link).toHaveAttribute('href','/workspace#'+section+'/'+item.id);
  }
  await results.locator('a[href*="#defects/"]').click();
  await expect(p.locator('#recordTitle')).toHaveText('Zebra report');
});

test('U40 Keep the original version and draft when switching languages during a conflicting edit',async({page:p})=>{
  const {module,priority,pre,steps,expected,version}=await api(p,'cases/1');
  await p.goto('/workspace#cases/1/edit');
  await field(p,'title').fill('Local draft');
  const saved=await api(p,'cases/1','PUT',{module,priority,pre,steps,expected,version,title:'Remote edit'});
  expect(saved.version).toBe(version+1);
  await p.locator('#shellLang').selectOption('ru');
  await expect(p.locator('#saveCase')).toContainText('Сохранить');
  await expect(field(p,'title')).toHaveValue('Local draft');
  const conflict=p.waitForResponse(r=>r.request().method()==='PUT' && r.url().endsWith('/api/qa/cases/1'));
  await p.locator('#saveCase').click();
  expect((await conflict).status()).toBe(409);
  await expect(p.locator('#error')).toContainText('Запись изменилась');
  await expect(field(p,'title')).toHaveValue('Local draft');
  expect(await api(p,'cases/1')).toEqual(saved);
});
