/* 築場 — original Canvas artwork. No network dependencies. */
(() => {
  'use strict';
  const { Game, W, H, LEVELS } = window.ForkliftCore;
  const game = new Game();
  const $ = id => document.getElementById(id);
  const canvas = $('gameCanvas'), ctx = canvas.getContext('2d');
  const mini = $('minimap'), mc = mini.getContext('2d');
  const input = { forward:false, backward:false, left:false, right:false, brake:false };
  const keys = new Set(), touches = new Map();
  const materials = { brick:{label:'磚塊',color:'#cc7053',dark:'#a04c39'}, wood:{label:'木材',color:'#42a48d',dark:'#247961'}, pipe:{label:'鋼管',color:'#559ab9',dark:'#33799b'} };
  let cw=1000,ch=650,dpr=1,zoom=.7,cam={x:600,y:430},clock=0,last=0,accumulator=0;
  let overview=false, practice=false, sound=false, audioContext=null, toastEnd=0,lastPhase='ready', liftVisual=0;
  let particles=[], trackMarks=[], trackTime=0, modalMode='', best=0, lastHUD='';
  try { best=Number(localStorage.getItem('forklift-works-best')||0); } catch (_) {}

  const shade=(hex,n)=>{ const a=hex.replace('#',''); return '#'+[0,2,4].map(i=>Math.max(0,Math.min(255,parseInt(a.slice(i,i+2),16)+n)).toString(16).padStart(2,'0')).join(''); };
  const p=(x,y,z=0)=>({x:(x-y)*.82,y:(x+y)*.44-z});
  const poly=(points,fill,stroke=null,width=1)=>{ctx.beginPath();points.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke()}};
  function plane(x,y,w,h,color,z=0,stroke=null){poly([p(x-w/2,y-h/2,z),p(x+w/2,y-h/2,z),p(x+w/2,y+h/2,z),p(x-w/2,y+h/2,z)],color,stroke)}
  function line(points,color,width=1,dash=[]){ctx.beginPath();points.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
  function box(x,y,w,d,h,color,z=0,a=0){
    const ca=Math.cos(a),sa=Math.sin(a), world=[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([u,v])=>({x:x+u*ca-v*sa,y:y+u*sa+v*ca}));
    const bottom=world.map(q=>p(q.x,q.y,z)),top=world.map(q=>p(q.x,q.y,z+h));
    const faces=world.map((q,i)=>({i,depth:q.x+q.y+world[(i+1)%4].x+world[(i+1)%4].y})).sort((a,b)=>a.depth-b.depth);
    for(const f of faces){const i=f.i,j=(i+1)%4;poly([bottom[i],bottom[j],top[j],top[i]],shade(color,i%2?-28:-13));}
    poly(top,shade(color,14));
  }
  function shadow(x,y,w,d,alpha=.12){ctx.save();ctx.globalAlpha=alpha;plane(x+14,y+14,w,d,'#304b38');ctx.restore()}
  function ellipse(x,y,z,rx,ry,color){const q=p(x,y,z);ctx.beginPath();ctx.ellipse(q.x,q.y,rx,ry,0,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()}
  function groundText(text,x,y,size=18,color='#ffffff90',angle=0){const q=p(x,y);ctx.save();ctx.translate(q.x,q.y);ctx.transform(.82,.44,-.82,.44,0,0);ctx.rotate(angle);ctx.font=`800 ${size}px system-ui,sans-serif`;ctx.textAlign='center';ctx.fillStyle=color;ctx.fillText(text,0,0);ctx.restore()}
  function label(text,x,y,z,color='#183d39',size=12){const q=p(x,y,z);ctx.font=`700 ${size}px "Microsoft JhengHei",sans-serif`;ctx.textAlign='center';ctx.fillStyle=color;ctx.fillText(text,q.x,q.y)}
  function cone(x,y){shadow(x,y,18,18,.1);box(x,y,19,19,3,'#3f4d45');const q=p(x,y,29),a=p(x-7,y+7,3),b=p(x+7,y-7,3);poly([a,b,q],'#e5853c');const l={x:a.x+(q.x-a.x)*.43,y:a.y+(q.y-a.y)*.43},r={x:b.x+(q.x-b.x)*.43,y:b.y+(q.y-b.y)*.43};const l2={x:a.x+(q.x-a.x)*.61,y:a.y+(q.y-a.y)*.61},r2={x:b.x+(q.x-b.x)*.61,y:b.y+(q.y-b.y)*.61};poly([l,r,r2,l2],'#f5efce')}
  function fence(x1,y1,x2,y2){line([p(x1,y1,17),p(x2,y2,17)],'#86998c',1.6);line([p(x1,y1,40),p(x2,y2,40)],'#96a99a',1.5);const n=Math.ceil(Math.hypot(x2-x1,y2-y1)/55);for(let i=0;i<=n;i++){const t=i/n,x=x1+(x2-x1)*t,y=y1+(y2-y1)*t;line([p(x,y),p(x,y,48)],'#788f7e',2.7);}}
  function pallet(x,y,type,z=0,a=0,delivered=false){
    const co=Math.cos(a),si=Math.sin(a),at=(u,v)=>({x:x+u*co-v*si,y:y+u*si+v*co});
    if(!z)shadow(x,y,48,42,.13);
    box(x,y,44,40,5,'#a58a54',z,a);
    for(const off of [-14,0,14]){const q=at(off,0);box(q.x,q.y,9,42,3,'#c4a771',z+5,a)}
    if(type==='brick'){
      for(let layer=0;layer<2;layer++)for(let i=0;i<3;i++)for(let j=0;j<2;j++){const q=at((i-1)*13,(j-.5)*18);box(q.x,q.y,11.5,16,9,layer?'#cd7956':'#b66b4e',z+8+layer*9,a)}
      const q=at(0,0);box(q.x,q.y,3,38,1,'#e1bc91',z+27,a);
    }else if(type==='wood'){
      for(let i=0;i<4;i++){const q=at(0,(i-1.5)*9);box(q.x,q.y,48,7.5,16,i%2?'#c2a165':'#d3b57a',z+8,a)}
      for(const off of [-14,14]){const q=at(off,0);box(q.x,q.y,3,37,1,'#5d7967',z+25,a)}
    }else{
      for(let i=0;i<4;i++){const q=at(0,(i-1.5)*9);box(q.x,q.y,43,7,13,'#89a3a7',z+8,a);const e=at(22,(i-1.5)*9);ellipse(e.x,e.y,z+14,3.3,3.6,'#476971');}
      for(const off of [-13,13]){const q=at(off,0);box(q.x,q.y,3,36,1,'#d4ba69',z+22,a)}
    }
    if(!delivered && !z){const q=p(x,y,44+Math.sin(clock*2+x)*3);ctx.fillStyle=materials[type].color;ctx.beginPath();ctx.arc(q.x,q.y,4,0,Math.PI*2);ctx.fill();}
  }
  function forklift(){
    const v=game.player,a=v.angle,ca=Math.cos(a),sa=Math.sin(a),at=(u,w)=>({x:v.x+u*ca-w*sa,y:v.y+u*sa+w*ca});
    const part=(u,w,b,d,h,c,z=0)=>{const q=at(u,w);box(q.x,q.y,b,d,h,c,z,a)};
    shadow(v.x,v.y,65,49,.17);
    for(const u of [-20,19])for(const w of [-20,20])part(u,w,15,8,16,'#283c3b',1);
    part(-3,0,55,35,13,'#d99d26',9);part(-20,0,17,37,21,'#edb936',16);
    part(2,0,24,29,4,'#485a4b',23);part(-3,0,9,16,10,'#344b44',28);
    part(8,0,5,17,3,'#263e37',34);
    // Driver, high-visibility vest and hard hat.
    part(-2,0,10,12,12,'#d9ae39',33);part(0,0,9,9,7,'#c99c71',45);part(0,0,13,13,5,'#f5cd4e',51);
    for(const u of [-18,17])for(const w of [-17,17])part(u,w,3,3,39,'#3a5047',24);
    part(-1,0,42,43,4,'#f4bf38',64);
    for(const w of [-13,13])part(29,w,5,5,52,'#455a51',6);
    part(29,0,4,31,4,'#3b5048',53);part(31,0,4,31,5,'#5e7064',10+liftVisual);
    for(const w of [-11,11])part(48,w,34,5,3,'#98a9a0',8+liftVisual);
    for(const w of [-13,13])part(-30,w,2,6,4,'#e46437',23);
    const light=at(-8,0);ellipse(light.x,light.y,71,3.5,3,'#f9a733');
    if(game.phase==='playing' && Math.floor(clock*4)%2===0){ctx.save();ctx.globalAlpha=.18;ellipse(light.x,light.y,72,8,5,'#ffb53e');ctx.restore()}
    if(v.carrying){const q=at(48,0);pallet(q.x,q.y,v.carrying.type,11+liftVisual,a,true)}
  }
  function container(o){const {x,y,w,h}=o;shadow(x,y,w+10,h+10);box(x,y,w,h,65,'#607f77');for(let u=-w/2+8;u<w/2;u+=13){line([p(x+u,y+h/2,5),p(x+u,y+h/2,58)],'#476a62',2);line([p(x+u,y-h/2,66),p(x+u,y+h/2,66)],'#718e81',2)}line([p(x+w/2,y,2),p(x+w/2,y,61)],'#a2b2a1',2);label('SITE STORAGE',x,y+h/2,29,'#d9e4cd',9)}
  function barrier(o){const {x,y,w,h}=o;shadow(x,y,w,h);box(x,y,w,h,22,'#bdbfa6');box(x,y,w-4,h-4,6,'#e1b643',22);for(let t=-w/2+8;t<w/2;t+=23){line([p(x+t,y+h/2,23),p(x+t+8,y+h/2,28)],'#263d37',5)}}
  function concrete(o){const {x,y,w,h}=o;shadow(x,y,w,h);box(x,y,w,h,29,'#b4b8a7');for(let i=-w/2+20;i<w/2;i+=35)line([p(x+i,y-h/2,30),p(x+i,y+h/2,30)],'#8f9b8b',1);box(x-4,y-4,w-14,h-14,10,'#c5c8b6',30)}
  function crane(){
    const x=690,y=-60;shadow(x+40,y+40,100,70,.1);box(x,y,65,65,15,'#8a9d8e');
    const z=180;for(const u of [-14,14])for(const v of [-14,14])box(x+u,y+v,5,5,z,'#d2a838',15);
    for(let zz=20;zz<z;zz+=30){line([p(x-14,y+14,zz),p(x+14,y+14,zz+30)],'#b29437',3);line([p(x+14,y+14,zz),p(x-14,y+14,zz+30)],'#b29437',3);line([p(x-14,y+14,zz),p(x-14,y-14,zz+30)],'#d8b94e',3)}
    box(x+52,y,250,21,14,'#d9b34c',z);for(let u=-70;u<170;u+=23)line([p(x+u,y+11,z),p(x+u+23,y+11,z+14)],'#897c3c',2);
    box(x-58,y,42,31,21,'#74877b',z+15);box(x+13,y,31,35,25,'#d9ba5d',z-25);box(x+15,y+18,19,1,13,'#47655d',z-18);
    line([p(x+140,y,z),p(x+140,y,54)],'#5d7266',1.5);box(x+140,y,8,8,10,'#d4a434',48);
  }
  function backdrop(){
    plane(W/2,H/2,W+220,H+220,'#d2dacc',-9);
    plane(W/2,H/2,W+150,H+150,'#aebbae',-5);
    plane(W/2,H/2,W+110,H+110,'#bbc7b6',-3);
    box(W/2,H/2,W+35,H+35,13,'#bdc2aa',-13);
    plane(W/2,H/2,W,H,'#d6d8bf');
    // Expansion seams and warm concrete texture, deterministic and subtle.
    for(let x=0;x<=W;x+=110)line([p(x,0),p(x,H)],'#adbba730',.8);
    for(let y=0;y<=H;y+=110)line([p(0,y),p(W,y)],'#adbba730',.8);
    ctx.fillStyle='#7f92721c';for(let i=0;i<420;i++){const x=((i*137+31)%1080)+10,y=((i*83+61)%840)+10,q=p(x,y);ctx.fillRect(q.x,q.y,1.9,1.1)}
    plane(205,374,245,470,'#c9cfb4');
    line([p(80,135),p(335,135),p(335,610),p(80,610),p(80,135)],'#f6f3d68c',3,[11,8]);
    groundText('MATERIAL YARD',205,155,16,'#71856e');
    groundText('建 材 待 運 區',205,590,15,'#7a8c74');
    // Main traffic lane.
    line([p(380,735),p(780,735),p(780,130)],'#f8f5dc85',3,[20,18]);
    line([p(410,118),p(410,680)],'#b7c1aa',2,[9,12]);
    for(let i=0;i<10;i++)plane(100+i*16,780,8,48,'#f5f0ce');
    groundText('07',560,820,66,'#a7b49a60');
    groundText('SLOW',610,698,26,'#f6f3d9');
    groundText('工 區 專 用',550,80,23,'#8c9e8085');
    // Painted edge strips.
    for(let x=0;x<W;x+=30)plane(x+15,10,26,8,x%60===0?'#d4ae4c':'#63785d');
    for(let y=15;y<H;y+=30)plane(1090,y,8,26,y%60===15?'#d4ae4c':'#63785d');
    fence(-25,-25,W+25,-25);fence(-25,-25,-25,H+25);
    // Distant construction foundation.
    plane(290,-110,280,85,'#b6c4b1',-2);
    for(const x of [180,280,390]){box(x,-110,20,20,55,'#b8c3b1');box(x,-110,6,6,75,'#819880',55)}
    box(285,-110,250,15,12,'#acbca5',45);
    crane();
    // Green verge.
    for(let i=0;i<9;i++){const x=-75,y=30+i*95;ellipse(x,y,2,27,13,'#b8c7a8');ellipse(x-6,y-3,8,21,13,'#a7bc98');ellipse(x+7,y+3,14,13,10,'#bccba7')}
  }
  function zones(){
    for(const z of game.zones){
      const mat=materials[z.type],active=game.player.carrying?.type===z.type;
      plane(z.x,z.y,z.w,z.h,mat.color+'28');
      const pts=[p(z.x-z.w/2,z.y-z.h/2),p(z.x+z.w/2,z.y-z.h/2),p(z.x+z.w/2,z.y+z.h/2),p(z.x-z.w/2,z.y+z.h/2),p(z.x-z.w/2,z.y-z.h/2)];
      line(pts,mat.color,active?4:2,[12,6]);
      if(active){ctx.save();ctx.globalAlpha=.15+Math.sin(clock*3)*.08;plane(z.x,z.y,z.w-12,z.h-12,mat.color);ctx.restore()}
      groundText(mat.label+'區',z.x,z.y+12,24,mat.dark);
      groundText('DROP ZONE',z.x,z.y+38,10,mat.dark+'b0');
    }
  }
  function guidance(){
    if(game.phase!=='playing'||!game.target)return;
    const t=game.target,v=game.player;
    // A quiet locator beam identifies the next pallet or receiving bay.
    const q=p(t.x,t.y,game.player.carrying?15:40);
    ctx.save();ctx.globalAlpha=.5+Math.sin(clock*3)*.15;ctx.strokeStyle=game.player.carrying?materials[v.carrying.type].color:'#c0902e';ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(q.x,q.y+19,35,17,0,0,Math.PI*2);ctx.stroke();ctx.restore();
    const yy=q.y-35-Math.sin(clock*3)*4;poly([{x:q.x-6,y:yy-4},{x:q.x+6,y:yy-4},{x:q.x,y:yy+3}],v.carrying?materials[v.carrying.type].color:'#b38d28');
  }
  function render(){
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,cw,ch);
    const gradient=ctx.createRadialGradient(cw*.6,ch*.4,40,cw*.6,ch*.5,cw*.8);gradient.addColorStop(0,'#edf0e7');gradient.addColorStop(1,'#dbe3da');ctx.fillStyle=gradient;ctx.fillRect(0,0,cw,ch);
    const ready=game.phase==='ready',full=overview||ready;
    const targetZoom=full?Math.min(cw/(ready&&cw>650?1950:1750),ch/1030):Math.max(.72,Math.min(1.06,cw/1030));
    const tx=full?550:game.player.x,ty=full?430:game.player.y;
    zoom+=(targetZoom-zoom)*.08;cam.x+=(tx-cam.x)*.08;cam.y+=(ty-cam.y)*.08;
    const cp=p(cam.x,cam.y),ox=cw*(ready?(cw>650?.64:.53):.49),oy=ch*(ready?(cw>650?.56:.29):.55);
    ctx.save();ctx.setTransform(dpr*zoom,0,0,dpr*zoom,dpr*(ox-cp.x*zoom),dpr*(oy-cp.y*zoom));
    backdrop();zones();
    for(const mark of trackMarks){ctx.save();ctx.globalAlpha=mark.life*.06;line([p(mark.x,mark.y),p(mark.x-Math.cos(mark.angle)*7,mark.y-Math.sin(mark.angle)*7)],'#4e6b50',2);ctx.restore()}
    guidance();
    const entities=game.obstacles.map(o=>({depth:o.x+o.y,draw:()=>o.kind==='container'?container(o):o.kind==='concrete'?concrete(o):barrier(o)}));
    for(const c of game.cargo)if(!c.carrying && game.player.carrying!==c){entities.push({depth:c.x+c.y,draw:()=>pallet(c.x,c.y,c.type,0,0,c.delivered)})}
    for(const c of [[68,110],[340,115],[350,620],[60,625],[840,125],[1030,125],[1030,775],[838,775],[470,790],[750,790]])entities.push({depth:c[0]+c[1],draw:()=>cone(...c)});
    entities.push({depth:game.player.x+game.player.y+8,draw:forklift});
    // Out-of-bounds decorative office and material stacks.
    entities.push({depth:1150+150,draw:()=>{box(1150,170,90,145,85,'#758f82');box(1150,170,104,156,7,'#d9d8be',85);box(1103,145,2,40,27,'#c6d8cc',37);box(1103,200,2,25,56,'#536e62',0);label('工務所',1150,247,41,'#e6ecdb',12)}});
    entities.push({depth:300+920,draw:()=>{for(let i=0;i<3;i++)box(260+i*30,925,25,90,25,'#b3baaa');}});
    entities.sort((a,b)=>a.depth-b.depth);for(const e of entities)e.draw();
    fence(W+25,-25,W+25,H+25);fence(-25,H+25,420,H+25);fence(740,H+25,W+25,H+25);
    for(const particle of particles){const q=p(particle.x,particle.y,particle.z);ctx.globalAlpha=Math.max(0,particle.life);ctx.fillStyle=particle.color;ctx.fillRect(q.x,q.y,particle.size,particle.size)}ctx.globalAlpha=1;
    ctx.restore();
    if(!full&&game.phase==='playing'&&game.target){
      const t=game.target,q=p(t.x,t.y,20);let sx=ox+(q.x-cp.x)*zoom,sy=oy+(q.y-cp.y)*zoom;
      const margin=55,minY=cw<650?180:155,maxY=ch-(cw<650?165:90);
      if(sx<margin||sx>cw-margin||sy<minY||sy>maxY){sx=Math.max(margin,Math.min(cw-margin,sx));sy=Math.max(Math.min(minY,ch*.4),Math.min(Math.max(maxY,ch*.6),sy));ctx.fillStyle='#173f36e8';ctx.beginPath();ctx.roundRect(sx-40,sy-20,80,40,8);ctx.fill();ctx.fillStyle='#f8e6a9';ctx.font='bold 10px system-ui,sans-serif';ctx.textAlign='center';ctx.fillText(game.player.carrying?'卸貨工區':'待運建材',sx,sy-2);ctx.fillStyle='#c2d2bc';ctx.font='9px system-ui,sans-serif';ctx.fillText(Math.round(Math.hypot(t.x-game.player.x,t.y-game.player.y)/10)+' m',sx,sy+11);}
    }
    drawMinimap();
  }
  function drawMinimap(){
    mc.clearRect(0,0,208,162);const scale=.169,ox=11,oy=8;mc.fillStyle='#d7dfca';mc.fillRect(ox,oy,W*scale,H*scale);
    for(const z of game.zones){mc.fillStyle=materials[z.type].color+'66';mc.fillRect(ox+(z.x-z.w/2)*scale,oy+(z.y-z.h/2)*scale,z.w*scale,z.h*scale)}
    for(const o of game.obstacles){mc.fillStyle='#6d8876';mc.fillRect(ox+(o.x-o.w/2)*scale,oy+(o.y-o.h/2)*scale,o.w*scale,o.h*scale)}
    for(const c of game.cargo)if(!c.delivered&&game.player.carrying!==c){mc.fillStyle=materials[c.type].color;mc.fillRect(ox+c.x*scale-2.5,oy+c.y*scale-2.5,5,5)}
    const v=game.player,x=ox+v.x*scale,y=oy+v.y*scale;mc.save();mc.translate(x,y);mc.rotate(v.angle);mc.fillStyle='#203f37';mc.beginPath();mc.moveTo(7,0);mc.lineTo(-5,-4);mc.lineTo(-3,0);mc.lineTo(-5,4);mc.closePath();mc.fill();mc.restore();
  }
  function resize(){const r=canvas.getBoundingClientRect();cw=r.width;ch=r.height;dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(cw*dpr);canvas.height=Math.round(ch*dpr);}
  new ResizeObserver(resize).observe($('stage'));resize();
  function beep(type){
    if(!sound)return;
    try{audioContext ||= new (window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume();const notes=type==='delivery'?[523,659,784]:type==='won'?[523,659,784,1047]:type==='collision'?[110]:type==='pickup'?[330,440]:[260];notes.forEach((freq,i)=>{const osc=audioContext.createOscillator(),gain=audioContext.createGain(),t=audioContext.currentTime+i*.1;osc.type=type==='collision'?'triangle':'sine';osc.frequency.value=freq;gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(.08,t+.01);gain.gain.exponentialRampToValueAtTime(.001,t+.19);osc.connect(gain);gain.connect(audioContext.destination);osc.start(t);osc.stop(t+.2)})}catch(_){}
  }
  function toast(text){$('toast').textContent=text;$('toast').classList.add('show');toastEnd=clock+3;}
  function clearInput(){heldCodes.clear();keys.clear();touches.clear();Object.keys(input).forEach(k=>input[k]=false);document.querySelectorAll('.pressed').forEach(el=>el.classList.remove('pressed'))}
  function refreshInput(){Object.keys(input).forEach(k=>input[k]=keys.has(k)||[...touches.values()].includes(k))}
  function begin(index=0,isPractice=false){
    practice=isPractice;overview=false;clearInput();game.start(index);game.events.length=0;lastPhase='playing';particles=[];trackMarks=[];accumulator=0;lastHUD='';
    $('intro').hidden=true;$('sceneCaption').hidden=true;$('playHUD').hidden=false;$('touchControls').hidden=false;$('modal').hidden=true;$('pauseButton').disabled=false;
    $('viewButton').textContent='全場';$('levelNumber').textContent=practice?'練習':`0${index+1} / 03`;$('levelName').textContent=practice?'自由練習':game.level.name;
    cam.x=game.player.x;cam.y=game.player.y;
    toast(practice?'自由練習：不限時，先靠近建材再按裝卸。':'上工了！找到亮點建材，停穩後按空白鍵裝貨。');updateHUD();canvas.focus({preventScroll:true});
  }
  function goHome(){clearInput();game.start(0);game.phase='ready';game.events.length=0;lastPhase='ready';$('modal').hidden=true;$('intro').hidden=false;$('sceneCaption').hidden=false;$('playHUD').hidden=true;$('touchControls').hidden=true;$('pauseButton').disabled=true;$('levelNumber').textContent='01 / 03';$('levelName').textContent=game.level.name;particles=[];trackMarks=[];practice=false;overview=false;lastHUD='';$('startButton').focus({preventScroll:true})}
  function showModal(mode){
    clearInput();modalMode=mode;$('modal').hidden=false;$('resultStats').hidden=true;
    const all=game.levelIndex===LEVELS.length-1;
    if(mode==='paused'){$('modalEyebrow').textContent='休息是為了走更遠';$('modalArt').textContent='Ⅱ';$('modalTitle').textContent='工地暫停中';$('modalDescription').textContent='喝口水，準備好再繼續上工。';$('modalPrimary').textContent='繼續上工';$('modalSecondary').textContent='重新挑戰'}
    else if(mode==='won'){
      $('modalEyebrow').textContent=practice?'練習完成':all?'今日工事 · 全數完成':'今日工事 · 任務完成';$('modalArt').textContent=game.hits===0?'★★★':game.hits<4?'★★':'★';$('modalArt').style.fontSize='26px';$('modalTitle').textContent=all&&!practice?'王牌駕駛，完工！':'這一趟，搬得漂亮。';$('modalDescription').textContent=practice?'裝卸技巧已經上手，準備好正式上工了。':all?'三個工區都已備料完成，城市因你更進一步。':'建材已全部就位，下一個工區等你接手。';$('modalPrimary').textContent=practice?'開始正式任務':all?'再挑戰一次':'前往下一個工區';$('modalSecondary').textContent='重玩這一關';
      $('resultStats').hidden=false;$('resultStats').replaceChildren(...[[game.score,'施工積分'],[game.hits,'碰撞次數'],[best,'本機最高分']].map(([value,text])=>{const s=document.createElement('span'),v=document.createElement('strong');v.textContent=value;s.append(v,document.createTextNode(text));return s}));
    }else{$('modalEyebrow').textContent='下次一定能更好';$('modalArt').textContent='⌛';$('modalTitle').textContent='今天先收工了';$('modalDescription').textContent=`已完成 ${game.delivered} / ${game.total} 趟搬運。試著先停穩再裝卸，能省下不少時間。`;$('modalPrimary').textContent='重新挑戰';$('modalSecondary').textContent='不限時練習'}
    if(mode!=='won')$('modalArt').style.fontSize='';$('modalPrimary').focus({preventScroll:true});
  }
  function togglePause(){if(game.phase==='playing'){game.pause();showModal('paused')}else if(game.phase==='paused'){game.resume();$('modal').hidden=true;clearInput();last=performance.now();canvas.focus({preventScroll:true})}}
  function action(){if(game.phase==='playing'){game.action();processEvents();updateHUD()}}
  function processEvents(){
    for(const event of game.events.splice(0)){
      if(event.text&&['pickup','drop','delivery','collision','hint'].includes(event.type))toast(event.text);
      if(['pickup','delivery','collision','won'].includes(event.type))beep(event.type);
      if(event.type==='delivery'||event.type==='won'){const v=game.player;for(let i=0;i<(event.type==='won'?70:30);i++)particles.push({x:v.x+(Math.random()-.5)*100,y:v.y+(Math.random()-.5)*100,z:30+Math.random()*90,vx:(Math.random()-.5)*65,vy:(Math.random()-.5)*65,vz:35+Math.random()*60,life:1.5,size:3+Math.random()*3,color:['#f6c446','#5ba98b','#fff6d1','#d9885a'][i%4]})}
    }
    if(game.phase!==lastPhase){
      if(game.phase==='won'||game.phase==='lost'){if(game.phase==='won'){if(practice){game.score=game.delivered*100}else{best=Math.max(best,game.score);try{localStorage.setItem('forklift-works-best',String(best))}catch(_){}}}showModal(game.phase)}lastPhase=game.phase;
    }
  }
  function updateHUD(){
    const seconds=Math.max(0,Math.ceil(game.timeLeft)),carried=game.player.carrying;
    $('timer').textContent=practice?'∞':`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;$('timer').classList.toggle('urgent',!practice&&seconds<30);
    $('progress').textContent=game.delivered;$('total').textContent=` / ${game.total}`;$('score').textContent=String(game.score).padStart(4,'0');$('speedValue').textContent=Math.round(Math.abs(game.player.speed)*.08);$('gear').textContent=Math.abs(game.player.speed)<3?'N':game.player.speed>0?'D':'R';
    $('hintText').textContent=game.hint||'靠近建材，停穩後裝貨';
    const state=carried?.type||'empty';if(state!==lastHUD){lastHUD=state;$('cargoStatus').textContent=carried?`${materials[carried.type].label}搬運中`:'貨叉空載';$('cargoIcon').textContent=carried?'▰':'▱';$('missionTitle').textContent=carried?`送往${materials[carried.type].label}卸貨區`:'找到待運建材';$('missionText').textContent=carried?'將貨叉對準同色工區，停穩後按裝卸。':'跟著地上的亮點，靠近棧板後停穩裝貨。';$('touchAction').textContent=carried?'卸貨':'裝貨'}
  }
  const keyMap={KeyW:'forward',ArrowUp:'forward',KeyS:'backward',ArrowDown:'backward',KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',ShiftLeft:'brake',ShiftRight:'brake'};
  const heldCodes=new Set();
  function syncKeys(){keys.clear();for(const code of heldCodes)if(keyMap[code])keys.add(keyMap[code]);refreshInput()}
  window.addEventListener('keydown',e=>{
    const onControl=e.target.closest?.('button,a,input,select,textarea');
    if(e.code==='Space' && onControl)return;
    if((game.phase==='playing'&&(keyMap[e.code]||['Space','KeyM'].includes(e.code)))||e.code==='Escape')e.preventDefault();
    if(e.code==='Escape'&&!e.repeat){togglePause();return}
    if(game.phase==='ready'){if(e.code==='Enter'&&!e.repeat&&e.target.tagName!=='BUTTON')begin();return}
    if(game.phase!=='playing')return;
    if(keyMap[e.code]){heldCodes.add(e.code);syncKeys()}
    if(e.code==='Space'&&!e.repeat)action();if(e.code==='KeyM'&&!e.repeat)toggleView();
  });
  window.addEventListener('keyup',e=>{heldCodes.delete(e.code);syncKeys()});
  function loseFocus(){heldCodes.clear();clearInput();if(game.phase==='playing'){game.pause();showModal('paused')}}
  window.addEventListener('blur',loseFocus);document.addEventListener('visibilitychange',()=>{if(document.hidden)loseFocus()});
  // Block native copy/context menus without cancelling pointer/tap controls or scrolling.
  const gameApp=$('app');
  const blockNativeGesture=e=>{
    if(e.target.closest?.('input, textarea, select, [contenteditable="true"]'))return;
    if(e.pointerType==='touch'||window.matchMedia('(any-pointer: coarse)').matches||e.target.closest?.('#stage, button'))e.preventDefault();
  };
  for(const type of ['contextmenu','selectstart','dragstart'])gameApp.addEventListener(type,blockNativeGesture,{capture:true,passive:false});
  for(const button of document.querySelectorAll('[data-control]')){
    button.addEventListener('pointerdown',e=>{if(game.phase!=='playing')return;e.preventDefault();button.setPointerCapture(e.pointerId);touches.set(e.pointerId,button.dataset.control);button.classList.add('pressed');refreshInput()});
    const release=e=>{touches.delete(e.pointerId);if(![...touches.values()].includes(button.dataset.control))button.classList.remove('pressed');refreshInput()};
    button.addEventListener('pointerup',release);button.addEventListener('pointercancel',release);button.addEventListener('lostpointercapture',release);
    button.addEventListener('contextmenu',e=>e.preventDefault());
  }
  $('touchAction').addEventListener('pointerdown',e=>{e.preventDefault();$('touchAction').classList.add('pressed');action()});
  $('touchAction').addEventListener('click',e=>{if(e.detail===0)action()});
  window.addEventListener('pointerup',()=>$('touchAction').classList.remove('pressed'));window.addEventListener('pointercancel',()=>$('touchAction').classList.remove('pressed'));
  $('startButton').addEventListener('click',()=>begin());$('practiceButton').addEventListener('click',()=>begin(0,true));$('pauseButton').addEventListener('click',togglePause);
  function toggleView(){overview=!overview;$('viewButton').textContent=overview?'跟車':'全場';if(game.phase==='playing')canvas.focus({preventScroll:true})}$('viewButton').addEventListener('click',toggleView);
  $('soundButton').addEventListener('click',()=>{sound=!sound;$('soundState').textContent=sound?'開':'關';$('soundButton').setAttribute('aria-label',sound?'關閉音效':'開啟音效');beep('pickup');if(game.phase==='playing')canvas.focus({preventScroll:true})});
  $('modalPrimary').addEventListener('click',()=>{heldCodes.clear();if(modalMode==='paused')togglePause();else if(modalMode==='won')begin(practice?0:(game.levelIndex+1)%LEVELS.length);else begin(game.levelIndex,practice)});
  $('modalSecondary').addEventListener('click',()=>{heldCodes.clear();begin(modalMode==='lost'?0:game.levelIndex,modalMode==='lost'||practice)});$('homeButton').addEventListener('click',()=>{heldCodes.clear();goHome()});
  // Keep modal keyboard focus in its visible actions.
  $('modal').addEventListener('keydown',e=>{if(e.key!=='Tab')return;const buttons=[...$('modal').querySelectorAll('button')];const first=buttons[0],last=buttons.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}});
  function frame(now){
    const dt=Math.min(.08,(now-last)/1000||0);last=now;clock+=dt;
    if(game.phase==='playing'){
      accumulator+=dt;while(accumulator>=1/120){if(practice)game.timeLeft=game.level.time;game.update(1/120,input);accumulator-=1/120;if(game.phase!=='playing'){accumulator=0;break}}
      trackTime+=dt;if(trackTime>.08&&Math.abs(game.player.speed)>15){trackTime=0;const v=game.player;for(const off of [-19,19])trackMarks.push({x:v.x-Math.sin(v.angle)*off,y:v.y+Math.cos(v.angle)*off,angle:v.angle,life:1});if(trackMarks.length>180)trackMarks.splice(0,2)}
      processEvents();updateHUD();
    }
    liftVisual+=((game.player.carrying?14:0)-liftVisual)*.15;
    for(const t of trackMarks)t.life=Math.max(0,t.life-dt*.025);
    for(const part of particles){part.life-=dt*.7;part.x+=part.vx*dt;part.y+=part.vy*dt;part.z+=part.vz*dt;part.vz-=130*dt;if(part.z<0){part.z=0;part.vz=0}}
    particles=particles.filter(p=>p.life>0);
    if(clock>toastEnd)$('toast').classList.remove('show');render();requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
