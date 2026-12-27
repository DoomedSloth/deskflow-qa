const {test,expect,mobile} = require('./start');

async function profile(p,key,first) {
  await p.locator('#user').selectOption(key);
  await expect(p.locator('#detail h2')).toHaveText(first);
}
async function create(p) {
  await profile(p,'ira','Notification settings');
  await p.locator('#new').click();
  await p.locator('#title').fill('I need help');
  await p.locator('#message').fill('The export failed');
  await p.locator('#submit').click();
  await expect(p.locator('#detail h2')).toHaveText('I need help');
}
test('U01 Filter the support queue',async({page:p})=>{
  await expect(p.locator('.entry')).toHaveCount(4);
  await p.locator('#filter').selectOption('working');
  await expect(p.locator('.entry')).toHaveCount(1);
  await expect(p.locator('#answer')).toBeVisible();
});
test('U02 Create a ticket and reload the page',async({page:p})=>{
  await create(p);
  await p.reload();
  await expect(p.locator('#history')).toContainText('The export failed');
  await expect(p.locator('#claim')).toBeVisible();
});
test('U03 Accept a resolution from start to finish',async({page:p})=>{
  await create(p);
  await profile(p,'mark','I need help');
  await p.locator('#claim').click();
  await p.locator('#answer').fill('We fixed the export.');
  await p.locator('#reply').click();
  await p.locator('#resolve').click();
  await expect(p.locator('#detail .badge')).toHaveText('Resolved');
  await profile(p,'ira','I need help');
  await p.locator('#close').click();
  await expect(p.locator('#detail .badge')).toHaveText('Closed');
  await expect(p.locator('#history li')).toHaveCount(5);
});
test('U04 Prevent another agent from replying',async({page:p})=>{
  await profile(p,'nina','Attachment will not open');
  await p.locator('#filter').selectOption('working');
  await expect(p.locator('#detail h2')).toHaveText('Notification settings');
  await expect(p.locator('#answer')).toHaveCount(0);
});
test('U05 Reopen a resolved ticket',async({page:p})=>{
  await profile(p,'ira','Notification settings');
  await p.locator('#filter').selectOption('resolved');
  await p.locator('#reopen').click();
  await expect(p.locator('#list .empty')).toBeVisible();
  await p.locator('#filter').selectOption('working');
  await expect(p.locator('.entry')).toHaveCount(2);
  await p.getByText('How do I change my delivery address?',{exact:true}).first().click();
  await expect(p.locator('#history')).toContainText('reopened');
  await expect(p.locator('.fields')).toContainText('Nina');
});
test('U06 Refresh a stale ticket after a claim conflict',async({page:p,browser})=>{
  const second=await browser.newPage();
  try{
    await second.goto(p.url());
    await profile(second,'nina','Attachment will not open');
    await expect(second.locator('#claim')).toBeEnabled();
    await p.locator('#claim').click();
    await expect(p.locator('#answer')).toBeVisible();
    await second.locator('#claim').click();
    await expect(second.locator('#status')).toContainText('This ticket has changed');
    await expect(second.locator('#detail .badge')).toHaveText('In progress');
    await expect(second.locator('.fields')).toContainText('Mark');
  } finally {await second.close();}
});
test('U07 Reject a blank reply',async({page:p})=>{
  await profile(p,'mark','Attachment will not open');
  await p.locator('#filter').selectOption('working');
  await expect(p.locator('#answer')).toBeVisible();
  await p.locator('#answer').fill('   ');
  await p.locator('#reply').click();
  await expect(p.locator('#status')).toContainText('Enter a reply');
  await expect(p.locator('#resolve')).toHaveCount(0);
});
test('U08 Create a ticket at a viewport width of 390 px',async({page:p})=>{
  await mobile(p);await create(p);await mobile(p);
  await expect(p.locator('#detail')).toContainText('The export failed');
});
