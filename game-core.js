(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ForkliftCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const W = 1100;
  const H = 860;
  const BODY_RADIUS = 24;
  const CARGO_RADIUS = 25;
  const FORK_OFFSET = 47;
  const TYPE_NAMES = { brick: '磚塊', wood: '木料', pipe: '鋼管' };
  const LEVELS = [
    { name: '新手上工', subtitle: '熟悉貨叉，把三種建材送到指定區域。', time: 180 },
    { name: '繁忙工地', subtitle: '避開新增路障，完成四批建材配送。', time: 210 },
    { name: '王牌駕駛', subtitle: '穿過施工通道，準時送達五批建材。', time: 240 }
  ];
  const cargoPlans = [
    [['brick', 205, 210], ['wood', 290, 365], ['pipe', 195, 515]],
    [['brick', 200, 190], ['wood', 310, 315], ['pipe', 185, 440], ['brick', 300, 540]],
    [['brick', 185, 180], ['wood', 310, 260], ['pipe', 185, 365], ['wood', 300, 465], ['brick', 170, 555]]
  ];

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function approach(value, target, amount) {
    return value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);
  }
  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function circleRect(x, y, radius, rect) {
    const closestX = clamp(x, rect.x - rect.w / 2, rect.x + rect.w / 2);
    const closestY = clamp(y, rect.y - rect.h / 2, rect.y + rect.h / 2);
    return Math.hypot(x - closestX, y - closestY) < radius;
  }
  function inZone(point, zone) {
    return Math.abs(point.x - zone.x) <= zone.w / 2 - 10 &&
      Math.abs(point.y - zone.y) <= zone.h / 2 - 10;
  }

  class Game {
    constructor() {
      this.start(0);
      this.phase = 'ready';
      this.events = [];
      this._refreshHint();
    }

    start(levelIndex = 0) {
      const requested = Number.isFinite(levelIndex) ? Math.trunc(levelIndex) : 0;
      this.levelIndex = clamp(requested, 0, LEVELS.length - 1);
      this.level = LEVELS[this.levelIndex];
      this.phase = 'playing';
      this.timeLeft = this.level.time;
      this.score = 0;
      this.delivered = 0;
      this.hits = 0;
      this.events = [];
      this._collisionCooldown = 0;
      this.player = { x: 250, y: 670, angle: -Math.PI / 2, speed: 0, carrying: null, lift: 0 };
      this.cargo = cargoPlans[this.levelIndex].map(([type, x, y], index) => ({
        id: 'cargo-' + index, type, x, y, delivered: false, carrying: false
      }));
      this.total = this.cargo.length;
      this.zones = [
        { type: 'brick', x: 930, y: 230, w: 130, h: 140 },
        { type: 'wood', x: 930, y: 440, w: 130, h: 140 },
        { type: 'pipe', x: 930, y: 650, w: 130, h: 140 }
      ];
      this.obstacles = [
        { x: 560, y: 260, w: 150, h: 190, kind: 'container' },
        { x: 565, y: 620, w: 180, h: 85, kind: 'concrete' }
      ];
      if (this.levelIndex >= 1) {
        this.obstacles.push({ x: 750, y: 430, w: 30, h: 145, kind: 'barrier' });
      }
      if (this.levelIndex >= 2) {
        this.obstacles.push({ x: 405, y: 450, w: 80, h: 30, kind: 'barrier' });
        this.obstacles.push({ x: 745, y: 130, w: 100, h: 30, kind: 'barrier' });
      }
      this._emit('start', '開工！把建材送到同色卸貨區。');
      this._refreshHint();
      return this;
    }

    pause() {
      if (this.phase !== 'playing') return;
      this.phase = 'paused';
      this.player.speed = 0;
      this._emit('pause', '已暫停');
      this._refreshHint();
    }

    resume() {
      if (this.phase !== 'paused') return;
      this.phase = 'playing';
      this._emit('resume', '繼續施工');
      this._refreshHint();
    }

    update(dt, input = {}) {
      if (this.phase !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
      // Ignore long background-tab gaps, then subdivide to prevent tunneling.
      dt = Math.min(dt, 0.1);
      input = input || {};
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this._collisionCooldown = Math.max(0, this._collisionCooldown - dt);
      if (this.timeLeft === 0) { this._lose(); return; }
      const steps = Math.ceil(dt / (1 / 120));
      const step = dt / steps;
      for (let i = 0; i < steps; i++) this._drive(step, input);
      this._syncCargo();
      if (this.timeLeft <= 0) this._lose();
      this._refreshHint();
    }

    action() {
      if (this.phase !== 'playing') return false;
      if (Math.abs(this.player.speed) > 45) {
        this._emit('hint', '先減速停穩，再操作貨叉。');
        return false;
      }
      const p = this.player;
      if (p.carrying) {
        const cargo = p.carrying;
        this._syncCargo();
        const zone = this.zones.find(item => item.type === cargo.type);
        p.carrying = null;
        p.lift = 0;
        cargo.carrying = false;
        if (zone && inZone(cargo, zone)) {
          cargo.delivered = true;
          this.delivered++;
          this.score += 100;
          this._emit('delivery', TYPE_NAMES[cargo.type] + '交付完成！＋100');
          if (this.delivered === this.total) {
            this.phase = 'won';
            p.speed = 0;
            const bonus = Math.max(0, Math.round(this.timeLeft * 3));
            this.score += bonus;
            this._emit('won', '全部送達！時間獎勵 ＋' + bonus);
          }
        } else {
          const wrongZone = this.zones.some(item => inZone(cargo, item));
          this._emit('drop', wrongZone ? '放錯區囉！重新叉起，送到' + TYPE_NAMES[cargo.type] + '區。' : '已放下建材，可以再次叉起。');
        }
        this._refreshHint();
        return true;
      }
      const cargo = this._pickupCandidate();
      if (!cargo) {
        this._emit('hint', '讓車頭對準建材，再靠近一點。');
        return false;
      }
      // Reject a pickup if snapping the load onto the forks would clip a wall.
      const fork = this._fork();
      if (!this._loadPathClear(cargo, fork)) {
        this._emit('hint', '貨叉前方空間不足，請調整位置。');
        return false;
      }
      p.carrying = cargo;
      p.lift = 1;
      cargo.carrying = true;
      this._syncCargo();
      this._emit('pickup', '已叉起' + TYPE_NAMES[cargo.type] + '，前往同色卸貨區。');
      this._refreshHint();
      return true;
    }

    _fork(x = this.player.x, y = this.player.y, angle = this.player.angle) {
      return { x: x + Math.cos(angle) * FORK_OFFSET, y: y + Math.sin(angle) * FORK_OFFSET };
    }

    _circleClear(x, y, radius) {
      return x >= radius && x <= W - radius && y >= radius && y <= H - radius &&
        !this.obstacles.some(obstacle => circleRect(x, y, radius, obstacle));
    }

    _loadPathClear(from, to) {
      const samples = Math.max(1, Math.ceil(distance(from, to) / 5));
      for (let i = 0; i <= samples; i++) {
        const progress = i / samples;
        if (!this._circleClear(from.x + (to.x - from.x) * progress,
          from.y + (to.y - from.y) * progress, CARGO_RADIUS)) return false;
      }
      return true;
    }

    _poseClear(x, y, angle) {
      if (!this._circleClear(x, y, BODY_RADIUS)) return false;
      if (!this.player.carrying) return true;
      const fork = this._fork(x, y, angle);
      return this._circleClear(fork.x, fork.y, CARGO_RADIUS);
    }

    _drive(dt, input) {
      const p = this.player;
      const loaded = !!p.carrying;
      const throttle = Number(!!input.forward) - Number(!!input.backward);
      const maxForward = loaded ? 155 : 205;
      const maxReverse = loaded ? 88 : 115;
      if (input.brake) p.speed = approach(p.speed, 0, 430 * dt);
      else if (throttle !== 0) {
        p.speed += throttle * (loaded ? 170 : 225) * dt;
        p.speed = clamp(p.speed, -maxReverse, maxForward);
      } else p.speed = approach(p.speed, 0, 105 * dt);

      const steering = Number(!!input.right) - Number(!!input.left);
      if (steering) {
        const direction = Math.abs(p.speed) > 6 ? Math.sign(p.speed) : (throttle < 0 ? -1 : 1);
        const turnRate = 2.05 * (0.62 + 0.38 * Math.min(1, Math.abs(p.speed) / maxForward));
        const angle = p.angle + steering * direction * turnRate * dt;
        if (this._poseClear(p.x, p.y, angle)) p.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
        else this._collide(Math.abs(p.speed));
      }

      const dx = Math.cos(p.angle) * p.speed * dt;
      const dy = Math.sin(p.angle) * p.speed * dt;
      if (this._poseClear(p.x + dx, p.y + dy, p.angle)) {
        p.x += dx;
        p.y += dy;
      } else {
        const impact = Math.abs(p.speed);
        // Axis separation gives the driver a gentle slide instead of a sticky wall.
        if (this._poseClear(p.x + dx, p.y, p.angle)) p.x += dx;
        if (this._poseClear(p.x, p.y + dy, p.angle)) p.y += dy;
        p.speed = 0;
        this._collide(impact);
      }
    }

    _collide(impact) {
      if (impact < 16 || this._collisionCooldown > 0) return;
      this._collisionCooldown = 0.85;
      this.hits++;
      const penalty = Math.min(2.2, 0.6 + impact / 100);
      this.timeLeft = Math.max(0, this.timeLeft - penalty);
      this._emit('collision', '碰到障礙！時間 −' + penalty.toFixed(1) + ' 秒');
    }

    _syncCargo() {
      if (!this.player.carrying) return;
      const fork = this._fork();
      this.player.carrying.x = fork.x;
      this.player.carrying.y = fork.y;
    }

    _pickupCandidate() {
      const p = this.player;
      const fork = this._fork();
      return this.cargo.filter(cargo => {
        if (cargo.delivered || cargo.carrying || distance(fork, cargo) > 55) return false;
        const dx = cargo.x - p.x;
        const dy = cargo.y - p.y;
        const d = Math.hypot(dx, dy);
        const ahead = dx * Math.cos(p.angle) + dy * Math.sin(p.angle);
        return ahead >= 20 && ahead / Math.max(d, 1) >= 0.55;
      }).sort((a, b) => distance(fork, a) - distance(fork, b))[0] || null;
    }

    _refreshHint() {
      const p = this.player;
      this.target = p.carrying
        ? this.zones.find(zone => zone.type === p.carrying.type) || null
        : this.cargo.filter(cargo => !cargo.delivered && !cargo.carrying)
          .sort((a, b) => distance(p, a) - distance(p, b))[0] || null;
      if (this.phase === 'ready') this.hint = '準備就緒，開始今天的搬運任務。';
      else if (this.phase === 'paused') this.hint = '施工暫停中';
      else if (this.phase === 'won') this.hint = '任務完成！所有建材已送達。';
      else if (this.phase === 'lost') this.hint = '時間到了，再挑戰一次！';
      else if (p.carrying) {
        this.hint = this.target && inZone(this._fork(), this.target)
          ? (Math.abs(p.speed) > 45 ? '減速停穩，即可卸貨。' : '已到達卸貨區，按空白鍵／貨叉卸貨。')
          : '運送' + TYPE_NAMES[p.carrying.type] + '到同色卸貨區';
      } else if (this._pickupCandidate()) {
        this.hint = Math.abs(p.speed) > 45 ? '減速停穩，即可叉起建材。' : '按空白鍵／貨叉，叉起前方建材。';
      } else this.hint = '車頭對準建材，慢慢靠近。';
    }

    _lose() {
      this.timeLeft = 0;
      this.phase = 'lost';
      this.player.speed = 0;
      this._emit('lost', '時間到！重新挑戰，試試更順的路線。');
      this._refreshHint();
    }

    _emit(type, text) {
      this.events.push({ type, text });
      if (this.events.length > 40) this.events.shift();
    }
  }

  return { Game, W, H, LEVELS };
});
