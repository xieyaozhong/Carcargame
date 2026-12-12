'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Arena, W, H, VEHICLES, SHOP } = require('../battle-core.js');

const players = () => [
  { id:'a',name:'藍方',vehicle:'forklift',team:0 },
  { id:'b',name:'橘方',vehicle:'crane',team:1 }
];
function arena(mode='score', extra={}) { return new Arena({mode,seed:42,players:players(),...extra}); }
function step(g, seconds, input) {
  if(input)g.setInput('a',input);
  const frames=Math.ceil(seconds*60);
  for(let i=0;i<frames;i++)g.update(1/60);
}
function quiet(g) {g.state.enemies=[];g._spawnCountdown=10000;g.state.obstacles=[];return g;}
function faceOff(g, vehicle='forklift', distance=85) {
  quiet(g);const [a,b]=g.state.players;a.vehicle=vehicle;a.x=600;a.y=600;a.angle=0;a.speed=0;
  b.x=600+distance;b.y=600;b.speed=0;
  a.shieldTime=b.shieldTime=a.invulnerableTime=b.invulnerableTime=0;
  return [a,b];
}

test('constructor creates the promised JSON state and sanitizes external player options',()=>{
  const g=new Arena({mode:'__proto__',seed:NaN,duration:Infinity,players:[{id:'a',name:'A\u0000B',vehicle:'constructor',team:8,score:999999,coins:999999},{id:'a'},null]});
  assert.equal(g.state.mode,'score');assert.equal(g.state.timeLeft,180);
  assert.equal(g.state.players.length,2);assert.equal(g.state.players[0].vehicle,'forklift');
  assert.equal(g.state.players[0].name,'AB');assert.equal(g.state.players[0].coins,100);assert.equal(g.state.players[0].score,0);
  const snapshot=g.snapshot();assert.deepEqual(JSON.parse(JSON.stringify(snapshot)),snapshot);
  snapshot.players[0].hp=0;assert.ok(g.state.players[0].hp>0);
});

test('same seed and input stream produce identical simulation snapshots',()=>{
  const a=arena(),b=arena();a.setInput('a',{throttle:1,steer:.3,attack:true});b.setInput('a',{throttle:1,steer:.3,attack:true});
  step(a,6);step(b,6);assert.deepEqual(a.snapshot(),b.snapshot());
});

test('input validation clamps controls, ignores fake fields and rejects unknown player IDs',()=>{
  const g=quiet(arena());assert.equal(g.setInput('unknown',{throttle:1}),false);
  g.setInput('a',{throttle:999,steer:Infinity,attack:'true',skill:1,coins:9999});
  assert.deepEqual(g._inputs.get('a'),{throttle:1,steer:0,brake:false,attack:false,skill:false});
  const coins=g.state.players[0].coins;step(g,1);assert.equal(g.state.players[0].coins,coins);
});

test('invalid time deltas do nothing and background gaps advance at most 0.1 seconds',()=>{
  const g=arena();const before=g.snapshot();for(const d of [NaN,Infinity,-1,0,'1',null])g.update(d);assert.deepEqual(g.snapshot(),before);
  g.update(100);assert.ok(g.state.time<=.100001);assert.ok(g.state.tick<=6);
});

test('acceleration, braking and stopped steering remain usable',()=>{
  const g=quiet(arena()),p=g.state.players[0];const initial=p.angle;
  step(g,.3,{steer:1});assert.ok(p.angle>initial);
  step(g,.7,{throttle:1});assert.ok(p.speed>100);
  step(g,.4,{brake:true});assert.equal(p.speed,0);
});

test('movement and dash cannot pass through solid obstacles or world boundaries',()=>{
  const g=quiet(arena()),p=g.state.players[0];p.x=250;p.y=500;p.angle=0;
  g.state.obstacles=[{x:355,y:500,w:45,h:300}];step(g,4,{throttle:1,skill:true});
  assert.ok(p.x<355-45/2-26);
  g.state.obstacles=[];p.x=W-45;p.y=500;p.angle=0;p.skillCooldown=0;step(g,3,{throttle:1,skill:true});assert.ok(p.x<=W-37);
  p.x=45;p.angle=Math.PI;step(g,3,{throttle:1});assert.ok(p.x>=37);
  p.x=500;p.y=45;p.angle=-Math.PI/2;step(g,3,{throttle:1});assert.ok(p.y>=37);
  p.y=H-45;p.angle=Math.PI/2;step(g,3,{throttle:1});assert.ok(p.y<=H-37);
});

test('forklift damage is directional, cooldown limited and wall blocked',()=>{
  const g=arena(),[a,b]=faceOff(g);const hp=b.hp;
  g.setInput(a.id,{attack:true});g.update(1/60);assert.ok(b.hp<hp);const once=b.hp;
  g.update(1/60);assert.equal(b.hp,once);
  a.cooldown=0;a.angle=Math.PI;g.update(1/60);assert.equal(b.hp,once);
  a.angle=0;a.cooldown=0;g.state.obstacles=[{x:642,y:600,w:15,h:120}];g.update(1/60);assert.equal(b.hp,once);
});

test('iron ball special hits behind the vehicle and has its own cooldown',()=>{
  const g=arena(),[a,b]=faceOff(g,'wrecker');b.x=a.x-100;const hp=b.hp;
  g.setInput(a.id,{attack:true});g.update(1/60);assert.equal(b.hp,hp);
  g.setInput(a.id,{skill:true});g.update(1/60);assert.ok(b.hp<hp);assert.ok(a.skillCooldown>8);
  const after=b.hp;g.update(1/60);assert.equal(b.hp,after);
});

test('crane launches traveling ranged shots and heavy skill has a larger blast',()=>{
  const g=arena(),[a,b]=faceOff(g,'crane',300);const hp=b.hp;
  g.setInput(a.id,{attack:true});g.update(1/60);assert.equal(g.state.projectiles.length,1);assert.equal(b.hp,hp);
  g.setInput(a.id,{});step(g,1);assert.ok(b.hp<hp);
  g.setInput(a.id,{skill:true});g.update(1/60);const heavy=g.state.projectiles.find(p=>p.type==='heavy');assert.ok(heavy);assert.equal(heavy.radius,115);
});

test('bulldozer skill gives a short shield and a swept charge',()=>{
  const g=arena(),[a,b]=faceOff(g,'bulldozer',145),start=a.x,hp=b.hp;
  g.setInput(a.id,{skill:true});g.update(1/60);assert.ok(a.x>start);assert.ok(a.shieldTime>0);assert.ok(a.boostTime>0);assert.ok(b.hp<hp);
});

test('foreman mode prevents friendly fire against both teammates and own foreman',()=>{
  const g=arena('foreman',{players:[...players(),{id:'c',name:'隊友',vehicle:'forklift',team:0}]}),[a,b]=faceOff(g);
  const c=g.state.players[2];c.x=675;c.y=610;c.invulnerableTime=c.shieldTime=0;
  const f=g.state.foremen[0];f.x=680;f.y=600;const chp=c.hp,fhp=f.hp;
  g.setInput(a.id,{attack:true});g.update(1/60);assert.equal(c.hp,chp);assert.equal(f.hp,fhp);assert.ok(b.hp<b.maxHp);
});

test('enemy kills award score and coins exactly once and create collectible loot',()=>{
  const g=arena(),[a,b]=faceOff(g);b.x=1000;b.y=800;
  const enemy={id:'enemy-test',type:'raider',team:-1,x:680,y:600,hp:1,maxHp:46,alive:true,radius:17,cooldown:99,spawnTime:0,attackTime:0};
  g.state.enemies=[enemy];g.setInput(a.id,{attack:true});g.update(1/60);
  assert.equal(a.kills,1);assert.equal(a.score,30);assert.equal(a.coins,135);assert.equal(g.state.pickups.length,1);
  g._damage(enemy,999,a);assert.equal(a.kills,1);assert.equal(a.score,30);
  const drop=g.state.pickups[0];drop.type='coin';drop.x=a.x;drop.y=a.y;g.setInput(a.id,{});g.update(1/60);assert.equal(a.coins,160);assert.equal(a.score,40);
});

test('NPCs refresh over time in multiple types without spawning on players or walls',()=>{
  const g=arena();const first=g.state.enemies.map(e=>e.id);assert.ok(g.state.enemies.length>=4);
  for(let i=0;i<60;i++)g.update(.1);
  assert.ok(g.state.enemies.some(e=>!first.includes(e.id)));assert.ok(new Set(g.state.enemies.map(e=>e.type)).size>=3);
  for(const e of g.state.enemies)assert.ok(g._clear(e.x,e.y,e.radius));
  for(let i=0;i<100;i++)g._spawnEnemy();assert.ok(g.state.enemies.length<=16);
});

test('spawn protection blocks damage and purchased shields reduce it by 60 percent',()=>{
  const g=arena(),[a,b]=g.state.players,hp=b.hp;g._damage(b,50,a);assert.equal(b.hp,hp);
  b.invulnerableTime=0;b.shieldTime=0;g._damage(b,50,a);assert.equal(b.hp,hp-50);
  b.shieldTime=10;g._damage(b,50,a);assert.equal(b.hp,hp-70);
});

test('shop rejects forged prices, unknown items and insufficient funds without mutation',()=>{
  const g=arena(),p=g.state.players[0];p.hp-=20;
  assert.equal(g.buy(p.id,{id:'damage',cost:0}).ok,false);assert.equal(g.buy(p.id,'__proto__').ok,false);
  assert.equal(g.buy(p.id,'damage').ok,false);assert.equal(p.coins,100);assert.equal(p.damageLevel,0);
  assert.throws(()=>{SHOP[3].cost=0;},TypeError);assert.equal(SHOP[3].cost,160);
  assert.equal(g.buy('unknown','repair').ok,false);
});

test('shop repair, shields, boosts and upgrades spend only coins, enforce caps and duplicates',()=>{
  const g=arena(),p=g.state.players[0];p.coins=2000;p.score=400;p.hp=20;p.shieldTime=0;
  assert.equal(g.buy(p.id,'repair').ok,true);assert.equal(p.hp,95);assert.equal(p.coins,1920);
  assert.equal(g.buy(p.id,'shield').ok,true);assert.equal(p.shieldTime,10);assert.equal(g.buy(p.id,'shield').ok,false);
  assert.equal(g.buy(p.id,'boost').ok,true);assert.equal(g.buy(p.id,'boost').ok,false);
  for(let i=0;i<3;i++)assert.equal(g.buy(p.id,'damage').ok,true);
  const coins=p.coins;assert.equal(g.buy(p.id,'damage').ok,false);assert.equal(p.coins,coins);assert.equal(p.damageLevel,3);
  for(let i=0;i<3;i++)assert.equal(g.buy(p.id,'speed').ok,true);assert.equal(g.buy(p.id,'speed').ok,false);assert.equal(p.score,400);
  p.hp=p.maxHp;assert.equal(g.buy(p.id,'repair').ok,false);
});

test('dead players cannot buy or submit input and score mode respawns them after four seconds',()=>{
  const g=arena(),[a,b]=faceOff(g);a.coins=200;a.hp=1;g._damage(a,5,b);
  assert.equal(a.alive,false);assert.equal(a.respawnIn,4);assert.equal(a.coins,170);assert.equal(g.buy(a.id,'repair').ok,false);assert.equal(g.setInput(a.id,{attack:true}),false);
  step(g,3.9);assert.equal(a.alive,false);step(g,.2);assert.equal(a.alive,true);assert.equal(a.hp,a.maxHp);assert.ok(a.invulnerableTime>0);assert.equal(a.speed,0);
});

test('elimination ends with the last survivor and freezes all future actions',()=>{
  const g=arena('elimination'),[a,b]=faceOff(g);b.hp=1;g.setInput(a.id,{attack:true});g.update(1/60);
  assert.equal(g.state.phase,'finished');assert.equal(g.state.winner.id,a.id);assert.equal(b.respawnIn,0);
  const before=g.snapshot();step(g,10,{throttle:1});assert.deepEqual(g.snapshot(),before);assert.equal(g.buy(a.id,'repair').ok,false);
});

test('score mode resolves highest score at timeout and equal highest scores as a draw',()=>{
  const g=quiet(arena('score',{duration:1}));g.state.players[1].score=90;step(g,1.1);
  assert.equal(g.state.phase,'finished');assert.equal(g.state.winner.id,'b');assert.equal(g.state.timeLeft,0);
  const tied=quiet(arena('score',{duration:1}));step(tied,1.1);assert.equal(tied.state.phase,'finished');assert.equal(tied.state.winner,null);assert.match(tied.state.reason,/平手/);
});

test('foreman destruction decides the opposite team and simultaneous destruction draws',()=>{
  const g=quiet(arena('foreman'));g.state.foremen[1].hp=0;g.update(1/60);assert.equal(g.state.winner.team,0);
  const tied=quiet(arena('foreman'));tied.state.foremen.forEach(f=>f.hp=0);tied.update(1/60);assert.equal(tied.state.phase,'finished');assert.equal(tied.state.winner,null);
});

test('foreman timeout compares health ratios with equal health drawing',()=>{
  const g=quiet(arena('foreman',{duration:1}));g.state.foremen[0].hp=300;step(g,1.1);assert.equal(g.state.winner.team,1);
  const tied=quiet(arena('foreman',{duration:1}));step(tied,1.1);assert.equal(tied.state.winner,null);assert.equal(tied.state.phase,'finished');
});

test('disconnect cannot revive or win a forfeited match; remaining opponents resolve correctly',()=>{
  const elimination=arena('elimination');assert.equal(elimination.removePlayer('b'),true);assert.equal(elimination.state.winner.id,'a');assert.equal(elimination.removePlayer('unknown'),false);
  const foreman=arena('foreman');foreman.removePlayer('a');assert.equal(foreman.state.winner.team,1);
  const score=quiet(arena('score'));score.removePlayer('a');step(score,6);assert.equal(score.state.players[0].alive,false);assert.equal(score.state.players[0].respawnIn,0);
  score.removePlayer('b');assert.equal(score.state.phase,'finished');assert.equal(score.state.winner,null);
});

test('all four bot vehicles navigate, attack and keep snapshots finite for a full match',()=>{
  const g=new Arena({mode:'score',seed:987,duration:45,players:Object.keys(VEHICLES).map((vehicle,i)=>({id:'bot-'+i,name:vehicle,vehicle,bot:true,team:i%2}))});
  step(g,46);assert.equal(g.state.phase,'finished');assert.ok(g.state.players.some(p=>p.score>0));
  const json=JSON.stringify(g.snapshot());assert.ok(!json.includes('null,"y"'));assert.ok(g.state.players.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=37&&p.x<=W-37));
  assert.ok(g.state.projectiles.length<=80);assert.ok(g.state.effects.length<=100);assert.ok(g.state.pickups.length<=60);
});

test('large knockback is swept against thin obstacles instead of tunneling',()=>{
  const g=quiet(arena()),body=g.state.players[0];body.x=650;body.y=600;
  g.state.obstacles=[{x:695,y:600,w:10,h:200}];g._move(body,95,0,27);
  assert.ok(body.x<=663);assert.ok(g._clear(body.x,body.y,body.radius));
});

test('a player ID resembling a foreman remains a normal killable player',()=>{
  const g=quiet(arena('elimination',{players:[{id:'a',vehicle:'forklift'},{id:'foreman-player',vehicle:'crane'}]}));
  const [a,b]=faceOff(g);b.hp=1;g.setInput(a.id,{attack:true});g.update(1/60);
  assert.equal(b.alive,false);assert.equal(a.kills,1);assert.equal(g.state.phase,'finished');assert.equal(g.state.winner.id,'a');
});
