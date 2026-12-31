import {t,label,showError} from './workspace-kit.js';
import {casesPage} from './workspace-cases.js';
import {runsPage} from './workspace-runs.js';
import {defectsPage} from './workspace-defects.js';

import {analyticsPage} from './analytics.js';

const view=document.getElementById('view');
let revision=0;

async function navigate(changeLanguage=false) {
  const turn=++revision;
  const [route,query]=location.hash.slice(1).split('?');
  const [section='cases',id,edit]=(route||'cases').split('/');
  const original=changeLanguage && view.querySelector('[data-snapshot]')?.originalRecord;
  const previous=changeLanguage ? [...view.querySelectorAll('form [name]')].map(control=>[control.name,control.value]) : [];
  const selected=changeLanguage ? view.querySelector('[data-item][aria-pressed=true]')?.dataset.item : null;
  document.getElementById('error').hidden=true;
  view.setAttribute('aria-busy','true');
  if(!changeLanguage) view.replaceChildren(t('Loading…','Загрузка…'));
  try {
    if(id && !/^(?:new|[1-9]\d*)$/.test(id)) throw {code:'missing'};
    let content;
    if(section==='runs') content=await runsPage(id,Number(selected || new URLSearchParams(query).get('case')),original);
    else if(section==='analytics'||section==='dashboard') content=await analyticsPage(section,changeLanguage);
    else if(section==='defects') content=await defectsPage(id,new URLSearchParams(query),changeLanguage,original);
    else if(section==='cases') content=await casesPage(id,edit==='edit',false,original);
    else throw {code:'missing'};
    if(turn!==revision) return;
    document.title=label(section)+' · DeskFlow';
    view.replaceChildren(...content);
    for(const [name,value] of previous) {
      const field=view.querySelector('form [name="'+name+'"]');
      if(field) field.value=value;
    }
    if(!changeLanguage) {
      window.scrollTo(0,0);
      document.getElementById('recordTitle')?.focus({preventScroll:true});
    }
  } catch(err) {
    if(turn===revision) {view.replaceChildren();showError(err);}
  } finally {if(turn===revision) view.removeAttribute('aria-busy');}
}
window.addEventListener('hashchange',()=>navigate());
window.addEventListener('deskflow:language',()=>navigate(true));
navigate();
