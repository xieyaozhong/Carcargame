/* Brickyard Brawl — real WebRTC rooms using PeerJS 1.5.5.
 * PeerServer Cloud brokers the handshake; match data travels peer-to-peer.
 * No accounts, cloud saves, paid services or client-authoritative scoring.
 */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BrickNet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const VERSION = 1;
  const PREFIX = 'carcargame-brick-v1-';
  const MODES = new Set(['elimination', 'score', 'foreman']);
  const VEHICLES = new Set(['forklift', 'wrecker', 'crane', 'bulldozer']);
  const ZERO = Object.freeze({ throttle: 0, steer: 0, brake: true, attack: false, skill: false });
  const MAX_PLAYERS = 4, MAX_PACKET = 131072, CLIENT_PACKET = 2048;
  const HANDSHAKE_MS = 20000, SILENCE_MS = 10000;
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const cleanName = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) || '積木工程師' : '積木工程師';
  const cleanVehicle = value => VEHICLES.has(value) ? value : 'forklift';
  function safeInput(value) {
    if (!isObject(value)) return null;
    if (!Number.isFinite(value.throttle) || !Number.isFinite(value.steer)) return null;
    return { throttle: Math.max(-1, Math.min(1, value.throttle)), steer: Math.max(-1, Math.min(1, value.steer)), brake: value.brake === true, attack: value.attack === true, skill: value.skill === true };
  }
  function roomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(8);
    if (!root.crypto?.getRandomValues) throw new Error('瀏覽器缺少安全亂數功能，請使用新版瀏覽器。');
    root.crypto.getRandomValues(bytes);
    return Array.from(bytes, x => alphabet[x % alphabet.length]).join('');
  }
  function peerError(error) {
    const messages = {
      'peer-unavailable': '找不到這個房間。請確認房號，並請房主保持頁面開啟。',
      'unavailable-id': '房號暫時被使用，請重新建立房間。',
      'browser-incompatible': '這個瀏覽器不支援 WebRTC，請改用最新版 Chrome、Edge、Firefox 或 Safari。',
      network: '無法連到公開連線服務，請檢查網路後再試。',
      'server-error': '公開連線服務暫時無法使用，請稍後再試。',
      'socket-error': '連線服務連接中斷，請檢查網路。',
      'socket-closed': '連線服務已中斷。',
      webrtc: '兩端網路無法建立直連。請試用一般家用 Wi-Fi 或另一個網路。'
    };
    return messages[error?.type] || '連線發生問題，請離開房間後重新連線。';
  }

  class Room {
    constructor(callbacks = {}) {
      this.callbacks = callbacks;
      this.isHost = false;
      this.playerId = '';
      this.roomCode = '';
      this.roster = [];
      this.mode = 'score';
      this.started = false;
      this.peer = null;
      this._links = new Map();
      this._closed = false;
      this._connected = false;
      this._timer = null;
      this._pending = null;
      this._timeout = null;
      this._lastSend = -Infinity;
      this._seq = 0;
      this._profile = null;
      this._reconnectAt = 0;
      this._reconnectTries = 0;
    }

    _emit(name, ...args) {
      const callback = this.callbacks[name];
      if (typeof callback === 'function') callback(...args);
    }

    _begin() {
      if (this.peer || this._pending) throw new Error('已經在連線中，請先離開目前房間。');
      if (typeof root.Peer !== 'function') throw new Error('連線元件未載入，請重新整理頁面再試。');
      this._closed = false;
      this._connected = false;
      this.started = false;
      this.roster = [];
      this._seq = 0;
      this._lastSend = -Infinity;
      this._reconnectTries = 0;
      this._timer = setInterval(() => this._tick(), 1000);
    }

    _openPeer(id) {
      const options = { secure: true, debug: 0, pingInterval: 5000,
        config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], sdpSemantics: 'unified-plan' } };
      this.peer = id ? new root.Peer(id, options) : new root.Peer(options);
      this.peer.on('error', error => {
        if (this._closed) return;
        if (this._pending) { this._fail(peerError(error)); return; }
        this._emit('onError', peerError(error));
        if (['browser-incompatible', 'invalid-id', 'invalid-key', 'unavailable-id'].includes(error?.type)) this._disconnect('房間連線已結束，請重新建立或加入。');
      });
      this.peer.on('connection', conn => {
        if (this._closed || !this.isHost) { conn.close(); return; }
        this._bind(conn, false);
      });
      this.peer.on('disconnected', () => {
        if (this._closed) return;
        this._emit('onStatus', '房號服務暫時中斷，已連線玩家可繼續；正在重新連接…');
        this._reconnectAt = Date.now() + 1000;
      });
      this.peer.on('close', () => {
        if (!this._closed) this._disconnect('房間連線已關閉，請重新加入。');
      });
      this.peer.on('open', () => {
        this._reconnectTries = 0;
        this._reconnectAt = 0;
        if (this._connected) this._emit('onStatus', '房號服務已恢復，連線正常。');
      });
      return this.peer;
    }

    _wait() {
      return new Promise((resolve, reject) => {
        this._pending = { resolve, reject };
        this._timeout = setTimeout(() => this._fail('連線逾時。請確認房主在線，或改用其他網路再試。部分網路需要額外的 TURN 中繼。'), HANDSHAKE_MS);
      });
    }

    _resolve() {
      if (!this._pending) return;
      clearTimeout(this._timeout);
      this._timeout = null;
      const { resolve } = this._pending;
      this._pending = null;
      this._connected = true;
      resolve({ roomCode: this.roomCode, playerId: this.playerId });
    }

    _fail(message) {
      const pending = this._pending;
      this._pending = null;
      this.close();
      this._emit('onError', message);
      if (pending) pending.reject(new Error(message));
    }

    async host({ name, vehicle, mode } = {}) {
      this._begin();
      this.isHost = true;
      this.roomCode = roomCode();
      this.mode = MODES.has(mode) ? mode : 'score';
      this._profile = { name: cleanName(name), vehicle: cleanVehicle(vehicle) };
      const waiting = this._wait();
      try {
        const peer = this._openPeer(PREFIX + this.roomCode);
        peer.on('open', id => {
          if (this._closed || this._connected) return;
          this.playerId = id;
          this.roster = [{ id, ...this._profile, ready: true, host: true }];
          this._resolve();
          this._publishRoster();
          this._emit('onStatus', '房間已建立。分享房號，等朋友加入並準備好。');
        });
      } catch (error) { this._fail(peerError(error)); }
      return waiting;
    }

    async join(code, { name, vehicle } = {}) {
      const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{6,8}$/.test(normalized)) throw new Error('請輸入 6–8 碼的房間代碼。');
      this._begin();
      this.isHost = false;
      this.roomCode = normalized;
      this._profile = { name: cleanName(name), vehicle: cleanVehicle(vehicle) };
      const waiting = this._wait();
      try {
        const peer = this._openPeer();
        peer.on('open', id => {
          if (this._closed || this.playerId) return;
          this.playerId = id;
          try {
            const conn = peer.connect(PREFIX + normalized, { reliable: true, serialization: 'raw', label: 'brickyard-v1' });
            this._bind(conn, true);
          } catch (error) { this._fail(peerError(error)); }
        });
      } catch (error) { this._fail(peerError(error)); }
      return waiting;
    }

    _bind(conn, outgoing) {
      // A peer gets only one seat and one data channel. Extra channels cannot replace it.
      if (this._links.has(conn.peer) || this._links.size >= MAX_PLAYERS + 3) { conn.close(); return; }
      const link = { conn, admitted: false, lastSeen: Date.now(), lastInput: 0, inputExpired: true, seq: -1,
        rateAt: Date.now(), packets: 0, commands: 0, profiles: 0 };
      this._links.set(conn.peer, link);
      conn.on('open', () => {
        if (this._closed) return;
        link.lastSeen = Date.now();
        if (outgoing) this._send(link, 'hello', this._profile);
      });
      conn.on('data', raw => this._receive(link, raw));
      conn.on('close', () => this._remove(link, '連線已中斷'));
      conn.on('error', () => this._remove(link, '無法維持對戰連線'));
    }

    _send(link, type, data, replaceable = false) {
      if (this._closed || !link?.conn.open) return false;
      // Drop stale snapshots/inputs rather than building seconds of queued game state.
      if (replaceable && (link.conn.bufferSize > 2 || (link.conn.dataChannel?.bufferedAmount || 0) > 196608)) return false;
      try {
        const packet = JSON.stringify({ v: VERSION, t: type, d: data });
        if (packet.length > MAX_PACKET) return false;
        link.conn.send(packet);
        return true;
      } catch (_) { return false; }
    }

    _receive(link, raw) {
      if (this._closed || this._links.get(link.conn.peer) !== link) return;
      if (typeof raw !== 'string' || raw.length > (this.isHost ? CLIENT_PACKET : MAX_PACKET)) { this._remove(link, '收到不合法的連線資料'); return; }
      let packet;
      try { packet = JSON.parse(raw); } catch (_) { this._remove(link, '收到不合法的連線資料'); return; }
      if (!isObject(packet) || packet.v !== VERSION || typeof packet.t !== 'string') {
        this._reject(link, '遊戲版本不一致，請雙方重新整理後再加入。'); return;
      }
      const now = Date.now();
      if (now - link.rateAt >= 1000) { link.rateAt = now; link.packets = 0; link.commands = 0; link.profiles = 0; }
      if (++link.packets > 100) { this._remove(link, '對方傳送資料過於頻繁'); return; }
      link.lastSeen = now;
      const { t, d } = packet;
      if (t === 'ping') { this._send(link, 'pong', null); return; }
      if (t === 'pong') return;
      if (this.isHost) this._fromGuest(link, t, d, now);
      else this._fromHost(link, t, d);
    }

    _fromGuest(link, type, data, now) {
      if (type === 'hello') {
        if (link.admitted) return;
        if (this.started) { this._reject(link, '這個房間已開戰，請等下一場再加入。'); return; }
        if (this.roster.length >= MAX_PLAYERS) { this._reject(link, '房間已滿，最多可讓 4 位玩家一起遊玩。'); return; }
        if (!isObject(data) || typeof data.name !== 'string' || !VEHICLES.has(data.vehicle)) { this._reject(link, '玩家資料格式不正確。'); return; }
        link.admitted = true;
        this.roster.push({ id: link.conn.peer, name: cleanName(data.name), vehicle: data.vehicle, ready: false, host: false });
        this._send(link, 'welcome', this._rosterData());
        this._publishRoster();
        return;
      }
      if (!link.admitted) return;
      const player = this.roster.find(p => p.id === link.conn.peer);
      if (!player) return;
      if (type === 'ready' && !this.started && typeof data === 'boolean' && ++link.profiles <= 10) {
        player.ready = data; this._publishRoster();
      } else if (type === 'profile' && !this.started && isObject(data) && ++link.profiles <= 10) {
        if (data.name !== undefined && typeof data.name !== 'string') return;
        if (data.vehicle !== undefined && !VEHICLES.has(data.vehicle)) return;
        if (data.name !== undefined) player.name = cleanName(data.name);
        if (data.vehicle !== undefined) player.vehicle = data.vehicle;
        player.ready = false;
        this._publishRoster();
      } else if (type === 'input' && this.started && isObject(data)) {
        if (!Number.isSafeInteger(data.seq) || data.seq <= link.seq) return;
        const input = safeInput(data.input);
        if (!input) return;
        link.seq = data.seq; link.lastInput = now; link.inputExpired = false;
        this._emit('onInput', link.conn.peer, input);
      } else if (type === 'command' && this.started && ++link.commands <= 5) {
        const command = this._command(data);
        if (command) this._emit('onCommand', link.conn.peer, command);
      } else if (type === 'leave') this._remove(link, '玩家已離開');
    }

    _fromHost(link, type, data) {
      if (link.conn.peer !== PREFIX + this.roomCode) return;
      if (type === 'reject') { this._fail(typeof data === 'string' ? data.slice(0, 180) : '房間拒絕加入。'); return; }
      if (type === 'welcome' || type === 'roster') {
        const roster = this._validRoster(data);
        if (!roster) { this._disconnect('房間資料不正確，請重新加入。'); return; }
        link.admitted = true;
        this.roster = roster; this.mode = data.mode;
        // A roster is metadata only; only a valid start packet can launch a match.
        if (type === 'welcome') { this._resolve(); this._emit('onStatus', '已加入房間。選好載具後，按「準備好了」。'); }
        this._emit('onRoster', this._rosterData());
      } else if (type === 'start' && link.admitted && !this.started) {
        const payload = this._validStart(data);
        if (!payload) { this._disconnect('對戰設定不正確，請重新加入房間。'); return; }
        this.started = true; this.mode = payload.mode;
        this._emit('onRoster', this._rosterData());
        this._emit('onStart', payload);
      } else if (type === 'state' && this.started && link.admitted) {
        if (isObject(data) && data.version === 1 && Array.isArray(data.players) && data.players.length <= MAX_PLAYERS && MODES.has(data.mode)) this._emit('onState', data);
      } else if (type === 'notice' && link.admitted && isObject(data) && typeof data.ok === 'boolean' && typeof data.message === 'string') {
        this._emit('onNotice', { ok: data.ok, message: data.message.slice(0, 180) });
      } else if (type === 'closed') this._disconnect('房主已離開，這場連線已結束。');
    }

    _command(data) {
      if (!isObject(data) || data.type !== 'buy' || typeof data.itemId !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(data.itemId)) return null;
      const shop = root.BrickCore?.SHOP;
      if (shop) {
        const ids = Array.isArray(shop) ? shop.map(item => item.id) : Object.keys(shop);
        if (!ids.includes(data.itemId)) return null;
      }
      return { type: 'buy', itemId: data.itemId };
    }

    _validRoster(data) {
      if (!isObject(data) || data.roomCode !== this.roomCode || data.hostId !== PREFIX + this.roomCode || !MODES.has(data.mode) || !Array.isArray(data.players) || data.players.length < 1 || data.players.length > MAX_PLAYERS) return null;
      const ids = new Set(), players = [];
      for (const p of data.players) {
        if (!isObject(p) || typeof p.id !== 'string' || p.id.length > 100 || ids.has(p.id) || typeof p.name !== 'string' || !VEHICLES.has(p.vehicle) || typeof p.ready !== 'boolean' || typeof p.host !== 'boolean') return null;
        ids.add(p.id); players.push({ id: p.id, name: cleanName(p.name), vehicle: p.vehicle, ready: p.ready, host: p.host });
      }
      if (!ids.has(this.playerId) || players.filter(p => p.host).length !== 1 || !players.some(p => p.id === data.hostId && p.host)) return null;
      return players;
    }

    _validStart(data) {
      if (!isObject(data) || !Number.isSafeInteger(data.seed) || data.seed < 0 || data.seed > 0xffffffff || !MODES.has(data.mode) || data.mode !== this.mode || !Array.isArray(data.players) || data.players.length !== this.roster.length) return null;
      const players = [];
      for (let i = 0; i < this.roster.length; i++) {
        const profile = this.roster[i], p = data.players[i];
        if (!isObject(p) || p.id !== profile.id || p.vehicle !== profile.vehicle || p.team !== i % 2 || p.bot !== false) return null;
        players.push({ id: profile.id, name: profile.name, vehicle: profile.vehicle, team: i % 2, bot: false });
      }
      return { seed: data.seed, mode: this.mode, players, duration: 180 };
    }

    _rosterData() { return { roomCode: this.roomCode, hostId: PREFIX + this.roomCode, players: this.roster.map(p => ({ ...p })), mode: this.mode, started: this.started }; }
    _publishRoster() {
      if (this._closed) return;
      const data = this._rosterData();
      if (this.isHost) for (const link of this._links.values()) if (link.admitted) this._send(link, 'roster', data);
      this._emit('onRoster', data);
    }

    setReady(ready) {
      if (this._closed || !this._connected || this.started || this.isHost || typeof ready !== 'boolean') return false;
      return this._send(this._hostLink(), 'ready', ready);
    }

    setProfile(profile) {
      if (this._closed || !this._connected || this.started || !isObject(profile)) return false;
      const data = {};
      if (profile.name !== undefined) data.name = cleanName(profile.name);
      if (profile.vehicle !== undefined) { if (!VEHICLES.has(profile.vehicle)) return false; data.vehicle = profile.vehicle; }
      if (this.isHost) { Object.assign(this.roster[0], data); this._publishRoster(); return true; }
      return this._send(this._hostLink(), 'profile', data);
    }

    setMode(mode) {
      if (this._closed || !this._connected || !this.isHost || this.started || !MODES.has(mode)) return false;
      this.mode = mode;
      for (const player of this.roster) player.ready = player.host;
      this._publishRoster();
      return true;
    }

    start(payload) {
      if (this._closed || !this._connected || !this.isHost || this.started) return false;
      if (this.roster.length < 2 || this.roster.some(player => !player.ready)) { this._emit('onError', '至少需要 2 位玩家，且所有玩家都準備好才能開始。'); return false; }
      const normalized = this._validStart(payload);
      if (!normalized) { this._emit('onError', '對戰設定已改變，請確認房間成員後重新開始。'); return false; }
      this.started = true;
      for (const link of this._links.values()) if (link.admitted) this._send(link, 'start', normalized);
      this._publishRoster();
      this._emit('onStart', normalized);
      return true;
    }

    _hostLink() { return this._links.get(PREFIX + this.roomCode); }
    sendInput(input) {
      if (this._closed || this.isHost || !this.started || Date.now() - this._lastSend < 30) return false;
      const normalized = safeInput(input);
      if (!normalized) return false;
      this._lastSend = Date.now();
      return this._send(this._hostLink(), 'input', { seq: ++this._seq, input: normalized }, true);
    }
    sendCommand(command) {
      if (this._closed || this.isHost || !this.started) return false;
      const normalized = this._command(command);
      return normalized ? this._send(this._hostLink(), 'command', normalized) : false;
    }
    sendNotice(playerId, notice) {
      if (this._closed || !this.isHost || !isObject(notice) || typeof notice.ok !== 'boolean' || typeof notice.message !== 'string') return false;
      const link = this._links.get(playerId);
      return link?.admitted ? this._send(link, 'notice', { ok: notice.ok, message: notice.message.slice(0, 180) }) : false;
    }
    broadcast(snapshot) {
      if (this._closed || !this.isHost || !this.started || !isObject(snapshot)) return false;
      let sent = false;
      // No later snapshots follow the result, so it must survive backpressure.
      const replaceable = snapshot.phase !== 'finished';
      for (const link of this._links.values()) if (link.admitted) sent = this._send(link, 'state', snapshot, replaceable) || sent;
      return sent;
    }

    _reject(link, message) {
      this._send(link, 'reject', message);
      // Give the reliable channel a chance to deliver the explanation before closing it.
      setTimeout(() => this._remove(link, message), 150);
    }

    _remove(link, reason) {
      if (this._links.get(link.conn.peer) !== link) return;
      this._links.delete(link.conn.peer);
      try { link.conn.close(); } catch (_) {}
      if (this._closed) return;
      if (this.isHost) {
        if (link.admitted) {
          this._emit('onInput', link.conn.peer, { ...ZERO });
          this.roster = this.roster.filter(p => p.id !== link.conn.peer);
          this._publishRoster();
          this._emit('onStatus', '一位玩家已離開房間。');
        }
      } else if (this._pending) this._fail(reason + '。請確認房號或更換網路後再試。');
      else this._disconnect('與房主的連線已中斷，這場對戰已結束。');
    }

    _tick() {
      if (this._closed) return;
      const now = Date.now();
      for (const link of Array.from(this._links.values())) {
        if (now - link.lastSeen > SILENCE_MS) { this._remove(link, '對方超過 10 秒沒有回應'); continue; }
        this._send(link, 'ping', null);
        if (this.isHost && this.started && link.admitted && !link.inputExpired && now - link.lastInput > 500) { link.inputExpired = true; this._emit('onInput', link.conn.peer, { ...ZERO }); }
      }
      if (this.peer?.disconnected && !this.peer.destroyed && now >= this._reconnectAt) {
        this._reconnectAt = now + Math.min(15000, 1000 * 2 ** Math.min(++this._reconnectTries, 4));
        try { this.peer.reconnect(); } catch (_) {}
      }
    }

    _disconnect(message) {
      if (this._closed) return;
      if (this._pending) { this._fail(message); return; }
      this.close();
      this._emit('onDisconnect', message);
    }

    close() {
      if (this._closed) return;
      // Notify before setting closed, which deliberately blocks any later sends.
      for (const link of this._links.values()) this._send(link, this.isHost ? 'closed' : 'leave', null);
      this._closed = true;
      clearInterval(this._timer); clearTimeout(this._timeout);
      this._timer = null; this._timeout = null;
      const pending = this._pending; this._pending = null;
      if (pending) pending.reject(new Error('已取消連線。'));
      for (const link of this._links.values()) try { link.conn.close(); } catch (_) {}
      this._links.clear();
      try { this.peer?.destroy(); } catch (_) {}
      this.peer = null;
      this._connected = false;
    }
  }

  return { Room, VERSION };
});
