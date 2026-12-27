const fs = require('node:fs');
class ResultReporter {
  constructor() { this.items = []; }
  onTestEnd(test, result) {
    this.items.push({id:test.title.split(' ')[0], title:test.title.replace(/^\S+\s*/, ''), status:result.status,
                     duration_ms:result.duration,
                     error:result.error?.message?.replace(/\x1b\[[0-9;]*m/g, '').slice(0, 2000),
                     browser: result.annotations?.find(a=>a.type==='browser')?.description});
  }
  onEnd(result) {
    fs.mkdirSync('artifacts',{recursive:true});
    fs.writeFileSync('artifacts/browser.json',JSON.stringify({
      runner:'Playwright '+require('playwright/package.json').version,
      date:new Date().toISOString(), status:result.status, items:this.items
    },null,2));
  }
}
module.exports = ResultReporter;
