const {test, expect, mobile} = require('./start');

const row = (page, id) => page.locator('.entry[data-id="'+id+'"]');
const metric = (page, name) => page.locator('[data-metric="'+name+'"]');

async function choose(page, id) {
  await row(page, id).click();
  await expect(page.locator('#detail')).toContainText('Ticket #'+id+' ·');
}

async function switchTo(page, user) {
  await page.locator('#user').selectOption(user);
  await expect(page.locator('#detail h2')).toBeVisible();
}

async function send(page, text, customer = false) {
  await page.locator(customer ? '#commentText' : '#answer').fill(text);
  await page.locator(customer ? '#comment' : '#reply').click();
  await expect(page.locator('#history')).toContainText(text);
}

test('U09 Combine subject and number searches with queue filters', async ({page}) => {
  const search = page.locator('#search');
  await search.fill('NOTIFICATION');
  await expect(page.locator('.entry b')).toHaveText(['Notification settings']);
  await page.locator('#filters').click();
  await page.locator('#scope').selectOption('mine');
  await page.locator('#priorityFilter').selectOption('normal');
  await page.locator('#filter').selectOption('working');
  await expect(row(page,3)).toBeVisible();
  await search.fill('#4');
  await expect(page.locator('#list .empty')).toBeVisible();
  await expect(metric(page,'total').locator('strong')).toHaveText('4');
  await page.locator('#clear').click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.entry')).toHaveCount(4);
  await search.fill('#4');
  await expect(page.locator('.entry b')).toHaveText(['Attachment will not open']);
  await search.fill('newest');
  await expect(page.locator('#list .empty')).toBeVisible();
});

test('U10 Filter by metrics and sort unanswered tickets by deadline', async ({page}) => {
  const titles = page.locator('.entry b');
  await metric(page,'overdue').click();
  await expect(page.locator('#sla')).toHaveValue('overdue');
  await expect(titles).toHaveText(['November report is incomplete']);
  await metric(page,'new').click();
  const newest = ['Attachment will not open','November report is incomplete'];
  await expect(titles).toHaveText(newest);
  await page.locator('#sort').selectOption('deadline');
  await expect(titles).toHaveText([...newest].reverse());
  await metric(page,'working').click();
  await expect(titles).toHaveText(['Notification settings']);
  await metric(page,'total').click();
  await expect(titles).toHaveCount(4);
  await expect(page.locator('#sort')).toHaveValue('newest');
});

test('U11 Transfer a conversation and reply to the latest comment before resolving', async ({page}) => {
  const question = 'Can I mute email alerts too?';
  const reply = 'Yes, turn off email under Channels.';
  await choose(page,3);
  await send(page,'Open Settings and select Comments only.');
  await expect(page.locator('#resolve')).toBeVisible();
  await switchTo(page,'ira');
  await send(page,question,true);
  await expect(page.locator('#commentText')).toHaveValue('');
  await switchTo(page,'mark');
  await choose(page,3);
  await expect(page.locator('#resolve')).toHaveCount(0);
  await page.locator('#target').selectOption('nina');
  await page.locator('#transfer').click();
  await expect(page.locator('#history')).toContainText('Mark transferred the ticket to Nina');
  await expect(page.locator('#answer')).toHaveCount(0);
  await switchTo(page,'nina');
  await choose(page,3);
  await expect(page.locator('#answer')).toBeVisible();
  await expect(page.locator('#resolve')).toHaveCount(0);
  await send(page,reply);
  await page.locator('#resolve').click();
  await expect(page.locator('#detail .badge')).toHaveText('Resolved');
  await switchTo(page,'ira');
  await expect(page.locator('#history li')).toContainText([
    question,'Mark transferred the ticket to Nina',reply,'Nina proposed a resolution'
  ]);
  await expect(page.locator('#close')).toBeVisible();
});

test('U12 Isolate unsent drafts across tickets, profiles and refreshes', async ({page}) => {
  await choose(page,3);
  await page.locator('#answer').fill('Draft for Irina');
  await choose(page,4);
  await page.locator('#claim').click();
  await expect(page.locator('#answer')).toHaveValue('');
  await page.locator('#answer').fill('Draft for Oleg');
  await page.locator('#refresh').click();
  await expect(page.locator('#answer')).toHaveValue('Draft for Oleg');
  await switchTo(page,'ira');
  await expect(page.locator('#commentText')).toHaveValue('');
  await page.locator('#commentText').fill('Private customer draft');
  await switchTo(page,'mark');
  await expect(page.locator('#answer')).toHaveValue('Draft for Oleg');
  await choose(page,3);
  await expect(page.locator('#answer')).toHaveValue('Draft for Irina');
  await page.locator('#reply').click();
  await expect(page.locator('#history')).toContainText('Draft for Irina');
  await expect(page.locator('#answer')).toHaveValue('');
  await switchTo(page,'ira');
  await expect(page.locator('#commentText')).toHaveValue('Private customer draft');
});

test('U13 Keep an agent draft after a concurrent customer comment', async ({page,context}) => {
  await choose(page,3);
  const draft = 'Open notification settings.';
  await page.locator('#answer').fill(draft);
  const other = await context.newPage();
  await other.goto('/');
  await switchTo(other,'ira');
  await send(other,'I am using a tablet.',true);
  await page.locator('#reply').click();
  await expect(page.locator('#status')).toContainText('This ticket has changed');
  await expect(page.locator('#history')).toContainText('I am using a tablet.');
  await expect(page.locator('#history')).not.toContainText(draft);
  await expect(page.locator('#answer')).toHaveValue(draft);
  await page.locator('#reply').click();
  await expect(page.locator('#history')).toContainText(draft);
});

test('U14 Ignore a delayed profile queue when the filter changes', async ({page}) => {
  await expect(page.locator('#claim')).toBeVisible();
  const queue = await holdResponse(page,'**/api/queue?*');
  try {
    await page.locator('#user').selectOption('ira');
    await queue.held;
    await expect(page.locator('.entry')).toHaveCount(0);
    await expect(page.locator('#claim')).toHaveCount(0);
    await page.locator('#filter').selectOption('new');
    await expect(page.locator('#list .empty')).toHaveText('No tickets found');
  } finally {
    queue.release();
    await page.unrouteAll({behavior:'wait'});
  }
  await expect(page.locator('.entry')).toHaveCount(0);
  await expect(metric(page,'total').locator('strong')).toHaveText('2');
  await page.locator('#clear').click();
  await expect(page.locator('.entry b')).toHaveText([
    'Notification settings','How do I change my delivery address?'
  ]);
});

test('U15 Remove old controls on a detail error and retry the selected ticket', async ({page}) => {
  await expect(page.locator('#claim')).toBeVisible();
  await page.route('**/api/tickets/3', route => route.fulfill({
    status:503, json:{message:'Ticket temporarily unavailable.'}
  }), {times:1});
  await row(page,3).click();
  await expect(page.locator('#detail')).toContainText('Ticket temporarily unavailable.');
  await expect(page.locator('#claim')).toHaveCount(0);
  await expect(page.locator('#detail h2')).toHaveCount(0);
  await page.locator('#retryDetail').click();
  await expect(page.locator('#detail h2')).toHaveText('Notification settings');
  await expect(page.locator('#answer')).toBeVisible();
});

test('U16 Navigate a 26-ticket queue and reset pagination on search', async ({page,request}) => {
  for (let n=1; n<=22; n++) {
    const response = await request.post('/api/tickets',{
      headers:{'X-User':'ira'},
      data:{title:'Export request '+n,priority:'normal',message:'Please check this export.'}
    });
    expect(response.status()).toBe(201);
  }
  await page.locator('#refresh').click();
  await expect(page.locator('#count')).toHaveText('1–25 of 26');
  await expect(page.locator('.entry')).toHaveCount(25);
  await expect(page.locator('#prev')).toBeDisabled();
  await page.locator('.entry').first().press('End');
  await expect(row(page,2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#detail h2')).toHaveText('November report is incomplete');
  await page.locator('#refresh').click();
  await expect(row(page,2)).toBeInViewport();
  await page.locator('#next').click();
  await expect(page.locator('#count')).toHaveText('26–26 of 26');
  await expect(page.locator('.entry b')).toHaveText(['How do I change my delivery address?']);
  await expect(page.locator('#next')).toBeDisabled();
  await page.locator('#prev').click();
  await expect(page.locator('.entry')).toHaveCount(25);
  await page.locator('#next').click();
  await expect(page.locator('.entry')).toHaveCount(1);
  await page.locator('#search').fill('#26');
  await expect(page.locator('.entry b')).toHaveText(['Export request 22']);
  await expect(page.locator('#pages')).toBeHidden();
});

test('U17 Filter, comment and create from the mobile queue', async ({page}) => {
  await mobile(page);
  await switchTo(page,'ira');
  await page.locator('#filters').click();
  await expect(page.locator('#scope')).toBeHidden();
  await page.locator('#priorityFilter').selectOption('normal');
  await expect(page.locator('.entry')).toHaveCount(1);
  await mobile(page);
  await choose(page,3);
  await expect(page.locator('#commentText')).toBeInViewport();
  await send(page,'I use the mobile app.',true);
  await page.locator('#back').click();
  await expect(row(page,3)).toBeFocused();
  await page.locator('#new').click();
  await page.locator('#title').fill('Missing attachment');
  await page.locator('#priority').selectOption('urgent');
  await page.locator('#message').fill('Please resend the file.');
  await page.locator('#submit').click();
  await expect(page.locator('#detail h2')).toHaveText('Missing attachment');
  await expect(page.locator('#detail h2')).toBeInViewport();
  await expect(page.locator('#priorityFilter')).toHaveValue('');
  await expect(page.locator('.entry')).toHaveCount(3);
  await mobile(page);
});

// Hold the real response until the interaction under test is complete.
async function holdResponse(page, pattern) {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const held = new Promise(resolve => { started = resolve; });
  // Keep interception active while the page starts its next request.
  let first = true;
  await page.route(pattern, async route => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    started();
    await gate;
    await route.fulfill({response});
  });
  return {held, release};
}

test('U18 Preserve early search input while the profile catalog loads', async ({page}) => {
  const catalog = await holdResponse(page,'**/api/catalog');
  let queue;
  try {
    await page.reload();
    await catalog.held;
    await page.locator('#search').fill('NOTIFICATION');
    await expect(page.locator('#user')).toBeDisabled();
    queue = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/queue' && url.searchParams.get('q') === 'NOTIFICATION';
    });
  } finally {
    catalog.release();
  }
  expect((await queue).status()).toBe(200);
  await expect(page.locator('#user')).toBeEnabled();
  await expect(page.locator('#search')).toHaveValue('NOTIFICATION');
  await expect(page.locator('.entry b')).toHaveText(['Notification settings']);
});

test('U19 Scroll to the selected mobile ticket after delayed details arrive', async ({page}) => {
  await mobile(page);
  await switchTo(page,'ira');
  const details = await holdResponse(page,'**/api/tickets/3');
  try {
    await page.locator('#filter').selectOption('working');
    await details.held;
    await row(page,3).click();
    await expect(page.locator('#detail')).toContainText('Loading ticket');
    await expect(page.locator('#commentText')).toHaveCount(0);
  } finally {
    details.release();
  }
  await expect(page.locator('#detail h2')).toHaveText('Notification settings');
  await expect(page.locator('#commentText')).toBeInViewport({ratio:1});
  await expect(page.locator('#detail')).toBeFocused();
});

test('U20 Prioritize the longest wait and filter answered tickets on mobile', async ({page}) => {
  await mobile(page);
  await expect(metric(page,'waiting').locator('strong')).toHaveText('3');
  await metric(page,'waiting').click();
  await expect(page.locator('#needsReply')).toHaveValue('true');
  await expect(page.locator('.entry .waiting')).toHaveCount(3);
  await page.locator('#sort').selectOption('waiting');
  await expect(page.locator('.entry b')).toHaveText([
    'November report is incomplete','Notification settings','Attachment will not open'
  ]);
  await choose(page,2);
  const started = await row(page,2).locator('time').getAttribute('datetime');
  await expect(page.locator('#detail time')).toHaveAttribute('datetime',started);
  await expect(page.locator('#detail .waiting')).toBeInViewport();
  await mobile(page);
  await page.locator('#back').click();
  await page.locator('#needsReply').selectOption('false');
  await expect(page.locator('.entry b')).toHaveText(['How do I change my delivery address?']);
  await expect(page.locator('#detail .badge')).toHaveText('Resolved');
  await expect(page.locator('.waiting')).toHaveCount(0);
});

test('U21 Keep an unanswered follow-up in the waiting queue through transfer', async ({page}) => {
  await choose(page,3);
  await send(page,'Select Comments only.');
  await expect(metric(page,'waiting').locator('strong')).toHaveText('2');
  await switchTo(page,'ira');
  await send(page,'Does this affect email?',true);
  await expect(metric(page,'waiting').locator('strong')).toHaveText('1');
  const started = await page.locator('#detail time').getAttribute('datetime');
  await switchTo(page,'mark');
  await metric(page,'waiting').click();
  await expect(page.locator('.entry')).toHaveCount(3);
  await choose(page,3);
  await expect(page.locator('#detail .fields')).toContainText('On time');
  await page.locator('#target').selectOption('nina');
  await page.locator('#transfer').click();
  await expect(page.locator('#history')).toContainText('transferred the ticket to Nina');
  await switchTo(page,'nina');
  await metric(page,'waiting').click();
  await page.locator('#scope').selectOption('mine');
  await expect(page.locator('.entry b')).toHaveText(['Notification settings']);
  await expect(page.locator('#detail time')).toHaveAttribute('datetime',started);
  await page.locator('#answer').fill('Email has a separate setting.');
  await page.locator('#reply').click();
  await expect(page.locator('#list .empty')).toHaveText('No tickets found');
  await expect(metric(page,'waiting').locator('strong')).toHaveText('2');
  await expect(page.locator('#needsReply')).toHaveValue('true');
});
