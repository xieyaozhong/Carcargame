/* Brickyard Brawl: UI, input and host-authoritative match orchestration. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  if (!window.BrickCore || !window.BrickRenderer) {
    $('soloBtn').disabled = true; $('onlineBtn').disabled = true;
    $('modeDescription').textContent = '遊戲資源未完整載入，請重新整理頁面再試一次。';
    return;
  }
  const { Arena, VEHICLES, SHOP } = BrickCore;
  const renderer = new BrickRenderer($('world'));
  const MODES = {
    elimination: { name:'淘汰對決', description:'每位駕駛只有一次機會。擊敗所有對手，成為最後存活的載具。' },
    score: { name:'積分爭霸', description:'擊敗對手與隨機敵人賺取積分，180 秒後最高分獲勝。倒下後可重生。' },
    foreman: { name:'工頭保衛', description:'藍、橘兩隊各守護一位工頭。打倒敵隊工頭即獲勝，同隊不會互相傷害。' }
  };
  const VEHICLE_UI = {
    forklift: { name:'堆高機',role:'靈活突擊',attack:'貨叉突擊',skill:'加速衝刺',description:'短距離貨叉突擊，技能快速突圍。靈活轉向，適合新手。' },
    wrecker: { name:'鐵球車',role:'範圍重擊',attack:'鐵球橫掃',skill:'全周旋風',description:'用大鐵球橫掃附近敵人，旋風技能一次擊退整群對手。' },
    crane: { name:'吊車',role:'遠程壓制',attack:'吊物砸擊',skill:'重型吊落',description:'從中遠距離拋下積木重物，保持距離掌握戰場。' },
    bulldozer: { name:'推土機',role:'重裝前鋒',attack:'鏟斗重擊',skill:'破陣推進',description:'厚裝甲配上寬鏟斗，衝進敵陣開路，替工頭擋住攻勢。' }
  };
  const controls = new Set(), pointers = new Map(), heldKeys = new Set();
  const keyActions = {KeyW:'forward',ArrowUp:'forward',KeyS:'backward',ArrowDown:'backward',KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',Space:'attack',KeyJ:'attack',KeyE:'skill',KeyK:'skill',ShiftLeft:'brake',ShiftRight:'brake'};
  const ZERO = { throttle:0, steer:0, brake:true, attack:false, skill:false };
  let selectedMode='score', selectedVehicle='forklift', playerId='local';
  let engine=null, remoteState=null, room=null, playing=false, paused=false, overview=false, finished=false;
  let sound=false, audio=null, lastSound=0, lastTick=performance.now(), netElapsed=0, uiElapsed=0, menuKind='pause';
  let toastTimer=null, rosterKey='', scoreboardKey='', lastHealth=0, shopNodes=new Map();
  let viewTime=0, lastFrame=performance.now(), remotePositions=new Map(), lastRemoteTime=0, networkStale=false;
  let preview = makePreview();

  function makePreview() {
    const sample = new Arena({ mode:'score',seed:23451,players:[
      {id:'showcase',name:'鐵球車',vehicle:'wrecker',team:0},
      {id:'showcase2',name:'吊車',vehicle:'crane',team:1},
      {id:'showcase3',name:'堆高機',vehicle:'forklift',team:0},
      {id:'showcase4',name:'推土機',vehicle:'bulldozer',team:1}
    ]});
    const state=sample.snapshot();
    const spots=[[760,600,-.5],[1110,430,2.4],[510,740,-.8],[1090,850,3.4]];
    state.players.forEach((p,i)=>{p.x=spots[i][0];p.y=spots[i][1];p.angle=spots[i][2];p.shieldTime=0;});
    state.enemies=[];state.projectiles=[];state.effects=[];state.foremen=[];
    return state;
  }
  function safeName() { return $('driverName').value.trim().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,16)||'積木工程師'; }
  function randomSeed() { const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]; }
  function gameState() { return engine?.state || remoteState; }
  function self(state=gameState()) { return state?.players.find(p=>p.id===playerId); }
  function focusGame() { if(playing && $('menuModal').hidden && $('helpModal').hidden && $('shop').hidden)$('world').focus({preventScroll:true}); }
  function toast(text) { $('toast').textContent=text;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500); }
  function beep(kind='hit') {
    if(!sound)return;
    const now=performance.now();if(kind==='hit'&&now-lastSound<120)return;lastSound=now;
    try { audio ||= new (window.AudioContext||window.webkitAudioContext)();audio.resume();
      const notes=kind==='win'?[392,523,659,784]:kind==='buy'?[659,880]:kind==='kill'?[440,659]:kind==='hurt'?[130]:[215];
      notes.forEach((f,i)=>{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.085;o.type=kind==='hurt'?'triangle':'sine';o.frequency.setValueAtTime(f,t);o.frequency.exponentialRampToValueAtTime(f*.6,t+.12);g.gain.setValueAtTime(.0001,t);g.gain.linearRampToValueAtTime(.055,t+.007);g.gain.exponentialRampToValueAtTime(.0001,t+.16);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.17);});
    } catch(_) {}
  }
  function clearControls() {
    controls.clear();pointers.clear();heldKeys.clear();document.querySelectorAll('.pressed').forEach(b=>b.classList.remove('pressed'));
    if(playing){engine?.setInput(playerId,ZERO);if(room&&!room.isHost)room.sendInput(ZERO);}
  }
  function syncControls() {
    controls.clear();for(const code of heldKeys){if(keyActions[code])controls.add(keyActions[code]);}
    for(const control of pointers.values())controls.add(control);
  }
  function currentInput() {
    if(!playing||paused||finished||!$('menuModal').hidden||!$('helpModal').hidden||!$('shop').hidden)return ZERO;
    return {throttle:Number(controls.has('forward'))-Number(controls.has('backward')),steer:Number(controls.has('right'))-Number(controls.has('left')),brake:controls.has('brake'),attack:controls.has('attack'),skill:controls.has('skill')};
  }
  function selectMode(mode) {
    if(!MODES[mode])return;selectedMode=mode;
    document.querySelectorAll('[data-mode]').forEach(b=>{const yes=b.dataset.mode===mode;b.classList.toggle('selected',yes);b.setAttribute('aria-pressed',String(yes));});
    $('modeDescription').textContent=MODES[mode].description;$('roomMode').value=mode;
  }
  function selectVehicle(type) {
    if(!VEHICLE_UI[type])return;selectedVehicle=type;
    document.querySelectorAll('[data-vehicle]').forEach(b=>{const yes=b.dataset.vehicle===type;b.classList.toggle('selected',yes);b.setAttribute('aria-pressed',String(yes));});
    $('vehicleRole').textContent=VEHICLE_UI[type].role;$('vehicleDescription').textContent=VEHICLE_UI[type].description;
    $('vehicleBadge').textContent=`0${Object.keys(VEHICLE_UI).indexOf(type)+1} / 04`;$('roomVehicle').value=type;
    if(preview){preview.players[0].vehicle=type;preview.players[0].name=VEHICLE_UI[type].name;}
  }
  function showPlaying() {
    playing=true;finished=false;paused=false;overview=false;clearControls();remotePositions.clear();lastHealth=0;scoreboardKey='';
    $('garage').hidden=true;$('worldCaption').hidden=true;$('hud').hidden=false;$('pauseBtn').hidden=false;
    $('roomModal').hidden=true;$('menuModal').hidden=true;$('helpModal').hidden=true;$('shop').hidden=true;
    $('viewBtn').textContent='全場';$('connectionBadge').textContent=room?(room.isHost?'連線 · 房主':'連線 · 玩家'):'單人戰局';
    $('foremanHUD').hidden=gameState()?.mode!=='foreman';$('matchMode').textContent=MODES[gameState()?.mode]?.name||'';
    $('bottomHint').textContent='擊敗敵人賺積分，點數可在商店購買補給。';
    lastTick=performance.now();netElapsed=0;uiElapsed=0;lastRemoteTime=performance.now();networkStale=false;
    updateHUD();focusGame();beep('buy');
  }
  function startSolo() {
    leaveRoom();playerId='local';
    const types=Object.keys(VEHICLE_UI),players=[{id:playerId,name:safeName(),vehicle:selectedVehicle,team:0}];
    ['紅磚隊長','藍帽技師','鋼梁老司機'].forEach((name,i)=>players.push({id:'bot-'+i,name,vehicle:types[(i+1)%4],team:(i+1)%2,bot:true}));
    engine=new Arena({mode:selectedMode,players,seed:randomSeed(),duration:180});remoteState=null;showPlaying();
    toast(selectedMode==='foreman'?'守住藍隊工頭，擊破橘隊基地！':'上場！車頭對準敵人，按住空白鍵攻擊。');
  }
  function startOnline(payload,session) {
    if(session!==room||!payload||!MODES[payload.mode]||!Array.isArray(payload.players))return;
    playerId=room.playerId;selectedMode=payload.mode;
    if(room.isHost){engine=new Arena({...payload,duration:180});remoteState=null;}
    else {engine=null;remoteState=new Arena({...payload,duration:180}).snapshot();}
    showPlaying();toast('全員就位，對戰開始！');
    if(room.isHost)room.broadcast(engine.snapshot());
  }
  function leaveRoom() { const old=room;room=null;try{old?.close();}catch(_){}rosterKey=''; }
  function returnGarage() {
    clearControls();playing=false;finished=false;paused=false;engine=null;remoteState=null;remotePositions.clear();leaveRoom();
    $('garage').hidden=false;$('worldCaption').hidden=false;$('hud').hidden=true;$('pauseBtn').hidden=true;
    for(const id of ['roomModal','menuModal','helpModal','shop'])$(id).hidden=true;
    $('viewBtn').textContent='全場';overview=false;$('bottomHint').textContent='積木會散，戰意不散。';
    $('soloBtn').focus({preventScroll:true});
  }
  function togglePause() {
    if(!playing||finished)return;
    if(!$('helpModal').hidden)closeHelp();
    if(!$('menuModal').hidden){closeMenu();return;}
    clearControls();$('shop').hidden=true;paused=!room;menuKind='pause';$('menuModal').hidden=false;
    $('menuEyebrow').textContent='TAKE A BREATHER';$('menuSymbol').textContent='Ⅱ';$('menuTitle').textContent='稍作休息，再戰。';
    $('menuDescription').textContent=room?'連線戰局持續進行，你的載具仍在場上。返回車庫將離開房間。':'單人戰局已暫停，準備好再繼續上場。';
    $('resultTable').hidden=true;$('menuPrimary').hidden=false;$('menuPrimary').textContent='回到戰場';$('menuSecondary').textContent='返回車庫';$('menuPrimary').focus({preventScroll:true});
  }
  function closeMenu() {$('menuModal').hidden=true;syncPause();clearControls();focusGame();}
  function syncPause() {paused=playing&&!room&&!finished&&(!$('menuModal').hidden||!$('helpModal').hidden);lastTick=performance.now();}
  function finishMatch(state) {
    if(finished)return;finished=true;paused=false;clearControls();$('shop').hidden=true;$('helpModal').hidden=true;
    updateHUD();
    menuKind='result';$('menuModal').hidden=false;const winner=state.winner;
    const won=winner&&(winner.id===playerId||(state.mode==='foreman'&&winner.team===self(state)?.team));
    $('menuEyebrow').textContent='THAT’S A WRAP';$('menuSymbol').textContent=won?'★':'◆';
    $('menuTitle').textContent=won?'你的工地，你的勝利！':winner?`${winner.name}獲勝`:'這場勢均力敵！';
    $('menuDescription').textContent=state.reason||'本場對戰已結束。';
    const p=self(state);$('resultTable').hidden=false;$('resultTable').replaceChildren(...[[p?.score||0,'本場積分'],[p?.kills||0,'擊敗數']].map(([value,label])=>{const span=document.createElement('span'),strong=document.createElement('strong');strong.textContent=String(value);span.append(strong,document.createTextNode(label));return span;}));
    $('menuPrimary').hidden=!!room;$('menuPrimary').textContent='再戰一場';$('menuSecondary').textContent='返回車庫';
    (room?$('menuSecondary'):$('menuPrimary')).focus({preventScroll:true});if(won)beep('win');
  }
  function connectionLost(message) {
    if(!playing){setNetworkStatus(message,true);return;}
    if(finished){toast(message);return;}
    clearControls();finished=true;paused=true;menuKind='disconnect';$('shop').hidden=true;$('menuModal').hidden=false;
    $('menuEyebrow').textContent='CONNECTION CLOSED';$('menuSymbol').textContent='!';$('menuTitle').textContent='連線已中斷';$('menuDescription').textContent=message;
    $('resultTable').hidden=true;$('menuPrimary').hidden=true;$('menuSecondary').textContent='返回車庫';$('menuSecondary').focus();
  }
  function setNetworkStatus(text,error=false) {$('networkStatus').textContent=text;$('networkStatus').classList.toggle('error',error);}
  function showRoom() {
    if(!window.BrickNet||!window.Peer){toast('連線元件尚未載入，請重新整理再試一次。單人模式仍可遊玩。');return;}
    $('roomModal').hidden=false;$('roomSetup').hidden=!!room;$('roomLobby').hidden=!room;
    $('roomMode').value=selectedMode;$('roomVehicle').value=selectedVehicle;
    if(!room){$('hostBtn').disabled=false;$('joinBtn').disabled=false;setNetworkStatus('朋友用同一個遊戲網址就能加入。');}
    (room?$('closeRoom'):$('hostBtn')).focus({preventScroll:true});
  }
  function refreshRoster(data={}) {
    if(!room)return;
    const players=Array.isArray(data.players)?data.players:room.roster||[];
    if(playing&&room.isHost&&engine){const present=new Set(players.map(p=>p.id));for(const p of engine.state.players)if(!p.bot&&!present.has(p.id))engine.removePlayer(p.id);}
    if(playing)return;
    $('roomSetup').hidden=true;$('roomLobby').hidden=false;$('roomCode').textContent=data.roomCode||room.roomCode||'------';
    $('roomMode').disabled=!room.isHost;$('roomMode').value=data.mode||room.mode||selectedMode;
    $('readyBtn').hidden=room.isHost;$('roomStartBtn').hidden=!room.isHost;
    $('roomStartBtn').disabled=players.length<2||players.some(p=>!p.ready);
    const local=players.find(p=>p.id===room.playerId);$('readyBtn').textContent=local?.ready?'取消準備':'準備好了';
    const key=JSON.stringify(players);if(key===rosterKey)return;rosterKey=key;
    $('roomRoster').replaceChildren(...players.map((p,i)=>{
      const row=document.createElement('div');row.className='roster-member';
      const color=document.createElement('i');color.className='team-square'+(i%2?' red':'');
      const name=document.createElement('span');name.className='member-name';name.textContent=p.name+(p.host?' · 房主':'')+(p.id===room.playerId?'（你）':'');
      const v=document.createElement('span');v.className='member-vehicle';v.textContent=VEHICLE_UI[p.vehicle]?.name||'堆高機';
      const ready=document.createElement('span');ready.className=p.ready?'member-ready':'member-wait';ready.textContent=p.ready?'已準備':'準備中';row.append(color,name,v,ready);return row;
    }));
  }
  async function connectRoom(host) {
    if(room)return;
    const code=$('roomCodeInput').value.trim().toUpperCase();if(!host&&!/^[A-Z0-9]{6,8}$/.test(code)){setNetworkStatus('請輸入朋友分享的完整房間代碼。',true);return;}
    $('hostBtn').disabled=true;$('joinBtn').disabled=true;setNetworkStatus(host?'正在建立房間…':'正在尋找房間並連線…');
    let session;
    session=new BrickNet.Room({
      onStatus:text=>{if(room===session)setNetworkStatus(text);},
      onRoster:data=>{if(room===session)refreshRoster(data);},
      onStart:data=>startOnline(data,session),
      onState:state=>{
        if(room!==session||room.isHost||!playing||!state||state.version!==1||!Array.isArray(state.players))return;
        remoteState=state;lastRemoteTime=performance.now();if(networkStale){networkStale=false;toast('連線恢復，繼續開戰。');}
        if(state.phase==='finished')finishMatch(state);
      },
      onInput:(id,input)=>{if(room===session&&room.isHost&&engine&&!finished)engine.setInput(id,input);},
      onCommand:(id,command)=>{
        if(room!==session||!room.isHost||!engine||finished)return;
        if(command.type==='buy'){const result=engine.buy(id,command.itemId);room.sendNotice(id,result);room.broadcast(engine.snapshot());}
      },
      onNotice:result=>{if(room===session){$('shopFeedback').textContent=result.message;toast(result.message);if(result.ok)beep('buy');}},
      onError:message=>{if(room===session){setNetworkStatus(message,true);if(playing)toast(message);}},
      onDisconnect:message=>{if(room===session)connectionLost(message);}
    });
    room=session;
    try {
      if(host)await session.host({name:safeName(),vehicle:selectedVehicle,mode:selectedMode});
      else await session.join(code,{name:safeName(),vehicle:selectedVehicle});
      if(room!==session){session.close();return;}playerId=session.playerId;refreshRoster();
    }catch(error){if(room!==session)return;leaveRoom();$('roomSetup').hidden=false;$('roomLobby').hidden=true;setNetworkStatus(error?.message||'連線失敗，請稍後再試。',true);}
    finally {if(room===session||!room){$('hostBtn').disabled=false;$('joinBtn').disabled=false;}}
  }
  function startRoomMatch() {
    if(!room?.isHost)return;
    const players=room.roster.map((p,i)=>({id:p.id,name:p.name,vehicle:p.vehicle,team:i%2,bot:false}));
    room.start({seed:randomSeed(),mode:room.mode||selectedMode,players,duration:180});
  }
  async function copyRoomLink() {
    if(!room?.roomCode)return;const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('room',room.roomCode);
    try{await navigator.clipboard.writeText(url.href);setNetworkStatus('邀請連結已複製，傳給朋友即可加入。');}
    catch(_){setNetworkStatus('請分享房號 '+room.roomCode+'，朋友開啟本頁後即可輸入加入。');}
  }
  function initShop() {
    const items=Array.isArray(SHOP)?SHOP:Object.entries(SHOP||{}).map(([id,v])=>({id,...v}));
    $('shopItems').replaceChildren();shopNodes.clear();
    for(const item of items){const card=document.createElement('div');card.className='shop-item';const title=document.createElement('h3');title.textContent=item.name;const desc=document.createElement('p');desc.textContent=item.description;const button=document.createElement('button');button.textContent=String(item.cost);button.setAttribute('aria-label',`購買${item.name}，${item.cost}點`);button.addEventListener('click',()=>buy(item.id));card.append(title,desc,button);$('shopItems').append(card);shopNodes.set(item.id,{button,item});}
  }
  function toggleShop(force) {
    if(!playing||finished)return;const open=typeof force==='boolean'?force:$('shop').hidden;
    $('shop').hidden=!open;clearControls();if(open){$('shopFeedback').textContent='';updateShop();$('closeShop').focus({preventScroll:true});}else focusGame();
  }
  function buy(id) {
    if(!playing||finished)return;
    if(room&&!room.isHost){room.sendCommand({type:'buy',itemId:id});$('shopFeedback').textContent='正在確認補給…';return;}
    const result=engine.buy(playerId,id);$('shopFeedback').textContent=result.message;toast(result.message);if(result.ok)beep('buy');updateHUD();if(room)room.broadcast(engine.snapshot());
  }
  function updateShop() {
    const p=self();if(!p)return;$('shopBalance').textContent=Math.floor(p.coins||0);
    for(const {button,item} of shopNodes.values())button.disabled=!p.alive||finished||(p.coins||0)<item.cost;
  }
  function updateHUD() {
    const state=gameState();if(!playing||!state)return;const p=self(state);
    const seconds=Math.max(0,Math.ceil(state.timeLeft));$('clock').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');$('clock').classList.toggle('urgent',seconds<30);
    if(p){
      $('playerName').textContent=p.name;$('vehicleName').textContent=VEHICLE_UI[p.vehicle]?.name||'';
      $('healthText').textContent=`${Math.max(0,Math.ceil(p.hp))} / ${p.maxHp}`;$('healthFill').style.width=Math.max(0,p.hp/p.maxHp*100)+'%';$('healthFill').style.background=p.hp/p.maxHp<.3?'#ef7353':'#2fba9b';
      $('coinCount').textContent=Math.floor(p.coins||0);const v=VEHICLE_UI[p.vehicle]||VEHICLE_UI.forklift;
      $('attackLabel').textContent=v.attack;$('skillLabel').textContent=VEHICLES[p.vehicle]?.skillName||v.skill;
      $('attackReady').textContent=p.cooldown>.1?p.cooldown.toFixed(1)+'s':'就緒';$('skillReady').textContent=p.skillCooldown>.1?Math.ceil(p.skillCooldown)+'s':'就緒';
      $('respawnBanner').hidden=p.alive||finished;
      if(!p.alive&&!finished)$('respawnBanner').textContent=state.mode==='elimination'?'載具已淘汰 · 觀戰中':`載具修復中 · ${Math.max(1,Math.ceil(p.respawnIn||0))} 秒後重生`;
      if(lastHealth&&p.hp<lastHealth)beep('hurt');lastHealth=p.hp;
    }
    const rows=[...state.players].sort((a,b)=>b.score-a.score);
    const key=rows.map(p=>[p.id,p.score,p.alive,p.kills].join('|')).join(';');
    if(key!==scoreboardKey){scoreboardKey=key;$('scoreList').replaceChildren(...rows.map((p,i)=>{const row=document.createElement('li');row.className=(p.id===playerId?'self ':'')+(!p.alive?'down':'');const rank=document.createElement('span');rank.className='rank';rank.textContent=i+1;const team=document.createElement('i');team.className='team-square'+(p.team===1?' red':'');const name=document.createElement('span');name.className='player-name';name.textContent=p.name;const points=document.createElement('b');points.className='player-score';points.textContent=state.mode==='elimination'?(p.alive?'存活':'淘汰'):Math.floor(p.score);row.append(rank,team,name,points);return row;}));}
    $('waveLabel').textContent=`第 ${state.wave||1} 波`;
    for(const f of state.foremen||[]){const prefix=f.team===0?'blue':'red';$(prefix+'Foreman').textContent=Math.max(0,Math.ceil(f.hp/f.maxHp*100))+'%';$(prefix+'Meter').value=Math.max(0,f.hp/f.maxHp);}
    if(!$('shop').hidden)updateShop();
  }
  function processEvents() {
    if(!engine)return;
    for(const event of engine.events.splice(0)){
      if(event.playerId&&event.playerId!==playerId)continue;
      if(['kill','death','purchase','buy','wave'].includes(event.type)&&event.text)toast(event.text);
      if(event.type==='kill')beep('kill');
    }
  }
  function simulate() {
    const now=performance.now();let elapsed=Math.min(1,(now-lastTick)/1000);const tickTime=elapsed;lastTick=now;
    if(!playing||finished||paused)return;
    const input=currentInput();
    if(engine){
      engine.setInput(playerId,input);
      while(elapsed>0 && engine.state.phase==='playing'){const step=Math.min(1/30,elapsed);engine.update(step);elapsed-=step;}
      processEvents();
      netElapsed+=tickTime;if(room&&netElapsed>=.1){room.broadcast(engine.snapshot());netElapsed=0;}
      if(engine.state.phase==='finished'){if(room)room.broadcast(engine.snapshot());finishMatch(engine.state);}
    } else if(room){room.sendInput(input);if(!networkStale&&now-lastRemoteTime>4000){networkStale=true;toast('正在等待房主同步…請確認房主仍在遊戲頁面。');}}
    uiElapsed+=tickTime;if(uiElapsed>=.1){updateHUD();uiElapsed=0;}
  }
  const simulationTimer=setInterval(simulate,1000/30);
  function smoothState(state,dt) {
    if(!state)return preview;const mix=1-Math.exp(-18*dt);
    const smooth=list=>list.map(entity=>{const old=remotePositions.get(entity.id),q={...entity};if(old&&Math.hypot(entity.x-old.x,entity.y-old.y)<300){q.x=old.x+(entity.x-old.x)*mix;q.y=old.y+(entity.y-old.y)*mix;let da=(entity.angle||0)-(old.angle||0);da=Math.atan2(Math.sin(da),Math.cos(da));q.angle=(old.angle||0)+da*mix;}remotePositions.set(entity.id,{x:q.x,y:q.y,angle:q.angle});return q;});
    const ids=new Set([...state.players,...state.enemies].map(p=>p.id));for(const id of remotePositions.keys())if(!ids.has(id))remotePositions.delete(id);
    return {...state,players:smooth(state.players),enemies:smooth(state.enemies)};
  }
  function render(now) {
    const dt=Math.min(.1,(now-lastFrame)/1000);lastFrame=now;viewTime+=dt;
    let state=playing?gameState():preview;
    if(playing&&room&&!room.isHost)state=smoothState(state,dt);
    const me=self(state);let focusId=playerId;
    if(playing&&me&&!me.alive&&state.mode==='elimination')focusId=state.players.find(p=>p.alive)?.id||playerId;
    renderer.render(state||preview,{focusId,overview,preview:!playing,time:viewTime});requestAnimationFrame(render);
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>selectMode(b.dataset.mode)));
  document.querySelectorAll('[data-vehicle]').forEach(b=>b.addEventListener('click',()=>selectVehicle(b.dataset.vehicle)));
  $('soloBtn').addEventListener('click',startSolo);$('onlineBtn').addEventListener('click',showRoom);
  $('hostBtn').addEventListener('click',()=>connectRoom(true));$('joinBtn').addEventListener('click',()=>connectRoom(false));
  $('roomCodeInput').addEventListener('keydown',e=>{if(e.key==='Enter')connectRoom(false);});
  $('closeRoom').addEventListener('click',()=>{leaveRoom();$('roomModal').hidden=true;$('onlineBtn').focus();});
  $('copyRoom').addEventListener('click',copyRoomLink);$('roomStartBtn').addEventListener('click',startRoomMatch);
  $('readyBtn').addEventListener('click',()=>{if(room){const p=room.roster.find(p=>p.id===room.playerId);room.setReady(!p?.ready);}});
  $('roomMode').addEventListener('change',e=>{if(room?.isHost){selectMode(e.target.value);room.setMode(e.target.value);}});
  $('roomVehicle').addEventListener('change',e=>{selectVehicle(e.target.value);room?.setProfile({vehicle:e.target.value});});
  $('pauseBtn').addEventListener('click',togglePause);$('menuPrimary').addEventListener('click',()=>menuKind==='result'?startSolo():closeMenu());$('menuSecondary').addEventListener('click',returnGarage);
  $('shopBtn').addEventListener('click',()=>toggleShop());$('closeShop').addEventListener('click',()=>toggleShop(false));
  function closeHelp() {$('helpModal').hidden=true;syncPause();focusGame();}
  $('helpBtn').addEventListener('click',()=>{clearControls();$('helpModal').hidden=false;syncPause();$('closeHelp').focus();});$('closeHelp').addEventListener('click',closeHelp);
  $('viewBtn').addEventListener('click',()=>{overview=!overview;$('viewBtn').textContent=overview?'跟車':'全場';focusGame();});
  $('soundBtn').addEventListener('click',()=>{sound=!sound;$('soundBtn').querySelector('span').textContent=sound?'開':'關';$('soundBtn').setAttribute('aria-label',sound?'關閉音效':'開啟音效');beep('buy');focusGame();});
  window.addEventListener('keydown',e=>{
    const editable=e.target.closest?.('input,textarea,select,[contenteditable="true"]');if(editable)return;
    if(e.code==='Escape'&&!e.repeat){e.preventDefault();if(!$('helpModal').hidden)closeHelp();else if(!$('shop').hidden)toggleShop(false);else if(!$('roomModal').hidden)$('closeRoom').click();else togglePause();return;}
    if(!playing||finished)return;
    if(e.code==='KeyB'&&!e.repeat&&$('menuModal').hidden&&$('helpModal').hidden){e.preventDefault();toggleShop();}
    if(e.code==='KeyM'&&!e.repeat){e.preventDefault();$('viewBtn').click();}
    if(e.target.closest?.('button,a'))return;
    if(keyActions[e.code]){e.preventDefault();heldKeys.add(e.code);syncControls();}
  });
  window.addEventListener('keyup',e=>{heldKeys.delete(e.code);syncControls();});
  for(const button of document.querySelectorAll('[data-control]')){
    button.addEventListener('pointerdown',e=>{if(!playing||finished)return;e.preventDefault();button.setPointerCapture(e.pointerId);pointers.set(e.pointerId,button.dataset.control);syncControls();button.classList.add('pressed');});
    const release=e=>{pointers.delete(e.pointerId);syncControls();if(![...pointers.values()].includes(button.dataset.control))button.classList.remove('pressed');};
    button.addEventListener('pointerup',release);button.addEventListener('pointercancel',release);button.addEventListener('lostpointercapture',release);
  }
  function loseFocus(){clearControls();if(playing&&!room&&!paused&&!finished&&$('helpModal').hidden)togglePause();}
  window.addEventListener('blur',loseFocus);document.addEventListener('visibilitychange',()=>{if(document.hidden)loseFocus();});
  for(const type of ['contextmenu','selectstart','dragstart'])$('arenaApp').addEventListener(type,e=>{if(e.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if(e.target.closest?.('canvas,button,.hud')||matchMedia('(any-pointer:coarse)').matches)e.preventDefault();},{capture:true,passive:false});
  for(const modal of document.querySelectorAll('.modal'))modal.addEventListener('keydown',e=>{if(e.key!=='Tab')return;const list=[...modal.querySelectorAll('button,input,select,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length);const first=list[0],last=list.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
  window.addEventListener('pagehide',()=>{clearInterval(simulationTimer);leaveRoom();renderer.destroy();});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  initShop();selectMode(selectedMode);selectVehicle(selectedVehicle);
  for(const b of document.querySelectorAll('[data-vehicle]'))renderer.drawPreview(b.querySelector('canvas'),b.dataset.vehicle);
  try {const saved=localStorage.getItem('brickyard-name');if(saved)$('driverName').value=saved.slice(0,16);}catch(_){}
  $('driverName').addEventListener('change',()=>{try{localStorage.setItem('brickyard-name',safeName());}catch(_){} });
  const code=new URLSearchParams(location.search).get('room');if(code){$('roomCodeInput').value=code.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,8);showRoom();}
  requestAnimationFrame(render);
})();
