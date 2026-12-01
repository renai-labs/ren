const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const LG=n=>{ const v=LOGOS[n]; return `<span class="lg">${Array.isArray(v)?v[0]:v}</span>`; };
const PLAY='<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>';
const LG0=n=>{ const v=LOGOS[n]; return Array.isArray(v)?v[0]:v; };
const TX=[['stripe','Stripe','Payout','Dec 2','+$4,120.00',1],['aws','AWS','Cloud','Dec 1','−$1,249.50'],['figma','Figma','Software','Nov 30','−$540.00'],['linear','Linear','Software','Nov 30','−$320.00'],['vercel','Vercel','Hosting','Nov 29','−$180.00'],['notion','Notion','Software','Nov 28','−$96.00'],['slack','Slack','Software','Nov 27','−$87.50'],['github','GitHub','Software','Nov 27','−$84.00']];
const tool=(ic,t,o={})=>`<div class="tool${o.cls?' '+o.cls:''}"${o.k?` data-k="${o.k}"`:''}><span class="ic"${o.ick?` data-ic="${o.ick}"`:''}>${ic}</span><span class="t">${t}</span>${o.n?`<span class="n">${o.n}</span>`:''}</div>`;
const RENAV=`<img class="av" src="assets/ren-logo.svg" alt="">`;
if(matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme='dark';
