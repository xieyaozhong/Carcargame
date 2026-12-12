'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '..', 'network.js'), 'utf8');

function environment(t, { connectError = null } = {}) {
  let now = 100000, nextPeer = 0, nextTimer = 0;
  const peers = new Map(), timers = new Map(), rooms = [], errors = [];
  let silent = false;
  class Connection extends EventEmitter {
    constructor(peer) { super(); this.peer = peer; this.open = false; this.bufferSize = 0; this.dataChannel = { bufferedAmount: 0 }; }
    send(raw) { if (!this.open) throw new Error('closed'); if (!silent) queueMicrotask(() => { if (this.other.open) this.other.emit('data', raw); }); }
    close() { if (!this.open) return; this.open = false; this.emit('close'); if (this.other.open) { this.other.open = false; this.other.emit('close'); } }
  }
  class Peer extends EventEmitter {
    constructor(id) {
      super();this.id=typeof id==='string'?id:'guest-'+(++nextPeer);this.disconnected=false;this.destroyed=false;this.connections=[];this.reconnects=0;
      if (peers.has(this.id)) queueMicrotask(()=>this.emit('error',{type:'unavailable-id'}));
      else {peers.set(this.id,this);queueMicrotask(()=>this.emit('open',this.id));}
    }
    connect(id, options) {
      assert.equal(options.serialization,'raw','PeerJS 1.5.5 uses raw for unencoded strings');
      assert.equal(options.reliable,true);
      if(connectError)throw connectError;
      const local = new Connection(id), remote = new Connection(this.id);local.other=remote;remote.other=local;this.connections.push(local);
      queueMicrotask(()=>{const target=peers.get(id);if(!target){this.emit('error',{type:'peer-unavailable'});return;}target.connections.push(remote);target.emit('connection',remote);local.open=true;remote.open=true;remote.emit('open');local.emit('open');});
      return local;
    }
    reconnect() {this.reconnects++;this.disconnected=false;queueMicrotask(()=>this.emit('open',this.id));}
    destroy() {if(this.destroyed)return;this.destroyed=true;peers.delete(this.id);for(const c of this.connections)c.close();this.emit('close');}
  }
  class ClockDate extends Date { static now() { return now; } }
  const sandbox={module:{exports:{}},crypto:webcrypto,Peer,Date:ClockDate,Uint8Array,
    BrickCore:{SHOP:[{id:'repair'},{id:'shield'},{id:'boost'},{id:'damage'},{id:'speed'}]},
    setInterval:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:now+ms,ms});return id;},
    clearInterval:id=>timers.delete(id),
    setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,at:now+ms,ms:0});return id;},
    clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(source,sandbox,{filename:'network.js'});
  const Room=sandbox.module.exports.Room;
  function room(callbacks={}){const r=new Room({onError:message=>errors.push(message),...callbacks});rooms.push(r);return r;}
  async function flush(){for(let i=0;i<12;i++)await Promise.resolve();}
  async function advance(ms){now+=ms;for(const [id,timer] of Array.from(timers)){if(timer.at<=now&&timers.has(id)){if(timer.ms)timer.at=now+timer.ms;else timers.delete(id);timer.fn();}}await flush();}
  async function pair(hostCallbacks={},guestCallbacks={}){const host=room(hostCallbacks),guest=room(guestCallbacks);await host.host({name:'房主',vehicle:'wrecker',mode:'score'});await guest.join(host.roomCode,{name:'朋友',vehicle:'crane'});await flush();return {host,guest};}
  function payload(host){return {seed:12345,mode:host.mode,players:host.roster.map((p,i)=>({id:p.id,name:p.name,vehicle:p.vehicle,team:i%2,bot:false}))};}
  async function start(host,guest){guest.setReady(true);await flush();assert.equal(host.start(payload(host)),true);await flush();}
  t.after(()=>{for(const r of rooms)r.close();});
  return {room,pair,payload,start,flush,advance,errors,peers,timers,setSilent:value=>silent=value};
}

test('real room protocol admits host and guest, shares roster and launches only when ready',async t=>{
  const e=environment(t),hostStarts=[],guestStarts=[];
  const {host,guest}=await e.pair({onStart:p=>hostStarts.push(p)},{onStart:p=>guestStarts.push(p)});
  assert.match(host.roomCode,/^[A-Z2-9]{8}$/);
  assert.equal(host.roster.length,2);assert.equal(guest.roster.length,2);
  assert.equal(host.roster[0].ready,true);assert.equal(host.roster[1].ready,false);
  assert.equal(host.start(e.payload(host)),false);assert.equal(hostStarts.length,0);
  await e.start(host,guest);
  assert.equal(host.started,true);assert.equal(guest.started,true);
  assert.equal(hostStarts.length,1);assert.equal(guestStarts.length,1);
  assert.equal(JSON.stringify(hostStarts[0]),JSON.stringify(guestStarts[0]));
  assert.equal(host.start(e.payload(host)),false);
});

test('host assigns identity to input and commands; guest cannot choose another player or score',async t=>{
  const e=environment(t),inputs=[],commands=[],states=[],notices=[];
  const {host,guest}=await e.pair({onInput:(...a)=>inputs.push(a),onCommand:(...a)=>commands.push(a)},{onState:s=>states.push(s),onNotice:n=>notices.push(n)});
  await e.start(host,guest);
  assert.equal(guest.sendInput({throttle:9,steer:-5,attack:true,skill:false,playerId:host.playerId,score:99999}),true);
  await e.flush();
  assert.equal(inputs[0][0],guest.playerId);assert.equal(inputs[0][1].throttle,1);assert.equal(inputs[0][1].steer,-1);assert.equal(inputs[0][1].score,undefined);
  assert.equal(guest.sendCommand({type:'buy',itemId:'repair',playerId:host.playerId}),true);await e.flush();
  assert.equal(commands[0][0],guest.playerId);assert.equal(commands[0][1].playerId,undefined);
  assert.equal(guest.sendCommand({type:'score',itemId:'repair'}),false);assert.equal(guest.sendCommand({type:'buy',itemId:'free-money'}),false);
  const state={version:1,mode:'score',players:[{id:host.playerId},{id:guest.playerId}],phase:'playing'};
  assert.equal(host.broadcast(state),true);host.sendNotice(guest.playerId,{ok:false,message:'點數不足'});await e.flush();
  assert.equal(states.length,1);assert.equal(notices[0].message,'點數不足');assert.equal(notices[0].ok,false);
  assert.equal(guest.broadcast(state),false);assert.equal(host.sendInput({throttle:1,steer:0}),false);
});

test('finished snapshots survive backpressure while ordinary snapshots remain replaceable',async t=>{
  const e=environment(t),states=[],{host,guest}=await e.pair({}, {onState:state=>states.push(state)});
  await e.start(host,guest);
  const conn=host._links.get(guest.playerId).conn;
  conn.bufferSize=3;conn.dataChannel.bufferedAmount=200000;
  const state={version:1,mode:'score',players:host.roster.map(p=>({id:p.id})),phase:'playing'};
  assert.equal(host.broadcast(state),false,'intermediate snapshots may be skipped when congested');
  const result={...state,phase:'finished',winner:{id:host.playerId,name:'房主'},reason:'時間到'};
  assert.equal(host.broadcast(result),true,'the final result must enter the reliable channel');
  await e.flush();
  assert.equal(states.length,1);assert.equal(states[0].phase,'finished');
  assert.equal(states[0].winner.id,host.playerId);assert.equal(states[0].reason,'時間到');
});

test('changing mode or guest vehicle clears readiness and validates selections',async t=>{
  const e=environment(t),{host,guest}=await e.pair();
  guest.setReady(true);await e.flush();assert.equal(host.roster[1].ready,true);
  assert.equal(host.setMode('foreman'),true);await e.flush();assert.equal(guest.mode,'foreman');assert.equal(host.roster[1].ready,false);
  assert.equal(guest.setMode('elimination'),false);assert.equal(host.setMode('anything'),false);
  assert.equal(guest.setProfile({vehicle:'bulldozer',name:'  好友\n測試名字超過十六個中文字應被截斷  '}),true);await e.flush();
  assert.equal(host.roster[1].vehicle,'bulldozer');assert.ok(host.roster[1].name.length<=16);assert.equal(host.roster[1].name.includes('\n'),false);
  assert.equal(guest.setProfile({vehicle:'constructor'}),false);
  await e.start(host,guest);assert.equal(guest.setProfile({vehicle:'crane'}),false);assert.equal(host.setMode('score'),false);
});

test('room capacity is four and started rooms reject new players',async t=>{
  const e=environment(t),{host,guest}=await e.pair();
  const extra1=e.room(),extra2=e.room(),extra3=e.room();
  await extra1.join(host.roomCode,{name:'第三人',vehicle:'forklift'});await extra2.join(host.roomCode,{name:'第四人',vehicle:'bulldozer'});
  await assert.rejects(extra3.join(host.roomCode,{name:'第五人',vehicle:'crane'}),/已滿/);
  assert.equal(host.roster.length,4);
  guest.setReady(true);extra1.setReady(true);extra2.setReady(true);await e.flush();assert.equal(host.start(e.payload(host)),true);await e.flush();
  const late=e.room();await assert.rejects(late.join(host.roomCode,{name:'遲到',vehicle:'crane'}),/已開戰/);
});

test('unknown rooms and invalid codes fail with useful messages, without leaking timers',async t=>{
  const e=environment(t),invalid=e.room();
  await assert.rejects(invalid.join('!bad',{name:'a',vehicle:'crane'}),/房間代碼/);assert.equal(e.timers.size,0);
  const missing=e.room();await assert.rejects(missing.join('ZZZZZZZZ',{name:'a',vehicle:'crane'}),/找不到/);assert.equal(e.timers.size,0);
});

test('synchronous PeerJS connect failures reject immediately and clean up the handshake',async t=>{
  const e=environment(t,{connectError:Object.assign(new Error('WebRTC initialization failed'),{type:'webrtc'})}),guest=e.room();
  await assert.rejects(guest.join('ABCDEFGH',{name:'朋友',vehicle:'crane'}),/無法建立直連/);
  assert.equal(e.errors.length,1);assert.equal(e.timers.size,0);assert.equal(e.peers.size,0);
  assert.equal(guest.peer,null);assert.equal(guest._pending,null);
});

test('input is throttled, stale sequence is ignored and stopped clients release the throttle',async t=>{
  const e=environment(t),inputs=[],{host,guest}=await e.pair({onInput:(id,input)=>inputs.push({id,input})});await e.start(host,guest);
  assert.equal(guest.sendInput({throttle:1,steer:0}),true);assert.equal(guest.sendInput({throttle:1,steer:0}),false);await e.flush();assert.equal(inputs.length,1);
  const link=guest._hostLink();link.conn.send(JSON.stringify({v:1,t:'input',d:{seq:1,input:{throttle:-1,steer:0}}}));await e.flush();assert.equal(inputs.length,1);
  await e.advance(1000);assert.equal(inputs.at(-1).input.throttle,0);assert.equal(inputs.at(-1).input.brake,true);
  assert.equal(guest.sendInput({throttle:0,steer:0}),true);await e.flush();assert.equal(inputs.at(-1).input.throttle,0);
});

test('wrong versions, oversized payloads and packet floods remove the offending guest',async t=>{
  const e=environment(t),{host,guest}=await e.pair();
  guest._hostLink().conn.send('x'.repeat(2049));await e.flush();assert.equal(host.roster.length,1);
  const newcomer=e.room();await newcomer.join(host.roomCode,{name:'a',vehicle:'crane'});
  newcomer._hostLink().conn.send(JSON.stringify({v:77,t:'ready',d:true}));await e.flush();await e.advance(151);assert.equal(host.roster.length,1);
  const flood=e.room();await flood.join(host.roomCode,{name:'a',vehicle:'crane'});
  const conn=flood._hostLink().conn;for(let i=0;i<110;i++)conn.send(JSON.stringify({v:1,t:'pong',d:null}));await e.flush();assert.equal(host.roster.length,1);
});

test('signaling reconnect preserves established channels; ten-second loss and host departure end cleanly',async t=>{
  const e=environment(t),disconnected=[],status=[];
  const {host,guest}=await e.pair({onStatus:s=>status.push(s)},{onDisconnect:s=>disconnected.push(s)});
  host.peer.disconnected=true;host.peer.emit('disconnected');await e.advance(1000);
  assert.equal(host.peer.reconnects,1);assert.equal(host.roster.length,2);assert.ok(status.some(s=>s.includes('已恢復')));
  e.setSilent(true);await e.advance(11000);assert.equal(host.roster.length,1);assert.equal(disconnected.length,1);
  e.setSilent(false);const g=e.room({onDisconnect:s=>disconnected.push(s)});await g.join(host.roomCode,{name:'b',vehicle:'crane'});host.close();await e.flush();
  assert.equal(disconnected.length,2);assert.equal(g.peer,null);assert.equal(e.timers.size,0);
});

test('closing a room is idempotent and does not fire a local disconnect callback',async t=>{
  const e=environment(t),disconnects=[];const r=e.room({onDisconnect:s=>disconnects.push(s)});await r.host({name:'a',vehicle:'forklift',mode:'score'});r.close();r.close();await e.flush();
  assert.equal(e.timers.size,0);assert.equal(e.peers.size,0);assert.equal(disconnects.length,0);
});
