// 宣纸墨韵 (Washi) runtime hook — compiled into THEME_HOOKS["washi"] = function(ctx) { ... }
// Home: a Ma Yuan one-corner landscape rendered live behind the UI by the shared scene engine
// (runtime/24-live-scene.js). Light mode is ink on xuan paper; dark mode is gold on indigo-dyed paper whose gold
// flakes catch the cursor light. Mist drifts and parts around the cursor; river lines flow.
// Composer: a small ink-plum crest; greeting: a cinnabar seal host attribute styled by base.css.

const SVG_NS = 'http://www.w3.org/2000/svg';
const CREST_ID = 'ag-washi-composer-crest';
const SEAL_ATTR = 'data-ag-washi-seal-host';
const CREST_W = 108;
const CREST_H = 36;

const COMPOSER_SELECTOR = '#antigravity\\.agentSidePanelInputBox, [id="antigravity.agentSidePanelInputBox"], .surface-composer';
const COMPOSER_POPOVER_SELECTOR = '[role="listbox"], [role="menu"], [class*="bottom-full"], [data-radix-popper-content-wrapper], .bg-popover';

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const rootEl = safeCtx.root || (typeof document !== 'undefined' ? document.documentElement : null);
const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
const isPlugin = Boolean(safeCtx.isPluginFrame) || Boolean(rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin');

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let crestEl = null;
let crestRefs = null;
let sealHost = null;
let composerEl = null;
let composerObserver = null;
let lastCrestKey = '';
let sceneApi = null;

const CREST_PALETTES = {
  dark: {
    twig: '#7B7880',
    twigHighlight: '#B8B3AA',
    petal: '#F25C3B',
    petalInner: '#F7966B',
    bud: '#D94626',
    stamen: '#F2BE42'
  },
  light: {
    twig: '#38332D',
    twigHighlight: '#7A7267',
    petal: '#D93E1E',
    petalInner: '#ED6A47',
    bud: '#B83014',
    stamen: '#C98A14'
  }
};

function svgEl(tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i++) {
      node.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return node;
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  try {
    if (win && typeof win.getComputedStyle === 'function') {
      const cs = win.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
        return false;
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && r.width === 0 && r.height === 0) return false;
    }
  } catch (e) {}
  return true;
}

function findComposerElement() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  try {
    const found = doc.querySelector(COMPOSER_SELECTOR);
    if (found && isElementVisible(found)) return found;
  } catch (e) {}
  return null;
}

function hasOpenComposerPopover(composer) {
  if (!composer || typeof composer.querySelectorAll !== 'function') return false;
  try {
    const pops = composer.querySelectorAll(COMPOSER_POPOVER_SELECTOR);
    for (let i = 0; i < pops.length; i++) {
      if (isElementVisible(pops[i])) return true;
    }
  } catch (e) {}
  return false;
}


function buildFivePetalFlower(cx, cy, r, rotDeg, petalEls, innerEls, stamenEls) {
  const g = svgEl('g', {
    transform: 'translate(' + cx + ' ' + cy + ') rotate(' + rotDeg + ')'
  });
  for (let i = 0; i < 5; i++) {
    const ang = (i * 72 * Math.PI) / 180;
    const px = (Math.cos(ang) * r * 0.62).toFixed(2);
    const py = (Math.sin(ang) * r * 0.62).toFixed(2);
    const petal = svgEl('ellipse', {
      cx: px,
      cy: py,
      rx: (r * 0.48).toFixed(2),
      ry: (r * 0.40).toFixed(2),
      transform: 'rotate(' + (i * 72) + ' ' + px + ' ' + py + ')',
      opacity: i % 2 === 0 ? '0.94' : '0.80'
    });
    if (i % 2 === 0) petalEls.push(petal);
    else innerEls.push(petal);
    g.appendChild(petal);
  }
  const core = svgEl('circle', { cx: '0', cy: '0', r: (r * 0.24).toFixed(2) });
  stamenEls.push(core);
  g.appendChild(core);
  return g;
}

function buildComposerCrest() {
  const wrap = doc.createElement('div');
  wrap.id = CREST_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('data-ag-icon-ignore', 'true');
  wrap.setAttribute('data-mode', currentMode);
  wrap.setAttribute('data-visible', 'false');

  const svg = svgEl('svg', {
    viewBox: '0 0 108 36',
    width: String(CREST_W),
    height: String(CREST_H),
    fill: 'none',
    'aria-hidden': 'true',
    'data-ag-scene-bg': 'true',
    'data-ag-icon-ignore': 'true',
    focusable: 'false'
  });

  // Gnarled Song ink-plum twig hugging the top-right outer bevel of the composer
  const twigMain = svgEl('path', {
    d: 'M102 33.5 C91 27.5 83 25 72 24.2 C61 23.4 53 20.2 42 20.8 C32 21.3 24 18.8 14 19.6 M76 24.4 C70 19.4 64 15.2 55 12.6 M90 27 C93 21.5 96 17.5 98 13.5 M46 20.6 C41 16.5 38 14.2 33 13',
    'stroke-width': '1.85',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  });
  const twigFine = svgEl('path', {
    d: 'M100 32.4 C90 26.8 82 24.2 72 23.5 C61 22.7 53 19.6 42 20.1',
    'stroke-width': '0.7',
    'stroke-linecap': 'round',
    opacity: '0.55'
  });
  svg.appendChild(twigMain);
  svg.appendChild(twigFine);

  const petalEls = [];
  const innerEls = [];
  const stamenEls = [];
  const budEls = [];

  // Exactly 3 sculpted five-petal vermilion blossoms along the twig
  svg.appendChild(buildFivePetalFlower(54, 12.2, 4.9, 14, petalEls, innerEls, stamenEls));
  svg.appendChild(buildFivePetalFlower(88.5, 16.2, 4.3, -22, petalEls, innerEls, stamenEls));
  svg.appendChild(buildFivePetalFlower(24.5, 18.2, 3.7, 32, petalEls, innerEls, stamenEls));

  // Two delicate unopened buds
  const bud1 = svgEl('circle', { cx: '72.5', cy: '18.2', r: '1.55' });
  const bud2 = svgEl('circle', { cx: '35.5', cy: '13.2', r: '1.35' });
  budEls.push(bud1, bud2);
  svg.appendChild(bud1);
  svg.appendChild(bud2);

  wrap.appendChild(svg);

  crestRefs = {
    twigMain,
    twigFine,
    petalEls,
    innerEls,
    stamenEls,
    budEls
  };
  applyCrestPalette(currentMode);
  return wrap;
}

function applyCrestPalette(mode) {
  if (!crestRefs) return;
  const p = mode === 'dark' ? CREST_PALETTES.dark : CREST_PALETTES.light;
  crestRefs.twigMain.setAttribute('stroke', p.twig);
  crestRefs.twigFine.setAttribute('stroke', p.twigHighlight);
  for (let i = 0; i < crestRefs.petalEls.length; i++) {
    crestRefs.petalEls[i].setAttribute('fill', p.petal);
  }
  for (let i = 0; i < crestRefs.innerEls.length; i++) {
    crestRefs.innerEls[i].setAttribute('fill', p.petalInner);
  }
  for (let i = 0; i < crestRefs.stamenEls.length; i++) {
    crestRefs.stamenEls[i].setAttribute('fill', p.stamen);
  }
  for (let i = 0; i < crestRefs.budEls.length; i++) {
    crestRefs.budEls[i].setAttribute('fill', p.bud);
  }
}

function clearSealHost() {
  if (sealHost) {
    try { sealHost.removeAttribute(SEAL_ATTR); } catch (e) {}
    sealHost = null;
  }
  try {
    if (doc && typeof doc.querySelectorAll === 'function') {
      const stale = doc.querySelectorAll('[' + SEAL_ATTR + ']');
      for (let i = 0; i < stale.length; i++) {
        stale[i].removeAttribute(SEAL_ATTR);
      }
    }
  } catch (e) {}
}

function syncHeroSeal() {
  if (!isMounted() || isPlugin || !doc || doc.hidden) return;
  if (sealHost && sealHost.isConnected) return;
  if (sealHost && !sealHost.isConnected) {
    sealHost = null;
  }
  try {
    const greeting = doc.querySelector('[data-testid="home-greeting"]');
    if (!greeting) return;
    const target = greeting.matches('h1, h2, h3, p, span')
      ? greeting
      : greeting.querySelector('h1, h2') || greeting;
    if (!target) return;
    target.setAttribute(SEAL_ATTR, '1');
    sealHost = target;
  } catch (e) {}
}

function syncComposerCrest(hole, studioOpen, composer) {
  if (!crestEl) return;
  if (hole) {
    crestEl.setAttribute('data-visible', 'false');
    crestEl.style.display = 'none';
    return;
  }
  crestEl.style.display = '';

  if (studioOpen || !composer || hasOpenComposerPopover(composer)) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  let rect = null;
  try {
    if (typeof composer.getBoundingClientRect === 'function') {
      rect = composer.getBoundingClientRect();
    }
  } catch (e) {}

  if (!rect || rect.width < 180 || rect.height < 24 || rect.top < 26) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  const vw = win ? win.innerWidth : 0;
  if (vw > 0 && rect.right > vw + 12) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  const x = Math.round(rect.right - CREST_W + 2);
  const y = Math.round(rect.top - 26);
  const crestKey = x + ',' + y;
  if (crestKey !== lastCrestKey) {
    lastCrestKey = crestKey;
    crestEl.style.setProperty('--ag-washi-crest-x', x + 'px');
    crestEl.style.setProperty('--ag-washi-crest-y', y + 'px');
  }
  crestEl.setAttribute('data-visible', 'true');
}

function isMounted() {
  return Boolean(sceneApi && sceneApi.isMounted());
}

function ensureCrest() {
  const hostBody = doc && doc.body;
  if (!hostBody) return;
  if (!crestEl) crestEl = buildComposerCrest();
  crestEl.setAttribute('data-mode', currentMode);
  if (crestEl.parentNode !== hostBody) hostBody.appendChild(crestEl);
}

function bindComposer(next) {
  if (composerEl === next) return;
  if (composerObserver && composerEl) {
    try { composerObserver.unobserve(composerEl); } catch (e) {}
  }
  composerEl = next;
  if (!composerEl || typeof ResizeObserver === 'undefined') return;
  if (!composerObserver) {
    try {
      composerObserver = new ResizeObserver(function () {
        if (sceneApi) sceneApi.requestSync();
      });
    } catch (e) {
      composerObserver = null;
    }
  }
  if (composerObserver) {
    try { composerObserver.observe(composerEl); } catch (e) {}
  }
}

function clearExtras() {
  if (composerObserver) {
    try { composerObserver.disconnect(); } catch (e) {}
    composerObserver = null;
  }
  composerEl = null;
  lastCrestKey = '';
  clearSealHost();
  if (crestEl) {
    try { crestEl.remove(); } catch (e) {}
    crestEl = null;
  }
  crestRefs = null;
}

// ---- Live scene -------------------------------------------------------------------------------------------

function buildScroll(W, H, dpr, mode, kit) {
  const rng = kit.rng, noise2 = kit.noise2, mk = kit.canvas, cl = kit.cl, gray = kit.gray, poly = kit.poly, resample = kit.resample;
  const night = mode === 'dark';
  const rnd=rng(41), u=H/100, X=x=>x*W, Y=y=>y*H;
  const paper=mk(W,H), line=mk(W,H), wash=mk(W,H), seal=mk(W,H);
  const p=paper.getContext('2d'); p.fillStyle='rgb(128,128,128)'; p.fillRect(0,0,W,H); p.lineCap='round';
  const nf=Math.round(W*H/(70*dpr*dpr));
  for(let i=0;i<nf;i++){ const x=rnd()*W, y=rnd()*H, an=rnd()*Math.PI*2, len=(1+rnd()*5)*u, b=(rnd()-.5)*len*.6;
    const v=cl(128+(rnd()<.55?1:-1)*(18+rnd()*40)); p.strokeStyle=`rgba(${v},${v},${v},${.25+rnd()*.45})`; p.lineWidth=(.3+rnd()*.6)*dpr;
    const ex=x+Math.cos(an)*len, ey=y+Math.sin(an)*len; p.beginPath(); p.moveTo(x,y);
    p.quadraticCurveTo((x+ex)/2-Math.sin(an)*b,(y+ey)/2+Math.cos(an)*b,ex,ey); p.stroke(); }
  const L=line.getContext('2d'), Wc=wash.getContext('2d'), S=seal.getContext('2d');
  for(const c of [L,Wc,S]){ c.fillStyle='#000'; c.fillRect(0,0,W,H); c.lineCap='round'; c.lineJoin='round'; }
  function vline(ctx,pts,w0,w1,val,dry,seed){ for(let i=0;i<pts.length-1;i++){ const a=pts[i], b=pts[i+1], n=noise2(i*.21,seed);
      if(dry&&noise2(i*.55,seed+9)>.74) continue;
      ctx.strokeStyle=gray(val*(.75+.25*n)); ctx.lineWidth=w0+(w1-w0)*n; ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); ctx.stroke(); } }

  const rockV=[[-.02,.37],[.04,.335],[.08,.355],[.12,.33],[.165,.375],[.205,.405],[.235,.47],[.215,.535],[.245,.60],[.29,.67],[.325,.78],[.35,.90],[.365,1.03],[-.02,1.03]];
  const rock=[];
  for(let i=0;i<rockV.length;i++){ const A=rockV[i], B=rockV[(i+1)%rockV.length], n=i>=rockV.length-2?1:4;
    for(let k=0;k<n;k++){ const t=k/n, jj=k?1:0; rock.push([X(A[0]+(B[0]-A[0])*t)+(rnd()-.5)*1.4*u*jj, Y(A[1]+(B[1]-A[1])*t)+(rnd()-.5)*1.4*u*jj]); } }
  const ridge=rock.slice(0,(rockV.length-2)*4+1);
  const rockPath=new Path2D(); rock.forEach((q,i)=>i?rockPath.lineTo(q[0],q[1]):rockPath.moveTo(q[0],q[1])); rockPath.closePath();

  Wc.save(); Wc.clip(rockPath);
  Wc.fillStyle=gray(night?.50:.15); Wc.fillRect(0,0,W,H);
  const facets=[];
  for(let i=0;i<9;i++){ const s=ridge[3+Math.floor(rnd()*(ridge.length-8))]; let ang=Math.PI/2+(rnd()-.35)*.6, x=s[0], y=s[1]+.6*u; const len=(12+rnd()*26)*u, pts=[[x,y]];
    for(let k=0;k<5;k++){ ang+=(rnd()-.5)*.35; x+=Math.cos(ang)*len/5; y+=Math.sin(ang)*len/5; pts.push([x,y]); } facets.push(pts); }
  Wc.globalCompositeOperation='lighter'; Wc.filter=`blur(${1.8*u}px)`;
  for(const f of facets){ Wc.strokeStyle=gray(night?.16:.13); Wc.lineWidth=3.2*u; Wc.beginPath(); f.forEach((q,i)=>i?Wc.lineTo(q[0]+1.8*u,q[1]):Wc.moveTo(q[0]+1.8*u,q[1])); Wc.stroke(); }
  Wc.strokeStyle=gray(night?.14:.12); Wc.lineWidth=4*u; Wc.beginPath(); ridge.forEach((q,i)=>i?Wc.lineTo(q[0],q[1]+1.6*u):Wc.moveTo(q[0],q[1]+1.6*u)); Wc.stroke();
  Wc.filter='none'; Wc.globalCompositeOperation='multiply';
  const fg=Wc.createLinearGradient(0,Y(.6),0,Y(.98)); fg.addColorStop(0,'#fff'); fg.addColorStop(1,night?'#888':'#2a2a2a'); Wc.fillStyle=fg; Wc.fillRect(0,Y(.6),W,H);
  Wc.globalCompositeOperation='source-over'; Wc.restore();

  vline(L,resample(ridge.filter(q=>q[1]<Y(.86)),.8*u,.18*u,rnd),night?.7*dpr:.35*u,night?1.3*dpr:1.5*u,night?.85:.92,!night,3.1);
  for(let i=0;i<facets.length;i++) vline(L,resample(facets[i],.8*u,.2*u,rnd),night?.45*dpr:.2*u,night?.85*dpr:.75*u,night?.5:.68,true,7+i);

  L.globalCompositeOperation='lighten';
  function dry(x,y,ang,len,wid,val){
    const nb=night?5:8, ca=Math.cos(ang), sa=Math.sin(ang), nx=-sa, ny=ca, bend=(rnd()-.5)*.25*len;
    for(let i=0;i<nb;i++){ const off=(i/(nb-1)-.5)*wid+(rnd()-.5)*wid/nb, lim=.4+rnd()*.6;
      for(let k=0;k<6;k++){ const t0=k/6, t1=(k+1)/6; if(t1>lim) break; if(rnd()<.14) continue;
        const b0=bend*t0*t0, b1=bend*t1*t1;
        L.strokeStyle=gray(val*(1-t0*.7)*(.75+rnd()*.25)); L.lineWidth=wid/nb*(1.25-.7*t0)*(.7+rnd()*.6);
        L.beginPath(); L.moveTo(x+ca*len*t0+nx*(off+b0),y+sa*len*t0+ny*(off+b0)); L.lineTo(x+ca*len*t1+nx*(off+b1),y+sa*len*t1+ny*(off+b1)); L.stroke(); } }
  }
  const axes=[];
  for(const f of facets) for(let k=0;k<(night?3:4);k++){ const i=Math.floor(rnd()*(f.length-1)), t=rnd(), A=f[i], B=f[i+1]; axes.push([A[0]+(B[0]-A[0])*t+(.5+rnd()*2.5)*u, A[1]+(B[1]-A[1])*t]); }
  for(let k=0;k<(night?7:10);k++){ const r=ridge[2+Math.floor(rnd()*(ridge.length-6))]; axes.push([r[0]+rnd()*2*u, r[1]+(1+rnd()*3)*u]); }
  for(const [x,y] of axes){ if(!L.isPointInPath(rockPath,x,y)) continue;
    const an=Math.PI/2+.55+(rnd()-.5)*.5, len=(5+rnd()*6)*u, wid=(2.2+rnd()*2)*u;
    if(!night){ Wc.save(); Wc.clip(rockPath); Wc.globalCompositeOperation='lighter'; Wc.filter=`blur(${1.2*u}px)`; Wc.strokeStyle=gray(.10); Wc.lineWidth=wid*1.3;
      Wc.beginPath(); Wc.moveTo(x,y); Wc.lineTo(x+Math.cos(an)*len*.8,y+Math.sin(an)*len*.8); Wc.stroke(); Wc.restore(); }
    dry(x,y,an,len,night?wid*.6:wid,night?.13+rnd()*.12:.45+rnd()*.4); }

  const trunk=[[.205,.405],[.222,.386],[.245,.364],[.272,.353],[.298,.350],[.322,.357]].map(q=>[X(q[0]),Y(q[1])]);
  const tp=resample(trunk,.6*u,.12*u,rnd);
  for(let i=0;i<tp.length-1;i++){ const t=i/(tp.length-1), w=(1.3-.95*t)*u, a=tp[i], b=tp[i+1];
    if(night){ const dx=b[0]-a[0], dy=b[1]-a[1], d=Math.hypot(dx,dy)||1, nx=-dy/d*w/2, ny=dx/d*w/2; L.strokeStyle=gray(.75); L.lineWidth=.5*dpr;
      for(const s of [1,-1]){ L.beginPath(); L.moveTo(a[0]+nx*s,a[1]+ny*s); L.lineTo(b[0]+nx*s,b[1]+ny*s); L.stroke(); } }
    else { L.strokeStyle=gray(.9); L.lineWidth=w; L.beginPath(); L.moveTo(a[0],a[1]); L.lineTo(b[0],b[1]); L.stroke(); } }
  const twig=[[.245,.364],[.258,.338],[.272,.326]].map(q=>[X(q[0]),Y(q[1])]);
  vline(L,resample(twig,.6*u,.1*u,rnd),night?.5*dpr:.25*u,night?.7*dpr:.5*u,night?.7:.85,false,21);
  for(const [cx,cy] of [[.242,.349],[.270,.339],[.298,.338],[.322,.350],[.273,.322]]){ const x0=X(cx), y0=Y(cy);
    for(let k=0;k<20;k++){ const an=-Math.PI-.25+(Math.PI+.5)*k/19+(rnd()-.5)*.08, len=(1.5+rnd()*.8)*u;
      L.strokeStyle=gray(night?.62:.82); L.lineWidth=night?.45*dpr:.16*u; L.beginPath(); L.moveTo(x0,y0); L.lineTo(x0+Math.cos(an)*len,y0+Math.sin(an)*len); L.stroke(); } }

  function hill(peaks,seed){ const pts=[]; for(let x=.40;x<=1.03;x+=.003){ let y=.70; for(const [px,ph,pw,sh] of peaks){ const t=Math.abs(x-px)/pw; if(t<1){ const bmp=Math.pow(.5+.5*Math.cos(Math.PI*t),sh); y=Math.min(y,.70-ph*bmp); } } y+=(noise2(x*22,seed)-.5)*.010+(noise2(x*85,seed+4)-.5)*.003; pts.push([X(x),Y(y)]); } return pts; }
  const far=hill([[.58,.065,.13,1.2],[.77,.092,.15,1.5],[.93,.075,.12,1.3]],2.2), near=hill([[.50,.03,.09,1.1],[.63,.058,.11,1.6],[.72,.04,.07,1.3],[.87,.07,.12,1.8],[.98,.045,.08,1.2]],5.6);
  for(const [pts,dv,lv] of [[far,night?.22:.07,.26],[near,night?.34:.13,.45]]){
    Wc.filter=`blur(${.35*u}px)`; Wc.fillStyle=gray(dv); poly(Wc,[...pts,[X(1.03),Y(.73)],[X(.40),Y(.73)]]); Wc.fill(); Wc.filter='none';
    if(night) for(let i=0;i<pts.length-1;i++){ const f=Math.max(0,Math.min(1,(noise2(i*.025,lv*10)-.32)*3)); if(f<=0) continue; L.strokeStyle=gray(lv*f); L.lineWidth=.55*dpr; L.beginPath(); L.moveTo(pts[i][0],pts[i][1]); L.lineTo(pts[i+1][0],pts[i+1][1]); L.stroke(); } }
  Wc.globalCompositeOperation='multiply'; const hg=Wc.createLinearGradient(0,Y(.60),0,Y(.71)); hg.addColorStop(0,'#fff'); hg.addColorStop(1,'#444');
  Wc.fillStyle=hg; Wc.fillRect(X(.38),Y(.60),W,Y(.13)); Wc.globalCompositeOperation='source-over';

  if(night){ L.fillStyle=gray(.06); L.beginPath(); L.arc(X(.80),Y(.22),4.2*u,0,Math.PI*2); L.fill(); L.strokeStyle=gray(.8); L.lineWidth=.8*dpr; L.stroke(); }

  const fs=Math.round(2.6*u), ix=X(.935), iy=Y(.10);
  L.font=`${fs}px "Songti SC","STSong","Noto Serif CJK SC",serif`; L.textAlign='center'; L.textBaseline='top'; L.fillStyle=gray(night?.62:.75);
  [...'溪山无尽'].forEach((ch,i)=>L.fillText(ch,ix,iy+i*fs*1.22));
  const sw=2.9*u, sh=5.2*u, sx=ix-sw/2, sy=iy+4*fs*1.22+1.2*u, jr=()=>(rnd()-.5)*.25*u;
  S.fillStyle='#fff'; poly(S,[[sx+jr(),sy+jr()],[sx+sw+jr(),sy+jr()],[sx+sw+jr(),sy+sh+jr()],[sx+jr(),sy+sh+jr()]]); S.fill();
  S.fillStyle='#000'; S.font=`bold ${Math.round(sw*.74)}px "Songti SC","STSong",serif`; S.textAlign='center'; S.textBaseline='middle';
  S.fillText('墨',ix,sy+sh*.28); S.fillText('韵',ix,sy+sh*.72);
  for(let k=0;k<40;k++){ S.beginPath(); S.arc(sx+rnd()*sw,sy+rnd()*sh,(.08+rnd()*.2)*u,0,Math.PI*2); S.fill(); }
  return { tex:{ uPaper:paper, uLine:line, uWash:wash, uSeal:seal } };
}


var SCROLL_FRAGMENT = [
  'uniform sampler2D uPaper; uniform sampler2D uLine; uniform sampler2D uWash; uniform sampler2D uSeal;',
  'void main(){',
  '  vec2 R=uRes/uDpr, P=gl_FragCoord.xy/uDpr, uv=vUv, px=1./uRes; float asp=R.x/R.y, t=uTime;',
  '  float fib=texture(uPaper,uv).r-.5;',
  '  float fx=texture(uPaper,uv+vec2(px.x,0.)).r-texture(uPaper,uv-vec2(px.x,0.)).r;',
  '  float fy=texture(uPaper,uv+vec2(0.,px.y)).r-texture(uPaper,uv-vec2(0.,px.y)).r;',
  '  vec3 Nf=normalize(vec3(-fx*1.6,-fy*1.6,1.));',
  '  float mott=fbm(P*.008), line=texture(uLine,uv).r, wash=texture(uWash,uv).r, seal=texture(uSeal,uv).r;',
  '  vec2 amb=vec2(.62+.30*cos(t*.035),.70+.18*sin(t*.027)), lp=mix(amb,uMouse,uAct);',
  '  vec3 L=normalize(vec3((lp-uv)*vec2(asp,1.),.35)); float ld=length((uv-lp)*vec2(asp,1.));',
  '  float mb=fbm(vec2(P.x*.0035-t*.010,P.y*.020+1.7)), mb2=fbm(vec2(P.x*.0050+t*.007,P.y*.028+9.2));',
  '  float mist=smoothstep(.42,.78,mb)*exp(-pow((uv.y-.31)/.07,2.))+smoothstep(.45,.80,mb2)*exp(-pow((uv.y-.13)/.09,2.))*.8+smoothstep(.5,.85,mb)*exp(-pow((uv.y-.57)/.05,2.))*.5;',
  '  mist*=1.-uAct*.65*exp(-ld*ld/(.10*.10));',
  '  float hor=.30*R.y, w=hor-P.y, water=0.;',
  '  if(w>0.){',
  '    float v=7.*log(1.+w/14.);',
  '    float wob=2.4*sin(P.x*.016+t*.22+v*1.3)+1.4*sin(P.x*.037-t*.16+v*2.1);',
  '    float vv=v+wob*7./(14.+w), dpx=abs(fract(vv)-.5)*(14.+w)/7., lw=.55+w*.006;',
  '    float row=floor(vv), ln=1.-smoothstep(lw*.5,lw*.5+.8,dpx);',
  '    float dash=smoothstep(.40,.62,vn(vec2(P.x*.018-t*.04+row*13.1,row*3.7)));',
  '    water=ln*dash*smoothstep(.30,.48,uv.x)*smoothstep(1.,.92,uv.x)*smoothstep(0.,.02,w/R.y)*(1.-.5*w/hor)*(1.-smoothstep(.02,.08,wash));',
  '  }',
  '  float near=exp(-ld*ld/(.22*.22));',
  '  vec3 paperD=vec3(.885,.835,.745)*(.96+.06*mott)*(1.+fib*.05);',
  '  float D=1.-(1.-wash*.80)*(1.-line*.95); D=clamp(D*(.88+fib*.5),0.,1.); D=max(D,water*.30);',
  '  vec3 colD=paperD*mix(vec3(1.),vec3(.035,.034,.036),D);',
  '  colD*=mix(vec3(1.),vec3(.94,.96,1.),smoothstep(0.,.3,D)*(1.-smoothstep(.3,.8,D)));',
  '  colD=mix(colD,paperD*1.02,clamp(mist*.85,0.,.9));',
  '  colD*=1.+(dot(Nf,L)-L.z)*.35;',
  '  colD=mix(colD,vec3(.50,.035,.016)*(.9+fib*.6),seal*.92);',
  '  vec3 paperN=vec3(.0085,.0120,.0250)*(.80+.40*mott)*(1.+fib*.25)*(1.-wash*.45);',
  '  paperN+=vec3(.010,.013,.022)*pow(max(dot(Nf,normalize(L+vec3(0,0,1))),0.),24.)*near*.8;',
  '  float g=max(line,water*.55)*(1.-mist*.75);',
  '  vec3 Ng=normalize(vec3((h22(floor(P*1.2))-.5)*1.1,1.)); float sp=pow(max(dot(Ng,normalize(L+vec3(0,0,1))),0.),40.);',
  '  vec3 gcol=vec3(.50,.34,.13)*(.22+1.1*near*max(L.z+.3,0.))+vec3(1.,.82,.50)*sp*(.10+.9*near);',
  '  vec3 colN=mix(paperN,gcol,clamp(g,0.,1.)*.92);',
  '  colN=mix(colN,vec3(.020,.026,.046),clamp(mist*.55,0.,.7));',
  '  colN=mix(colN,vec3(.36,.030,.016)*(.85+fib*.5),seal*.88);',
  '  vec3 col=mix(colD,colN,uDark);',
  '  col*=mix(mix(.93,.7,uDark),1.,smoothstep(1.35,.3,length((uv-.5)*vec2(asp,1.))));',
  '  o=vec4(outLin(col),1.);',
  '}'
].join('\n');

if (typeof agLiveScene !== 'function') {
  return { mount: function () {}, update: function () {}, unmount: function () {} };
}

return agLiveScene(ctx, {
  id: 'washi',
  fragment: function () { return SCROLL_FRAGMENT; },
  build: buildScroll,
  onSync: function (info, api) {
    sceneApi = api;
    if (info.plugin) return;
    ensureCrest();
    const composer = composerEl && composerEl.isConnected && isElementVisible(composerEl) ? composerEl : findComposerElement();
    bindComposer(composer);
    syncComposerCrest(info.hole, info.studio, composer);
    syncHeroSeal();
  },
  onMode: function (mode, api) {
    sceneApi = api;
    currentMode = mode;
    if (crestEl) {
      crestEl.setAttribute('data-mode', mode);
      applyCrestPalette(mode);
    }
  },
  onUnmount: function () {
    clearExtras();
  }
});
