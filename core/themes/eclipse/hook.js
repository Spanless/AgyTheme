// 日蚀星穹 (Eclipse) runtime hook — compiled into THEME_HOOKS["eclipse"] = function(ctx) { ... }
// Home: a gas giant rising from the lower-right, backlit into a thin crescent with an edge-on ring, slow cloud
// rotation and a moon shadow that crosses the lit limb every ~150s. Rendered fully in the fragment shader by the
// shared scene engine (runtime/24-live-scene.js); the cursor nudges the sun azimuth and adds depth parallax.
// Light mode shows the same body as a pale daytime planet on a pearl sky.

if (typeof agLiveScene !== 'function') {
  return { mount: function () {}, update: function () {}, unmount: function () {} };
}

var COSMOS_FRAGMENT = [
  'vec3 starL(vec2 p,float cell,float seed,float dens,float boost){',
  '  vec2 g=p/cell, id=floor(g), f=g-id; vec3 acc=vec3(0.);',
  '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){',
  '    vec2 c=id+vec2(i,j); float r=h12(c+seed), lim=dens*(1.+boost);',
  '    if(r>lim) continue;',
  '    float vis=r<dens?1.:(1.-smoothstep(dens,lim+1e-4,r))*.6;',
  '    vec2 dp=(f-vec2(i,j)-h22(c+seed*1.37))*cell; float d2=dot(dp,dp);',
  '    float b=pow(h12(c*1.91+seed*.7),10.), tp=h12(c*3.17+seed);',
  '    vec3 tint=tp<.16?vec3(.70,.80,1.):(tp>.86?vec3(1.,.80,.60):vec3(1.,.97,.93));',
  '    float sig=.45+.9*b;',
  // Gaussian halo on purpose: an exponential tail gets cut at the 3x3 cell boundary and gamma reveals the squares.
  '    acc+=tint*vis*(exp(-d2/(sig*sig))*(.045+1.4*b)*(1.+boost*.8)+exp(-d2/((1.4+3.*b)*(1.4+3.*b)))*b*.06);',
  '  }',
  '  return acc;',
  '}',
  'mat2 r2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }',
  'void main(){',
  '  vec2 R=uRes/uDpr, P=gl_FragCoord.xy/uDpr, uv=vUv; float asp=R.x/R.y, t=uTime;',
  '  vec2 par=(uMouse-.5)*uAct;',
  '  vec2 piv=vec2(.2*R.x,2.6*R.y), Ps=piv+r2(t*.0003)*(P-piv)+par*3.;',
  '  vec2 a0=vec2(-.1*R.x,.55*R.y), a1=vec2(.9*R.x,1.15*R.y), bd=normalize(a1-a0), bn=vec2(-bd.y,bd.x);',
  '  float along=dot(Ps-a0,bd)/length(a1-a0), x=dot(Ps-a0,bn)/R.y-(fbm(vec2(along*5.,1.3))-.5)*.08;',
  '  float band=exp(-x*x/(.11*.11))*smoothstep(-.1,.4,along)*smoothstep(1.1,.6,along);',
  '  float cloud=.55*fbm(Ps*.0045)+.45*fbm(Ps*.013+5.);',
  '  float lanes=1.-.5*smoothstep(.42,.70,fbm(vec2(along*16.,x*26.)+vec2(3.,1.)))*exp(-x*x/(.11*.11*.35));',
  '  vec3 col=mix(vec3(.0030,.0034,.0060),vec3(.0042,.0040,.0062),uv.y);',
  '  col+=mix(vec3(.55,.62,.9),vec3(1.,.88,.7),cloud)*band*lanes*cloud*.020*(.7+.6*h12(floor(P)));',
  '  float md=length((P-uMouse*R)/R.y), boost=uAct*exp(-md*md/(.13*.13))*1.4;',
  '  col+=starL(Ps,6.,11.,.03+.28*band*lanes,boost)+starL(Ps+par*2.,21.,37.,.06,boost*.6)+starL(Ps+par*4.,70.,73.,.08,0.);',
  '  vec3 L=normalize(vec3(-.78,.48,-.40));',
  '  L.xz=r2((uMouse.x-.5)*.35*uAct)*L.xz; L.yz=r2((uMouse.y-.5)*.25*uAct)*L.yz;',
  // Anchor by the short side: the limb must stay clear of the centred greeting on narrow windows.
  '  float Rp=.55*R.y*clamp(asp/1.45,.72,1.);',
  '  vec2 C=vec2(max(.95*R.x,.76*R.x+.104*R.y),.03*R.y)+par*14.;',
  '  vec2 q=(P-C)/Rp; float rr=dot(q,q), rl=sqrt(rr), pz=sqrt(max(1.-rr,0.));',
  '  vec3 nR=normalize(vec3(.208,.978,.035));',
  '  float rz=-(nR.x*q.x+nR.y*q.y)/nR.z; vec3 rp=vec3(q,rz); float rd=length(rp);',
  '  float ring=smoothstep(1.50,1.56,rd)*smoothstep(2.32,2.22,rd)*(.45+.55*vn(vec2(rd*24.,1.)))*smoothstep(0.,.025,abs(rd-1.93));',
  '  float ringVis=ring*(rr>1.?1.:step(pz,rz));',
  '  float rb=dot(rp,L), rc=dot(rp,rp)-1., rdisc=rb*rb-rc;',
  '  float shR=(rdisc>0.&&(-rb-sqrt(max(rdisc,0.)))>0.)?.06:1.;',
  '  float edge=smoothstep(1.,.993,rl), pLit=0., pBand=.5, pShd=0., pRsh=0.;',
  '  vec3 pc=vec3(0.);',
  '  if(rr<1.){',
  '    vec3 N=vec3(q,pz);',
  '    float lat=asin(clamp(dot(N,nR),-1.,1.));',
  '    vec3 e1=normalize(vec3(nR.y,-nR.x,0.)), e2=cross(nR,e1);',
  '    float lon=atan(dot(N,e1),dot(N,e2));',
  '    float tw=fbm(vec2(lon*3.+t*.01,lat*14.))*1.2+fbm(vec2(lon*9.-t*.02,lat*40.))*.4;',
  '    pBand=.5+.5*sin(lat*22.+tw*2.4);',
  '    float fine=fbm(vec2(lon*14.+t*.015*sign(sin(lat*11.)),lat*90.));',
  '    vec3 surf=mix(vec3(.46,.36,.24),vec3(.84,.74,.56),pBand)*(.82+.36*fine);',
  '    surf=mix(surf,vec3(.62,.66,.70),smoothstep(.85,1.2,abs(lat)*1.6)*.5);',
  '    float stm=length(vec2((lon+.9)*1.2,(lat+.32)*4.));',
  '    surf=mix(surf,vec3(.72,.52,.38),smoothstep(.35,0.,stm)*(.6+.4*fbm(vec2(lon,lat)*30.)));',
  '    float dl=dot(N,L); pLit=smoothstep(-.06,.30,dl)*max(dl+.06,0.);',
  '    float s=fract(t/150.); vec2 qs=mix(vec2(-.93,.20),vec2(-.42,.78),s); vec3 Ns=vec3(qs,sqrt(max(1.-dot(qs,qs),0.)));',
  '    pShd=smoothstep(.030,.018,length(N-Ns))*sin(s*3.14159);',
  '    float tr=-dot(N,nR)/dot(L,nR), hrd=length(N+L*tr);',
  '    pRsh=tr>0.?smoothstep(1.50,1.56,hrd)*smoothstep(2.32,2.22,hrd)*.55:0.;',
  '    pc=surf*pLit*vec3(1.,.95,.86)*2.1*(1.-pShd*.92)*(1.-pRsh)*(.65+.35*pow(pz,.35));',
  '    pc+=surf*.0035;',
  '    pc+=vec3(1.,.86,.62)*pow(1.-pz,3.)*smoothstep(-.35,.45,dl)*.30;',
  '    col=mix(col,pc,edge);',
  '  }',
  '  float hgt=max(rl-1.,0.); vec2 qn=q/max(rl,1e-4); float dirLit=dot(qn,normalize(L.xy)), fwd=.5-.5*L.z;',
  '  float rim=(exp(-hgt*45.)*.55+exp(-hgt*9.)*.06)*smoothstep(-.5,.9,dirLit)*(.4+.6*fwd)*smoothstep(.993,1.,rl);',
  '  col+=vec3(1.,.84,.6)*rim;',
  '  col+=vec3(.82,.86,.95)*ringVis*shR*.055;',
  '  col*=mix(.7,1.,smoothstep(1.3,.3,length((uv-.5)*vec2(asp,1.))));',
  '  vec3 sky=mix(vec3(.86,.87,.91),vec3(.93,.93,.95),uv.y);',
  '  vec3 body=sky*(.93+.10*pLit)*(1.-.035*(1.-pBand))*(1.-pShd*.25)*(1.-pRsh*.2);',
  '  vec3 day=mix(sky,body,edge)+vec3(.05,.04,.025)*rim;',
  '  day*=1.-ringVis*shR*.10;',
  '  o=vec4(uDark>.5?outTm(col):outLin(day),1.);',
  '}'
].join('\n');

return agLiveScene(ctx, {
  id: 'eclipse',
  fragment: function () { return COSMOS_FRAGMENT; }
});
