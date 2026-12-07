(()=>{
const P=new URLSearchParams(location.search), sel=P.get('embed'); if(!sel) return;
const D=document.documentElement, has=P.get('has'), idx=+(P.get('i')||0), W=P.get('w'), H=P.get('h'), bd=P.get('bd');
let theme=P.get('theme')||'light', target=null, tries=0;
D.classList.add('embed');
const st=document.createElement('style');
st.textContent=`html.embed,html.embed body{background:transparent!important;overflow:hidden!important}
html.embed body{visibility:hidden}
html.embed .embed-t{visibility:visible;position:fixed!important;left:0!important;top:0!important;margin:0!important;z-index:2147483000;border:0!important;border-radius:0!important;box-shadow:none!important}
${W||H?`${sel}{${W?`width:${W}px!important;`:''}${H?`height:${H}px!important;`:''}}`:''}
${bd?`html.embed .embed-t{background:url(assets/dunes-field/${bd}-light.avif) center/cover!important}html.embed.edark .embed-t{background-image:url(assets/dunes-field/${bd}-dark.avif)!important}`:''}`;
D.appendChild(st);
const setTheme=t=>{ theme=t; D.dataset.theme=t; D.classList.toggle('edark',t==='dark'); document.body&&document.body.classList.toggle('dark',t==='dark');
  if(target){ const a=target.closest('[data-theme]'); if(a&&a!==D) a.dataset.theme=t; } };
setTheme(theme);
addEventListener('message',e=>{ if(e.data&&e.data.theme) setTheme(e.data.theme); });
const find=()=>{ let list=[...document.querySelectorAll(sel)]; if(has) list=list.filter(el=>{ const a=el.closest('article,.v,section')||el; return (a.querySelector(':scope > h3')||a.querySelector('h3')||a).textContent.includes(has); }); return list[idx]; };
const fix=()=>{ const el=find(); if(!el) return ++tries<50?setTimeout(fix,100):console.warn('embed: no element matches',sel);
  const r=el.getBoundingClientRect(); el.style.width=(W||r.width)+'px'; el.style.height=(H||r.height)+'px';
  el.classList.add('embed-t'); target=el; setTheme(theme);
  if(matchMedia('(hover: none)').matches) new IntersectionObserver(([e])=>{ for(let n=el;n&&n!==document.body;n=n.parentElement) n.dispatchEvent(new MouseEvent(e.isIntersecting?'mouseenter':'mouseleave')); },{threshold:.6}).observe(el);
  for(let n=el;n!==document.body&&n.parentElement;n=n.parentElement) for(const s of n.parentElement.children) if(s!==n&&!/^(script|style|link|svg)$/i.test(s.tagName)) s.style.setProperty('display','none','important');
  ready(el).then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>parent.postMessage({embedReady:true},'*')))); };
const ready=el=>{ const urls=new Set(); for(const n of [el,...el.querySelectorAll('*')]) for(const m of getComputedStyle(n).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)) urls.add(m[1]);
  return Promise.all([...[...urls].map(u=>{ const i=new Image(); i.src=u; return i.decode().catch(()=>{}); }),...[...el.querySelectorAll('img')].map(i=>i.decode().catch(()=>{}))]); };
addEventListener('load',()=>document.fonts.ready.then(()=>setTimeout(fix,250)));
})();
