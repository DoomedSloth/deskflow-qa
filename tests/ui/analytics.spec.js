const {readFile} = require('node:fs/promises');
const {test, expect, mobile} = require('./start');

async function api(page, path, data, method=data?'POST':'GET') {
  const response=await page.request.fetch('/api/qa/'+path,{method,data});
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

// Exercise the same endpoints used by the run editor. Await each saved version.
async function finish(page, release, outcomes, name='Check '+release) {
  let run=await api(page,'runs',{release,name,case_ids:Object.keys(outcomes).map(Number)});
  const path='runs/'+run.id;
  for(const [key,status] of Object.entries(outcomes)){
    run=await api(page,path+'/results/'+key,{status,notes:'Private fixture note',version:run.version},'PUT');
  }
  return api(page,path+'/finish',{version:run.version});
}

async function pair(page) {
  const before=await finish(page,'1.4',{
    1:'passed',2:'failed',3:'failed',4:'blocked',5:'skipped',6:'skipped',7:'blocked'
  });
  const edit={title:'Updated validation',module:'Invoices',priority:'P0',steps:'Open',expected:'Complete'};
  await api(page,'cases/5',{...edit,version:1},'PUT');
  const after=await finish(page,'1.5',{
    1:'failed',2:'passed',3:'passed',4:'skipped',5:'skipped',7:'blocked',8:'skipped'
  });
  await api(page,'cases/5',{...edit,title:'Future title',version:2},'PUT');
  await page.goto('/workspace#analytics');
  return {before,after};
}

async function download(page){
  const pending=page.waitForEvent('download');
  await page.locator('#exportAnalytics').click();
  const file=await pending;
  expect(file.suggestedFilename()).toMatch(/\.md$/);
  return readFile(await file.path(),'utf8');
}

test('U41 Start a real run from empty analytics without placeholder results',async({page})=>{
  await page.locator('#shellNav a[href="/workspace#dashboard"]').click();
  await expect(page.locator('#dashboard')).toBeVisible();
  const cases=await api(page,'cases');
  await expect(page.locator('#catalogTotal')).toHaveText(String(cases.length));
  await expect(page.locator('#catalogLinked')).toHaveText(String(cases.filter(c=>c.test.trim()).length));
  for(const id of ['activeRuns','openDefects','criticalDefects']) await expect(page.locator('#'+id)).toHaveText('0');
  await page.locator('#shellNav a[href="/workspace#analytics"]').click();
  await expect(page.locator('#emptyReleases')).toBeVisible();
  await expect(page.locator('#trend button')).toHaveCount(0);
  await page.locator('#newRun').click();
  await page.locator('[data-select="1"]').check();
  await page.locator('#runForm [name=name]').fill('First run');
  await page.locator('#runForm [name=release]').fill('Fresh');
  await page.locator('#saveRun').click();
  await expect(page.locator('#recordTitle')).toHaveText('First run');
  await page.goto('/workspace#dashboard');
  await expect(page.locator('#activeRuns')).toHaveText('1');
  await expect(page.locator('#trend button')).toHaveCount(0);
});

test('U42 Refresh dashboard defect counts through retest and open the activity record',async({page})=>{
  const d=await api(page,'defects',{title:'Invoice issue',case_id:1,source:'manual',severity:'critical',
    priority:'P0',actual:'Offline',steps:'Open',expected:'Online',run_id:null});
  await page.goto('/workspace#dashboard');
  await expect(page.locator('#criticalDefects')).toHaveText('1');
  const total=page.locator('#severityChart .center strong');
  await expect(total).toHaveText('1');
  const sameDocument=await page.locator('#shellSearch').elementHandle();
  let current=d;
  for(const status of ['in_progress','fixed','retest','closed']){
    current=await api(page,'defects/'+d.id+'/transition',{version:current.version,status,note:'Checked'});
    const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/qa/analytics'));
    await page.locator('#refreshAnalytics').click();
    await refreshed;
    await expect(page.locator('#activity .eventRow')).toHaveCount(current.history.length);
    const count=status==='closed'?'0':'1';
    await expect(page.locator('#openDefects')).toHaveText(count);
    await expect(page.locator('#criticalDefects')).toHaveText(count);
  }
  await expect(total).toHaveText('0');
  await page.locator('#distribution').selectOption('status');
  await expect(total).toHaveText('1');
  await expect(page.locator('#severityChart .donutList').getByText('Closed',{exact:true})).toBeVisible();
  expect(await sameDocument.evaluate(e=>e.isConnected)).toBe(true);
  await page.locator('#activity a[href="#defects/'+d.id+'"]').first().click();
  await expect(page.locator('#history li')).toHaveCount(5);
});

test('U43 Show an undefined rate and export a release with only blocked and skipped cases',async({page})=>{
  await finish(page,'No verdict',{1:'blocked',2:'skipped'});
  await page.goto('/workspace#analytics');
  await expect(page.locator('#baseRelease')).toBeDisabled();
  await expect(page.locator('#targetRate')).toHaveText('—');
  const report=await download(page);
  for(const text of ['No verdict','Blocked','Skipped','M01','M02']) expect(report).toContain(text);
  expect(report).not.toMatch(/NaN|Infinity|undefined/);
});

test('U44 Merge reruns by case, ignore active work and link to the latest completed run',async({page})=>{
  await finish(page,'Release A',{1:'failed',2:'passed'});
  const latest=await finish(page,'Release A',{1:'blocked'},'Repeat <em>one</em>');
  await api(page,'runs',{name:'Still active',release:'Release B',case_ids:[1]});
  await page.goto('/workspace#dashboard');
  await expect(page.locator('#latestRun')).toContainText(latest.name);
  await expect(page.locator('#latestRun em')).toHaveCount(0);
  await expect(page.locator('#activeRuns')).toHaveText('1');
  await expect(page.locator('#trend button')).toHaveCount(1);
  await page.locator('#latestRun a').first().click();
  await expect(page.locator('#recordTitle')).toHaveText(latest.name);
  await page.goto('/workspace#analytics');
  await expect(page.locator('#targetRate')).toHaveText('100%');
  await expect(page.locator('#changes [data-case]')).toHaveCount(2);
  await expect(page.locator('#changes [data-case="1"]')).toContainText('Blocked');
});

test('U45 Calculate the delta before rounding and distinguish removals from skipped cases',async({page})=>{
  const {after}=await pair(page);
  await expect(page.locator('#baseRelease')).toHaveValue('1.4');
  await expect(page.locator('#targetRelease')).toHaveValue('1.5');
  await expect(page.locator('#baseRate')).toHaveText('33.3%');
  await expect(page.locator('#targetRate')).toHaveText('66.7%');
  await expect(page.locator('#delta')).toContainText('+33.3 pp');
  const rows=page.locator('#changes [data-case]');
  for(const [kind,count] of Object.entries({regression:1,fix:2,changed:1,revision:1,removed:1,unchanged:1,added:1})){
    await page.locator('#changeFilter').selectOption(kind);
    await expect(rows).toHaveCount(count);
    if(kind==='revision'){
      await expect(rows).toContainText('Updated validation');
      await expect(rows).toContainText('v2');
    }
    if(kind==='removed') await expect(rows).toContainText('M06');
    if(kind==='added') await expect(rows).toContainText('M08');
  }
  await page.locator('#changeFilter').selectOption('fix');
  await page.locator('#changes a[href="#runs/'+after.id+'?case=3"]').click();
  await expect(page.locator('#runItems [data-item="3"]')).toHaveAttribute('aria-pressed','true');
});

test('U46 Export the entire selected comparison while a module filter is active',async({page})=>{
  const {before,after}=await pair(page);
  await page.locator('#moduleFilter').selectOption('Invoices');
  await expect(page.locator('#changes [data-case]')).toHaveCount(1);
  await expect(page.locator('#moduleStats')).toContainText('Invoices');
  const body=await download(page);
  for(const text of ['## Results','## Cases','M01','M05','M06','M08','Updated validation','v2','1.4','1.5',
                     'Passed','Failed','#'+before.id,'#'+after.id]) expect(body).toContain(text);
  expect(body).not.toContain('Future title');
  expect(body).not.toContain('Private fixture note');
});

test('U47 Choose nonadjacent releases and switch the target from the trend',async({page})=>{
  await finish(page,'Old',{1:'passed'});
  await finish(page,'Middle',{1:'failed'});
  await finish(page,'Current',{1:'passed',2:'failed'});
  await page.goto('/workspace#analytics');
  await expect(page.locator('#baseRelease')).toHaveValue('Middle');
  await page.locator('#baseRelease').selectOption('Old');
  await expect(page.locator('#baseRate')).toHaveText('100%');
  await expect(page.locator('#targetRate')).toHaveText('50%');
  await page.locator('#trend button[data-release="Middle"]').press('Enter');
  await expect(page.locator('#targetRelease')).toHaveValue('Middle');
  await expect(page.locator('#targetRate')).toHaveText('0%');
  await expect(page.locator('#baseRelease')).toHaveValue('Old');
});

test('U48 Recover from a failed analytics snapshot without reloading',async({page})=>{
  await finish(page,'Restored',{1:'passed'});
  await page.route('**/api/qa/analytics',route=>route.fulfill({status:503,json:{message:'Offline'}}),{times:1});
  await page.goto('/workspace#analytics');
  await expect(page.locator('#targetRate')).toHaveCount(0);
  await page.locator('#refreshAnalytics').click();
  await expect(page.locator('#targetRate')).toHaveText('100%');
});

test('U49 Read Russian analytics on a narrow dark screen and return to the dashboard',async({page})=>{
  await mobile(page);
  await pair(page);
  await page.locator('#shellLang').selectOption('ru');
  await page.locator('#shellTheme').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('#recordTitle')).toContainText('Аналитика');
  await expect(page.locator('#changes')).toContainText('Updated validation');
  await mobile(page);
  await page.locator('#shellMenu').click();
  await page.locator('#shellNav a[href="/workspace#dashboard"]').click();
  await expect(page.locator('#recordTitle')).toContainText('Сводка');
  await expect(page.locator('#latestRun')).toContainText('Check 1.5');
  await mobile(page);
});
