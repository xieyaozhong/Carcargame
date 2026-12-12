/* Original plastic-brick artwork. No trademarks, images or external dependencies. */
(function (root, factory) {
  'use strict';
  const Renderer = factory();
  if (typeof module === 'object' && module.exports) module.exports = Renderer;
  if (root) root.BrickRenderer = Renderer;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const W = 1600, H = 1200, IX = .82, IY = .44, TAU = Math.PI * 2;
  const PALETTE = { forklift: '#ffcb24', wrecker: '#ef454c', crane: '#ff8f21', bulldozer: '#3189ff' };
  const TEAM = ['#40e3ff', '#ff7750'];
  const NAMES = { forklift: '堆高機', wrecker: '鐵球車', crane: '吊車', bulldozer: '推土機', raider: '掠奪車', drone: '飛行偵察機' };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pos = (x, y, z = 0) => ({ x: (x - y) * IX, y: (x + y) * IY - z });
  const colorCache = new Map();
  function tint(value, amount) {
    const key = value + ':' + amount;
    if (colorCache.has(key)) return colorCache.get(key);
    let hex = String(value || '#e8b62e').replace('#', '');
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    if (!/^[\da-f]{6}$/i.test(hex)) hex = 'e8b62e';
    const result = '#' + [0, 2, 4].map(i => clamp(parseInt(hex.slice(i, i + 2), 16) + amount, 0, 255).toString(16).padStart(2, '0')).join('');
    colorCache.set(key, result);
    return result;
  }
  function hash(value) {
    let result = 2166136261;
    for (const char of String(value || 'brick')) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
    return (result >>> 0) / 4294967295;
  }

  class BrickRenderer {
    constructor(canvas) {
      if (!canvas || !canvas.getContext) throw new TypeError('BrickRenderer needs a canvas element.');
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.width = 1; this.height = 1; this.dpr = 1;
      this.camera = { x: W / 2, y: H / 2, zoom: .6 };
      this.offset = { x: 0, y: 0 };
      this.time = 0;
      this._cameraKey = null;
      this._previousTime = null;
      this._ground = null;
      this._compact = false;
      this._observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null;
      this._observer?.observe(canvas);
      this.resize();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect?.() || {};
      const width = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || this.canvas.width || 960));
      const height = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || this.canvas.height || 640));
      const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
      if (this.width !== width || this.height !== height || this.dpr !== dpr) {
        this.width = width; this.height = height; this.dpr = dpr;
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
      }
      this._compact = width < 700;
      return { width, height, dpr };
    }

    destroy() { this._observer?.disconnect(); this._ground = null; }

    _polygon(points, fill, stroke, width = 1) {
      const c = this.ctx;
      c.beginPath();
      points.forEach((p, index) => index ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y));
      c.closePath();
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
    }

    _line(points, color, width = 1, dash = []) {
      const c = this.ctx;
      c.beginPath();
      points.forEach((p, index) => index ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y));
      c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
      c.setLineDash(dash); c.stroke(); c.setLineDash([]);
    }

    _ellipse(x, y, z, rx, ry, fill, stroke, width = 1) {
      const p = pos(x, y, z), c = this.ctx;
      c.beginPath(); c.ellipse(p.x, p.y, Math.max(.1, rx), Math.max(.1, ry), 0, 0, TAU);
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
    }

    _corners(x, y, w, d, z, angle = 0) {
      const co = Math.cos(angle), si = Math.sin(angle);
      return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
        .map(([u, v]) => pos(x + u * co - v * si, y + u * si + v * co, z));
    }

    _plane(x, y, w, d, color, z = 0, angle = 0, stroke = null) {
      this._polygon(this._corners(x, y, w, d, z, angle), color, stroke);
    }

    _box(x, y, w, d, height, color, z = 0, angle = 0, studs = false) {
      const bottom = this._corners(x, y, w, d, z, angle);
      const top = this._corners(x, y, w, d, z + height, angle);
      // Only camera-facing side walls are needed; this also avoids see-through corners.
      const faces = [0, 1, 2, 3].map(i => ({ i, depth: bottom[i].y + bottom[(i + 1) % 4].y }))
        .sort((a, b) => a.depth - b.depth).slice(2);
      for (const { i } of faces) {
        const j = (i + 1) % 4;
        this._polygon([bottom[i], bottom[j], top[j], top[i]], tint(color, i % 2 ? -37 : -19), tint(color, -43), .7);
      }
      this._polygon(top, tint(color, 12), tint(color, -23), .8);
      this._line([top[3], top[0], top[1]], 'rgba(255,255,255,.40)', Math.min(2, Math.max(.7, w / 35)));
      if (height > 8) {
        const a = top[2], b = top[3];
        this._line([{ x: a.x, y: a.y + 2.2 }, { x: b.x, y: b.y + 2.2 }], 'rgba(5,21,49,.15)', 1);
      }
      if (studs) {
        const spacing = typeof studs === 'number' ? studs : 22;
        const nx = Math.max(1, Math.floor(w / spacing)), ny = Math.max(1, Math.floor(d / spacing));
        const co = Math.cos(angle), si = Math.sin(angle);
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
          const u = (i - (nx - 1) / 2) * spacing, v = (j - (ny - 1) / 2) * spacing;
          this._stud(x + u * co - v * si, y + u * si + v * co, z + height, color, Math.min(7.2, spacing * .29));
        }
      }
    }

    _stud(x, y, z, color, radius = 6) {
      const p = pos(x, y, z), c = this.ctx;
      c.beginPath(); c.ellipse(p.x, p.y - 1, radius * 1.18, radius * .61, 0, 0, TAU);
      c.fillStyle = tint(color, -35); c.fill();
      c.beginPath(); c.ellipse(p.x, p.y - 3.8, radius * 1.18, radius * .61, 0, 0, TAU);
      c.fillStyle = tint(color, 22); c.fill();
      c.strokeStyle = tint(color, -12); c.lineWidth = .7; c.stroke();
      c.beginPath(); c.ellipse(p.x - radius * .15, p.y - 4.9, radius * .78, radius * .36, -.06, Math.PI * 1.08, Math.PI * 1.85);
      c.strokeStyle = 'rgba(255,255,255,.57)'; c.lineWidth = 1; c.stroke();
    }

    _shadow(x, y, w, d, alpha = .19, angle = 0) {
      this.ctx.save(); this.ctx.globalAlpha = alpha;
      this._plane(x + 12, y + 14, w, d, '#09234b', .2, angle);
      this.ctx.restore();
    }

    _groundText(text, x, y, size, color, angle = 0) {
      const c = this.ctx, p = pos(x, y, .7);
      c.save(); c.translate(p.x, p.y); c.transform(IX, IY, -IX, IY, 0, 0); c.rotate(angle);
      c.font = `900 ${size}px system-ui,"Microsoft JhengHei",sans-serif`; c.textAlign = 'center'; c.fillStyle = color;
      c.fillText(text, 0, 0); c.restore();
    }

    _fence(x1, y1, x2, y2) {
      const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 68);
      this._line([pos(x1, y1, 23), pos(x2, y2, 23)], '#f6f8ff', 4);
      this._line([pos(x1, y1, 45), pos(x2, y2, 45)], '#70c8e9', 4);
      for (let i = 0; i <= n; i++) {
        const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n;
        this._box(x, y, 9, 9, 54, '#138bb8', 0, 0, false);
        this._stud(x, y, 54, '#8ee9fa', 4);
      }
    }

    _towerCrane() {
      const x = 1270, y = -95, yellow = '#ffd12a';
      this._box(x, y, 84, 84, 22, '#2768c4', 0, 0, 26);
      for (const u of [-22, 22]) for (const v of [-22, 22]) this._box(x + u, y + v, 8, 8, 225, yellow, 22);
      for (let z = 32; z < 220; z += 37) {
        this._line([pos(x - 22, y + 22, z), pos(x + 22, y + 22, z + 37)], '#ffec76', 5);
        this._line([pos(x + 22, y + 22, z), pos(x - 22, y + 22, z + 37)], '#d09310', 4);
        this._line([pos(x - 22, y - 22, z), pos(x - 22, y + 22, z + 37)], '#efae12', 4);
      }
      this._box(x + 58, y, 390, 32, 25, yellow, 245, 0, 24);
      this._box(x - 100, y, 75, 54, 45, '#316ad4', 270, 0, 20);
      this._box(x + 24, y + 16, 42, 48, 43, '#ffb91a', 202);
      this._box(x + 25, y + 41, 31, 2, 25, '#54d4ef', 215);
      this._line([pos(x + 205, y, 245), pos(x + 205, y, 89)], '#1d365d', 3);
      this._box(x + 205, y, 15, 15, 19, '#ff6f3e', 72);
      this._line([pos(x + 205, y, 73), pos(x + 205, y, 60), pos(x + 214, y, 58), pos(x + 219, y, 65)], '#30476d', 5);
    }

    _makeGround() {
      const doc = this.canvas.ownerDocument || (typeof document !== 'undefined' ? document : null);
      if (!doc) return;
      const canvas = doc.createElement('canvas');
      const margin = 170, ox = H * IX + margin, oy = 360;
      canvas.width = Math.ceil((W + H) * IX + margin * 2);
      canvas.height = Math.ceil((W + H) * IY + oy + 140);
      const old = this.ctx;
      this.ctx = canvas.getContext('2d');
      this.ctx.translate(ox, oy);
      this._shadow(W / 2 + 15, H / 2 + 35, W + 110, H + 110, .3);
      this._box(W / 2, H / 2, W + 58, H + 58, 29, '#1684a0', -30);
      this._box(W / 2, H / 2, W + 24, H + 24, 12, '#45cba5', -12);
      this._plane(W / 2, H / 2, W, H, '#50b65d');
      // Individual baseplate tiles and molded studs are baked once, not every frame.
      for (let x = 20; x < W; x += 40) for (let y = 20; y < H; y += 40) {
        const road = Math.abs(x - W / 2) < 145 || Math.abs(y - H / 2) < 140 || x < 125 || x > W - 125 || y < 125 || y > H - 125;
        const color = road ? '#344d72' : ((Math.floor(x / 200) + Math.floor(y / 200)) % 2 ? '#4bb358' : '#55bc63');
        this._plane(x, y, 39.5, 39.5, color, .1);
        this._stud(x, y, .2, color, road ? 4 : 5.8);
      }
      // White lane paint and cheerful receiving plates.
      this._line([pos(140, H / 2), pos(W - 140, H / 2)], '#f3f6dd', 3.6, [25, 24]);
      this._line([pos(W / 2, 140), pos(W / 2, H - 140)], '#f3f6dd', 3.6, [25, 24]);
      for (const x of [350, 1250]) {
        this._plane(x, 170, 190, 110, x < 800 ? '#39afe6' : '#ee5c72', .5, 0, '#ffffffaa');
        this._groundText(x < 800 ? 'BLUE CREW' : 'ORANGE CREW', x, 181, 25, '#fff9e8');
      }
      this._groundText('BRICK WORKS', 410, 840, 42, '#efffda');
      this._groundText('PLAY • BUILD • BATTLE', 1190, 840, 26, '#efffda');
      for (let x = 10; x < W; x += 36) {
        this._plane(x + 8, 8, 25, 12, Math.floor(x / 36) % 2 ? '#243553' : '#ffd232', 1);
        this._plane(x + 8, H - 8, 25, 12, Math.floor(x / 36) % 2 ? '#243553' : '#ffd232', 1);
      }
      for (let y = 22; y < H; y += 36) {
        this._plane(8, y, 12, 25, Math.floor(y / 36) % 2 ? '#243553' : '#ffd232', 1);
        this._plane(W - 8, y, 12, 25, Math.floor(y / 36) % 2 ? '#243553' : '#ffd232', 1);
      }
      for (let i = 0; i < 9; i++) this._plane(665 + i * 32, 325, 18, 80, '#fff9df', 1);
      this._fence(-28, -28, W + 28, -28);
      this._fence(-28, -28, -28, H + 28);
      this._towerCrane();
      // Toy-brick stacks and construction-office pieces outside the playable board.
      for (let i = 0; i < 4; i++) this._box(170 + i * 56, -85, 50, 80, 26 + (i % 2) * 22, ['#ed4b55', '#ffd02a', '#3186f1', '#ff8b27'][i], 0, 0, 20);
      this._box(1720, 320, 100, 170, 93, '#2d8ad7', 0, 0, 24);
      this._box(1720, 320, 118, 184, 15, '#fff2da', 93, 0, 25);
      this._box(1668, 285, 3, 46, 38, '#64d9ef', 36);
      this._box(1668, 350, 3, 34, 65, '#183d76', 0);
      this.ctx = old;
      this._ground = { canvas, ox, oy };
    }

    _wheel(at, u, v, angle, radius = 15, depth = 10) {
      const co = Math.cos(angle), si = Math.sin(angle), center = at(u, v);
      const side = -si + co >= 0 ? 1 : -1;
      const face = (r, sideOffset) => Array.from({ length: 16 }, (_, i) => {
        const t = i / 16 * TAU, forward = Math.cos(t) * r;
        return pos(center.x + co * forward - si * sideOffset, center.y + si * forward + co * sideOffset, radius + Math.sin(t) * r + 1);
      });
      const back = face(radius, -side * depth / 2), front = face(radius, side * depth / 2);
      this._polygon(back, '#101b31');
      for (let i = 0; i < 16; i++) {
        const j = (i + 1) % 16;
        this._polygon([back[i], back[j], front[j], front[i]], i < 8 ? '#28354a' : '#111b30');
      }
      this._polygon(front, '#17233a', '#41516a', 1.4);
      this._polygon(face(radius * .53, side * (depth / 2 + .3)), '#bdcedb', '#697d98', 1);
      this._polygon(face(radius * .22, side * (depth / 2 + .6)), '#465f80');
    }

    _driver(at, angle, color, z = 32) {
      const p = at(-5, 0);
      this._box(p.x, p.y, 15, 16, 18, '#ff732d', z, angle);
      this._box(p.x, p.y, 7, 17, 14, '#fff8a2', z + 2, angle);
      this._ellipse(p.x, p.y, z + 25, 9, 8, '#ffcf6c', '#c99132', .8);
      this._ellipse(p.x, p.y, z + 33, 12, 7, color, tint(color, -30), 1);
      this._stud(p.x, p.y, z + 36, color, 7);
    }

    _vehicle(entity, forceColor, showcase = false) {
      const x = entity.x || 0, y = entity.y || 0, a = Number.isFinite(entity.angle) ? entity.angle : 0;
      const kind = entity.vehicle || (entity.type === 'raider' ? 'forklift' : entity.type) || 'forklift';
      const color = forceColor || entity.color || PALETTE[kind] || PALETTE.forklift;
      const teamColor = TEAM[entity.team === 1 ? 1 : 0];
      const co = Math.cos(a), si = Math.sin(a);
      const at = (u, v) => ({ x: x + u * co - v * si, y: y + u * si + v * co });
      const part = (u, v, w, d, h, c, z = 0, studs = false) => { const p = at(u, v); this._box(p.x, p.y, w, d, h, c, z, a, studs); };
      const line = (points, c, w) => this._line(points.map(([u, v, z]) => { const q = at(u, v); return pos(q.x, q.y, z); }), c, w);
      this._shadow(x, y, kind === 'bulldozer' ? 96 : 92, 70, .26, a);
      if (entity.boostTime > 0) {
        for (let i = 0; i < 3; i++) {
          const p = at(-48 - i * 19, (i % 2 - .5) * 11);
          this._ellipse(p.x, p.y, 16, 15 - i * 3, 8 - i, ['#fff5a0', '#ffb52c', '#ff6335'][i]);
        }
      }
      if (kind === 'bulldozer' || kind === 'crane') {
        for (const v of [-32, 32]) {
          part(0, v, 96, 18, 23, '#17243b', 1);
          for (let u = -36; u <= 36; u += 18) {
            const p = at(u, v + (v > 0 ? 9 : -9));
            this._ellipse(p.x, p.y, 13, 7.6, 6.5, '#5b6e8d', '#10213b', 1.5);
          }
          for (let u = -41; u <= 41; u += 13) part(u, v, 5, 20, 3, '#526580', 24);
        }
      } else {
        // Back wheels first; vehicle body naturally covers their inner faces.
        const wheelPairs = [[-27, -28], [26, -28], [-27, 28], [26, 28]]
          .sort((a1, b1) => { const aa = at(...a1), bb = at(...b1); return aa.x + aa.y - bb.x - bb.y; });
        for (const [u, v] of wheelPairs) this._wheel(at, u, v, a, kind === 'wrecker' ? 17 : 15, 12);
      }
      part(-3, 0, 82, 51, 15, color, 19, 22);
      part(-30, 0, 22, 54, 25, color, 32, 17);
      part(7, 0, 33, 38, 7, '#23354e', 34);
      part(-5, 0, 12, 22, 17, '#1b2b43', 39);
      part(14, 0, 6, 23, 5, '#172a45', 49);
      part(-40, 0, 4, 42, 8, '#eef1dc', 25);
      for (const v of [-19, 19]) part(-43, v, 3, 9, 6, '#ff414a', 28);
      this._driver(at, a, '#ffdf32', 43);

      if (kind === 'forklift') {
        for (const u of [-25, 23]) for (const v of [-24, 24]) part(u, v, 5, 5, 49, '#223650', 37);
        part(-1, 0, 58, 59, 8, color, 84, 22);
        for (const v of [-20, 20]) part(36, v, 7, 7, 70, '#273c57', 14);
        part(36, 0, 8, 47, 6, '#9fb2c8', 77);
        part(40, 0, 9, 49, 9, '#849fb9', 28);
        for (const v of [-16, 16]) part(66, v, 56, 8, 5, '#c4d8e5', 25);
        for (const v of [-16, 16]) part(87, v, 13, 8, 2, '#f3f6f9', 30);
      } else if (kind === 'wrecker') {
        part(-10, 0, 40, 49, 8, color, 81, 19);
        for (const v of [-21, 21]) part(-15, v, 4, 4, 40, '#1b3654', 42);
        const tip = at(46, 0), base = at(14, 0);
        this._line([pos(base.x, base.y, 42), pos(tip.x, tip.y, 124)], tint(color, -36), 20);
        this._line([pos(base.x - 2, base.y, 48), pos(tip.x - 2, tip.y, 124)], tint(color, 18), 12);
        const sway = showcase ? 4 : Math.sin(this.time * 3 + hash(entity.id) * 5) * 9;
        const ball = at(70, sway);
        this._line([pos(tip.x, tip.y, 124), pos(ball.x, ball.y, 55)], '#d1dbe4', 5, [4, 5]);
        this._line([pos(tip.x, tip.y, 124), pos(ball.x, ball.y, 55)], '#1b2a44', 2, [3, 5]);
        const q = pos(ball.x, ball.y, 37), c = this.ctx;
        const g = c.createRadialGradient(q.x - 9, q.y - 10, 2, q.x, q.y, 27);
        g.addColorStop(0, '#a8bfd8'); g.addColorStop(.32, '#596d88'); g.addColorStop(1, '#12213d');
        c.beginPath(); c.arc(q.x, q.y, 26, 0, TAU); c.fillStyle = g; c.fill();
        this._line([{ x: q.x - 18, y: q.y - 9 }, { x: q.x + 15, y: q.y + 13 }], '#acbdd15e', 3);
        this._ellipse(ball.x, ball.y, 43, 4, 2.4, '#c3d6e8');
      } else if (kind === 'crane') {
        part(-12, 0, 40, 46, 40, color, 37);
        part(-11, 24, 28, 2, 24, '#58d8ef', 49);
        part(-12, 0, 46, 53, 8, color, 79, 20);
        part(17, 0, 28, 34, 17, '#204365', 40, 15);
        const base = at(19, 0), tip = at(103, 0);
        this._line([pos(base.x, base.y, 58), pos(tip.x, tip.y, 142)], tint(color, -35), 23);
        this._line([pos(base.x, base.y, 64), pos(tip.x, tip.y, 146)], tint(color, 24), 15);
        const tip2 = at(127, 0);
        this._line([pos(tip.x, tip.y, 144), pos(tip2.x, tip2.y, 166)], '#e4eaf0', 10);
        this._line([pos(tip2.x, tip2.y, 166), pos(tip2.x, tip2.y, 61)], '#183452', 2.5);
        this._box(tip2.x, tip2.y, 16, 16, 15, '#ffd331', 50, a);
        line([[127, 0, 50], [127, 0, 36], [137, 0, 34], [143, 0, 42]], '#233b59', 5);
        for (const v of [-32, 32]) part(8, v, 12, 26, 8, '#ffde4a', 30);
      } else { // Bulldozer: broad curved blade, tracks, and a distinctly squat cab.
        for (const u of [-22, 21]) for (const v of [-20, 20]) part(u, v, 5, 5, 40, '#203653', 40);
        part(-1, 0, 56, 56, 8, color, 80, 20);
        for (const v of [-25, 25]) part(49, v, 48, 7, 8, '#7f9bb5', 25);
        part(73, 0, 15, 104, 36, '#ffbf25', 8);
        part(67, 0, 13, 102, 9, '#ffe16a', 43, 21);
        part(82, 0, 9, 106, 6, '#d7e5ef', 7);
        for (const v of [-39, -13, 13, 39]) part(81, v, 4, 5, 25, '#b77c12', 15);
      }
      const beacon = at(-15, 0);
      this._ellipse(beacon.x, beacon.y, 98, 5.5, 4, teamColor, '#ffffffaa', 1);
      if (!showcase && entity.shieldTime > 0) this._shield(x, y, teamColor);
      if (showcase || entity.alive !== false) {
        const bumper = at(-30, 0);
        this._box(bumper.x, bumper.y, 11, 35, 4, teamColor, 59, a, false);
      }
    }

    _shield(x, y, color) {
      const q = pos(x, y, 48), c = this.ctx;
      c.save();
      const glow = c.createRadialGradient(q.x - 18, q.y - 25, 8, q.x, q.y, 69);
      glow.addColorStop(0, '#ffffff03'); glow.addColorStop(.7, color + '14'); glow.addColorStop(1, color + '51');
      c.beginPath(); c.ellipse(q.x, q.y, 67, 75, 0, 0, TAU); c.fillStyle = glow; c.fill();
      c.strokeStyle = color + 'b3'; c.lineWidth = 2; c.stroke();
      c.beginPath(); c.ellipse(q.x - 7, q.y - 6, 54, 62, -.12, Math.PI * 1.1, Math.PI * 1.6);
      c.strokeStyle = '#f2ffffb8'; c.lineWidth = 4; c.stroke();
      c.restore();
    }

    _drone(enemy) {
      const x = enemy.x, y = enemy.y, angle = enemy.angle || 0;
      const z = 80 + Math.sin(this.time * 4 + hash(enemy.id) * 8) * 6;
      this._ellipse(x + 12, y + 12, 1, 33, 17, '#122a4c30');
      this._box(x, y, 38, 35, 19, '#f34d64', z, angle, 16);
      this._box(x, y, 18, 21, 8, '#ffdf35', z + 19, angle, 12);
      for (const [u, v] of [[-30, -30], [30, -30], [-30, 30], [30, 30]]) {
        const co = Math.cos(angle), si = Math.sin(angle), xx = x + u * co - v * si, yy = y + u * si + v * co;
        this._line([pos(x, y, z + 8), pos(xx, yy, z + 11)], '#213656', 6);
        this._ellipse(xx, yy, z + 14, 19, 8, '#152e5280', '#81cfeb99', 1);
        const q = pos(xx, yy, z + 15), spin = this.time * 42 + u;
        this._line([{ x: q.x - Math.cos(spin) * 18, y: q.y - Math.sin(spin) * 6 }, { x: q.x + Math.cos(spin) * 18, y: q.y + Math.sin(spin) * 6 }], '#bfeafd', 2.8);
      }
      this._ellipse(x, y, z + 11, 5, 5, '#fff5e6');
    }

    _obstacle(o) {
      const w = o.w || 90, h = o.h || 80, z = o.height || 44;
      const kind = o.kind || 'brick';
      const color = o.color || (kind === 'barrier' ? '#ffce26' : kind === 'container' ? '#287fe0' : kind === 'concrete' ? '#cad7e0' : '#ee534e');
      this._shadow(o.x, o.y, w + 8, h + 8, .17);
      this._box(o.x, o.y, w, h, z, color, 0, 0, Math.min(w, h) > 38 ? 28 : false);
      if (kind === 'barrier') {
        for (let x = -w / 2 + 15; x < w / 2; x += 31) {
          this._line([pos(o.x + x, o.y + h / 2 + .5, 5), pos(o.x + x + 13, o.y + h / 2 + .5, Math.min(z - 4, 28))], '#263752', 9);
        }
      } else if (kind === 'container') {
        for (let x = -w / 2 + 12; x < w / 2; x += 21) {
          this._line([pos(o.x + x, o.y + h / 2, 6), pos(o.x + x, o.y + h / 2, z - 8)], tint(color, -39), 4);
          this._line([pos(o.x + x + 3, o.y + h / 2, 6), pos(o.x + x + 3, o.y + h / 2, z - 8)], tint(color, 35), 1.5);
        }
      } else if (kind === 'concrete' || kind === 'bricks') {
        const rows = Math.max(1, Math.floor(z / 20));
        for (let i = 1; i < rows; i++) this._line([pos(o.x - w / 2, o.y + h / 2, i * z / rows), pos(o.x + w / 2, o.y + h / 2, i * z / rows)], tint(color, -36), 1.2);
      }
    }

    _foreman(f) {
      const color = f.team === 1 ? '#f4773f' : '#329fe9', x = f.x, y = f.y;
      const alive = f.hp > 0;
      this._shadow(x, y, 100, 100, .25);
      this._box(x, y, 92, 92, 13, color, 0, 0, 26);
      this._box(x, y, 58, 58, 15, alive ? '#ffd134' : '#69758e', 13, 0, 22);
      if (!alive) {
        for (let i = 0; i < 5; i++) this._box(x + Math.cos(i * 2) * 27, y + Math.sin(i * 2) * 27, 17, 17, 15, i % 2 ? color : '#ffd134', 28, i, true);
        return;
      }
      this._box(x - 7, y, 14, 21, 22, '#213c69', 28);
      this._box(x + 9, y, 14, 21, 22, '#213c69', 28);
      this._box(x, y, 35, 25, 32, '#ff8f25', 50);
      this._box(x, y + 13, 6, 2, 28, '#fff3a0', 52);
      this._ellipse(x, y, 94, 14, 13, '#ffd775', '#d99b34', 1);
      this._ellipse(x, y, 107, 21, 9, '#ffdd25', '#c99b16', 1);
      this._stud(x, y, 114, '#ffdd25', 13);
      this._box(x + 22, y + 2, 9, 14, 23, '#ffd775', 56, -.2);
      this._box(x + 29, y + 4, 6, 22, 30, '#456285', 54, -.2);
      this._box(x + 32, y + 4, 2, 17, 23, '#edf8ef', 58, -.2);
      this._line([pos(x - 42, y + 35, 12), pos(x - 42, y + 35, 113)], '#e8f5fd', 4);
      this._polygon([pos(x - 42, y + 35, 112), pos(x - 42, y + 70, 105), pos(x - 42, y + 70, 82), pos(x - 42, y + 35, 88)], color, '#ffffffb3', 1);
    }

    _pickup(item) {
      const bob = Math.sin(this.time * 3.3 + hash(item.id) * 7) * 5;
      this._ellipse(item.x, item.y, 1, 17, 8, item.type === 'repair' ? '#41ecb12b' : '#fff14735');
      if (item.type === 'repair') {
        this._box(item.x, item.y, 25, 23, 18, '#f0ffff', 12 + bob, Math.PI / 8);
        this._box(item.x, item.y, 16, 5, 2, '#15bd91', 31 + bob, Math.PI / 8);
        this._box(item.x, item.y, 5, 16, 2, '#15bd91', 31 + bob, Math.PI / 8);
      } else {
        const q = pos(item.x, item.y, 25 + bob), c = this.ctx, squish = .3 + Math.abs(Math.sin(this.time * 2 + hash(item.id) * 7)) * .7;
        c.beginPath(); c.ellipse(q.x, q.y, 13 * squish, 15, -.1, 0, TAU); c.fillStyle = '#ffc92a'; c.fill(); c.strokeStyle = '#fff5a1'; c.lineWidth = 2.5; c.stroke();
        c.beginPath(); c.ellipse(q.x, q.y, 8 * squish, 10, -.1, 0, TAU); c.strokeStyle = '#d99517'; c.lineWidth = 1.4; c.stroke();
        c.fillStyle = '#fff8b4'; c.font = '900 15px system-ui'; c.textAlign = 'center'; c.fillText('+', q.x, q.y + 5);
      }
    }

    _projectile(item) {
      const a = item.angle || 0, z = Number.isFinite(item.z) ? item.z : 30;
      const type = String(item.type || 'brick');
      const radius = Math.max(3, item.radius || 7), team = item.team === 1 ? 1 : 0;
      const color = type.includes('enemy') || team === 1 ? '#ff735d' : '#ffe65a';
      this._line([pos(item.x - Math.cos(a) * 28, item.y - Math.sin(a) * 28, z), pos(item.x, item.y, z)], color + 'a8', radius * .7);
      if (type.includes('ball') || type.includes('shell')) {
        this._ellipse(item.x, item.y, z, radius + 3, radius + 2, '#465e82', '#c1d8ed', 2);
      } else if (type.includes('laser') || type.includes('beam')) {
        this._line([pos(item.x - Math.cos(a) * 18, item.y - Math.sin(a) * 18, z), pos(item.x + Math.cos(a) * 12, item.y + Math.sin(a) * 12, z)], '#efffff', radius * .8);
      } else this._box(item.x, item.y, radius * 2.4, radius * 1.7, radius * 1.5, color, z, a + this.time * 4, radius > 5 ? 10 : false);
    }

    _effect(effect) {
      const type = effect.type || 'hit', duration = type === 'blast' ? .9 : type === 'spawn' ? 1.2 : .65;
      const life = clamp((Number.isFinite(effect.ttl) ? effect.ttl : duration) / (effect.maxTtl || duration), 0, 1);
      const age = 1 - life, color = effect.color || (type === 'heal' ? '#52ffb4' : type === 'spawn' ? '#72efff' : '#ffc640');
      const radius = effect.radius || (type === 'blast' ? 75 : 34), c = this.ctx;
      c.save(); c.globalAlpha = Math.min(1, life * 1.6);
      if (type === 'heal' || type === 'spawn') {
        this._ellipse(effect.x, effect.y, 4, radius * (.6 + age), radius * .48 * (.6 + age), null, color, 3);
        if (type === 'heal') {
          const p = pos(effect.x, effect.y, 55 + age * 45);
          c.fillStyle = color; c.fillRect(p.x - 5, p.y - 18, 10, 36); c.fillRect(p.x - 18, p.y - 5, 36, 10);
        } else {
          this._line([pos(effect.x, effect.y, 5), pos(effect.x, effect.y, 120 * life)], color + 'aa', 25 * life + 1);
        }
      } else if (type === 'swing') {
        const p = pos(effect.x, effect.y, 30);
        c.beginPath(); c.ellipse(p.x, p.y, radius, radius * .5, 0, age * 4, age * 4 + Math.PI * 1.3);
        c.strokeStyle = color; c.lineWidth = 7 * life + 1; c.stroke();
      } else {
        this._ellipse(effect.x, effect.y, 4, radius * (.25 + age), radius * .5 * (.25 + age), null, color, 5 * life + 1);
        if (type === 'blast') {
          const q = pos(effect.x, effect.y, 28), glow = c.createRadialGradient(q.x, q.y, 1, q.x, q.y, radius * .8 + 1);
          glow.addColorStop(0, '#fff6b2bc'); glow.addColorStop(.4, '#ffb82e55'); glow.addColorStop(1, '#ff6b2500');
          c.fillStyle = glow; c.fillRect(q.x - radius, q.y - radius, radius * 2, radius * 2);
        }
        const count = type === 'blast' ? 10 : 6;
        for (let i = 0; i < count; i++) {
          const a = i / count * TAU + hash(effect.id) * 3, travel = radius * age;
          const x = effect.x + Math.cos(a) * travel, y = effect.y + Math.sin(a) * travel;
          const z = 12 + Math.sin(age * Math.PI) * (26 + (i % 3) * 18);
          this._box(x, y, 8 + i % 3 * 3, 8, 7, [color, '#ffe25a', '#f14b5c', '#3f9aff'][i % 4], z, a + age * 4, false);
        }
      }
      c.restore();
    }

    _visible(x, y, padding = 220) {
      const q = this.worldToScreen(x, y);
      return q.x > -padding && q.x < this.width + padding && q.y > -padding && q.y < this.height + padding;
    }

    worldToScreen(x, y, z = 0) {
      const q = pos(x, y, z), center = pos(this.camera.x, this.camera.y);
      return { x: this.offset.x + (q.x - center.x) * this.camera.zoom, y: this.offset.y + (q.y - center.y) * this.camera.zoom };
    }

    _healthLabel(entity, label, color, focus, height = 113) {
      if (!this._visible(entity.x, entity.y, 40)) return;
      const c = this.ctx, q = this.worldToScreen(entity.x, entity.y, height);
      const scale = this._compact ? .92 : 1, w = (focus ? 83 : 67) * scale;
      const hp = clamp((entity.hp || 0) / Math.max(1, entity.maxHp || entity.hp || 1), 0, 1);
      c.font = `${focus ? 800 : 700} ${focus ? 13 : 11}px system-ui,"Microsoft JhengHei",sans-serif`;
      c.textAlign = 'center'; c.lineWidth = 3; c.strokeStyle = '#102344'; c.strokeText(label, q.x, q.y - 10); c.fillStyle = focus ? '#ffffff' : '#e6f5ff'; c.fillText(label, q.x, q.y - 10);
      c.fillStyle = '#0c1e37d9'; c.fillRect(q.x - w / 2 - 2, q.y - 4, w + 4, 10);
      c.fillStyle = hp < .25 ? '#ff5d66' : color; c.fillRect(q.x - w / 2, q.y - 2, w * hp, 6);
      c.fillStyle = '#ffffff44'; c.fillRect(q.x - w / 2, q.y - 2, w * hp, 2);
      if (focus) { c.fillStyle = '#fff2a4'; c.font = '800 10px system-ui'; c.fillText('YOU', q.x, q.y - 27); }
    }

    render(state = {}, options = {}) {
      this.resize();
      this.time = Number.isFinite(options.time) ? options.time : Number.isFinite(state.time) ? state.time : 0;
      const players = Array.isArray(state.players) ? state.players : [];
      const enemies = Array.isArray(state.enemies) ? state.enemies : [];
      const foremen = Array.isArray(state.foremen) ? state.foremen : [];
      const focus = players.find(player => player.id === options.focusId) || players.find(player => player.alive !== false) || players[0];
      const full = options.overview || options.preview || !focus;
      const previewWide = !!options.preview && this.width > 700;
      const zoom = full
        ? Math.min(this.width * (previewWide ? .72 : .94) / ((W + H) * IX + 260), this.height * .91 / ((W + H) * IY + 280))
        : clamp(this.width / 1050, this._compact ? .72 : .76, 1.18);
      const x = full ? W / 2 : focus.x, y = full ? H / 2 : focus.y;
      this.offset = { x: this.width * (previewWide ? .68 : .5), y: this.height * (options.preview ? .58 : full ? .56 : .58) };
      const key = `${full ? 'full' : focus?.id}:${!!options.preview}`;
      const elapsed = this._previousTime == null ? 1 / 60 : clamp(this.time - this._previousTime, 0, .1);
      const blend = this._cameraKey !== key ? 1 : 1 - Math.exp(-Math.max(elapsed, 1 / 120) * 9);
      this._cameraKey = key; this._previousTime = this.time;
      this.camera.x += (x - this.camera.x) * blend;
      this.camera.y += (y - this.camera.y) * blend;
      this.camera.zoom += (zoom - this.camera.zoom) * blend;

      const c = this.ctx, width = this.width, height = this.height;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.globalAlpha = 1;
      const bg = c.createLinearGradient(0, 0, width * .4, height);
      bg.addColorStop(0, '#102e59'); bg.addColorStop(.6, '#173d67'); bg.addColorStop(1, '#0c2344');
      c.fillStyle = bg; c.fillRect(0, 0, width, height);
      const light = c.createRadialGradient(width * .63, height * .26, 1, width * .63, height * .35, Math.max(width, height) * .7);
      light.addColorStop(0, '#3ea4b12e'); light.addColorStop(1, '#164d8200'); c.fillStyle = light; c.fillRect(0, 0, width, height);
      const cp = pos(this.camera.x, this.camera.y), z = this.camera.zoom;
      c.setTransform(this.dpr * z, 0, 0, this.dpr * z, this.dpr * (this.offset.x - cp.x * z), this.dpr * (this.offset.y - cp.y * z));
      if (!this._ground) this._makeGround();
      if (this._ground) c.drawImage(this._ground.canvas, -this._ground.ox, -this._ground.oy);

      const entities = [];
      for (const o of state.obstacles || []) if (this._visible(o.x, o.y, Math.max(o.w || 80, o.h || 80) + 160)) entities.push({ depth: o.x + o.y, draw: () => this._obstacle(o) });
      for (const item of state.pickups || []) if (this._visible(item.x, item.y, 70)) entities.push({ depth: item.x + item.y, draw: () => this._pickup(item) });
      for (const f of foremen) if (this._visible(f.x, f.y)) entities.push({ depth: f.x + f.y, draw: () => this._foreman(f) });
      for (const enemy of enemies) if (enemy.alive !== false && this._visible(enemy.x, enemy.y)) entities.push({ depth: enemy.x + enemy.y + (enemy.type === 'drone' ? 45 : 8), draw: () => enemy.type === 'drone' ? this._drone(enemy) : this._vehicle({ ...enemy, team: 1 }, '#e94759') });
      for (const player of players) if (this._visible(player.x, player.y)) entities.push({ depth: player.x + player.y + 10, draw: () => {
        if (player.id === focus?.id && !options.preview) this._ellipse(player.x, player.y, 2, 56, 29, '#3be4ff16', TEAM[player.team === 1 ? 1 : 0] + 'b3', 2.5);
        c.save(); if (player.alive === false) c.globalAlpha = .35; this._vehicle(player); c.restore();
      } });
      for (const projectile of state.projectiles || []) if (this._visible(projectile.x, projectile.y, 80)) entities.push({ depth: projectile.x + projectile.y + 25, draw: () => this._projectile(projectile) });
      entities.sort((a, b) => a.depth - b.depth);
      for (const entity of entities) entity.draw();
      for (const effect of state.effects || []) if (this._visible(effect.x, effect.y, 180)) this._effect(effect);
      // Foreground rail is split at the entrance to keep the toy-board silhouette readable.
      this._fence(-28, H + 28, 470, H + 28);
      this._fence(1050, H + 28, W + 28, H + 28);
      this._fence(W + 28, -28, W + 28, H + 28);

      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (!options.preview) {
        for (const f of foremen) this._healthLabel(f, f.hp > 0 ? `${f.team === 1 ? '橘隊' : '藍隊'}工頭` : '已擊敗', TEAM[f.team === 1 ? 1 : 0], false, 145);
        for (const enemy of enemies) if (enemy.alive !== false) this._healthLabel(enemy, NAMES[enemy.type] || '敵方車輛', '#ff6576', false, enemy.type === 'drone' ? 140 : 116);
        for (const player of players) this._healthLabel(player, player.alive === false ? '等待重建' : String(player.name || NAMES[player.vehicle] || '積木駕駛').slice(0, 20), TEAM[player.team === 1 ? 1 : 0], player.id === focus?.id, player.vehicle === 'crane' ? 170 : player.vehicle === 'wrecker' ? 146 : 118);
      }
      return { camera: { ...this.camera }, focusId: focus?.id ?? null };
    }

    drawPreview(targetCanvas, vehicle, color) {
      if (!targetCanvas?.getContext) return;
      const type = typeof vehicle === 'string' ? vehicle : vehicle?.vehicle || vehicle?.type || 'forklift';
      const rect = targetCanvas.getBoundingClientRect?.() || {};
      const width = Math.max(1, rect.width || targetCanvas.clientWidth || targetCanvas.width || 320);
      const height = Math.max(1, rect.height || targetCanvas.clientHeight || targetCanvas.height || 220);
      const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
      targetCanvas.width = Math.round(width * dpr); targetCanvas.height = Math.round(height * dpr);
      const previous = this.ctx, previousTime = this.time;
      this.ctx = targetCanvas.getContext('2d');
      const c = this.ctx;
      try {
        c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, width, height);
        const glow = c.createRadialGradient(width * .5, height * .6, 10, width * .5, height * .6, width * .6);
        glow.addColorStop(0, '#31729e37'); glow.addColorStop(1, '#0e2c5000'); c.fillStyle = glow; c.fillRect(0, 0, width, height);
        const scale = Math.min(width / (type === 'crane' ? 245 : 225), height / (type === 'crane' ? 230 : 210));
        c.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * width * (type === 'crane' ? .43 : .49), dpr * height * .67);
        this._box(0, 0, 128, 108, 10, '#1c496f', -12, 0, 24);
        this.time = 0;
        this._vehicle({ ...(typeof vehicle === 'object' ? vehicle : {}), x: 0, y: 0, angle: -.18, vehicle: type, team: 0, alive: true, shieldTime: 0, boostTime: 0 }, color || PALETTE[type], true);
      } finally { this.ctx = previous; this.time = previousTime; }
      return { width, height, vehicle: type };
    }
  }

  BrickRenderer.W = W;
  BrickRenderer.H = H;
  BrickRenderer.PALETTE = { ...PALETTE };
  return BrickRenderer;
});
