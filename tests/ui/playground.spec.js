const {readFile} = require('node:fs/promises');
const {test, expect, mobile} = require('./start');

async function openLab(page) {
  const started = page.waitForResponse(r => r.url().endsWith('/api/lab') && r.status() === 201);
  await page.locator('a[href="/playground"]').first().click();
  await expect(page.locator('#clock')).toHaveText('10:00:00');
  await expect(page.locator('#step')).toBeEnabled();
  return (await (await started).json()).id;
}

async function selectCase(page, id) {
  await page.locator('[data-case="'+id+'"]').click();
  await expect(page.locator('#caseId')).toContainText(id);
  await expect(page.locator('#run')).toBeEnabled();
}

async function runCase(page) {
  await page.locator('#run').click();
  await expect(page.locator('#actual')).toContainText('HTTP');
  await expect(page.locator('#reset')).toBeEnabled();
  await expect(page.locator('#step')).toBeDisabled();
}

test('U22 Run a two-agent claim race and inspect the committed event', async ({page}) => {
  const id = await openLab(page);
  await expect(page.locator('#caseId')).toContainText('TC-042');
  await page.locator('#step').click();
  await expect(page.locator('#state')).toHaveText('new');
  await page.locator('#step').click();
  await expect(page.locator('#actual')).toContainText('GET verified one claim');
  const results = await page.locator('#race [data-agent] small').allTextContents();
  expect(results.filter(text=>text.includes('HTTP 200'))).toHaveLength(1);
  expect(results.filter(text=>text.includes('409') && text.includes('stale'))).toHaveLength(1);
  const current = await (await page.request.get('/api/lab/'+id)).json();
  expect(current.ticket.version).toBe(2);
  expect(current.ticket.history.map(e=>e.kind)).toEqual(['create','claim']);
  expect(current.ticket.history[1].actor).toBe(current.ticket.assignee);
  await expect(page.locator('#assignee')).toHaveText(current.ticket.assignee,{ignoreCase:true});
  await page.locator('#sqliteHistory summary').click();
  await expect(page.locator('#sqliteHistory li')).toHaveText([
    /v1 · create · Irina/, new RegExp('v2 · claim · '+current.ticket.assignee,'i')
  ]);
  const read = page.locator('#log details').first();
  await expect(read.locator('summary')).toContainText('GET');
  await read.locator('summary').click();
  await expect(read).toContainText('"version": 2');
  await expect(page.locator('#log')).not.toContainText(id);
  await page.locator('header a[href="/"]').first().click();
  await expect(page.locator('#detail h2')).toBeVisible();
});

const rules = [
  ['U23','DF-01','deadline classification','#sla','met','late'],
  ['U24','DF-02','resolution before reply','#state','working','resolved'],
  ['U25','DF-03','second reply timestamp','#firstResponse','10:30:00','11:30:00'],
  ['U26','DF-04','ownership after reopening','#assignee','Mark','Unassigned']
];

for(const [id,scenario,title,field,stable,buggy] of rules) {
  test(id+' Compare stable and buggy '+title, async ({page}) => {
    await openLab(page);
    await selectCase(page,scenario);
    const expected = await page.locator('#expected').textContent();
    expect(expected.trim()).not.toBe('');
    await runCase(page);
    await expect(page.locator(field)).toHaveText(stable);
    if(scenario==='DF-02') await expect(page.locator('#actual')).toContainText('409 (answer)');
    await page.locator('[data-mode="buggy"]').click();
    await expect(page.locator('#step')).toBeEnabled();
    await selectCase(page,scenario);
    await runCase(page);
    await expect(page.locator(field)).toHaveText(buggy);
    await expect(page.locator('#expected')).toHaveText(expected);
    await expect(page.locator('#actual')).toContainText('HTTP 200');
  });
}

test('U27 Export a manual verdict, notes and redacted HTTP evidence', async ({page}) => {
  const id = await openLab(page);
  await selectCase(page,'DF-02');
  await runCase(page);
  const notes = 'Observed the refusal before a reply.';
  await page.locator('#notes').fill(notes);
  await page.locator('#pass').click();
  await expect(page.locator('#pass')).toHaveAttribute('aria-pressed','true');
  await page.locator('#fail').click();
  await expect(page.locator('#pass')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#fail')).toHaveAttribute('aria-pressed','true');
  const pending = page.waitForEvent('download');
  await page.locator('#download').click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(/\.md$/);
  const markdown = await readFile(await file.path(),'utf8');
  for(const field of ['DF-02','Verdict: Fail','## Steps','## Expected','## Actual','## Notes',
                       notes,'## HTTP history','HTTP 409','/api/lab/{id}','"code": "answer"']) {
    expect(markdown).toContain(field);
  }
  expect(markdown).not.toContain(id);
  await page.locator('#reset').click();
  await expect(page.locator('#step')).toBeEnabled();
  await expect(page.locator('#notes')).toHaveValue(notes);
  await expect(page.locator('#fail')).toHaveAttribute('aria-pressed','true');
});

test('U28 Challenge reveals the hidden defect once and keeps the result after reset', async ({page}) => {
  await openLab(page);
  await page.locator('[data-mode="challenge"]').click();
  await expect(page.locator('#guess')).toBeVisible();
  await expect(page.locator('#result')).not.toContainText('DF-');
  const suspects = [];
  for(const [,scenario,,field,stable,buggy] of rules){
    await selectCase(page,scenario);
    await runCase(page);
    const observed = (await page.locator(field).textContent()).trim();
    expect([stable,buggy]).toContain(observed);
    if(observed===buggy) suspects.push(scenario);
  }
  expect(suspects).toHaveLength(1);
  await page.locator('#guess').selectOption(suspects[0]);
  const answer = page.waitForResponse(r => r.url().endsWith('/check'));
  await page.locator('#check').click();
  const {correct,defect} = await (await answer).json();
  expect(correct).toBe(true);
  expect(defect).toBe(suspects[0]);
  const result = page.locator('#result');
  await expect(result).toContainText('Correct. The defect was '+defect);
  await expect(page.locator('#check')).toBeDisabled();
  await page.locator('#reset').click();
  await expect(page.locator('#step')).toBeEnabled();
  await expect(result).toContainText(defect);
  await expect(page.locator('#check')).toBeDisabled();
  await page.locator('#fresh').click();
  await expect(result).not.toContainText(defect);
  await page.locator('#guess').selectOption('DF-01');
  await expect(page.locator('#check')).toBeEnabled();
});

test('U29 Retry a failed playground startup without reloading the page', async ({page}) => {
  await page.route('**/api/lab', route=>route.fulfill({
    status:503,json:{message:'Practice service unavailable'}
  }), {times:1});
  await page.goto('/playground');
  await expect(page.locator('#errorBox')).toBeVisible();
  await page.locator('#retry').click();
  await expect(page.locator('#errorBox')).toBeHidden();
  await expect(page.locator('#step')).toBeEnabled();
  await expect(page.locator('#clock')).toHaveText('10:00:00');
});

test('U30 Advance an urgent ticket past its deadline on a narrow screen', async ({page}) => {
  await mobile(page);
  await openLab(page);
  await selectCase(page,'DF-01');
  await page.locator('#step').click();
  await expect(page.locator('#sla')).toHaveText('pending');
  await page.locator('[data-seconds="900"]').click();
  await expect(page.locator('#clock')).toHaveText('10:15:00');
  await expect(page.locator('#sla')).toHaveText('pending');
  await page.locator('[data-seconds="1"]').click();
  await expect(page.locator('#clock')).toHaveText('10:15:01');
  await expect(page.locator('#sla')).toHaveText('overdue');
  await mobile(page);
  await page.locator('#reset').click();
  await expect(page.locator('#clock')).toHaveText('10:00:00');
  await expect(page.locator('#state')).toHaveCount(0);
});
