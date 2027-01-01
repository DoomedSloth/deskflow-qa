// Shared navigation. User-entered record text is always rendered as text.
const root = document.documentElement;
const byId = id => document.getElementById(id);
const nav = [
  ['/workspace#dashboard','Dashboard','Сводка','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  ['/', 'Tickets','Заявки','M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M14 6v2m0 3v2m0 3v2'],
  ['/workspace#cases','Test cases','Тест-кейсы','M5 4h14v16H5z M8 9l2 2 5-5 M8 15h8'],
  ['/workspace#runs','Test runs','Прогоны','M5 4l15 8-15 8z'],
  ['/workspace#defects','Defects','Дефекты','M7 9h10v7a5 5 0 0 1-10 0z M9 9V7a3 3 0 0 1 6 0v2 M4 7l3 3m10 0 3-3M3 14h4m10 0h4M4 20l3-3m10 0 3 3'],
  ['/workspace#analytics','Analytics','Аналитика','M4 3v17h17 M8 15v-4 M13 15V6 M18 15V9'],
  ['/studio','API Studio','Студия API','M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18'],
  ['/playground','Playground','Полигон','M9 3h6 M10 3v7L4 20h16l-6-10V3 M8 14h8']
];
const icon = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const legacy = document.querySelector('body > header .wrap');
const bar = legacy || document.createElement('div');
bar.id = 'shellBar';
if(!legacy) document.body.prepend(bar);
const lab = bar.querySelector('.labLink');
bar.querySelector('.logo')?.remove();
bar.insertAdjacentHTML('afterbegin',`
  <button id="shellMenu" type="button" aria-controls="shellNav" aria-expanded="false">${icon('M4 6h16M4 12h16M4 18h16')}</button>
  <div id="shellFind">${icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6')}
    <input id="shellSearch" type="search" maxlength="80" autocomplete="off" aria-controls="shellResults">
    <div id="shellResults" aria-live="polite" hidden></div>
  </div>
  <select id="shellLang"><option value="en">EN</option><option value="ru">RU</option></select>
  <button type="button" id="shellTheme"></button>`);
document.body.insertAdjacentHTML('afterbegin',`
  <aside id="shellNav">
    <div class="shellBrand"><svg width="32" height="32" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="11" fill="#ffb684"/><path d="M8 11h20v5H14v10H8zm10 9h10v5H18z" fill="#232137"/></svg>DeskFlow</div>
    <nav>${nav.map(([url,,,path])=>'<a href="'+url+'">'+icon(path)+'<span></span></a>').join('')}</nav>
  </aside><div id="shellShade" hidden></div>`);
const sidebar = byId('shellNav'), menu = byId('shellMenu'), theme = byId('shellTheme');
const lang = byId('shellLang'), input = byId('shellSearch'), results = byId('shellResults');
const narrow = matchMedia('(max-width:740px)');
const small = matchMedia('(max-width:1099px)');
const links = [...sidebar.querySelectorAll('a')];
const playgroundLink = sidebar.querySelector('a[href="/playground"]');
const translate = (en,ru) => lang.value==='ru' ? ru : en;
const navLabels = new Map(nav.map(([href,en,ru])=>[href,[en,ru]]));
const navLabel = href => translate(...navLabels.get(href));
const currentProfile = () => byId('user')?.value || sessionStorage.getItem('deskflow.profile') || 'mark';
function markPage(){
  const url = location.pathname==='/workspace' ? '/workspace'+(location.hash.split('/')[0] || '#cases') : location.pathname;
  for(const a of links){
    if(a.getAttribute('href')===url) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
}
function toggleMenu(open){
  sidebar.hidden = small.matches && !open;
  byId('shellShade').hidden = !small.matches || !open;
  menu.setAttribute('aria-expanded',String(open));
  if(open) links[0].focus();
}
function layout(){
  toggleMenu(false);
  if(lab){
    // Keep only one playground link and preserve the direct mobile shortcut.
    if(small.matches){
      playgroundLink.remove();
      bar.append(lab);
    }else{
      lab.remove();
      sidebar.querySelector('nav').append(playgroundLink);
    }
  }
}
function setTheme(value){
  const dark = value==='dark';
  root.dataset.theme = dark?'dark':'light';
  theme.setAttribute('aria-pressed',String(dark));
  theme.title = translate('Dark theme','Тёмная тема');
  theme.setAttribute('aria-label',theme.title);
  theme.innerHTML = icon(dark?'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1':'M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z');
}
function setLanguage(value){
  lang.value = root.lang = value==='ru'?'ru':'en';
  links.forEach(a=>a.querySelector('span').textContent=navLabel(a.getAttribute('href')));
  if(lab) lab.textContent=translate('QA Playground','Полигон QA');
  menu.setAttribute('aria-label',translate('Menu','Меню'));
  lang.setAttribute('aria-label',translate('Language','Язык'));
  input.setAttribute('aria-label',translate('Search tickets and QA records','Поиск заявок и записей QA'));
  placeholder();
  setTheme(localStorage.getItem('deskflow.theme'));
  window.dispatchEvent(new CustomEvent('deskflow:language',{detail:root.lang}));
}
let timer, pending;
function hideResults(){
  clearTimeout(timer);
  pending?.abort();
  results.hidden=true;
  results.replaceChildren();
}
async function search(){
  const q = input.value.trim(), profile = currentProfile();
  if(!q) return;
  pending = new AbortController();
  const {signal} = pending;
  results.hidden=false;
  results.textContent=translate('Searching…','Поиск…');
  const term=encodeURIComponent(q);
  const responses=await Promise.allSettled([
    fetch('/api/queue?limit=5&q='+term,{signal,headers:{'X-User':profile}}),
    fetch('/api/qa/search?q='+term,{signal})
  ].map(async request=>{
    const response=await request;
    if(!response.ok) throw new Error(String(response.status));
    return response.json();
  }));
  if(signal.aborted || profile!==currentProfile()) return;
  results.replaceChildren();
  const [tickets,qa] = responses.map(response=>response.value || {});
  const groups = [
    ['/',tickets.items],
    ['/workspace#cases',qa.cases],
    ['/workspace#runs',qa.runs],
    ['/workspace#defects',qa.defects]
  ];
  for(const [href,group] of groups){
    for(const row of group || []){
      const link=document.createElement('a');
      link.href=href==='/'?'/?'+new URLSearchParams({ticket:row.id,profile}):href+'/'+row.id;
      const label=document.createElement('small');
      label.textContent=navLabel(href)+' · '+(row.code || '#'+row.id);
      link.append(label,row.title || row.name);
      results.append(link);
    }
  }
  if(responses.some(g=>g.status==='rejected')) results.append(translate('Some sources unavailable','Часть источников недоступна'));
  if(!results.childElementCount && !results.textContent) results.textContent=translate('No results','Ничего не найдено');
}
input.oninput=()=>{hideResults();timer=setTimeout(search,220)};
input.onfocus=()=>{if(input.value) input.oninput()};
byId('user')?.addEventListener('change',()=>{input.value='';hideResults()});
menu.onclick=()=>toggleMenu(sidebar.hidden);
byId('shellShade').onclick=()=>toggleMenu(false);
sidebar.onclick=e=>{if(e.target.closest('a'))toggleMenu(false)};
lang.onchange=()=>{localStorage.setItem('deskflow.lang',lang.value);setLanguage(lang.value)};
theme.onclick=()=>{setTheme(root.dataset.theme==='dark'?'light':'dark');localStorage.setItem('deskflow.theme',root.dataset.theme)};
document.addEventListener('click',e=>{if(!e.target.closest('#shellFind') || e.target.closest('#shellResults a')) hideResults()});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(!results.hidden) input.focus();
    if(!byId('shellShade').hidden) menu.focus();
    toggleMenu(false);hideResults();
  }
  if(e.target===input && (e.key==='ArrowDown'||e.key==='Enter')) {
    const first=results.querySelector('a');
    if(first) e.key==='Enter'?first.click():first.focus();
  }
});
function placeholder(){
  input.placeholder=narrow.matches?translate('Search','Поиск'):input.getAttribute('aria-label');
}
narrow.addEventListener('change',placeholder);
small.addEventListener('change',layout);
window.addEventListener('hashchange',markPage);
window.addEventListener('pageshow',e=>{if(e.persisted){hideResults();setLanguage(localStorage.getItem('deskflow.lang'))}});
window.addEventListener('storage',e=>{
  if(e.key==='deskflow.lang') setLanguage(e.newValue);
  if(e.key==='deskflow.theme') setTheme(e.newValue);
});
layout();
markPage();
setLanguage(localStorage.getItem('deskflow.lang'));
