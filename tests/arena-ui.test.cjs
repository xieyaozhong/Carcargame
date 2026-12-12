'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const Core = require('../battle-core.js');
const source = fs.readFileSync(path.join(__dirname, '../arena.js'), 'utf8');
const markup = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

// A DOM boundary fixture: run the production UI with the real battle engine.
// Rendering and transport are substituted; simulation, commands and UI events are real.
function fixture() {
  let now = 0, interval = null, document;
  const windows = new Map(), docs = new Map(), arenas = [], rooms = [], elements = new Map();
  class Element {
    constructor(tag = 'div', id = '') {
      this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.dataset={};this.style={};this.hidden=false;
      this.value='';this.disabled=false;this.textContent='';this.listeners=new Map();this.attrs={};this.classes=new Set();
      this.classList={add:(...c)=>c.forEach(x=>this.classes.add(x)),remove:(...c)=>c.forEach(x=>this.classes.delete(x)),toggle:(c,v)=>{const yes=v??!this.classes.has(c);yes?this.classes.add(c):this.classes.delete(c);return yes;}};
    }
    addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,[]);this.listeners.get(type).push(fn);}
    async dispatch(type,extra={}){for(const fn of this.listeners.get(type)||[])await fn({target:this,preventDefault(){},...extra});}
    click(){return this.dispatch('click',{detail:0});}
    setAttribute(name,value){this.attrs[name]=value;}
    append(...items){this.children.push(...items);}
    replaceChildren(...items){this.children=items;}
    focus(){document.activeElement=this;}
    querySelector(selector){if(selector==='canvas')return this.preview||(this.preview=new Element('canvas'));if(selector==='span')return this.span||(this.span=new Element('span'));return null;}
    querySelectorAll(){return this.children.filter(c=>c instanceof Element);}
    getClientRects(){return this.hidden?[]:[{}];}
    closest(selector){if(selector.includes('button')&&this.tagName==='BUTTON')return this;if(selector.includes('input')&&this.tagName==='INPUT')return this;return null;}
    setPointerCapture(){}
  }
  for(const match of markup.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){
    const e=new Element(match[1],match[3]);e.hidden=/\bhidden\b/.test(match[2]);const value=match[2].match(/value="([^"]*)"/);if(value)e.value=value[1];elements.set(e.id,e);
  }
  const modes=['elimination','score','foreman'].map(type=>{const b=new Element('button');b.dataset.mode=type;return b;});
  const vehicles=['forklift','wrecker','crane','bulldozer'].map(type=>{const b=new Element('button');b.dataset.vehicle=type;return b;});
  const touches=['left','forward','backward','right','skill','attack'].map(type=>{const b=new Element('button');b.dataset.control=type;return b;});
  document={activeElement:null,hidden:false,getElementById:id=>elements.get(id),createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text}),
    querySelectorAll:selector=>selector==='[data-mode]'?modes:selector==='[data-vehicle]'?vehicles:selector==='[data-control]'?touches:selector==='.modal'?['roomModal','menuModal','helpModal'].map(id=>elements.get(id)):[],
    addEventListener:(type,fn)=>docs.set(type,fn)};
  class Arena extends Core.Arena {constructor(options){super(options);arenas.push(this);}}
  class Renderer {render(){}drawPreview(){}destroy(){}}
  class Room {
    constructor(callbacks){this.callbacks=callbacks;this.roster=[];this.isHost=false;this.inputs=[];this.commands=[];this.snapshots=[];this.mode='score';rooms.push(this);}
    async host(profile){this.isHost=true;this.playerId='host';this.roomCode='TEST42';this.mode=profile.mode;this.roster=[{id:'host',...profile,host:true,ready:true}];this.callbacks.onRoster({players:this.roster});return {playerId:this.playerId,roomCode:this.roomCode};}
    async join(code,profile){this.playerId='guest';this.roomCode=code;this.roster=[{id:'host',name:'房主',vehicle:'forklift',host:true,ready:true},{id:'guest',...profile,ready:false}];this.callbacks.onRoster({players:this.roster});return {playerId:this.playerId,roomCode:code};}
    setReady(value){this.roster.find(p=>p.id===this.playerId).ready=value;this.callbacks.onRoster({players:this.roster});}
    setMode(value){this.mode=value;this.callbacks.onRoster({players:this.roster,mode:value});}
    setProfile(profile){Object.assign(this.roster.find(p=>p.id===this.playerId),profile);this.callbacks.onRoster({players:this.roster});}
    start(payload){this.started=true;this.callbacks.onStart(payload);return true;}
    sendInput(input){this.inputs.push({...input});}
    sendCommand(command){this.commands.push(command);}
    broadcast(state){this.snapshots.push(state);}
    sendNotice(){}
    close(){this.closed=true;}
  }
  const window={BrickCore:{...Core,Arena},BrickRenderer:Renderer,BrickNet:{Room},Peer:function(){},addEventListener:(type,fn)=>windows.set(type,fn)};
  const context={window,document,BrickCore:window.BrickCore,BrickRenderer:Renderer,BrickNet:window.BrickNet,crypto:crypto.webcrypto,performance:{now:()=>now},
    setInterval:fn=>{interval=fn;return 1;},clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame(){},
    URL,URLSearchParams,location:{href:'https://example.test/',search:'',reload(){}},navigator:{clipboard:{writeText:async()=>{}}},matchMedia:()=>({matches:false}),localStorage:{getItem:()=>null,setItem(){}},console};
  vm.runInNewContext(source,context,{filename:'arena.js'});
  return {elements,arenas,rooms,modes,vehicles,touches,
    click:id=>elements.get(id).click(),
    tick(seconds=.1){for(let t=0;t<seconds;t+=1/30){now+=1000/30;interval();}},
    key(code,type='keydown'){windows.get(type)({code,repeat:false,target:document.activeElement||elements.get('world'),preventDefault(){}});},
    latest:()=>arenas.at(-1),
    blur:()=>windows.get('blur')(),
    foreground:()=>elements.get('world').focus()};
}

test('garage choices create a real solo arena and gameplay runs without a render loop', async()=>{
  const f=fixture();await f.modes[2].click();await f.vehicles[2].click();await f.click('soloBtn');
  const a=f.latest(),p=a.state.players.find(p=>p.id==='local');
  assert.equal(a.state.mode,'foreman');assert.equal(p.vehicle,'crane');assert.equal(a.state.players.filter(p=>p.bot).length,3);
  assert.equal(f.elements.get('garage').hidden,true);assert.equal(f.elements.get('hud').hidden,false);
  const time=a.state.timeLeft;f.tick(.2);assert.ok(a.state.timeLeft<time);
});

test('single-player pause freezes simulation and resume clears held input',async()=>{
  const f=fixture();await f.click('soloBtn');const a=f.latest();
  f.key('KeyW');f.tick(.15);await f.click('pauseBtn');const before=JSON.stringify(a.state);
  f.tick(2);assert.equal(JSON.stringify(a.state),before);await f.click('menuPrimary');
  f.tick(.2);assert.ok(a.state.timeLeft<JSON.parse(before).timeLeft);
  assert.equal(f.elements.get('menuModal').hidden,true);
});

test('shop purchases use the core balance and preserve score',async()=>{
  const f=fixture();await f.click('soloBtn');const a=f.latest(),p=a.state.players.find(p=>p.id==='local');
  p.coins=1000;p.hp=p.maxHp/2;p.score=432;await f.click('shopBtn');
  const repair=Core.SHOP.find(item=>/repair|heal/.test(item.id));assert.ok(repair,'repair item exists');
  const index=Core.SHOP.indexOf(repair);const card=f.elements.get('shopItems').children[index];await card.children.find(c=>c.tagName==='BUTTON').click();
  assert.equal(p.coins,1000-repair.cost);assert.equal(p.score,432);assert.ok(p.hp>p.maxHp/2);
  const time=a.state.timeLeft;f.tick(.1);assert.ok(a.state.timeLeft<time,'shopping does not pause the match');
});

test('reopening help and overlapping help with pause never leaves a hidden pause state',async()=>{
  const f=fixture();await f.click('soloBtn');const a=f.latest();
  await f.click('helpBtn');await f.click('helpBtn');const time=a.state.timeLeft;f.tick(.3);assert.equal(a.state.timeLeft,time);
  await f.click('closeHelp');f.tick(.2);assert.ok(a.state.timeLeft<time);
  await f.click('pauseBtn');await f.click('helpBtn');await f.click('closeHelp');const pausedAt=a.state.timeLeft;f.tick(.3);assert.equal(a.state.timeLeft,pausedAt);
  await f.click('menuPrimary');f.tick(.2);assert.ok(a.state.timeLeft<pausedAt);
});

test('touch cancellation and window blur prevent a stuck throttle',async()=>{
  const f=fixture();await f.click('soloBtn');const p=f.latest().state.players.find(p=>p.id==='local');
  const forward=f.touches.find(b=>b.dataset.control==='forward');await forward.dispatch('pointerdown',{pointerId:7});f.tick(.3);
  assert.ok(p.speed>0);await forward.dispatch('pointercancel',{pointerId:7});f.tick(1);assert.ok(Math.abs(p.speed)<1);
  f.blur();assert.equal(f.elements.get('menuModal').hidden,false);
});

test('real match completion drives the result screen and replay creates a new arena',async()=>{
  const f=fixture();await f.click('soloBtn');const a=f.latest();a.state.timeLeft=.01;f.tick(.2);
  assert.equal(a.state.phase,'finished');assert.equal(f.elements.get('menuModal').hidden,false);
  assert.equal(f.elements.get('menuPrimary').textContent,'再戰一場');await f.click('menuPrimary');
  assert.notEqual(f.latest(),a);assert.equal(f.latest().state.phase,'playing');assert.equal(f.elements.get('menuModal').hidden,true);
});

test('online guest sends inputs and purchase requests without running an authoritative simulation',async()=>{
  const f=fixture();await f.click('onlineBtn');f.elements.get('roomCodeInput').value='TEST42';await f.click('joinBtn');
  const room=f.rooms.at(-1);await f.click('readyBtn');assert.equal(room.roster[1].ready,true);
  room.callbacks.onStart({mode:'score',seed:77,players:room.roster.map((p,i)=>({...p,team:i}))});
  const initial=f.latest();const time=initial.state.timeLeft;f.key('KeyW');f.tick(.3);
  assert.ok(room.inputs.some(i=>i.throttle===1));assert.equal(initial.state.timeLeft,time,'guest never advances its initial snapshot');
  const incoming=initial.snapshot();incoming.players.find(p=>p.id==='guest').coins=1000;room.callbacks.onState(incoming);f.tick(.1);await f.click('shopBtn');
  await f.elements.get('shopItems').children[0].children.find(c=>c.tagName==='BUTTON').click();
  assert.equal(room.commands.length,1);assert.equal(room.commands[0].type,'buy');
  room.callbacks.onDisconnect('房主已離開');assert.equal(f.elements.get('menuTitle').textContent,'連線已中斷');await f.click('menuSecondary');assert.equal(room.closed,true);
});

test('guest sees the final foreman health as soon as the winner is announced',async()=>{
  const f=fixture();
  await f.click('onlineBtn');
  f.elements.get('roomCodeInput').value='TEST42';
  await f.click('joinBtn');
  const room=f.rooms.at(-1);
  room.callbacks.onStart({mode:'foreman',seed:77,players:room.roster.map((p,i)=>({...p,team:i}))});
  const finalState=f.latest().snapshot();
  finalState.phase='finished';
  finalState.winner={team:1,name:'橘隊'};
  finalState.foremen.find(foreman=>foreman.team===0).hp=0;
  room.callbacks.onState(finalState);
  assert.equal(f.elements.get('menuModal').hidden,false);
  assert.equal(f.elements.get('blueForeman').textContent,'0%');
});

test('online host broadcasts snapshots and an open menu does not stop the match',async()=>{
  const f=fixture();await f.click('onlineBtn');await f.click('hostBtn');const room=f.rooms.at(-1);
  room.roster.push({id:'guest',name:'朋友',vehicle:'wrecker',ready:true});room.callbacks.onRoster({players:room.roster});
  assert.equal(f.elements.get('roomStartBtn').disabled,false);await f.click('roomStartBtn');const a=f.latest();
  await f.click('pauseBtn');const time=a.state.timeLeft;f.tick(.4);assert.ok(a.state.timeLeft<time);assert.ok(room.snapshots.length>=2);
  room.roster=room.roster.filter(p=>p.id!=='guest');room.callbacks.onRoster({players:room.roster});
  const guest=a.state.players.find(p=>p.id==='guest');assert.ok(!guest||!guest.alive||guest.disconnected);
});
