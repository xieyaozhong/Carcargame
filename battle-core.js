/* BrickCore — deterministic, host-authoritative construction combat. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrickCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const W = 1600, H = 1200, TAU = Math.PI * 2;
  const VEHICLES = Object.freeze({
    forklift: Object.freeze({ name:'堆高機',tagline:'靈活突擊',hp:140,speed:205,damage:25,range:112,cooldown:.55,skillCooldown:7,description:'快速貨叉突擊，衝刺技能能突破包圍。',skillName:'加速衝刺',color:'#f4c439' }),
    wrecker: Object.freeze({ name:'鐵球車',tagline:'範圍重擊',hp:185,speed:150,damage:34,range:150,cooldown:1.05,skillCooldown:9,description:'鐵球橫掃大範圍敵人，旋風技能震退四周對手。',skillName:'全周旋風',color:'#ef7c39' }),
    crane: Object.freeze({ name:'吊車',tagline:'遠程壓制',hp:125,speed:165,damage:32,range:380,cooldown:1.15,skillCooldown:10,description:'拋投重物打擊遠方敵人，技能造成大範圍落石。',skillName:'重型吊落',color:'#5d9fce' }),
    bulldozer: Object.freeze({ name:'推土機',tagline:'重裝前鋒',hp:230,speed:140,damage:32,range:120,cooldown:.8,skillCooldown:8,description:'堅固鏟斗重擊前方，破陣技能帶著護盾推進。',skillName:'破陣推進',color:'#edc72f' })
  });
  const MODES = Object.freeze({
    elimination:Object.freeze({name:'淘汰對決',description:'擊敗所有駕駛，最後存活者獲勝。'}),
    score:Object.freeze({name:'積分爭霸',description:'限時內取得最高積分，死亡後可重生。'}),
    foreman:Object.freeze({name:'工頭保衛',description:'保護我方工頭，擊破敵方基地。'})
  });
  const SHOP = Object.freeze([
    Object.freeze({id:'repair',name:'維修包',description:'立即恢復 75 耐久。',cost:80}),
    Object.freeze({id:'shield',name:'積木護盾',description:'10 秒內減少 60% 傷害。',cost:110}),
    Object.freeze({id:'boost',name:'渦輪加速',description:'12 秒提升車速 40%。',cost:90}),
    Object.freeze({id:'damage',name:'強化武器',description:'每級提升 20% 攻擊力，最多 3 級。',cost:160,maxLevel:3}),
    Object.freeze({id:'speed',name:'傳動升級',description:'每級提升 12% 車速，最多 3 級。',cost:130,maxLevel:3})
  ]);
  const NPC = {
    raider:{hp:46,speed:95,damage:9,range:82,cooldown:1.25,radius:17,score:30,coins:35},
    drone:{hp:35,speed:112,damage:8,range:260,cooldown:1.7,radius:18,score:35,coins:40},
    bulldozer:{hp:135,speed:88,damage:18,range:106,cooldown:1.5,radius:29,score:75,coins:70},
    wrecker:{hp:105,speed:95,damage:16,range:140,cooldown:1.65,radius:27,score:65,coins:65}
  };
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const finite=(v,fallback=0)=>typeof v==='number'&&Number.isFinite(v)?v:fallback;
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  const approach=(n,target,d)=>n<target?Math.min(target,n+d):Math.max(target,n-d);
  const own=(obj,key)=>typeof key==='string'&&Object.prototype.hasOwnProperty.call(obj,key);
  const cleanName=(s,fallback)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,20)||fallback:fallback;
  function circleRect(x,y,r,o) { return Math.hypot(x-clamp(x,o.x-o.w/2,o.x+o.w/2),y-clamp(y,o.y-o.h/2,o.y+o.h/2))<r; }
  function normalizedInput(input) {
    input=input&&typeof input==='object'?input:{};
    return {throttle:clamp(finite(input.throttle),-1,1),steer:clamp(finite(input.steer),-1,1),brake:input.brake===true,attack:input.attack===true,skill:input.skill===true};
  }
  class Arena {
    constructor(options={}) {
      if(!options||typeof options!=='object')options={};
      this._seed=(finite(options.seed,Date.now())>>>0)||1;
      this._id=0;this._inputs=new Map();this._accumulator=0;this._spawnCountdown=4;this._hadCompetition=false;
      this.events=[];
      const mode=own(MODES,options.mode)?options.mode:'score';
      const duration=clamp(finite(options.duration,180),1,600);
      this.state={version:1,tick:0,time:0,timeLeft:duration,mode,phase:'playing',players:[],enemies:[],projectiles:[],pickups:[],obstacles:[],foremen:[],effects:[],winner:null,reason:'',wave:1};
      this.state.obstacles=[
        {id:'wall-a',x:565,y:315,w:185,h:115,height:64,color:'#4d9bb4',kind:'container'},
        {id:'wall-b',x:1035,y:315,w:185,h:115,height:64,color:'#db7245',kind:'container'},
        {id:'wall-c',x:565,y:885,w:185,h:115,height:46,color:'#b9bec4',kind:'concrete'},
        {id:'wall-d',x:1035,y:885,w:185,h:115,height:46,color:'#b9bec4',kind:'concrete'},
        {id:'wall-e',x:800,y:190,w:95,h:90,height:42,color:'#e7bd42',kind:'barrier'},
        {id:'wall-f',x:800,y:1010,w:95,h:90,height:42,color:'#e7bd42',kind:'barrier'}
      ];
      const list=Array.isArray(options.players)?options.players.slice(0,4):[{id:'local',name:'積木工程師',vehicle:'forklift'}];
      const ids=new Set();
      for(let i=0;i<list.length;i++) {
        const raw=list[i]&&typeof list[i]==='object'?list[i]:{};
        const id=typeof raw.id==='string'&&/^[\w.-]{1,80}$/.test(raw.id)?raw.id:'player-'+i;
        if(ids.has(id))continue;ids.add(id);
        const vehicle=own(VEHICLES,raw.vehicle)?raw.vehicle:'forklift';const cfg=VEHICLES[vehicle];
        const team=raw.team===0||raw.team===1?raw.team:i%2;
        const p={id,name:cleanName(raw.name,'駕駛 '+(i+1)),vehicle,team,x:0,y:0,angle:0,speed:0,hp:cfg.hp,maxHp:cfg.hp,score:0,coins:100,kills:0,alive:true,respawnIn:0,cooldown:0,skillCooldown:0,shieldTime:2.5,boostTime:0,damageLevel:0,speedLevel:0,bot:raw.bot===true,radius:27,attackTime:0,skillTime:0,invulnerableTime:2.5};
        this._spawnPlayer(p,i);this.state.players.push(p);this._inputs.set(id,normalizedInput({}));
      }
      this._hadCompetition=this.state.players.length>1;
      if(mode==='foreman')this.state.foremen=[{id:'foreman-0',team:0,x:170,y:600,hp:650,maxHp:650,radius:40},{id:'foreman-1',team:1,x:1430,y:600,hp:650,maxHp:650,radius:40}];
      for(let i=0;i<4;i++)this._spawnEnemy(i<2?'raider':i===2?'drone':'bulldozer');
    }
    _random() { let t=this._seed+=0x6D2B79F5;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296; }
    _next(prefix) { return prefix+'-'+(++this._id); }
    _emit(type,text,playerId) {const e={type,text};if(playerId)e.playerId=playerId;this.events.push(e);if(this.events.length>80)this.events.shift();}
    _effect(type,x,y,radius=35,color='#f6c742') {this.state.effects.push({id:this._next('fx'),type,x,y,radius,color,ttl:type==='spawn'?1.1:.4});if(this.state.effects.length>100)this.state.effects.shift();}
    _spawnPlayer(p,index) {
      const positions=this.state.mode==='foreman'?[[260,380],[1340,820],[260,820],[1340,380]]:[[270,330],[1330,870],[270,870],[1330,330]];
      let pos=positions[index%4];
      if(this.state.mode==='foreman') {const mates=this.state.players.filter(q=>q.team===p.team&&q.id!==p.id).length;pos=[p.team===0?260:1340,mates%2?820:380];}
      p.x=pos[0];p.y=pos[1];p.angle=p.team===0?0:Math.PI;p.speed=0;
    }
    setInput(playerId,input) {
      if(typeof playerId!=='string'||!this._inputs.has(playerId)||this.state.phase!=='playing')return false;
      const p=this.state.players.find(p=>p.id===playerId);if(!p||!p.alive)return false;
      this._inputs.set(playerId,normalizedInput(input));return true;
    }
    snapshot() {return JSON.parse(JSON.stringify(this.state));}
    buy(playerId,itemId) {
      const fail=message=>({ok:false,message});
      if(this.state.phase!=='playing')return fail('本場已結束。');
      const p=this.state.players.find(p=>p.id===playerId);if(!p||!p.alive)return fail('必須存活時才能購買。');
      if(typeof itemId!=='string')return fail('找不到這項道具。');
      const item=SHOP.find(i=>i.id===itemId);if(!item)return fail('找不到這項道具。');
      const level=itemId==='damage'?p.damageLevel:itemId==='speed'?p.speedLevel:0;
      if(item.maxLevel&&level>=item.maxLevel)return fail('已達最高等級。');
      if(itemId==='repair'&&p.hp>=p.maxHp)return fail('載具耐久已滿。');
      if(itemId==='shield'&&p.shieldTime>1)return fail('護盾仍在生效。');
      if(itemId==='boost'&&p.boostTime>1)return fail('加速仍在生效。');
      if(p.coins<item.cost)return fail('點數不足，擊敗敵人獲得更多點數。');
      p.coins-=item.cost;
      if(itemId==='repair'){p.hp=Math.min(p.maxHp,p.hp+75);this._effect('heal',p.x,p.y,40,'#56c695');}
      if(itemId==='shield')p.shieldTime=10;
      if(itemId==='boost')p.boostTime=12;
      if(itemId==='damage')p.damageLevel++;
      if(itemId==='speed')p.speedLevel++;
      this._emit('buy','已購買'+item.name,p.id);return {ok:true,message:'已購買'+item.name};
    }
    removePlayer(playerId) {
      const p=this.state.players.find(p=>p.id===playerId);if(!p)return false;
      this._inputs.delete(playerId);p.alive=false;p.hp=0;p.speed=0;p.respawnIn=0;p.disconnected=true;
      this._emit('leave',p.name+'已離線',p.id);this._checkEnd();
      return true;
    }
    update(dt) {
      if(this.state.phase!=='playing'||typeof dt!=='number'||!Number.isFinite(dt)||dt<=0)return;
      this._accumulator+=Math.min(dt,.1);
      while(this._accumulator>=1/60&&this.state.phase==='playing') {this._accumulator-=1/60;this._step(1/60);}
    }
    _step(dt) {
      const s=this.state;s.tick++;s.time+=dt;s.timeLeft=Math.max(0,s.timeLeft-dt);s.wave=1+Math.floor(s.time/30);
      for(const e of s.effects)e.ttl-=dt;s.effects=s.effects.filter(e=>e.ttl>0);
      for(const p of s.players) {
        for(const key of ['cooldown','skillCooldown','shieldTime','boostTime','attackTime','skillTime','invulnerableTime'])p[key]=Math.max(0,p[key]-dt);
        if(!p.alive) {
          if(p.respawnIn>0&&!p.disconnected) {p.respawnIn=Math.max(0,p.respawnIn-dt);if(p.respawnIn===0)this._respawn(p);}
          continue;
        }
        const input=p.bot?this._botInput(p):this._inputs.get(p.id)||normalizedInput({});
        this._drive(p,input,dt);
        if(input.skill&&p.skillCooldown===0)this._attack(p,true);
        if(input.attack&&p.cooldown===0)this._attack(p,false);
      }
      for(const e of s.enemies)if(e.alive)this._enemyStep(e,dt);
      this._projectileStep(dt);
      this._pickupStep(dt);
      s.enemies=s.enemies.filter(e=>e.alive);
      this._spawnCountdown-=dt;
      if(this._spawnCountdown<=0){this._spawnCountdown=Math.max(2.5,6-s.wave*.4);for(let i=0;i<Math.min(3,1+Math.floor(s.wave/3));i++)this._spawnEnemy();}
      this._checkEnd();
    }
    _respawn(p) {
      p.alive=true;p.hp=p.maxHp;p.speed=0;p.cooldown=.5;p.shieldTime=3;p.invulnerableTime=3;p.boostTime=0;
      this._spawnPlayer(p,this.state.players.indexOf(p));this._inputs.set(p.id,normalizedInput({}));this._effect('spawn',p.x,p.y,48,'#90cdeb');this._emit('respawn',p.name+'重新上場',p.id);
    }
    _clear(x,y,r) {return x>=r+10&&x<=W-r-10&&y>=r+10&&y<=H-r-10&&!this.state.obstacles.some(o=>circleRect(x,y,r,o));}
    _lineClear(a,b,r=2) {const n=Math.max(1,Math.ceil(dist(a,b)/18));for(let i=1;i<n;i++)if(!this._clear(a.x+(b.x-a.x)*i/n,a.y+(b.y-a.y)*i/n,r))return false;return true;}
    _drive(p,input,dt) {
      const cfg=VEHICLES[p.vehicle],max=cfg.speed*(1+p.speedLevel*.12)*(p.boostTime>0?1.4:1);
      const throttle=input.throttle;
      if(input.brake)p.speed=approach(p.speed,0,600*dt);
      else if(throttle)p.speed=clamp(p.speed+throttle*275*dt,-max*.55,max);
      else p.speed=approach(p.speed,0,165*dt);
      const reverse=Math.abs(p.speed)>8?Math.sign(p.speed):throttle<0?-1:1;
      p.angle=wrap(p.angle+input.steer*reverse*(p.vehicle==='bulldozer'?1.7:2.2)*dt);
      this._move(p,Math.cos(p.angle)*p.speed*dt,Math.sin(p.angle)*p.speed*dt,p.radius);
    }
    _move(body,dx,dy,r) {
      // Knockback is also swept, so a thin barricade cannot be skipped in one hit.
      const length=Math.hypot(dx,dy);
      if(length>8){const count=Math.ceil(length/8);let clear=true;for(let i=0;i<count;i++)if(!this._move(body,dx/count,dy/count,r))clear=false;return clear;}
      if(this._clear(body.x+dx,body.y+dy,r)){body.x+=dx;body.y+=dy;return true;}
      if(this._clear(body.x+dx,body.y,r))body.x+=dx;
      if(this._clear(body.x,body.y+dy,r))body.y+=dy;
      if('speed'in body)body.speed*=.35;return false;
    }
    _hostile(a,b) {
      if(a.id===b.id||b.hp<=0||b.alive===false||b.disconnected)return false;
      if(a.team===-1)return b.team!==-1;
      if(b.team===-1)return true;
      return this.state.mode!=='foreman'||a.team!==b.team;
    }
    _targets(attacker) {return this.state.players.concat(this.state.enemies,this.state.foremen).filter(t=>this._hostile(attacker,t));}
    _aim(p,range) {
      let target=null,best=Infinity;
      for(const t of this._targets(p)){const d=dist(p,t),angle=Math.atan2(t.y-p.y,t.x-p.x);if(d<range+(t.radius||24)&&Math.abs(wrap(angle-p.angle))<=Math.PI/3&&d<best&&this._lineClear(p,t)){target=t;best=d;}}
      return target?Math.atan2(target.y-p.y,target.x-p.x):p.angle;
    }
    _attack(p,special) {
      if(!p.alive)return;
      const cfg=VEHICLES[p.vehicle],factor=1+p.damageLevel*.2;
      if(special){p.skillCooldown=cfg.skillCooldown;p.skillTime=.65;}else{p.cooldown=cfg.cooldown;p.attackTime=.28;}
      if(special&&(p.vehicle==='forklift'||p.vehicle==='bulldozer')) {
        p.boostTime=Math.max(p.boostTime,p.vehicle==='forklift'?2.4:2);
        p.shieldTime=Math.max(p.shieldTime,1.8);
        const aim=this._aim(p,180);this._melee(p,aim,p.vehicle==='forklift'?190:175,Math.PI*.75,cfg.damage*factor*1.7,75);
        // A short swept dash stops at walls and never teleports through them.
        for(let i=0;i<8;i++)if(!this._move(p,Math.cos(p.angle)*9,Math.sin(p.angle)*9,p.radius))break;
        this._effect('swing',p.x,p.y,170,cfg.color);return;
      }
      if(p.vehicle==='crane') {
        const range=special?430:cfg.range,aim=this._aim(p,range);
        this.state.projectiles.push({id:this._next('shot'),x:p.x+Math.cos(aim)*45,y:p.y+Math.sin(aim)*45,z:65,angle:aim,type:special?'heavy':'brick',ownerId:p.id,team:p.team,damage:cfg.damage*factor*(special?2:1),radius:special?115:56,ttl:special?1.25:1.15,speed:340,travel:0,maxTravel:range,hitRadius:special?20:15});
        return;
      }
      const range=special?210:cfg.range;
      const arc=p.vehicle==='wrecker'?(special?TAU:Math.PI*1.2):p.vehicle==='bulldozer'?Math.PI*.85:Math.PI*.55;
      this._melee(p,this._aim(p,range),range,arc,cfg.damage*factor*(special?1.65:1),special?95:24);
      this._effect('swing',p.x,p.y,range,cfg.color);
    }
    _melee(owner,angle,range,arc,damage,knockback=0) {
      for(const t of this._targets(owner)) {
        const d=dist(owner,t),diff=Math.abs(wrap(Math.atan2(t.y-owner.y,t.x-owner.x)-angle));
        if(d<=range+(t.radius||24)&&diff<=arc/2&&this._lineClear(owner,t)) {
          this._damage(t,damage,owner);
          if(t.alive!==false&&!this.state.foremen.includes(t)&&knockback){const ratio=knockback/Math.max(1,d);this._move(t,(t.x-owner.x)*ratio,(t.y-owner.y)*ratio,t.radius||24);}
        }
      }
    }
    _damage(target,damage,owner) {
      if(target.hp<=0||target.alive===false||!Number.isFinite(damage)||damage<=0)return;
      if(target.invulnerableTime>0)return;
      const amount=damage*(target.shieldTime>0?.4:1);
      target.hp=Math.max(0,target.hp-amount);this._effect('hit',target.x,target.y,20,target.team===-1?'#ef735e':'#ffd84b');
      if(target.hp>0)return;
      if(this.state.foremen.includes(target)){this._effect('blast',target.x,target.y,100,'#ed7759');return;}
      target.alive=false;target.speed=0;target.respawnIn=0;
      const player=this.state.players.find(p=>p.id===target.id);
      if(player){player.coins=Math.max(0,player.coins-30);if(this.state.mode!=='elimination'&&!player.disconnected)player.respawnIn=4;this._inputs.set(player.id,normalizedInput({}));}
      const killer=owner&&this.state.players.find(p=>p.id===owner.id);
      if(killer&&killer.id!==target.id) {
        const reward=target.team===-1?NPC[target.type]:null;killer.score+=reward?reward.score:120;killer.coins+=reward?reward.coins:100;killer.kills++;
        this._emit('kill',killer.name+'擊敗'+(target.name||'工地敵人'),killer.id);
      }
      this._effect('blast',target.x,target.y,60,'#f1bc38');
      this.state.pickups.push({id:this._next('drop'),x:target.x,y:target.y,type:this._random()<.25?'repair':'coin',value:25,ttl:18});
      if(player)this._emit('death',player.name+'的載具被擊破',player.id);
    }
    _projectileStep(dt) {
      const s=this.state;
      for(const shot of s.projectiles) {
        shot.ttl-=dt;const step=shot.speed*dt;shot.travel+=step;
        const nx=shot.x+Math.cos(shot.angle)*step,ny=shot.y+Math.sin(shot.angle)*step;
        let explode=!this._clear(nx,ny,shot.hitRadius||8);
        shot.x=clamp(nx,10,W-10);shot.y=clamp(ny,10,H-10);
        shot.z=shot.type==='bolt'?22:Math.max(10,60+Math.sin(Math.min(1,shot.travel/shot.maxTravel)*Math.PI)*85);
        const owner=s.players.find(p=>p.id===shot.ownerId)||s.enemies.find(e=>e.id===shot.ownerId)||{id:shot.ownerId,team:shot.team};
        if(!explode)explode=this._targets(owner).some(t=>dist(shot,t)<(t.radius||24)+(shot.hitRadius||8));
        if(explode||shot.ttl<=0||shot.travel>=shot.maxTravel) {
          for(const t of this._targets(owner))if(dist(shot,t)<=shot.radius+(t.radius||24)&&this._lineClear(shot,t))this._damage(t,shot.damage,owner);
          this._effect('blast',shot.x,shot.y,shot.radius,shot.type==='bolt'?'#d0666c':'#f3c33b');shot.ttl=0;
        }
      }
      s.projectiles=s.projectiles.filter(p=>p.ttl>0).slice(-80);
    }
    _pickupStep(dt) {
      for(const item of this.state.pickups) {
        item.ttl-=dt;
        const player=this.state.players.find(p=>p.alive&&dist(p,item)<p.radius+20);
        if(player){if(item.type==='repair')player.hp=Math.min(player.maxHp,player.hp+item.value);else{player.coins+=item.value;player.score+=10;}item.ttl=0;}
      }
      this.state.pickups=this.state.pickups.filter(p=>p.ttl>0).slice(-60);
    }
    _spawnEnemy(forcedType) {
      if(this.state.enemies.filter(e=>e.alive).length>=16)return false;
      const kinds=this.state.wave===1?['raider','raider','drone','bulldozer','wrecker']:['raider','drone','bulldozer','wrecker'];
      const type=own(NPC,forcedType)?forcedType:kinds[Math.floor(this._random()*kinds.length)],cfg=NPC[type];
      let pos=null;
      for(let i=0;i<50;i++) {
        const edge=Math.floor(this._random()*4),a=70+this._random()*(W-140),b=70+this._random()*(H-140);
        const candidate={x:edge===0?65:edge===1?W-65:a,y:edge===2?65:edge===3?H-65:b};
        if(this._clear(candidate.x,candidate.y,cfg.radius)&&!this.state.players.some(p=>p.alive&&dist(candidate,p)<220)&&!this.state.foremen.some(f=>dist(candidate,f)<250)){pos=candidate;break;}
      }
      if(!pos)return false;
      const hp=cfg.hp*(1+Math.min(4,this.state.wave-1)*.08);
      this.state.enemies.push({id:this._next('enemy'),type,x:pos.x,y:pos.y,angle:this._random()*TAU,hp,maxHp:hp,team:-1,alive:true,radius:cfg.radius,cooldown:1.5,speed:cfg.speed,attackTime:0,spawnTime:1});
      this._effect('spawn',pos.x,pos.y,38,'#ea8b75');return true;
    }
    _botInput(p) {
      const targets=this._targets(p);let target=null,best=Infinity;
      for(const t of targets){let d=dist(p,t);if(this.state.mode==='foreman'&&this.state.foremen.includes(t))d*=.7;if(d<best){best=d;target=t;}}
      if(!target)return normalizedInput({});
      const cfg=VEHICLES[p.vehicle],d=dist(p,target);let desired=Math.atan2(target.y-p.y,target.x-p.x);
      // Steer around a blocked direct line toward the clear central cross corridor.
      if(!this._lineClear(p,target,35)){
        const waypoint=Math.abs(p.y-600)>90?{x:p.x,y:600}:{x:target.x,y:600};desired=Math.atan2(waypoint.y-p.y,waypoint.x-p.x);
      }
      const diff=wrap(desired-p.angle),range=p.vehicle==='crane'?250:cfg.range*.75;
      const forward=d>range?1:(p.vehicle==='crane'&&d<140?-.5:0);
      return normalizedInput({throttle:Math.abs(diff)>1.3?.25:forward,steer:clamp(diff*2,-1,1),brake:d<range&&p.vehicle!=='crane',attack:d<cfg.range+70,skill:d<(p.vehicle==='crane'?400:180)});
    }
    _enemyStep(e,dt) {
      const cfg=NPC[e.type];e.cooldown=Math.max(0,e.cooldown-dt);e.attackTime=Math.max(0,e.attackTime-dt);e.spawnTime=Math.max(0,e.spawnTime-dt);
      let target=null,best=Infinity;
      for(const t of this.state.players.concat(this.state.foremen))if(t.hp>0&&t.alive!==false&&!t.disconnected){let d=dist(e,t);if(this.state.foremen.includes(t))d*=1.2;if(d<best){best=d;target=t;}}
      if(!target)return;
      const distance=dist(e,target),desired=Math.atan2(target.y-e.y,target.x-e.x);e.angle=wrap(e.angle+clamp(wrap(desired-e.angle),-2.4*dt,2.4*dt));
      if(distance>cfg.range*.72){let angle=desired;
        if(!this._lineClear(e,target,cfg.radius)){const mid={x:e.x,y:600};if(Math.abs(e.y-600)<65)mid.x=target.x;angle=Math.atan2(mid.y-e.y,mid.x-e.x);}
        this._move(e,Math.cos(angle)*cfg.speed*dt,Math.sin(angle)*cfg.speed*dt,cfg.radius);
      }
      if(distance<=cfg.range+(target.radius||24)&&e.cooldown===0&&e.spawnTime===0&&this._lineClear(e,target)){
        e.cooldown=cfg.cooldown;e.attackTime=.3;
        if(e.type==='drone')this.state.projectiles.push({id:this._next('bolt'),x:e.x,y:e.y,z:22,angle:desired,type:'bolt',ownerId:e.id,team:-1,damage:cfg.damage,radius:16,ttl:1.5,speed:250,travel:0,maxTravel:330,hitRadius:7});
        else{this._damage(target,cfg.damage,e);this._effect('swing',e.x,e.y,cfg.range,'#e78e73');}
      }
    }
    _finish(winner,reason) {
      if(this.state.phase!=='playing')return;
      this.state.phase='finished';this.state.winner=winner;this.state.reason=reason;
      this.state.players.forEach(p=>p.speed=0);this._emit('finish',reason,winner&&winner.id);
    }
    _checkEnd() {
      const s=this.state;if(s.phase!=='playing')return;
      const connected=s.players.filter(p=>!p.disconnected);
      if(!connected.length){this._finish(null,'所有駕駛已離線，本場結束。');return;}
      if(s.mode==='elimination'){
        const living=connected.filter(p=>p.alive);
        if(this._hadCompetition&&living.length<=1){this._finish(living.length?{id:living[0].id,name:living[0].name}:null,living.length?living[0].name+'成為最後存活的駕駛！':'所有載具同時退場，平手。');return;}
      }
      if(s.mode==='foreman'){
        const fallen=s.foremen.filter(f=>f.hp<=0);
        if(fallen.length){const team=fallen.length===1?1-fallen[0].team:null;this._finish(team===null?null:{team,name:team===0?'藍隊':'橘隊'},team===null?'雙方工頭同時倒下，平手。':(team===0?'藍隊':'橘隊')+'成功擊破敵方工頭！');return;}
        if(this._hadCompetition){const teams=new Set(connected.map(p=>p.team));if(teams.size===1&&this.state.players.some(p=>p.disconnected&&p.team!==connected[0].team)){const team=connected[0].team;this._finish({team,name:team===0?'藍隊':'橘隊'},'對方隊伍已全部離線。');return;}}
      }
      if(s.timeLeft>1e-7)return;
      s.timeLeft=0;
      if(s.mode==='foreman') {
        const a=s.foremen[0],b=s.foremen[1],diff=a.hp/a.maxHp-b.hp/b.maxHp;
        const team=Math.abs(diff)<1e-8?null:diff>0?0:1;
        this._finish(team===null?null:{team,name:team===0?'藍隊':'橘隊'},team===null?'時間到，雙方工頭耐久相同，平手。':'時間到，'+(team===0?'藍隊':'橘隊')+'工頭剩餘耐久較高！');
      }else {
        const eligible=s.mode==='elimination'?connected.filter(p=>p.alive):connected;
        const ranked=eligible.slice().sort((a,b)=>b.score-a.score),top=ranked[0],tied=top&&ranked.filter(p=>p.score===top.score).length>1;
        this._finish(top&&!tied?{id:top.id,name:top.name}:null,top&&!tied?'時間到，'+top.name+'以 '+top.score+' 分獲勝！':'時間到，最高積分相同，平手。');
      }
    }
  }
  return {W,H,VEHICLES,MODES,SHOP,Arena};
});
