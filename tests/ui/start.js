const {test, expect} = require('playwright/test');
test.beforeEach(async ({browser,page}, info) => {
  info.annotations.push({type:'browser',description:browser.version()});
  const index = Number(info.title.slice(1,3))-1;
  await page.goto(process.env.QA_URLS.split(',')[index]);
});
async function mobile(page) {
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}
module.exports={test,expect,mobile};
