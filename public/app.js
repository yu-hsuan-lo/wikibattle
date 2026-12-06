{
const API='https://zh.wikipedia.org/w/api.php';
const NS=/^(File|Image|Media|Category|Template|Wikipedia|WP|Help|Portal|Special|Talk|User|Module|Draft|MediaWiki|WikiProject|TimedText|Gadget|Topic|Book|Event|.+ talk|檔案|文件|圖像|图像|分類|分类|模板|樣板|幫助|帮助|主題|主题|特殊|使用者|用户|維基百科|维基百科|草稿|模組|模块|討論|讨论)\s*:/i;
const ST={idle:'下一局參賽',play:'進行中',done:'已抵達',quit:'已放棄',out:'無法獲勝',lost:'未抵達',left:'離線棄權',chk:'驗證路線中',dq:'路線未通過驗證'};
const MODE={steps:'步數少者勝',race:'搶先抵達'};
const E=Object.fromEntries([...document.querySelectorAll('[id]')].map(e=>[e.id,e]));
const $=id=>E[id];
const store={get(k,d){try{const v=localStorage.getItem('wr-'+k);return v==null?d:JSON.parse(v)}catch{return d}},set(k,v){try{localStorage.setItem('wr-'+k,JSON.stringify(v))}catch{}}};
const tabStore={get(k){try{return sessionStorage.getItem('wr-'+k)}catch{return null}},set(k,v){try{sessionStorage.setItem('wr-'+k,v)}catch{}}};
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const plain=h=>new DOMParser().parseFromString(h||'','text/html').body.textContent.trim();
const fmt=ms=>{const s=Math.max(0,Math.floor(ms/1000));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
const today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const names=ps=>ps.map(p=>p.name).join('、');
let toastT;
const toast=m=>{$('toast').textContent=m;$('toast').classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>$('toast').classList.remove('on'),2800)};
const say=id=>(m,err)=>{$(id).textContent=m||'';if(id!=='lmsg')$(id).classList.toggle('err',!!err)};
const msg=say('msg'),bmsg=say('bmsg'),lmsg=say('lmsg');
async function copy(t,ok){try{await navigator.clipboard.writeText(t);toast(ok)}catch{toast('此瀏覽器不允許網頁複製，請手動複製。')}}

/* ---------- Wikipedia ---------- */
async function api(p){
  const u=new URL(API);
  for(const [k,v] of Object.entries({...p,format:'json',formatversion:2,origin:'*'}))u.searchParams.set(k,v);
  const r=await fetch(u);
  if(!r.ok)throw new Error('維基百科回應 '+r.status);
  const d=await r.json();
  if(d.error){const e=new Error(d.error.info);e.code=d.error.code;throw e}
  return d;
}
async function parse(t,extra){
  const base={action:'parse',redirects:1,variant:'zh-tw',...extra};
  try{return (await api({...base,page:t})).parse}
  catch(e){
    if(e.code!=='missingtitle'&&e.code!=='invalidtitle')throw e;
    const q=await api({action:'query',titles:t,converttitles:1,redirects:1});
    const p=q.query.pages&&q.query.pages[0];
    if(!p||p.missing||p.invalid)throw new Error('找不到條目「'+t+'」。');
    return (await api({...base,pageid:p.pageid})).parse;
  }
}
const info=p=>({id:p.pageid,title:p.title,disp:plain(p.displaytitle)||p.title});
const isDis=o=>!!o&&typeof o==='object'&&'disambiguation' in o;
async function resolve(t){
  const p=await parse(t,{prop:'displaytitle|properties'});const pg=info(p);
  if(isDis(p.properties)){
    let eg=[];
    try{eg=await toTW(((await api({action:'parse',pageid:p.pageid,prop:'links'})).parse.links||[]).filter(l=>l.ns===0&&l.exists).map(l=>l.title).slice(0,3))}catch{}
    throw new Error('「'+pg.disp+'」為消歧義頁，僅列出多個同名條目，不得作為起點或終點。請改為指定確切的條目'+(eg.length?'，例如「'+eg.join('」、「')+'」':'')+'。');
  }
  return pg;
}
async function toTW(list){
  if(!list.length)return list;
  try{
    const d=await api({action:'parse',text:list.join('\n\n'),contentmodel:'wikitext',prop:'text',variant:'zh-tw',disablelimitreport:1});
    const out=[...new DOMParser().parseFromString(d.parse.text,'text/html').querySelectorAll('p')].map(p=>p.textContent.trim());
    return out.length===list.length?out:list;
  }catch{return list}
}
async function randomTitles(n){
  let out=[];
  for(let i=0;i<3&&out.length<n;i++){
    const d=await api({action:'query',generator:'random',grnnamespace:0,grnlimit:n+6,grnfilterredir:'nonredirects',prop:'pageprops',ppprop:'disambiguation'});
    out=out.concat(((d.query&&d.query.pages)||[]).filter(p=>!isDis(p.pageprops)).map(p=>p.title).sort(()=>Math.random()-.5));
  }
  if(out.length<n)throw new Error('暫時無法取得隨機條目');
  return out.slice(0,n);
}

/* ---------- views ---------- */
let view='setup';
function show(v){view=v;if(v!=='lobby')$('draw').hidden=true;for(const k of ['setup','lobby','play'])$(k).hidden=k!==v;if(v==='setup')drawHist();window.scrollTo(0,0)}
function tab(t){$('tab-b').setAttribute('aria-selected',String(t==='b'));$('tab-s').setAttribute('aria-selected',String(t==='s'));$('pane-b').hidden=t!=='b';$('pane-s').hidden=t!=='s';store.set('tab',t)}
function suggest(inp,ul,onEnter,onPick){
  let timer,items=[],sel=-1,seq=0;
  const close=()=>{ul.innerHTML='';ul.classList.remove('on');items=[];sel=-1};
  const paint=()=>{ul.innerHTML=items.map((it,i)=>'<li role="option" data-i="'+i+'" aria-selected="'+(i===sel)+'">'+esc(it.disp)+'</li>').join('');ul.classList.toggle('on',items.length>0)};
  const pick=i=>{const it=items[i];if(!it)return;inp.value=it.disp;inp.dataset.t=it.title;close();if(onPick)onPick()};
  inp.addEventListener('input',()=>{
    if(inp.readOnly)return;
    inp.dataset.t='';clearTimeout(timer);const q=inp.value.trim();
    if(!q){close();return}
    timer=setTimeout(async()=>{
      const my=++seq;
      try{
        const d=await api({action:'query',generator:'prefixsearch',gpssearch:q,gpslimit:10,gpsnamespace:0,prop:'pageprops',ppprop:'disambiguation'});
        if(my!==seq)return;
        const ts=((d.query&&d.query.pages)||[]).filter(p=>!isDis(p.pageprops)).sort((a,b)=>a.index-b.index).slice(0,8).map(p=>p.title);const tw=await toTW(ts);
        if(my!==seq||document.activeElement!==inp)return;
        items=ts.map((t,i)=>({title:t,disp:tw[i]}));sel=-1;paint();
      }catch{}
    },220);
  });
  inp.addEventListener('keydown',e=>{
    if(!items.length){if(e.key==='Enter'){e.preventDefault();onEnter()}return}
    if(e.key==='ArrowDown'){sel=(sel+1)%items.length;paint();e.preventDefault()}
    else if(e.key==='ArrowUp'){sel=(sel-1+items.length)%items.length;paint();e.preventDefault()}
    else if(e.key==='Enter'){e.preventDefault();if(sel>=0)pick(sel);else{close();onEnter()}}
    else if(e.key==='Escape')close();
  });
  ul.addEventListener('mousedown',e=>{const li=e.target.closest('li');if(li){e.preventDefault();pick(+li.dataset.i)}});
  inp.addEventListener('blur',()=>setTimeout(close,150));
}

/* ---------- practice setup ---------- */
const setIn=(id,disp,title)=>{$(id).value=disp;$(id).dataset.t=title||''};
/* dice: tumbles and flips faces while the draw is in flight, then lands */
const FACES=[[4],[0,8],[0,4,8],[0,2,6,8],[0,2,4,6,8],[0,2,3,5,6,8]];
const face=(d,n)=>[...d.children].forEach((p,i)=>p.classList.toggle('p',FACES[n].includes(i)));
for(const id of ['b-rand','l-r-s','l-r-t']){const b=$(id);b.classList.add('dice');b.insertAdjacentHTML('afterbegin','<span class="die" aria-hidden="true">'+'<i></i>'.repeat(9)+'</span>');face(b.firstChild,4)}
function landIn(inp){inp.classList.remove('landed');void inp.offsetWidth;inp.classList.add('landed')}
function reel(inp){
  const r=document.createElement('span');r.className='reel wait';r.setAttribute('aria-hidden','true');
  Object.assign(r.style,{left:inp.offsetLeft+'px',top:inp.offsetTop+'px',width:inp.offsetWidth+'px',height:inp.offsetHeight+'px'});
  r.innerHTML='<b>抽選中…</b>';inp.parentNode.appendChild(r);
  return{
    show(t,stop){const b=document.createElement('b');b.textContent=t;r.classList.remove('wait');r.classList.toggle('stop',!!stop);r.replaceChildren(b)},
    done(){r.remove()}
  };
}
async function spin(rl,pool,final,dur){
  const t0=performance.now();let i=Math.floor(Math.random()*pool.length);
  for(;;){const p=(performance.now()-t0)/dur;if(p>=1)break;rl.show(pool[i++%pool.length]);await sleep(55+230*p*p)}
  rl.show(final,true);
}
/* draw(): resolves to {finals:[{disp,...}], pool:[display titles]}; apply(finals) commits the result */
async function roll(btn,inputs,draw,apply,fail){
  if(btn.getAttribute('aria-busy')==='true')return;
  const d=btn.querySelector('.die');btn.setAttribute('aria-busy','true');btn.disabled=true;
  d.classList.remove('land');d.classList.add('roll');
  let last=-1;const tick=setInterval(()=>{let n;do n=Math.floor(Math.random()*6);while(n===last);face(d,last=n)},85);
  const shown=inputs[0].offsetParent!==null,reels=shown?inputs.map(reel):[];
  try{
    const r=await draw();
    const pool=r.pool.length?r.pool:r.finals.map(f=>f.disp);
    await Promise.all(reels.map((rl,i)=>spin(rl,pool,r.finals[i].disp,900+i*450)));
    apply(r.finals);
    if(shown)await sleep(380);
    reels.forEach(rl=>rl.done());inputs.forEach(landIn);
  }catch(e){reels.forEach(rl=>rl.done());fail(e)}
  finally{
    clearInterval(tick);face(d,Math.floor(Math.random()*6));d.classList.remove('roll');void d.offsetWidth;d.classList.add('land');
    btn.removeAttribute('aria-busy');btn.disabled=false;
  }
}
function randomize(){
  msg('');
  return roll($('b-rand'),[$('in-s'),$('in-t')],async()=>{
    const ts=await randomTitles(16);const tw=await toTW(ts);
    return{finals:[{disp:tw[0],title:ts[0]},{disp:tw[1],title:ts[1]}],pool:tw.slice(2)};
  },f=>{setIn('in-s',f[0].disp,f[0].title);setIn('in-t',f[1].disp,f[1].title)},e=>msg('抽選失敗：'+e.message,true));
}
function drawHist(){
  const all=store.get('hist',[]),h=all.slice(0,8);
  $('b-hclear').hidden=!all.length;
  $('hist').innerHTML=h.length?h.map((r,i)=>{
    const res=r.battle?(r.res==='win'?'您獲勝':r.res==='draw'?'平手':r.winner?'<b class="wn">'+esc(r.winner)+'</b> 獲勝':'您落敗'):r.won?esc(r.steps)+' 步・'+fmt(r.ms):'已放棄';
    const sub=esc(r.date)+(r.battle?'・對戰（'+esc(r.opp||'其他玩家')+'）・'+(MODE[r.mode]||'')+'・您 '+esc(r.steps)+' 步'+(r.won?'抵達':'未抵達'):'・練習')+(r.rules&&r.rules.noBack?'・禁用上一頁':'');
    return '<li><button type="button" class="hi" data-i="'+i+'"><span>'+esc(r.s)+' → '+esc(r.t)+'<small>'+sub+'</small></span><span class="res'+((r.battle?r.res==='win':r.won)?' w':'')+'">'+res+'</span></button></li>';
  }).join(''):'<li class="empty">尚無比賽紀錄。完成比賽後，成績將顯示於此；點選紀錄即可以相同題目進行練習。</li>';
}
function addHist(rec){const h=store.get('hist',[]);h.unshift(rec);store.set('hist',h.slice(0,30))}

/* ---------- game (practice and battle share this) ---------- */
let seq=0;
const G={over:true,mode:'solo',id:0};
const NET={ws:null,code:'',want:false,create:false,retry:0,tries:0,off:0,final:null,last:0};
let R=null,PID='',NAME='';
const sNow=()=>Date.now()+NET.off;
/* battle time leaves out page loads and, in 步數少者勝, waiting for the others (the room server keeps the official time
   the same way: it times each load from the ld message to the step's mv, and the waiting from everyone's steps) */
const held=()=>G.pzAt?Math.max(0,sNow()-Math.max(G.pzAt,G.startAt)):0;
const hold=(why,on)=>{
  if(G.mode!=='battle')return;
  const h=G.hold||(G.hold={}),was=!!(h.load||h.lock);h[why]=!!on;const is=!!(h.load||h.lock);
  if(!was&&is)G.pzAt=sNow();else if(was&&!is){G.pz+=held();G.pzAt=0}
};
const elapsed=()=>G.mode==='battle'?Math.max(0,sNow()-G.startAt-G.pz-held()):G.acc+(G.run?performance.now()-G.t0:0);
const resume=()=>{if(!G.over&&!G.run){G.t0=performance.now();G.run=true}};
const pause=()=>{if(G.run){G.acc+=performance.now()-G.t0;G.run=false}};
setInterval(()=>{if(!G.over&&(G.run||G.mode==='battle'))$('p-time').textContent=fmt(elapsed())},250);
const pathStrs=()=>G.path.map(p=>(p.back?'↩ ':'')+p.disp);
function send(m){if(NET.ws&&NET.ws.readyState===1)NET.ws.send(JSON.stringify(m))}
/* battle moves: the room server keeps its own copy of each player's route and checks every link against Wikipedia,
   so send the entries it does not have yet (entry 0 is the start). t is mv, done or quit */
function sendMoves(t){
  const I=me(),at=(I&&I.st!=='idle'?I.steps:0)+1;
  const add=G.path.slice(at).map(p=>({id:p.id,title:p.title,disp:p.disp,via:p.via||'',back:!!p.back}));
  if(t==='mv'&&!add.length)return;
  NET.last=Date.now();send({t,at,add});
}

function hud(){
  $('p-tgt').textContent=G.t.disp;$('p-steps').textContent=G.steps;$('p-time').textContent='00:00';
  $('b-back').hidden=G.rules.noBack;$('b-back').disabled=true;$('b-quit').textContent='放棄';
  $('peek').hidden=true;$('b-tgt').setAttribute('aria-expanded','false');
  $('a-title').textContent=G.s.disp;$('a-body').replaceChildren();
  $('ov').hidden=true;$('bov').hidden=true;$('spy').hidden=true;spyT='';$('lock').hidden=true;$('a-body').classList.remove('wait2');
  show('play');drawStrip();drawOpp();loadPeek();
}
async function start(){
  const sv=$('in-s').value.trim(),tv=$('in-t').value.trim();
  if(!sv||!tv){msg('請輸入起點與終點。',true);return}
  if($('b-go').disabled)return;
  $('b-go').disabled=true;msg('正在確認條目…');
  try{
    const [s,t]=await Promise.all([resolve($('in-s').dataset.t||sv),resolve($('in-t').dataset.t||tv)]);
    if(s.id===t.id)throw new Error('起點與終點為同一條目，請重新指定。');
    const rules={noBack:$('r-back').checked,noFind:$('r-find').checked};store.set('rules',rules);
    Object.assign(G,{id:++seq,mode:'solo',rk:'',s,t,rules,q:[sv,tv],path:[],hist:[],steps:0,acc:0,t0:0,run:false,over:false,won:false,loading:false,rec:null});
    hud();
    const ok=await go(s.title,{first:true,label:s.disp});
    if(ok)msg('');else{G.over=true;pause();show('setup');msg('起點條目載入失敗，請重新開始。',true)}
  }catch(e){msg(e.message,true)}finally{$('b-go').disabled=false}
}
function linkOf(a){
  const h=a.getAttribute('href')||'';
  if(a.classList.contains('new')||!h.startsWith('/wiki/'))return null;
  const raw=h.slice(6).split('#')[0];
  if(!raw||raw.includes('?'))return null;
  let t;try{t=decodeURIComponent(raw).replace(/_/g,' ')}catch{return null}
  return NS.test(t)?null:t;
}
/* dark theme for article HTML. Inline colours are tagged once per page; only CSS under :root[data-theme=dark] reads the tags,
   so switching theme needs no re-render. dkb: light or mid-tone background behind text, shown darkened (--dbg); dkl / dkd: background
   kept (notheme, !important or already dark), its text goes dark / light; dkf: text too dark for the dark surface it sits on, replaced (--dfg). Empty swatches (legends) keep their
   colour, .skin-invert is inverted by CSS instead, and .notheme keeps its light colours (both are Wikipedia's own markers). */
const cx=document.createElement('canvas').getContext('2d'),memo=new Map();
function rgb(v){   // any CSS colour → [r,g,b], or null when it is not a plain, mostly opaque colour
  if(!v)return null;
  if(memo.has(v))return memo.get(v);
  let r=null;
  if(!/var\(|gradient|url\(|^\s*(inherit|initial|unset|revert|currentcolor|none)\s*$/i.test(v)){
    cx.fillStyle='#000001';cx.fillStyle=v;const s=cx.fillStyle;
    if(s[0]==='#'){if(s!=='#000001')r=[1,3,5].map(i=>parseInt(s.slice(i,i+2),16))}
    else{const m=s.match(/[\d.]+/g);if(m&&m.length>3&&+m[3]>=.5)r=m.slice(0,3).map(Number)}
  }
  if(memo.size>4000)memo.clear();
  memo.set(v,r);return r;
}
const lum=c=>c.reduce((a,v,i)=>(v/=255,a+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)),0);
function hsl([r,g,b]){
  r/=255;g/=255;b/=255;
  const M=Math.max(r,g,b),m=Math.min(r,g,b),d=M-m,l=(M+m)/2;
  const h=!d?0:M===r?((g-b)/d+6)%6:M===g?(b-r)/d+2:(r-g)/d+4;
  return [h*60,d?d/(1-Math.abs(2*l-1)):0,l,d];
}
const hs=(h,s,l)=>`hsl(${Math.round(h)} ${Math.round(s*100)}% ${Math.round(l*100)}%)`;
/* a light background's dark counterpart (same hue, toned down; near-greys take the site's blue-grey), and a dark text colour's light one */
function dim(bg){const [h,s,l,d]=hsl(bg);return d<.06?hs(222,.3,.16+(1-l)*.35):hs(h,Math.min(s,.4),Math.min(.12+(1-l)*.3,.24))}
function lift(fg){const [h,s,,d]=hsl(fg);return d<.1?'#e3e8f0':hs(h,Math.min(s,.9),.72)}
function shade(root){
  const kind=new Map();   // element with a background → the surface it gives in dark mode: 'l' light, 'd' dark
  const surf=el=>{for(let e=el;e&&e!==root;e=e.parentElement)if(kind.has(e))return kind.get(e);return 'd'};
  root.querySelectorAll('[style],[bgcolor],font[color]').forEach(el=>{
    if(el.closest('.skin-invert,.skin-invert-image'))return;
    const st=el.style,fixed=st.getPropertyPriority('color')==='important';
    const bg=rgb(st.backgroundColor||el.getAttribute('bgcolor'));
    if(bg&&el.textContent.trim()){
      const y=lum(bg);
      if(y>.18&&!el.closest('.notheme')&&!fixed&&st.getPropertyPriority('background-color')!=='important'){
        st.setProperty('--dbg',dim(bg));el.classList.add('dkb');kind.set(el,'d');
      }else{const k=y>.18?'l':'d';el.classList.add(k==='l'?'dkl':'dkd');kind.set(el,k)}
    }
    const fg=rgb(st.color||(el.tagName==='FONT'?el.getAttribute('color'):''));
    if(fg&&!fixed&&lum(fg)<.25&&surf(el)==='d'){st.setProperty('--dfg',lift(fg));el.classList.add('dkf')}
  });
}
/* second pass, once the HTML is in the page: colours that come from the article's own template styles (navboxes, table classes)
   only show up as computed styles. The box is read with a dark colour scheme, so this site's own themed colours read as dark
   backgrounds and light text and stay untagged; what is left are the templates' fixed colours. Text colours are tagged only where
   they differ from the parent's, i.e. where they are set. Images keep the white backing the CSS gives them. ~10–30 ms per page. */
function shadeLive(box){
  box.style.colorScheme='dark';
  const bgs=[],fgs=[],col=new Map();
  for(const el of box.querySelectorAll('*')){
    if(el.tagName==='IMG')continue;
    const c=el.classList,cs=getComputedStyle(el),v=cs.backgroundColor,f=cs.color;
    col.set(el,f);
    if(v!=='rgba(0, 0, 0, 0)'&&!c.contains('dkb')&&!c.contains('dkl')&&!c.contains('dkd')){const bg=rgb(v);if(bg&&lum(bg)>.18)bgs.push([el,bg])}
    if(f!==col.get(el.parentElement)&&!c.contains('dkf')){const fg=rgb(f);if(fg&&lum(fg)<.25)fgs.push([el,fg])}
  }
  box.style.colorScheme='';
  const skip='.skin-invert,.skin-invert-image,.notheme';
  for(const [el,bg] of bgs){
    if(el.closest(skip)||!el.textContent.trim())continue;
    el.style.setProperty('--dbg',dim(bg));el.classList.add('dkb');
  }
  for(const [el,fg] of fgs){
    if(el.closest(skip)||el.closest('.dkb,.dkd,.dkl')?.classList.contains('dkl'))continue;
    el.style.setProperty('--dfg',lift(fg));el.classList.add('dkf');
  }
}
function render(html,box,ro){
  const doc=new DOMParser().parseFromString(html,'text/html');
  doc.querySelectorAll('script,iframe,object,embed,form,input,button,link,meta,noscript,.mw-editsection,.ambox,.mw-empty-elt').forEach(e=>e.remove());
  shade(doc.body);
  doc.querySelectorAll('img,source').forEach(im=>{for(const k of ['src','srcset']){const v=im.getAttribute(k);if(v)im.setAttribute(k,v.replace(/(^|,\s*)\/\//g,'$1https://'))}});
  doc.querySelectorAll('*').forEach(el=>{for(const at of [...el.attributes])if(/^on/i.test(at.name))el.removeAttribute(at.name)});
  doc.querySelectorAll('a').forEach(a=>{
    const h=a.getAttribute('href')||'';const t=h.startsWith('#')?null:linkOf(a);
    a.removeAttribute('href');a.removeAttribute('target');
    if(ro){a.classList.add(t?'lk':'off');return}
    if(h.startsWith('#')&&h.length>1){a.dataset.hash=h.slice(1);a.setAttribute('role','link');a.tabIndex=0}
    else if(t){a.dataset.go=t;a.setAttribute('role','link');a.tabIndex=0}
    else a.classList.add('off');
  });
  box=box||$('a-body');
  box.replaceChildren(...doc.body.childNodes);
  shadeLive(box);
}
async function go(title,o={}){
  if(G.over||G.loading)return false;
  if(!o.first&&lockstep()){toast('同步進行中，請等候 '+names(behind())+' 完成第 '+G.steps+' 步。');return false}
  const gid=G.id;
  G.loading=true;pause();hold('load',true);if(G.mode==='battle'&&!o.first)send({t:'ld'});
  $('load').classList.add('on');$('a-body').classList.add('dim');
  const paper=$('a-body').parentNode;paper.classList.remove('in','inb','in0');
  if(!o.first)paper.classList.add('out');
  $('going-t').textContent=(o.back?'正在返回':'正在前往')+'「'+(o.label||title)+'」';
  $('going').hidden=false;
  const minT=sleep(o.first?0:420);
  try{
    const p=await parse(title,{prop:'text|displaytitle',disableeditsection:1,disabletoc:1});
    await minT;
    if(G.id!==gid||G.over)return false;
    if(o.at){const w=o.at-sNow();if(w>0)await sleep(w);if(G.id!==gid||G.over)return false}
    const pg=info(p),cur=G.hist[G.hist.length-1];
    if(!o.first&&!o.back&&cur&&pg.id===cur.id){toast('此連結指向目前的頁面。');return true}
    render(p.text);$('a-title').textContent=pg.disp;
    if(o.first&&G.mode==='battle'&&!o.resume)send({t:'in'});
    paper.classList.remove('out');void paper.offsetWidth;paper.classList.add(o.first?'in0':o.back?'inb':'in');
    G.fresh=!o.first;
    if(!o.first)G.steps++;
    if(!o.back)G.hist.push(pg);
    if(!o.resume)G.path.push({...pg,back:!!o.back,via:o.first||o.back?'':title});
    $('p-steps').textContent=G.steps;$('b-back').disabled=G.hist.length<2;
    window.scrollTo(0,0);
    if(!o.first&&pg.id===G.t.id)finish(true);
    else{drawStrip();if(G.mode==='battle'&&!o.first)sendMoves('mv')}
    updateLock();
    return true;
  }catch(e){if(G.id===gid)toast('載入失敗：'+e.message);return false}
  finally{if(G.id===gid){G.loading=false;$('going').hidden=true;$('a-body').parentNode.classList.remove('out');$('load').classList.remove('on');$('a-body').classList.remove('dim');resume();hold('load',false);updateLock()}}
}
function drawStrip(){
  const n=G.path.length;
  $('strip').innerHTML=(n?'':'<span class="st now"><i></i>'+esc(G.s.disp)+'</span>')+G.path.map((p,i)=>'<span class="st'+(i===n-1?' now'+(G.fresh?' fresh':''):'')+'"><i></i>'+(p.back?'↩ ':'')+esc(p.disp)+'</span>').join('')+(G.won?'':'<span class="st end"><i></i>'+esc(G.t.disp)+'</span>');
  $('strip').scrollLeft=$('strip').scrollWidth;G.fresh=false;
}
async function loadPeek(){
  const t=G.t;$('peek').textContent='正在讀取終點簡介…';
  try{
    const d=await api({action:'query',...(t.id?{pageids:t.id}:{titles:t.title,redirects:1}),prop:'extracts|pageimages',exintro:1,explaintext:1,exsentences:3,pithumbsize:240,variant:'zh-tw'});
    if(G.t!==t)return;
    const p=d.query.pages[0]||{},img=p.thumbnail&&p.thumbnail.source;
    $('peek').innerHTML=(img?'<img alt="" src="'+esc(img)+'">':'<span class="flag big2"></span>')+'<div><b>'+esc(t.disp)+'</b><p>'+esc(p.extract||'此條目沒有摘要。')+'</p></div>';
  }catch{if(G.t===t)$('peek').textContent='終點簡介載入失敗。'}
}
function finish(won){
  if(G.over)return;
  pause();G.over=true;G.won=won;drawStrip();$('b-quit').textContent='放棄';updateLock();
  if(G.mode==='battle'){
    $('p-time').textContent=fmt(elapsed());
    NET.final=won?'done':'quit';sendMoves(NET.final);
    if(won)toast('已抵達終點。');
    return;
  }
  const ms=G.acc,key=G.s.id+'>'+G.t.id;
  const rec={s:G.s.disp,t:G.t.disp,sT:G.s.title,tT:G.t.title,q:G.q,steps:G.steps,ms,won,rules:G.rules,date:today(),path:pathStrs()};
  const bests=store.get('best',{}),prev=bests[key];
  const better=won&&(!prev||G.steps<prev.steps||(G.steps===prev.steps&&ms<prev.ms));
  if(better){bests[key]={steps:G.steps,ms};store.set('best',bests)}
  addHist(rec);G.rec=rec;
  $('d-h').textContent=won?'抵達終點':'已放棄本局';
  $('r-steps').textContent=G.steps;$('r-time').textContent=fmt(ms);
  $('r-cmp').textContent=!won?'以下為本局路線，可嘗試其他路徑。':better?(prev?'新紀錄。先前最佳成績為 '+prev.steps+' 步・'+fmt(prev.ms)+'。':'此題目的首筆紀錄。'):'此題目的最佳成績為 '+prev.steps+' 步・'+fmt(prev.ms)+'。';
  $('r-path').innerHTML=rec.path.map(p=>'<li>'+esc(p)+'</li>').join('')+(won?'':'<li class="miss">'+esc(G.t.disp)+'（未抵達）</li>');
  $('ov').hidden=false;$('d-copy').focus();
}
function shareText(){
  const r=G.rec;
  let s='維基百科對戰｜'+r.s+' → '+r.t+'\n'+(r.won?r.steps+' 步・'+fmt(r.ms):'已放棄（共 '+r.steps+' 步）')+(r.rules.noBack?'・禁用上一頁':'')+'\n路線：'+r.path.join(' › ');
  if(/^https?:$/.test(location.protocol))s+='\n挑戰相同題目：'+location.origin+location.pathname+'?s='+encodeURIComponent(r.sT)+'&t='+encodeURIComponent(r.tT);
  return s;
}

/* ---------- live battle ---------- */
const me=()=>R&&R.players.find(p=>p.me);
const racers=()=>R?R.players.filter(p=>!p.me&&p.st!=='idle'):[];
const rk=m=>m.code+'#'+m.round+'#'+m.startAt;
const newCode=()=>{const A='ABCDEFGHJKMNPQRSTUVWXYZ23456789';return [...crypto.getRandomValues(new Uint32Array(6))].map(x=>A[x%A.length]).join('')};
function enterRoom(code,create){
  if(!/^https?:$/.test(location.protocol)){bmsg('即時對戰須於 wikibattle.yu-hsuan-lo.workers.dev 上進行。',true);return}
  code=String(code||'').trim().toUpperCase();
  if(!/^[A-Z0-9]{4,8}$/.test(code)){bmsg('房間代碼由 4 至 8 個英文字母或數字組成，請確認後重新輸入。',true);$('in-code').focus();return}
  const n=$('in-name').value.trim().slice(0,16);
  if(!n){bmsg('請先輸入暱稱。',true);$('in-name').focus();return}
  NAME=n;store.set('name',n);bmsg('');
  Object.assign(NET,{code,create,want:true,retry:0,tries:0,final:null});
  if(NET.ws){const w=NET.ws;NET.ws=null;try{w.close(1000)}catch{}}
  R=null;history.replaceState(null,'','?room='+code);
  Object.assign(CHAT,{list:[],unread:0,uid:''});drawChat();$('chat').hidden=false;
  drawLobby();show('lobby');connect();
}
function connect(){
  const ws=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/api/room/'+NET.code+'?pid='+encodeURIComponent(PID)+'&name='+encodeURIComponent(NAME)+(NET.create?'&create=1':''));
  NET.ws=ws;
  ws.onopen=()=>{NET.retry=0;drawNet()};
  ws.onmessage=e=>{
    if(NET.ws!==ws||e.data==='pong')return;
    let m;try{m=JSON.parse(e.data)}catch{return}
    if(m.t==='error')roomError(m.code);
    else if(m.t==='state'){NET.create=false;onState(m)}
    else if(m.t==='chat')onChat(m);
    else if(m.t==='note'&&m.code==='slow')toast('訊息傳送過於頻繁，請稍候再試。');
    else if(m.t==='note'&&m.code==='badpage')lmsg('此條目無法作為題目（可能為消歧義頁或非條目頁面），請改選其他條目。');
  };
  ws.onclose=e=>{
    if(NET.ws!==ws)return;
    NET.ws=null;drawNet();
    if(!NET.want||[4001,4002,4003,4008].includes(e.code))return;
    if(e.code===4000){NET.want=false;drawNet();lmsg('此房間已於其他分頁開啟，本頁已中斷連線。');return}
    setTimeout(()=>{if(NET.want&&!NET.ws)connect()},Math.min(8000,600*2**NET.retry++));
  };
  drawNet();
}
function drawNet(){$('net').hidden=!(NET.want&&!(NET.ws&&NET.ws.readyState===1))||!R}
setInterval(()=>{if(NET.ws&&NET.ws.readyState===1)NET.ws.send('ping');drawNet()},20000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&NET.want&&!NET.ws)connect()});
function roomError(c){
  if(c==='taken'&&NET.create&&NET.tries++<5){NET.code=newCode();NET.ws=null;history.replaceState(null,'','?room='+NET.code);$('l-code').textContent=NET.code;connect();return}
  const M={noroom:'找不到房間 '+NET.code+'，請確認代碼是否正確。',full:'房間 '+NET.code+' 已滿（上限 8 人）。',badpid:'連線資料有誤，請重新整理頁面。',taken:'建立房間失敗，請再試一次。',kicked:'您已被房主移出房間 '+NET.code+'。',rate:'傳送的訊息過於頻繁，已中斷與房間的連線，請稍候再重新加入。'};
  leaveRoom(true);tab('b');bmsg(M[c]||'無法進入房間。',true);
}
function leaveRoom(silent){
  if(!silent)send({t:'leave'});
  NET.want=false;const ws=NET.ws;NET.ws=null;if(ws)setTimeout(()=>{try{ws.close(1000)}catch{}},300);
  R=null;if(G.mode==='battle'){G.over=true;pause()}
  $('bov').hidden=true;$('cd').hidden=true;$('spy').hidden=true;drawNet();
  chatOpen(false);$('chat').hidden=true;
  history.replaceState(null,'',location.pathname);
  show('setup');
}
/* draw animation: two reels spin through the players' names and stop on the chosen pickers */
let DRAWN=0;
const reelOn=el=>({show(t,stop){const b=document.createElement('b');b.textContent=t;el.classList.toggle('stop',!!stop);el.replaceChildren(b)}});
async function playDraw(m){
  const ps=m.players.filter(p=>!p.left),s=ps.find(p=>p.role==='s'),t=ps.find(p=>p.role==='t');if(!s||!t)return;
  const at=m.drawAt,nm=p=>p.name+(p.me?'（您）':'');
  const ov=$('draw');ov.classList.remove('bye');ov.hidden=false;
  $('dr-note').textContent='';$('dr-note').classList.remove('on');
  const rs=reelOn($('dr-s')),rt=reelOn($('dr-t'));rs.show('？');rt.show('？');
  await sleep(350);
  await Promise.all([spin(rs,ps.map(nm),nm(s),1500),spin(rt,ps.map(nm),nm(t),2300)]);
  if(DRAWN!==at||ov.hidden)return;
  $('dr-note').textContent=s.me?'由您指定起點，請輸入條目或按「隨機」。':t.me?'由您指定終點，請輸入條目或按「隨機」。':'由 '+s.name+' 指定起點、'+t.name+' 指定終點。';
  $('dr-note').classList.add('on');
  await sleep(1800);
  if(DRAWN===at)closeDraw();
}
function closeDraw(){const ov=$('draw');if(ov.hidden||ov.classList.contains('bye'))return;ov.classList.add('bye');setTimeout(()=>{ov.hidden=true;ov.classList.remove('bye')},300)}
function onState(m){
  NET.off=m.now-Date.now();R=m;drawNet();
  const I=me();if(!I)return;
  if(CHAT.uid!==I.uid){CHAT.uid=I.uid;drawChat()}
  if(m.phase==='lobby'){
    if(G.mode==='battle'&&!G.over){G.over=true;pause()}
    $('bov').hidden=true;$('cd').hidden=true;
    if(view!=='lobby')show('lobby');
    drawLobby();
    if(m.drawAt&&m.drawAt!==DRAWN&&m.now-m.drawAt<5000){DRAWN=m.drawAt;playDraw(m)}
  }else if(I.st==='idle'){
    $('cd').hidden=true;
    if(view!=='lobby')show('lobby');
    drawLobby();
    if(m.phase==='over')drawBattle();else $('bov').hidden=true;
  }else if(m.phase==='play'){
    if(I.st==='play'){
      if(G.mode!=='battle'||G.rk!==rk(m))startBattle(m,I);
      else{
        // the server still counts this player as running: re-send what it is missing (at most once a second)
        if(Date.now()-NET.last>1000){if(G.over&&NET.final)sendMoves(NET.final);else if(!G.over&&I.steps<G.steps)sendMoves('mv')}
        drawOpp();
      }
    }else{
      if(G.mode!=='battle'||G.rk!==rk(m)){Object.assign(G,{id:++seq,mode:'battle',rk:rk(m),over:true,s:m.start,t:m.target,steps:I.steps,path:[],hist:[]});if(view==='setup')show('lobby')}
      drawOpp();drawBattle();
    }
  }else{
    if(G.mode==='battle'&&G.rk===rk(m)){if(!G.over){G.over=true;pause()}$('p-time').textContent=fmt(I.ms)} // the official time
    $('cd').hidden=true;
    if(view==='setup')show('lobby');
    drawOpp();drawBattle();record(m);
  }
}
function startBattle(m,I){
  const id=++seq;
  const resumed=I.steps>0||sNow()>m.startAt+3000;
  Object.assign(G,{id,mode:'battle',rk:rk(m),s:m.start,t:m.target,rules:m.rules,startAt:m.startAt,q:[m.start.disp,m.target.disp],path:[],hist:[],steps:I.steps,acc:0,run:false,over:false,won:false,loading:false,rec:null,pz:resumed?I.pz||0:0,pzAt:0,hold:{}});
  NET.final=null;
  // a reload mid-round picks up the route the server recorded, including the back stack
  let cur=m.start;
  if(resumed&&I.moves&&I.moves.length){
    G.path=I.moves.map(p=>({...p}));
    const stk=[];for(const p of I.moves){if(p.back)stk.pop();else stk.push(p)}
    cur=stk.pop()||m.start;G.hist=stk.map(p=>({id:p.id,title:p.title,disp:p.disp}));
  }
  hud();
  if(!resumed)countdown(m.startAt);
  (async()=>{for(let i=0;i<6;i++){
    const ok=await go(cur.title,{first:true,label:cur.disp,resume:resumed,at:!resumed&&!i?m.startAt:0});
    if(ok||G.id!==id||G.over)return;
    await sleep(1500);
  }})();
}
function countdown(at){
  const id=G.id;let last=0;
  $('cd-sub').textContent=G.s.disp+' → '+G.t.disp;$('cd').hidden=false;
  const tick=()=>{
    if(G.id!==id){$('cd').hidden=true;return}
    const left=at-sNow();
    if(left<=0){$('cd').hidden=true;return}
    const n=Math.ceil(left/1000);
    if(n!==last){last=n;const b=$('cd-n');b.textContent=n;b.classList.remove('pop');void b.offsetWidth;b.classList.add('pop')}
    setTimeout(tick,Math.min(100,left));
  };
  tick();
}
const behind=()=>G.mode==='battle'&&R&&R.mode==='steps'&&R.phase==='play'?racers().filter(p=>p.st==='play'&&p.steps<G.steps):[];
const lockstep=()=>behind().length>0;
const dropBtn=(p,cls)=>'<button type="button" class="'+cls+'" data-drop="'+esc(p.uid)+'">'+esc(p.name)+' 已離線，判定棄權</button>';
function updateLock(){
  const w=G.over?[]:behind(),on=w.length>0;
  hold('lock',on);
  $('lock').hidden=!on;$('a-body').classList.toggle('wait2',on);
  if(on)$('lock').innerHTML='<span>您已完成第 '+G.steps+' 步，請等候 '+esc(names(w))+' 完成第 '+G.steps+' 步。</span>'+w.filter(p=>!p.online).map(p=>dropBtn(p,'wb')).join('');
}
function drawOpp(){
  const os=G.mode==='battle'&&R?racers():[];
  $('p-opp').hidden=!os.length;
  if(!os.length){$('spy').hidden=true;updateLock();return}
  if(os.length===1){
    const o=os[0];
    $('p-opp-n').textContent='對手 '+o.name+(o.online?'':'（離線）')+'・點選以檢視頁面';
    $('p-opp-s').textContent=o.steps+' 步・'+(o.st==='play'&&o.cur?'位於「'+o.cur.disp+'」':ST[o.st]);
  }else{
    $('p-opp-n').textContent='其他 '+os.length+' 位玩家・點選以檢視頁面';
    $('p-opp-s').textContent=os.map(o=>o.name+' '+o.steps+' 步'+(o.st==='play'?'':'（'+ST[o.st]+'）')).join('・');
  }
  updateLock();drawSpy();
}
let spyT='',spyU='';
function drawSpy(){
  if($('spy').hidden)return;
  const os=racers();if(!os.length){$('spy').hidden=true;return}
  const o=os.find(p=>p.uid===spyU)||os[0];spyU=o.uid;
  $('spy-p').hidden=os.length<2;
  $('spy-p').innerHTML=os.map(p=>'<button type="button" data-u="'+esc(p.uid)+'" aria-pressed="'+(p===o)+'">'+esc(p.name)+'・'+esc(p.steps)+' 步</button>').join('');
  $('spy-n').textContent=o.name+'・'+o.steps+' 步・'+ST[o.st]+'・目前位於';
  $('spy-t').textContent=o.cur?o.cur.disp:'—';
  $('spy-strip').innerHTML=o.path.map((d,i)=>'<span class="st'+(i===o.path.length-1?' now':'')+'"><i></i>'+esc(d)+'</span>').join('');
  $('spy-strip').scrollLeft=$('spy-strip').scrollWidth;
  const t=o.cur&&o.cur.title;
  if(!t||t===spyT)return;
  spyT=t;$('spy-body').textContent='載入中…';
  parse(t,{prop:'text',disableeditsection:1,disabletoc:1}).then(p=>{if(spyT===t){render(p.text,$('spy-body'),true);$('spy-body').parentElement.scrollTop=0}}).catch(()=>{if(spyT===t)$('spy-body').textContent='載入失敗。'});
}
const rank=ps=>[...ps].sort((a,b)=>(b.win-a.win)||((b.st==='done')-(a.st==='done'))||(a.st==='done'&&b.st==='done'?a.steps-b.steps||a.ms-b.ms:b.steps-a.steps)||(b.me-a.me));
function pcard(p,over){
  const done=p.st==='done';
  return '<div class="pr'+(p.win?' win':'')+'"><h3><span>'+esc(p.name)+(p.me?'（您）':'')+'</span>'+(p.win?'<span class="badge">獲勝</span>':'')+'</h3>'
    +'<div class="n">'+esc(p.steps)+'<small>步</small></div><p class="meta">'+ST[p.st]+(p.st!=='play'?'・'+fmt(p.ms):'')+(p.left&&p.st!=='left'?'・已離開房間':'')+'</p>'
    +(p.path.length?'<ol class="vr">'+p.path.map(x=>'<li>'+esc(x)+'</li>').join('')+(done?'':'<li class="miss">'+esc(R.target.disp)+'（未抵達）</li>')+'</ol>':'<p class="meta">無路線紀錄。</p>')+'</div>';
}
function drawBattle(){
  const m=R,I=me();if(!m||!I)return;
  const over=m.phase==='over',w=m.players.find(p=>p.win),ps=rank(m.players.filter(p=>p.st!=='idle'));
  $('bo-h').textContent=over?(!w?'平手':w.me?'您獲勝':w.name+' 獲勝'):I.st==='done'?'您已抵達終點（'+I.steps+' 步）':I.st==='chk'?'您已抵達終點，正在核對路線…':I.st==='dq'?'您的路線未通過驗證':'您已放棄本局';
  $('bo-sub').textContent=MODE[m.mode]+'・第 '+m.round+' 局・'+m.start.disp+' → '+m.target.disp;
  $('bo-duo').innerHTML=ps.map(p=>pcard(p,over)).join('');
  const live=ps.filter(p=>p.st==='play'&&!p.me),off=over?[]:live.filter(p=>!p.online);
  const chk=ps.filter(p=>p.st==='chk'&&!p.me);
  $('bo-wait').textContent=over?'':live.length?'等候 '+names(live)+' 完成比賽…':chk.length?'正在向維基百科核對 '+names(chk)+' 的路線…':'';
  $('bo-fwrap').innerHTML=off.map(p=>dropBtn(p,'ghost')).join('');$('bo-fwrap').hidden=!off.length;
  $('bo-acts').hidden=!over;
  const nm=u=>{const p=m.players.find(x=>x.uid===u);return p?(p.me?'您':' '+p.name+' '):' — '};
  $('bo-note').textContent=over&&m.next?('按下「再來一局」後，下一局由'+nm(m.next.s)+'指定起點、'+nm(m.next.t)+'指定終點。').replace('、 ','、'):'';
  $('bov').hidden=false;
}
function record(m){
  const I=me();if(!I||I.st==='idle')return;
  const key=rk(m)+'#'+PID,seen=store.get('seen',[]);
  if(seen.includes(key))return;
  seen.unshift(key);store.set('seen',seen.slice(0,30));
  const w=m.players.find(p=>p.win),os=m.players.filter(p=>!p.me&&p.st!=='idle');
  addHist({battle:true,s:m.start.disp,t:m.target.disp,sT:m.start.title,tT:m.target.title,q:[m.start.disp,m.target.disp],steps:I.steps,ms:I.ms,won:I.st==='done',res:!w?'draw':w.me?'win':'lose',winner:w?w.name:'',opp:names(os),mode:m.mode,rules:m.rules,date:today(),path:I.path});
}
function battleText(){
  const m=R,w=m.players.find(p=>p.win),ps=rank(m.players.filter(p=>p.st!=='idle'));
  return '維基百科對戰｜即時對戰（'+MODE[m.mode]+'）\n'+m.start.disp+' → '+m.target.disp+'\n'
    +ps.map((p,i)=>(i+1)+'. '+p.name+'　'+p.steps+' 步・'+fmt(p.ms)+'・'+ST[p.st]+(p.win?'（獲勝）':'')).join('\n')
    +'\n結果：'+(w?w.name+' 獲勝':'平手')+'\n房間連結：'+location.origin+'/?room='+m.code;
}
function drawLobby(){
  const m=R,I=me();
  $('l-code').textContent=m?m.code:NET.code;
  const lob=!m||m.phase==='lobby',host=!!(I&&I.host);
  const chip=p=>{
    const sub=lob?(p.role==='s'?'指定起點':p.role==='t'?'指定終點':''):(p.st==='idle'?ST.idle:p.steps+' 步・'+(p.st==='play'&&p.cur?'位於「'+p.cur.disp+'」':ST[p.st]));
    const tail=lob?'<span class="rd'+(p.ready?' y':'')+'">'+(p.ready?'已準備':'未準備')+'</span>':'';
    const armed=kickArm.uid===p.uid&&Date.now()-kickArm.t<3000;
    const ctl=!host||p.me?'':lob&&!p.online?'<button type="button" class="ghost sm" data-drop="'+esc(p.uid)+'">移除</button>'
      :'<button type="button" class="ghost sm" data-kick="'+esc(p.uid)+'">'+(armed?'確定移出？':'移出')+'</button>';
    return '<div class="pc"><span class="odot'+(p.online?'':' off')+'"></span><span><b>'+esc(p.name)+(p.me?'（您）':'')+(p.host?'<span class="hb">房主</span>':'')+'</b><small>'+esc([sub,p.online?'':'離線'].filter(Boolean).join('・')||'—')+'</small></span>'
      +tail+ctl+'</div>';
  };
  $('l-ps').innerHTML=m?m.players.map(chip).join('')+(m.players.length<2?'<div class="pc empty">等候其他玩家加入…<small>請將邀請連結或房間代碼提供給其他玩家</small></div>':''):'<div class="pc empty">連線中…</div>';
  $('l-count').textContent=m?m.players.length+' / '+m.max+' 人':'';
  for(const k of ['s','t']){
    const inp=$('l-in-'+k),pick=m&&(k==='s'?m.start:m.target),owner=m&&m.players.find(p=>p.role===k),mine=!!(lob&&I&&I.role===k);
    inp.readOnly=!mine;$('l-r-'+k).hidden=!mine;
    $('l-who-'+k).textContent=owner?(owner.me?'・由您指定':'・由 '+owner.name+' 指定'):'';
    inp.placeholder=mine?'請輸入條目或按「隨機」':owner?'等候 '+owner.name+' 指定…':'玩家到齊後將隨機指派出題者';
    const nt=pick?pick.title:'';
    if(!mine&&nt&&inp.dataset.seen!==undefined&&inp.dataset.seen!==nt)landIn(inp);
    inp.dataset.seen=nt;
    if(!mine||document.activeElement!==inp){inp.value=pick?pick.disp:'';inp.dataset.t=nt}
  }
  const mode=m?m.mode:'steps';
  document.querySelectorAll('#l-mode button').forEach(b=>{b.setAttribute('aria-checked',String(b.dataset.m===mode));b.disabled=!lob||!m||!host});
  $('l-mdesc').textContent=mode==='race'?'搶先抵達：各玩家自行進行，用時最短者獲勝。用時不計入條目載入的時間。':'步數少者勝：同步進行，完成一步後須待所有玩家完成同一步，方可進行下一步。最先抵達終點者獲勝；於同一步抵達時，以用時較短者為勝。用時不計入條目載入及等候其他玩家的時間。';
  if(m&&!host)$('l-mdesc').textContent+='勝負方式與規則由房主設定。';
  $('l-back').checked=!!(m&&m.rules.noBack);$('l-find').checked=!m||m.rules.noFind;
  for(const id of ['l-back','l-find'])$(id).disabled=!lob||!m||!host;
  const can=!!(lob&&m&&m.players.length>=2&&m.start&&m.target);
  $('b-ready').disabled=!can;$('b-ready').textContent=I&&I.ready?'取消準備':'準備';$('b-ready').classList.toggle('on',!!(I&&I.ready));
  const wait=m?m.players.filter(p=>!p.ready&&!p.me):[];
  $('lstat').textContent=!m||!I?'正在連線…'
    :m.phase==='play'?'本局進行中，您將於下一局參賽。上方顯示各玩家的即時進度。'
    :m.phase==='over'?'本局已結束。'
    :m.players.length<2?'等候其他玩家加入。房間代碼：'+m.code+'。'
    :!m.start||!m.target?'等候出題者指定起點與終點。變更題目或規則將取消所有玩家的準備狀態。'
    :m.start.id===m.target.id?'起點與終點為同一條目，請出題者重新指定。'
    :I.ready&&wait.length?'等候 '+names(wait)+' 準備。'
    :!I.ready&&!wait.length?'其他玩家均已準備，請按「準備」。'
    :!I.ready?'所有玩家按下「準備」後即開始倒數。':'';
}
async function commitPick(){
  const I=me();if(!R||R.phase!=='lobby'||!I||!I.role)return;
  const inp=$('l-in-'+I.role),dice=$('l-r-'+I.role),v=inp.value.trim();if(!v)return;
  const rolling=()=>dice.getAttribute('aria-busy')==='true';
  if(rolling())return;
  const cur=I.role==='s'?R.start:R.target;
  if(cur&&(inp.dataset.t?inp.dataset.t===cur.title:v===cur.disp))return;
  const WAIT='正在確認條目…';lmsg(WAIT);
  const stale=()=>rolling()||inp.value.trim()!==v;
  try{const pg=await resolve(inp.dataset.t||v);if(stale()){if($('lmsg').textContent===WAIT)lmsg('');return}inp.value=pg.disp;inp.dataset.t=pg.title;send({t:'pick',page:pg});lmsg('')}
  catch(e){if(!stale())lmsg(e.message);else if($('lmsg').textContent===WAIT)lmsg('')}
}
function randomPick(k){
  lmsg('');const inp=$('l-in-'+k);
  return roll($('l-r-'+k),[inp],async()=>{
    const ts=await randomTitles(12);
    const [pg,tw]=await Promise.all([resolve(ts[0]),toTW(ts.slice(1))]);
    return{finals:[pg],pool:tw};
  },([pg])=>{inp.value=pg.disp;inp.dataset.t=pg.title;inp.dataset.seen=pg.title;send({t:'pick',page:pg})},e=>lmsg('抽選失敗：'+e.message));
}

/* ---------- room chat ---------- */
/* the server sends the recent history on every (re)connect ({list}) and each new message on its own ({m}) */
const CHAT={list:[],unread:0,uid:''};
const hhmm=t=>{const d=new Date(t);return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
function drawChat(){
  const l=$('chat-l'),atEnd=l.scrollHeight-l.scrollTop-l.clientHeight<40;
  l.innerHTML=CHAT.list.length?CHAT.list.map(c=>{const mine=c.u===CHAT.uid;
    return '<li'+(mine?' class="me"':'')+'><small>'+(mine?'您':esc(c.name))+'・'+hhmm(c.at)+'</small><span>'+esc(c.text)+'</span></li>'}).join('')
    :'<li class="empty">尚無訊息，可於此與房內玩家交談。</li>';
  if(atEnd)l.scrollTop=l.scrollHeight;
  $('chat-n').hidden=!CHAT.unread;$('chat-n').textContent=CHAT.unread>99?'99+':String(CHAT.unread);
  $('chat-b').setAttribute('aria-label',CHAT.unread?'聊天（'+CHAT.unread+' 則未讀）':'聊天');
}
function onChat(m){
  if(Array.isArray(m.list))CHAT.list=m.list;
  else if(m.m&&!CHAT.list.some(c=>c.n===m.m.n)){CHAT.list=CHAT.list.concat(m.m).slice(-60);if(m.m.u!==CHAT.uid&&$('chat-p').hidden)CHAT.unread++}
  drawChat();
}
function chatOpen(on){
  $('chat-p').hidden=!on;$('chat-b').setAttribute('aria-expanded',String(on));
  if(on){CHAT.unread=0;drawChat();$('chat-l').scrollTop=$('chat-l').scrollHeight;$('chat-in').focus()}
}
function chatSend(){
  const inp=$('chat-in'),t=inp.value.trim();if(!t)return;
  if(!(NET.ws&&NET.ws.readyState===1)){toast('目前未與房間連線，訊息無法送出。');return}
  send({t:'chat',text:t});inp.value='';
}

/* ---------- events ---------- */
$('tab-b').addEventListener('click',()=>tab('b'));
$('tab-s').addEventListener('click',()=>tab('s'));
$('b-create').addEventListener('click',()=>enterRoom(newCode(),true));
$('b-join').addEventListener('click',()=>enterRoom($('in-code').value,false));
$('in-code').addEventListener('keydown',e=>{if(e.key==='Enter')enterRoom($('in-code').value,false)});
$('in-name').addEventListener('keydown',e=>{if(e.key==='Enter'){if($('in-code').value.trim())enterRoom($('in-code').value,false);else enterRoom(newCode(),true)}});
suggest($('in-s'),$('sug-s'),start);suggest($('in-t'),$('sug-t'),start);
suggest($('l-in-s'),$('sug-ls'),commitPick,commitPick);suggest($('l-in-t'),$('sug-lt'),commitPick,commitPick);
for(const k of ['s','t']){$('l-in-'+k).addEventListener('blur',()=>setTimeout(commitPick,200));$('l-r-'+k).addEventListener('click',()=>randomPick(k))}
$('l-mode').addEventListener('click',e=>{const b=e.target.closest('button');if(b&&!b.disabled)send({t:'opts',mode:b.dataset.m})});
for(const id of ['l-back','l-find'])$(id).addEventListener('change',()=>send({t:'opts',rules:{noBack:$('l-back').checked,noFind:$('l-find').checked}}));
$('b-ready').addEventListener('click',async()=>{const I=me();if(!I)return;if(!I.ready)await commitPick();send({t:'ready',v:!I.ready})});
$('b-code').addEventListener('click',()=>copy(R?R.code:NET.code,'已複製房間代碼。'));
$('b-invite').addEventListener('click',()=>{const c=R?R.code:NET.code;copy('誠摯邀請您參加維基百科對戰。\n房間代碼：'+c+'\n'+location.origin+'/?room='+c,'已複製邀請連結。')});
$('b-leave').addEventListener('click',()=>leaveRoom(false));
$('bo-again').addEventListener('click',()=>send({t:'again'}));
$('bo-leave').addEventListener('click',()=>leaveRoom(false));
$('bo-copy').addEventListener('click',()=>{if(R)copy(battleText(),'已複製戰報。')});
document.addEventListener('click',e=>{const b=e.target.closest('[data-drop]');if(b)send({t:'drop',uid:b.dataset.drop})});
/* the host removes a player in two clicks: the first arms the button for 3 seconds */
let kickArm={uid:'',t:0};
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-kick]');if(!b)return;
  const uid=b.dataset.kick;
  if(kickArm.uid===uid&&Date.now()-kickArm.t<3000){kickArm={uid:'',t:0};send({t:'kick',uid});return}
  kickArm={uid,t:Date.now()};drawLobby();setTimeout(()=>{if(kickArm.uid===uid&&Date.now()-kickArm.t>=3000)drawLobby()},3100);
});
$('b-rand').addEventListener('click',randomize);
/* light / dark: theme.js applies it; the whole page cross-fades where View Transitions exist */
document.querySelectorAll('.theme-b').forEach(b=>b.addEventListener('click',()=>{
  if(!window.wrTheme)return;
  if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.startViewTransition(()=>wrTheme.toggle());
  else wrTheme.toggle();
}));
$('chat-b').addEventListener('click',()=>chatOpen($('chat-p').hidden));
$('chat-x').addEventListener('click',()=>{chatOpen(false);$('chat-b').focus()});
$('chat-send').addEventListener('click',chatSend);
/* Enter sends, except while an input method is still composing (Chinese input confirms candidates with Enter) */
$('chat-in').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();chatSend()}
  else if(e.key==='Escape'){e.stopPropagation();chatOpen(false);$('chat-b').focus()}
});
$('b-swap').addEventListener('click',()=>{const a=$('in-s'),b=$('in-t');[a.value,b.value]=[b.value,a.value];[a.dataset.t,b.dataset.t]=[b.dataset.t,a.dataset.t]});
$('b-go').addEventListener('click',start);
/* clearing the history takes two clicks, like removing a player: the first arms the button for 3 seconds */
let hArm=0;
$('b-hclear').addEventListener('click',()=>{
  const b=$('b-hclear');
  if(Date.now()-hArm<3000){hArm=0;b.textContent='清除紀錄';store.set('hist',[]);drawHist();toast('已清除近期戰績。');return}
  hArm=Date.now();b.textContent='確定清除？';
  setTimeout(()=>{if(hArm&&Date.now()-hArm>=3000){hArm=0;b.textContent='清除紀錄'}},3100);
});
$('hist').addEventListener('click',e=>{
  const b=e.target.closest('.hi');if(!b)return;const r=store.get('hist',[])[+b.dataset.i];if(!r)return;
  tab('s');setIn('in-s',r.q?r.q[0]:r.s,r.sT);setIn('in-t',r.q?r.q[1]:r.t,r.tT);
  window.scrollTo({top:0,behavior:'smooth'});msg('已帶入「'+r.s+' → '+r.t+'」，請按「開始練習」。');
});
$('a-body').addEventListener('click',e=>{
  const a=e.target.closest('a');if(!a)return;e.preventDefault();
  if(a.dataset.go){if(!G.loading&&!G.over&&!lockstep())a.classList.add('hit');go(a.dataset.go,{label:a.textContent.trim().slice(0,40)}).then(()=>a.classList.remove('hit'))}
  else if(a.dataset.hash){let id=a.dataset.hash;try{id=decodeURIComponent(id)}catch{}const el=$('a-body').querySelector('#'+CSS.escape(id));if(el)el.scrollIntoView({block:'start'})}
});
$('a-body').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('a[role=link]')){e.preventDefault();e.target.click()}});
$('p-opp').addEventListener('click',()=>{$('spy').hidden=!$('spy').hidden;if(!$('spy').hidden){spyT='';drawSpy()}});
$('spy-x').addEventListener('click',()=>{$('spy').hidden=true});
$('spy-p').addEventListener('click',e=>{const b=e.target.closest('[data-u]');if(b){spyU=b.dataset.u;spyT='';drawSpy()}});
$('b-tgt').addEventListener('click',()=>{const pk=$('peek');pk.hidden=!pk.hidden;$('b-tgt').setAttribute('aria-expanded',String(!pk.hidden))});
$('b-back').addEventListener('click',()=>{
  if(G.over||G.loading||G.rules.noBack||G.hist.length<2)return;
  const popped=G.hist.pop();
  go(G.hist[G.hist.length-1].title,{back:true,label:G.hist[G.hist.length-1].disp}).then(ok=>{if(!ok)G.hist.push(popped)});
});
let quitArm=0;
$('b-quit').addEventListener('click',()=>{
  if(G.over)return;
  if(Date.now()-quitArm<3000){finish(false);return}
  quitArm=Date.now();$('b-quit').textContent='確定放棄？';
  setTimeout(()=>{if(!G.over)$('b-quit').textContent='放棄'},3000);
});
$('d-copy').addEventListener('click',()=>copy(shareText(),'已複製成績。'));
$('d-again').addEventListener('click',()=>{$('ov').hidden=true;setIn('in-s',G.q[0],G.s.title);setIn('in-t',G.q[1],G.t.title);show('setup');tab('s');start()});
$('d-new').addEventListener('click',()=>{$('ov').hidden=true;show('setup');tab('s');randomize()});
document.addEventListener('keydown',e=>{
  if(!$('play').hidden&&!G.over&&G.rules&&G.rules.noFind&&(((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f')||e.key==='F3')){e.preventDefault();toast('本局禁用頁內搜尋。')}
  if(e.key==='Escape'&&!$('spy').hidden){$('spy').hidden=true;return}
  if(e.key==='Escape'&&!$('ov').hidden){$('ov').hidden=true;show('setup')}
});

/* ---------- boot ---------- */
$('draw').addEventListener('click',closeDraw);
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDraw()});
{
  const sp=$('splash'),loaded=new Promise(r=>document.readyState==='complete'?r():addEventListener('load',r,{once:true}));
  Promise.race([Promise.all([loaded,document.fonts?document.fonts.ready:0,sleep(Math.max(0,1700-performance.now()))]),sleep(5000)])
    .then(()=>{sp.classList.add('bye');setTimeout(()=>sp.remove(),600)});
}
/* a tab restored from cache may run an old build: reload when the server has a newer one (never mid-round) */
const BUILD='20261205112922';
async function checkBuild(){
  try{
    const v=(await (await fetch('/version.txt',{cache:'no-store'})).text()).trim();
    if(/^\d+$/.test(v)&&v!==BUILD&&G.over&&tabStore.get('reloadFor')!==v){tabStore.set('reloadFor',v);location.reload()}
  }catch{}
}
checkBuild();
addEventListener('pageshow',e=>{if(e.persisted)checkBuild()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkBuild()});
PID=tabStore.get('pid')||(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2));
tabStore.set('pid',PID);
NAME=store.get('name','');$('in-name').value=NAME;
const RU=store.get('rules',{noBack:false,noFind:true});
$('r-back').checked=!!RU.noBack;$('r-find').checked=RU.noFind!==false;
const qs=new URLSearchParams(location.search);
show('setup');
if(qs.get('room')){
  const c=qs.get('room').toUpperCase();tab('b');$('in-code').value=c;
  if(NAME)enterRoom(c,false);else{bmsg('您受邀加入房間 '+c+'，請輸入暱稱後按「加入」。');$('in-name').focus()}
}else if(qs.get('s')&&qs.get('t')){
  const s=qs.get('s'),t=qs.get('t');tab('s');setIn('in-s',s,s);setIn('in-t',t,t);
  toTW([s,t]).then(tw=>{$('in-s').value=tw[0];$('in-t').value=tw[1]});
  msg('此為其他玩家分享的題目，請按「開始練習」。');
}else{tab(store.get('tab','b'));randomize()}
}
