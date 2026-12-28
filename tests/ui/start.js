const {test: base, expect} = require('playwright/test');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');

// Each selected test (including repeats) gets its own SQLite file and port.
const test = base.extend({
  baseURL: async ({}, use) => {
    const server = spawn(process.env.QA_PYTHON, ['-m', 'qa.browser', '--serve'], {
      stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true
    });
    await once(server, 'spawn');
    const done = once(server, 'close');
    const lines = createInterface({input: server.stdout});
    try {
      const {value: url} = await lines[Symbol.asyncIterator]().next();
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) {
        throw new Error('The local demo did not return a loopback URL.');
      }
      await use(url);
    } finally {
      lines.close();
      server.stdin.end();
      const [code] = await done;
      if (code !== 0) throw new Error('Demo server exited with code ' + code);
    }
  },

  // A file-scoped beforeEach would only register in the first spec importing this module.
  page: async ({browser,page}, use, info) => {
    info.annotations.push({type:'browser',description:browser.version()});
    await page.goto('/');
    await expect(page.locator('#user')).toBeEnabled();
    await expect(page.locator('#detail h2')).toBeVisible();
    await use(page);
  }
});
async function mobile(page) {
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}
module.exports={test,expect,mobile};
