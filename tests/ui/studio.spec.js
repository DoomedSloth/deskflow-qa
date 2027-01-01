const {readFile} = require('node:fs/promises');
const {test, expect, mobile} = require('./start');

async function openStudio(page) {
  const started = page.waitForResponse(r=>r.url().endsWith('/api/lab') && r.status()===201);
  await page.locator('#shellNav a[href="/studio"]').click();
  const {id,mode} = await (await started).json();
  expect(mode).toBe('stable');
  await expect(page.locator('#send')).toBeEnabled();
  await expect(page.locator('#rows thead')).toContainText('waiting_since');
  return '/api/lab/'+id;
}

async function send(page, status) {
  const pending = page.waitForResponse(r=>r.url().includes('/api/lab/') && !r.url().includes('/inspect'));
  await page.locator('#send').click();
  const response = await pending;
  expect(response.status()).toBe(status);
  await expect(page.locator('#status')).toHaveText(String(status));
  await expect(page.locator('#send')).toBeEnabled();
  return response;
}

async function view(page, name) {
  const pending = page.waitForResponse(r=>r.url().endsWith('/inspect?view='+name));
  await page.locator('#view').selectOption(name);
  const inspection = await (await pending).json();
  await expect(page.locator('#sql')).toHaveText(inspection.sql);
  await expect(page.locator('#rows thead th')).toHaveText(inspection.columns);
  return inspection;
}

test('U50 Inspect the real ticket and NULL values without changing the desk',async({page})=>{
  const queue = ()=>page.request.get('/api/tickets',{headers:{'X-User':'mark'}}).then(r=>r.json());
  const before = await queue();
  const path = await openStudio(page);
  const data = {title:'Studio only',message:'Check the stored row',priority:'urgent'};
  await page.locator('#body').fill(JSON.stringify(data));
  await page.locator('#actor').selectOption('ira');
  const response = await send(page,201);
  expect(response.url()).toMatch(new RegExp(path+'/tickets$'));
  expect(response.request().headers()['x-user']).toBe('ira');
  expect(response.request().postDataJSON()).toEqual(data);
  await expect(page.locator('#rows tbody')).toContainText(data.title);
  await expect(page.locator('#rows tbody')).toContainText('NULL');
  await expect(page.locator('#match')).toHaveAttribute('data-match','true');
  await expect(page.locator('#demo')).toBeHidden();
  expect(await queue()).toEqual(before);
  await page.locator('#reset').click();
  await expect(page.locator('#demo')).toBeVisible();
  await expect(page.locator('#rows tbody tr')).toHaveCount(0);
});

test('U51 Restore and replay a stale claim from history',async({page})=>{
  await openStudio(page);
  await send(page,201);
  await page.locator('#operation').selectOption('claim');
  await page.locator('#expected').fill('409');
  await send(page,200);
  await expect(page.locator('#match')).toHaveAttribute('data-match','false');
  await page.locator('#operation').selectOption('reply');
  await page.locator('#history button').first().click();
  await expect(page.locator('#operation')).toHaveValue('claim');
  expect(JSON.parse(await page.locator('#body').inputValue())).toEqual({kind:'claim',version:1});
  await expect(page.locator('#expected')).toHaveValue('409');
  await send(page,409);
  await expect(page.locator('#match')).toHaveAttribute('data-match','true');
  await expect(page.locator('#response')).toContainText('stale');
  await expect(page.locator('#ticketVersion')).toHaveText('2');
  const history=await view(page,'history');
  expect(history.rows.map(row=>row[3])).toEqual(['claim','create']);
  await expect(page.locator('#rows tbody tr')).toHaveCount(2);
});

test('U52 Distinguish invalid JSON from an HTTP validation error and recover',async({page})=>{
  await openStudio(page);
  await page.locator('#body').fill('{');
  await page.locator('#send').click();
  await expect(page.locator('#error')).toBeVisible();
  await expect(page.locator('#history button')).toHaveCount(0);
  await page.locator('#body').fill('{}');
  await send(page,422);
  await expect(page.locator('#match')).toHaveAttribute('data-match','false');
  await page.locator('#preset').click();
  await send(page,201);
  await expect(page.locator('#ticketVersion')).toHaveText('1');
});

test('U53 Follow current versions across a handoff, reopen and closure',async({page})=>{
  await openStudio(page);
  await send(page,201);
  let version=1;
  for(const kind of ['claim','transfer','comment','reply','resolve','reopen','resolve','close']){
    await page.locator('#operation').selectOption(kind);
    const response=await send(page,200);
    expect(response.request().postDataJSON()).toMatchObject({kind,version});
    await expect(page.locator('#ticketVersion')).toHaveText(String(++version));
  }
  await expect(page.locator('#rows tbody')).toContainText('closed');
  for(const name of ['versions','waiting']){
    const result=await view(page,name);
    expect(result.rows).toEqual([]);
    await expect(page.locator('#audit')).toHaveAttribute('data-result','pass');
  }
});

test('U54 Separate an empty audit from a passing first reply check and reset',async({page})=>{
  await openStudio(page);
  await view(page,'versions');
  await expect(page.locator('#audit')).toHaveAttribute('data-result','empty');
  await page.locator('#demo').click();
  await expect(page.locator('#view')).toHaveValue('response');
  await expect(page.locator('#ticketVersion')).toHaveText('4');
  await expect(page.locator('#audit')).toHaveAttribute('data-result','pass');
  await expect(page.locator('#draftDefect')).toBeHidden();
  await page.locator('#reset').click();
  await expect(page.locator('#audit')).toHaveAttribute('data-result','empty');
  await expect(page.locator('#demo')).toBeEnabled();
});

async function reproduceBug(page) {
  const pending=page.waitForResponse(r=>r.url().endsWith('/api/lab') && r.status()===201);
  await page.locator('[data-mode=buggy]').click();
  const {id,mode}=await (await pending).json();
  expect(mode).toBe('buggy');
  await page.locator('#demo').click();
  await expect(page.locator('#audit')).toHaveAttribute('data-result','fail');
  return id;
}

test('U55 Export DF-03 with both timestamps and no session identifier',async({page})=>{
  const stable=await openStudio(page);
  const id=await reproduceBug(page);
  await expect(page.locator('#rows tbody td')).toHaveText(['1','1767267000','1767263400']);
  await page.locator('#operation').selectOption('read');
  await send(page,200);
  await expect(page.locator('#response')).not.toContainText(id);
  const download=page.waitForEvent('download');
  await page.locator('#export').click();
  const raw=await readFile(await (await download).path(),'utf8');
  for(const key of [id,stable.split('/').pop()]) expect(raw).not.toContain(key);
  const report=JSON.parse(raw);
  expect(report.mode).toBe('buggy');
  expect(report.inspection.rows).toEqual([[1,1767267000,1767263400]]);
  expect(report.requests.filter(r=>r.body?.kind==='reply')).toHaveLength(2);
  expect(report.requests).toContainEqual(expect.objectContaining({
    method:'GET',status:200,expected:200,matched:true,ms:expect.any(Number)
  }));
});

test('U56 Recover an expired session without resending the old request',async({page})=>{
  const path=await openStudio(page);
  expect((await page.request.delete(path)).status()).toBe(204);
  const gone=page.waitForResponse(r=>r.url().endsWith(path+'/tickets') && r.status()===404);
  await page.locator('#send').click();
  await gone;
  await expect(page.locator('#error')).toBeVisible();
  const fresh=page.waitForResponse(r=>r.url().endsWith('/api/lab') && r.status()===201);
  await page.locator('#retry').click();
  const {id}=await (await fresh).json();
  expect(path).not.toBe('/api/lab/'+id);
  await expect(page.locator('#send')).toBeEnabled();
  await expect(page.locator('#history button')).toHaveCount(0);
  await send(page,201);
});

test('U57 Prevent duplicate creation while the real response is delayed',async({page})=>{
  await openStudio(page);
  let release,started,count=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const held=new Promise(resolve=>{started=resolve;});
  await page.route('**/api/lab/*/tickets',async route=>{
    count++;
    const response=await route.fetch();
    started();
    await gate;
    await route.fulfill({response});
  });
  try {
    await page.locator('#send').click();
    await held;
    await expect(page.locator('#send')).toBeDisabled();
    await expect(page.locator('#reset')).toBeDisabled();
  } finally { release(); }
  await expect(page.locator('#ticketVersion')).toHaveText('1');
  expect(count).toBe(1);
});

test('U58 Read the newest hundred events and show the truncation warning',async({page})=>{
  const path=await openStudio(page);
  const {id,author}=await (await send(page,201)).json();
  for(let version=1;version<=100;version++){
    const response=await page.request.post(path+'/tickets/'+id+'/actions',{
      headers:{'X-User':author},data:{kind:'comment',version,message:'Follow-up '+version}
    });
    expect(response.status()).toBe(200);
  }
  await view(page,'history');
  await expect(page.locator('#truncated')).toBeVisible();
  const rows=page.locator('#rows tbody tr');
  await expect(rows).toHaveCount(100);
  await expect(rows.first()).toContainText('Follow-up 100');
  await expect(rows.last()).toContainText('Follow-up 1');
});

test('U59 Use a Russian dark studio by keyboard on a narrow screen',async({page})=>{
  await openStudio(page);
  await mobile(page);
  await page.locator('#shellLang').selectOption('ru');
  await page.locator('#shellTheme').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('h1')).toHaveText('Студия API');
  await expect(page.getByRole('heading',{name:'Инспектор SQL'})).toBeVisible();
  await page.locator('#send').press('Enter');
  await expect(page.locator('#status')).toHaveText('201');
  await view(page,'history');
  await expect(page.locator('#rows tbody')).toContainText('create');
  await mobile(page);
  await page.locator('#shellMenu').click();
  await page.locator('#shellNav a[href="/"]').click();
  await expect(page.locator('#detail h2')).toBeVisible();
});

test('U60 Review a DF-03 draft before saving it against M55',async({page})=>{
  await openStudio(page);
  const id=await reproduceBug(page);
  await page.locator('#draftDefect').click();
  await expect(page).toHaveURL(/workspace#defects\/new$/);
  const form=page.locator('#defectForm');
  await expect(form.locator('[name=case_id] option:checked')).toContainText('M55');
  await expect(form.locator('[name=expected]')).toHaveValue(/10:30:00/);
  await expect(form.locator('[name=actual]')).toHaveValue(/11:30:00/);
  expect(await form.evaluate(f=>JSON.stringify([...new FormData(f)]))).not.toContain(id);
  const defects=()=>page.request.get('/api/qa/defects').then(r=>r.json());
  expect(await defects()).toEqual([]);
  await page.locator('#saveDefect').click();
  await expect(page.locator('#history li')).toHaveCount(1);
  const records=await defects();
  expect(records).toHaveLength(1);
  expect(records[0].case_code).toBe('M55');
  expect(JSON.stringify(records)).not.toContain(id);
});
