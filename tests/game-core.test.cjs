'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, W, H, LEVELS } = require('../game-core.js');

function game(level = 0) { return new Game().start(level); }
function step(g, seconds, input = {}) {
  const frames = Math.round(seconds * 120);
  for (let i = 0; i < frames; i++) g.update(1 / 120, input);
}
function faceCargo(g, cargo) {
  Object.assign(g.player, { x: cargo.x - 47, y: cargo.y, angle: 0, speed: 0 });
}
function deliver(g, cargo) {
  faceCargo(g, cargo);
  assert.equal(g.action(), true);
  const zone = g.zones.find(z => z.type === cargo.type);
  Object.assign(g.player, { x: zone.x - 47, y: zone.y, angle: 0, speed: 0 });
  assert.equal(g.action(), true);
}

test('ready scene and all three levels have the required fresh state', () => {
  const ready = new Game();
  assert.equal(ready.phase, 'ready');
  assert.equal(ready.events.length, 0);
  for (let i = 0; i < LEVELS.length; i++) {
    const g = game(i);
    assert.equal(g.phase, 'playing');
    assert.equal(g.total, 3 + i);
    assert.equal(g.timeLeft, [180, 210, 240][i]);
    assert.deepEqual(g.player, { x: 250, y: 670, angle: -Math.PI / 2, speed: 0, carrying: null, lift: 0 });
    assert.equal(g.zones.length, 3);
    assert.ok(g.target);
  }
});

test('low-speed steering works and reverse steering reverses heading response', () => {
  const stationary = game();
  const angle = stationary.player.angle;
  step(stationary, 0.2, { left: true });
  assert.ok(stationary.player.angle < angle);
  const reversing = game();
  step(reversing, 0.2, { backward: true, left: true });
  assert.ok(reversing.player.speed < 0);
  assert.ok(reversing.player.angle > angle);
});

test('accelerating, braking and loaded speed have distinct behavior', () => {
  const unloaded = game();
  unloaded.obstacles = [];
  Object.assign(unloaded.player, { x: 250, y: 600, angle: 0 });
  step(unloaded, 1, { forward: true });
  assert.ok(unloaded.player.speed > 190);
  step(unloaded, 0.5, { brake: true });
  assert.equal(unloaded.player.speed, 0);
  const loaded = game();
  loaded.obstacles = [];
  faceCargo(loaded, loaded.cargo[0]);
  loaded.action();
  step(loaded, 1, { forward: true });
  assert.ok(loaded.player.speed <= 155);
  assert.equal(loaded.player.carrying.x, loaded.player.x + 47);
});

test('pickup requires low speed, proximity and front alignment', () => {
  const g = game();
  const cargo = g.cargo[0];
  assert.equal(g.action(), false);
  faceCargo(g, cargo);
  g.player.speed = 60;
  assert.equal(g.action(), false);
  g.player.speed = 0;
  g.player.angle = Math.PI;
  assert.equal(g.action(), false);
  g.player.angle = 0;
  assert.equal(g.action(), true);
  assert.equal(g.player.carrying, cargo);
  assert.equal(cargo.carrying, true);
  assert.equal(g.player.lift, 1);
  assert.equal(g.target, g.zones[0]);
});

test('dropping outside the correct zone preserves cargo and allows another pickup', () => {
  const g = game();
  const cargo = g.cargo[0];
  faceCargo(g, cargo);
  g.action();
  const wrongZone = g.zones[1];
  Object.assign(g.player, { x: wrongZone.x - 47, y: wrongZone.y, angle: 0, speed: 0 });
  assert.equal(g.action(), true);
  assert.equal(g.delivered, 0);
  assert.equal(g.score, 0);
  assert.equal(cargo.delivered, false);
  assert.equal(cargo.carrying, false);
  assert.equal(g.player.lift, 0);
  assert.equal(g.action(), true);
  assert.equal(g.player.carrying, cargo);
});

test('correct deliveries score once and final delivery freezes a won game', () => {
  const g = game();
  for (const cargo of g.cargo) deliver(g, cargo);
  assert.equal(g.phase, 'won');
  assert.equal(g.delivered, g.total);
  assert.equal(g.score, g.total * 100 + Math.round(g.timeLeft * 3));
  assert.equal(g.target, null);
  const finalScore = g.score;
  const remaining = g.timeLeft;
  assert.equal(g.action(), false);
  step(g, 1, { forward: true });
  assert.equal(g.score, finalScore);
  assert.equal(g.timeLeft, remaining);
});

test('pause freezes timer and controls; resume and restart restore expected state', () => {
  const g = game();
  step(g, 0.2, { forward: true });
  g.pause();
  assert.equal(g.phase, 'paused');
  assert.equal(g.player.speed, 0);
  const before = { x: g.player.x, y: g.player.y, time: g.timeLeft };
  step(g, 1, { forward: true });
  assert.equal(g.action(), false);
  assert.deepEqual({ x: g.player.x, y: g.player.y, time: g.timeLeft }, before);
  g.resume();
  step(g, 0.1, { forward: true });
  assert.ok(g.timeLeft < before.time);
  g.start(1);
  assert.equal(g.levelIndex, 1);
  assert.equal(g.hits, 0);
  assert.equal(g.delivered, 0);
  assert.equal(g.timeLeft, 210);
});

test('timeout loses once and rejects later control or delivery actions', () => {
  const g = game();
  g.timeLeft = 0.01;
  g.update(0.02, { forward: true });
  assert.equal(g.phase, 'lost');
  assert.equal(g.timeLeft, 0);
  assert.equal(g.player.speed, 0);
  assert.equal(g.action(), false);
  g.update(0.1, { forward: true });
  assert.equal(g.events.filter(e => e.type === 'lost').length, 1);
});

test('body collision blocks tunneling, charges one impact and lets the driver reverse out', () => {
  const g = game();
  g.obstacles = [{ x: 500, y: 400, w: 10, h: 200, kind: 'barrier' }];
  Object.assign(g.player, { x: 460, y: 400, angle: 0, speed: 205 });
  g.update(0.1, { forward: true });
  assert.ok(g.player.x <= 471);
  assert.equal(g.hits, 1);
  assert.ok(g.timeLeft < 179);
  step(g, 0.4, { forward: true });
  assert.equal(g.hits, 1);
  const x = g.player.x;
  step(g, 0.5, { backward: true });
  assert.ok(g.player.x < x - 10);
});

test('carried load collision stops before the body reaches an obstacle', () => {
  const g = game();
  const cargo = g.cargo[0];
  faceCargo(g, cargo);
  g.action();
  g.obstacles = [{ x: 500, y: 400, w: 10, h: 200, kind: 'barrier' }];
  Object.assign(g.player, { x: 410, y: 400, angle: 0, speed: 155 });
  g.update(0.1, { forward: true });
  assert.ok(g.player.x <= 423);
  assert.ok(cargo.x + 25 <= 495);
  assert.equal(g.hits, 1);
});

test('pickup cannot pull cargo through a narrow barrier', () => {
  const g = game();
  const cargo = g.cargo[0];
  Object.assign(cargo, { x: 328, y: 400 });
  Object.assign(g.player, { x: 226, y: 400, angle: 0, speed: 0 });
  g.obstacles = [{ x: 300, y: 400, w: 2, h: 150, kind: 'barrier' }];
  assert.equal(g.action(), false);
  assert.equal(g.player.carrying, null);
  assert.equal(cargo.x, 328);
});

test('turning with cargo keeps the load clear of obstacles', () => {
  const g = game();
  const cargo = g.cargo[0];
  faceCargo(g, cargo);
  g.action();
  g.obstacles = [{ x: 400, y: 450, w: 150, h: 10, kind: 'barrier' }];
  Object.assign(g.player, { x: 400, y: 400, angle: 0, speed: 0 });
  step(g, 1, { right: true });
  assert.ok(g.player.angle > 0);
  assert.ok(cargo.y + 25 <= 445);
  assert.equal(g.hits, 0);
});

test('all world boundaries contain body and load, including backward travel', () => {
  const configurations = [
    { x: 70, y: 400, angle: Math.PI },
    { x: W - 70, y: 400, angle: 0 },
    { x: 400, y: 70, angle: -Math.PI / 2 },
    { x: 400, y: H - 70, angle: Math.PI / 2 }
  ];
  for (const position of configurations) {
    const g = game();
    g.obstacles = [];
    Object.assign(g.player, position, { speed: 205 });
    step(g, 0.5, { forward: true });
    assert.ok(g.player.x >= 24 && g.player.x <= W - 24);
    assert.ok(g.player.y >= 24 && g.player.y <= H - 24);
  }
  const g = game();
  g.obstacles = [];
  faceCargo(g, g.cargo[0]);
  g.action();
  Object.assign(g.player, { x: W - 90, y: 400, angle: 0, speed: 155 });
  step(g, 0.5, { forward: true });
  assert.ok(g.player.carrying.x <= W - 25);
  g.player.angle = Math.PI;
  g.player.x = W - 40;
  g.player.speed = -115;
  step(g, 0.5, { backward: true });
  assert.ok(g.player.x <= W - 24);
});

test('invalid time deltas do nothing and long gaps are bounded', () => {
  const g = game();
  const time = g.timeLeft;
  g.update(NaN);
  g.update(Infinity);
  g.update(-1);
  assert.equal(g.timeLeft, time);
  g.update(20);
  assert.ok(Math.abs(g.timeLeft - (time - 0.1)) < 1e-8);
});

test('all levels can complete every planned delivery', () => {
  for (let index = 0; index < LEVELS.length; index++) {
    const g = game(index);
    for (const cargo of g.cargo) deliver(g, cargo);
    assert.equal(g.phase, 'won');
    assert.equal(g.delivered, 3 + index);
    assert.ok(g.cargo.every(c => c.delivered && !c.carrying));
  }
});

test('actual driving can collect and deliver every pallet within all three time limits', t => {
  // The wide left aisle, bottom road and right aisle form a safe common route.
  // Only public driving inputs move or turn the truck in this test.
  function driveTo(g, x, y) {
    for (let frame = 0; frame < 60 * 60; frame++) {
      assert.equal(g.phase, 'playing', `level ${g.levelIndex + 1} stopped on the way to ${x}, ${y}`);
      const p = g.player;
      const remaining = Math.hypot(x - p.x, y - p.y);
      if (remaining < 4 && Math.abs(p.speed) < 1) return;
      const targetAngle = Math.atan2(y - p.y, x - p.x);
      const error = Math.atan2(Math.sin(targetAngle - p.angle), Math.cos(targetAngle - p.angle));
      const turning = Math.abs(error) > 0.08;
      const desiredSpeed = Math.min(p.carrying ? 150 : 195, Math.sqrt(Math.max(0, 600 * (remaining - 2))));
      g.update(1 / 60, {
        forward: !turning && remaining >= 4 && p.speed < desiredSpeed - 3,
        brake: turning || remaining < 4 || p.speed > desiredSpeed + 3,
        left: remaining >= 4 && error < -0.014,
        right: remaining >= 4 && error > 0.014
      });
    }
    assert.fail(`level ${g.levelIndex + 1} could not reach ${x}, ${y}; at ${g.player.x.toFixed(1)}, ${g.player.y.toFixed(1)}`);
  }
  function face(g, angle) {
    for (let frame = 0; frame < 60 * 5; frame++) {
      const error = Math.atan2(Math.sin(angle - g.player.angle), Math.cos(angle - g.player.angle));
      if (Math.abs(error) < 0.025 && Math.abs(g.player.speed) < 1) return;
      g.update(1 / 60, { brake: true, left: error < -0.014, right: error > 0.014 });
    }
    assert.fail('could not align the forks with the pallet');
  }

  for (let index = 0; index < LEVELS.length; index++) {
    const g = game(index);
    driveTo(g, 120, 670);
    for (const cargo of g.cargo) {
      driveTo(g, 120, cargo.y);
      driveTo(g, cargo.x - 47, cargo.y);
      face(g, 0);
      assert.equal(g.action(), true, `level ${index + 1}: pickup ${cargo.id}`);
      assert.equal(g.player.carrying, cargo);
      const zone = g.zones.find(z => z.type === cargo.type);
      driveTo(g, 120, g.player.y);
      driveTo(g, 120, 780);
      driveTo(g, 930, 780);
      driveTo(g, 930, zone.y + 47);
      assert.equal(g.action(), true, `level ${index + 1}: delivery ${cargo.id}`);
      assert.equal(cargo.delivered, true);
      if (g.phase === 'playing') {
        driveTo(g, 930, 780);
        driveTo(g, 120, 780);
      }
    }
    assert.equal(g.phase, 'won');
    assert.equal(g.delivered, g.total);
    assert.equal(g.hits, 0, `level ${index + 1}: safe driving route should avoid collisions`);
    assert.ok(g.timeLeft > 0);
    t.diagnostic(`Level ${index + 1}: ${g.delivered} deliveries in ${(g.level.time - g.timeLeft).toFixed(1)} / ${g.level.time}s, no collisions.`);
  }
});
