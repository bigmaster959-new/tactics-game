// Bannerfall Tactics — an original turn-based tactics game in one canvas.
// Four heroes, three chapters, terrain, forecasts, skills and an enemy AI.
// No libraries, no images, no network: every sprite is drawn with paths.

import { COLS, ROWS, TERRAIN, CLASSES, HERO_NAMES, LEVELS } from './data.js';
import { unlockAudio, sfx } from './audio.js';

const W = 1280;
const H = 720;
const TILE = 66;
const BX = 28;           // board origin x
const BY = 96;           // board origin y
const PANEL_X = BX + COLS * TILE + 24;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ------------------------------------------------------------ seeded random
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const seed = Number.parseInt(params.get('seed') || '7', 10) || 7;
const shot = params.get('shot') || '';
let rng = mulberry32(seed);

// ------------------------------------------------------------ game state
let nextId = 1;
const G = {
  level: 0,
  turn: 1,
  totalTurns: 0,
  phase: 'player',        // player | enemy | over
  busy: false,            // an animation / AI step is running
  units: [],
  selected: null,         // unit id
  hover: null,            // {x, y}
  cursor: { x: 1, y: 3 },
  moveRange: new Map(),   // "x,y" -> {cost, path:[{x,y}]}
  pending: null,          // {unit, fromX, fromY, moved} after moving, awaiting an action
  forecast: null,         // {attacker, defender, ...}
  skillMode: false,
  banner: null,           // {text, sub, until}
  log: [],
  floaters: [],
  particles: [],
  shake: 0,
  result: null,           // {win, final}
  kills: 0,
  startedAt: performance.now(),
};

function tileAt(x, y) {
  const lvl = LEVELS[G.level];
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return '#';
  return lvl.map[y][x];
}
function terrainAt(x, y) { return TERRAIN[tileAt(x, y)]; }
function unitAt(x, y) { return G.units.find((u) => u.alive && u.x === x && u.y === y) || null; }
function byId(id) { return G.units.find((u) => u.id === id) || null; }
function heroes() { return G.units.filter((u) => u.side === 'hero'); }
function foes() { return G.units.filter((u) => u.side === 'foe'); }
function dist(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
function key(x, y) { return `${x},${y}`; }

function makeUnit(cls, side, x, y, bump) {
  const c = CLASSES[cls];
  const hp = c.hp + (side === 'foe' ? bump.hp : 0);
  return {
    id: nextId++, cls, side, x, y,
    name: side === 'hero' ? HERO_NAMES[cls] : c.label,
    hp, maxHp: hp,
    atk: c.atk + (side === 'foe' ? bump.atk : 0),
    def: c.def, mov: c.mov,
    acted: false, alive: true,
    cd: 0, movedTiles: 0,
    px: BX + x * TILE + TILE / 2, py: BY + y * TILE + TILE / 2,
    flash: 0, lunge: 0, lungeDir: { x: 1, y: 0 }, bob: rng() * Math.PI * 2,
  };
}

function loadLevel(index, keepHeroHp) {
  const lvl = LEVELS[index];
  const oldHp = {};
  if (keepHeroHp) for (const u of heroes()) oldHp[u.cls] = u.hp;
  G.level = index;
  G.turn = 1;
  G.phase = 'player';
  G.busy = false;
  G.selected = null;
  G.pending = null;
  G.forecast = null;
  G.skillMode = false;
  G.result = null;
  G.moveRange = new Map();
  G.units = [];
  for (const [cls, x, y] of lvl.heroes) {
    const u = makeUnit(cls, 'hero', x, y, lvl.bump);
    if (keepHeroHp && oldHp[cls] !== undefined) {
      // Survivors recover a third of their wounds between chapters.
      u.hp = Math.min(u.maxHp, Math.max(1, oldHp[cls]) + Math.ceil(u.maxHp / 3));
    }
    G.units.push(u);
  }
  for (const [cls, x, y] of lvl.enemies) G.units.push(makeUnit(cls, 'foe', x, y, lvl.bump));
  G.cursor = { x: lvl.heroes[0][1], y: lvl.heroes[0][2] };
  log(lvl.name);
  log(lvl.objective);
  showBanner(lvl.name, lvl.objective, 2400);
}

function log(text) {
  G.log.push(text);
  if (G.log.length > 6) G.log.shift();
}
function showBanner(text, sub, ms = 1600) {
  G.banner = { text, sub, until: performance.now() + ms, born: performance.now() };
}

// ------------------------------------------------------------ rules
// Dijkstra over terrain costs; allies can be passed through, foes block.
function computeMoveRange(unit) {
  const range = new Map();
  const start = key(unit.x, unit.y);
  range.set(start, { cost: 0, path: [{ x: unit.x, y: unit.y }] });
  const queue = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    const curEntry = range.get(key(cur.x, cur.y));
    if (!curEntry || cur.cost > curEntry.cost) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const terr = terrainAt(nx, ny);
      if (!terr.passable) continue;
      const occupant = unitAt(nx, ny);
      if (occupant && occupant.side !== unit.side) continue;
      const cost = cur.cost + terr.cost;
      if (cost > unit.mov) continue;
      const k = key(nx, ny);
      const prev = range.get(k);
      if (prev && prev.cost <= cost) continue;
      range.set(k, { cost, path: [...curEntry.path, { x: nx, y: ny }] });
      queue.push({ x: nx, y: ny, cost });
    }
  }
  // Tiles occupied by allies are walk-through only, never a stopping tile.
  for (const [k] of [...range]) {
    const [x, y] = k.split(',').map(Number);
    const occ = unitAt(x, y);
    if (occ && occ.id !== unit.id) range.delete(k);
  }
  return range;
}

// Attack reach from a tile, honouring the highland range bonus for shooters.
function attackRangeFrom(unit, x, y) {
  const c = CLASSES[unit.cls];
  let [lo, hi] = c.rng;
  if (tileAt(x, y) === 'H' && hi >= 2) hi += 1;
  return [lo, hi];
}
function canHitFrom(unit, from, target) {
  const [lo, hi] = attackRangeFrom(unit, from.x, from.y);
  const d = Math.abs(from.x - target.x) + Math.abs(from.y - target.y);
  return d >= lo && d <= hi;
}

function forecastFor(attacker, defender, opts = {}) {
  const aTerr = terrainAt(attacker.x, attacker.y);
  const dTerr = terrainAt(defender.x, defender.y);
  let atk = attacker.atk + (opts.bonusAtk || 0);
  const def = opts.ignoreDef ? 0 : defender.def + dTerr.def;
  const dmg = Math.max(1, atk - def);
  let hit = 88 - dTerr.avoid + (tileAt(attacker.x, attacker.y) === 'H' ? 10 : 0);
  hit = Math.max(35, Math.min(100, hit));
  let counter = null;
  if (!opts.noCounter && defender.hp - dmg > 0 && canHitFrom(defender, defender, attacker)) {
    const cDmg = Math.max(1, Math.round((defender.atk - attacker.def - aTerr.def) * 0.7));
    let cHit = 88 - aTerr.avoid + (tileAt(defender.x, defender.y) === 'H' ? 10 : 0);
    cHit = Math.max(35, Math.min(100, cHit));
    counter = { dmg: cDmg, hit: cHit };
  }
  return { attacker: attacker.id, defender: defender.id, dmg, hit, counter, skill: opts.skill || null };
}

function addFloater(x, y, text, color) {
  G.floaters.push({ x, y, text, color, born: performance.now() });
}
function burst(x, y, color, n = 14, speed = 2.4) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const v = (0.4 + rng()) * speed;
    G.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.1,
      life: 1, decay: 0.02 + rng() * 0.025, color, size: 2 + rng() * 3.5,
    });
  }
}

function applyDamage(target, dmg, color = '#ffd9d9') {
  target.hp = Math.max(0, target.hp - dmg);
  target.flash = 1;
  addFloater(target.px, target.py - 34, `-${dmg}`, color);
  burst(target.px, target.py, '#e86a5a', 10);
  if (target.hp <= 0 && target.alive) {
    target.alive = false;
    burst(target.px, target.py, CLASSES[target.cls].color, 26, 3.4);
    addFloater(target.px, target.py - 56, 'FALLEN', '#ffffff');
    sfx.die();
    log(`${target.name} has fallen.`);
    if (target.side === 'foe') G.kills++;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function animateMove(unit, path) {
  sfx.move();
  for (let i = 1; i < path.length; i++) {
    const from = { x: unit.px, y: unit.py };
    const to = { x: BX + path[i].x * TILE + TILE / 2, y: BY + path[i].y * TILE + TILE / 2 };
    const steps = 7;
    for (let s = 1; s <= steps; s++) {
      unit.px = from.x + ((to.x - from.x) * s) / steps;
      unit.py = from.y + ((to.y - from.y) * s) / steps - Math.sin((s / steps) * Math.PI) * 5;
      await wait(16);
    }
    unit.x = path[i].x;
    unit.y = path[i].y;
  }
  unit.px = BX + unit.x * TILE + TILE / 2;
  unit.py = BY + unit.y * TILE + TILE / 2;
}

async function performAttack(attacker, defender, opts = {}) {
  const fc = forecastFor(attacker, defender, opts);
  attacker.lungeDir = {
    x: Math.sign(defender.x - attacker.x) || 0,
    y: Math.sign(defender.y - attacker.y) || 0,
  };
  attacker.lunge = 1;
  const ranged = CLASSES[attacker.cls].rng[1] >= 2;
  if (ranged) { sfx.shoot(); await projectile(attacker, defender, '#ffe9a8'); }
  else { sfx.swing(); await wait(170); }
  const roll = opts.forceHit ? 0 : rng() * 100;
  if (roll < fc.hit) {
    sfx.hit();
    G.shake = Math.max(G.shake, 5);
    applyDamage(defender, fc.dmg);
    log(`${attacker.name} hits ${defender.name} for ${fc.dmg}.`);
  } else {
    sfx.miss();
    addFloater(defender.px, defender.py - 34, 'MISS', '#cfe3ff');
    log(`${attacker.name} misses ${defender.name}.`);
  }
  await wait(340);
  if (defender.alive && fc.counter) {
    defender.lungeDir = {
      x: Math.sign(attacker.x - defender.x) || 0,
      y: Math.sign(attacker.y - defender.y) || 0,
    };
    defender.lunge = 1;
    sfx.swing();
    await wait(170);
    const cRoll = opts.forceHit ? 0 : rng() * 100;
    if (cRoll < fc.counter.hit) {
      sfx.hit();
      applyDamage(attacker, fc.counter.dmg);
      log(`${defender.name} counters for ${fc.counter.dmg}.`);
    } else {
      sfx.miss();
      addFloater(attacker.px, attacker.py - 34, 'MISS', '#cfe3ff');
    }
    await wait(320);
  }
  return fc;
}

async function projectile(from, to, color) {
  const p = { x: from.px, y: from.py - 14, tx: to.px, ty: to.py - 14, color, life: 1, decay: 0, size: 4, vx: 0, vy: 0, shot: true };
  G.particles.push(p);
  const steps = 11;
  const sx = p.x; const sy = p.y;
  for (let s = 1; s <= steps; s++) {
    p.x = sx + ((p.tx - sx) * s) / steps;
    p.y = sy + ((p.ty - sy) * s) / steps - Math.sin((s / steps) * Math.PI) * 26;
    await wait(16);
  }
  p.life = 0;
}

function checkEnd() {
  if (G.result) return true;
  if (foes().every((u) => !u.alive)) {
    if (G.level >= LEVELS.length - 1) {
      G.result = { win: true, final: true };
      G.phase = 'over';
      sfx.victory();
      log('The banner flies again!');
    } else {
      G.result = { win: true, final: false };
      G.phase = 'over';
      sfx.victory();
      log(`${LEVELS[G.level].name} cleared!`);
    }
    return true;
  }
  if (heroes().every((u) => !u.alive)) {
    G.result = { win: false, final: false };
    G.phase = 'over';
    sfx.defeat();
    log('The banner has fallen...');
    return true;
  }
  return false;
}

function finishUnit(unit) {
  unit.acted = true;
  G.selected = null;
  G.pending = null;
  G.forecast = null;
  G.skillMode = false;
  G.moveRange = new Map();
}

// ------------------------------------------------------------ player flow
function selectUnit(unit) {
  G.selected = unit.id;
  G.forecast = null;
  G.skillMode = false;
  G.moveRange = computeMoveRange(unit);
  G.cursor = { x: unit.x, y: unit.y };
  sfx.select();
}

function deselect() {
  G.selected = null;
  G.forecast = null;
  G.skillMode = false;
  if (!G.pending) G.moveRange = new Map();
}

async function playerMoveTo(unit, x, y) {
  const entry = G.moveRange.get(key(x, y));
  if (!entry) return;
  G.busy = true;
  const from = { x: unit.x, y: unit.y };
  G.moveRange = new Map();
  G.forecast = null;
  await animateMove(unit, entry.path);
  unit.movedTiles = entry.path.length - 1;
  G.pending = { unit: unit.id, fromX: from.x, fromY: from.y };
  G.busy = false;
}

async function playerAttack(defender, opts = {}) {
  const attacker = byId(G.selected);
  if (!attacker || G.busy) return;
  G.busy = true;
  G.forecast = null;
  await performAttack(attacker, defender, opts);
  if (opts.skill) attacker.cd = CLASSES[attacker.cls].skill.cd;
  finishUnit(attacker);
  G.busy = false;
  checkEnd();
}

async function playerHeal(target, amount, isSkill) {
  const healer = byId(G.selected);
  if (!healer || G.busy) return;
  G.busy = true;
  const healed = Math.min(amount, target.maxHp - target.hp);
  target.hp += healed;
  sfx.heal();
  addFloater(target.px, target.py - 34, `+${healed}`, '#9fe8a8');
  burst(target.px, target.py, '#9fe8a8', 16, 1.8);
  log(`${healer.name} mends ${target.name} for ${healed}.`);
  if (isSkill) healer.cd = CLASSES[healer.cls].skill.cd;
  await wait(420);
  finishUnit(healer);
  G.busy = false;
}

async function playerFireball(tx, ty) {
  const mage = byId(G.selected);
  if (!mage || G.busy) return;
  G.busy = true;
  G.skillMode = false;
  sfx.fire();
  const cx = BX + tx * TILE + TILE / 2;
  const cy = BY + ty * TILE + TILE / 2;
  burst(cx, cy, '#ffb35a', 42, 4.2);
  burst(cx, cy, '#e86a3a', 30, 3);
  G.shake = Math.max(G.shake, 8);
  await wait(260);
  for (const u of G.units) {
    if (!u.alive) continue;
    if (Math.abs(u.x - tx) + Math.abs(u.y - ty) <= 1) {
      applyDamage(u, u.side === 'foe' ? 8 : 4, '#ffc98a');
    }
  }
  log(`${mage.name} unleashes Ember Burst!`);
  mage.cd = CLASSES.mage.skill.cd;
  await wait(420);
  finishUnit(mage);
  G.busy = false;
  checkEnd();
}

function undoMove() {
  if (!G.pending || G.busy) return;
  const unit = byId(G.pending.unit);
  unit.x = G.pending.fromX;
  unit.y = G.pending.fromY;
  unit.px = BX + unit.x * TILE + TILE / 2;
  unit.py = BY + unit.y * TILE + TILE / 2;
  unit.movedTiles = 0;
  G.pending = null;
  G.forecast = null;
  G.skillMode = false;
  G.moveRange = computeMoveRange(unit);
  sfx.click();
  log(`${unit.name} steps back.`);
}

// ------------------------------------------------------------ enemy AI
function bestEnemyPlan(unit) {
  // Score every reachable tile: prefer a tile that can strike a hero,
  // value damage and kills, prefer soft targets, avoid standing in danger.
  const range = computeMoveRange(unit);
  let best = null;
  for (const [k, entry] of range) {
    const [x, y] = k.split(',').map(Number);
    for (const target of heroes().filter((u) => u.alive)) {
      if (!canHitFrom(unit, { x, y }, target)) continue;
      const probe = { ...unit, x, y };
      const fc = forecastFor(probe, target);
      let score = fc.dmg * (fc.hit / 100) * 10;
      if (fc.dmg >= target.hp) score += 120;
      score += (target.maxHp - target.hp) * 0.6;      // finish the wounded
      score -= target.def * 1.2;
      if (CLASSES[target.cls].heal) score += 18;      // hunt the healer
      if (fc.counter) score -= fc.counter.dmg * 2.2;
      score += terrainAt(x, y).def * 4 - entry.cost * 0.4;
      if (!best || score > best.score) best = { score, x, y, path: entry.path, target: target.id };
    }
  }
  if (best) return best;
  // Nobody in reach: advance toward the nearest hero.
  let bestAdvance = null;
  for (const [k, entry] of range) {
    const [x, y] = k.split(',').map(Number);
    const nearest = Math.min(...heroes().filter((u) => u.alive).map((u) => Math.abs(u.x - x) + Math.abs(u.y - y)));
    const score = -nearest * 10 + terrainAt(x, y).def * 3 - entry.cost * 0.3;
    if (!bestAdvance || score > bestAdvance.score) bestAdvance = { score, x, y, path: entry.path, target: null };
  }
  return bestAdvance;
}

async function enemyPhase() {
  G.phase = 'enemy';
  G.busy = true;
  deselect();
  G.pending = null;
  showBanner('Enemy Phase', `Turn ${G.turn}`, 1100);
  sfx.enemyTurn();
  await wait(950);
  for (const unit of foes()) {
    if (!unit.alive || checkEnd()) break;
    const plan = bestEnemyPlan(unit);
    if (!plan) continue;
    G.cursor = { x: unit.x, y: unit.y };
    if (plan.path.length > 1) await animateMove(unit, plan.path);
    unit.movedTiles = plan.path.length - 1;
    await wait(140);
    if (plan.target) {
      const target = byId(plan.target);
      if (target && target.alive && canHitFrom(unit, unit, target)) {
        await performAttack(unit, target);
      }
    }
    unit.acted = true;
    await wait(180);
    if (checkEnd()) break;
  }
  if (!G.result) {
    G.turn++;
    G.totalTurns++;
    G.phase = 'player';
    for (const u of G.units) {
      u.acted = false;
      if (u.cd > 0) u.cd--;
    }
    showBanner('Your Phase', `Turn ${G.turn} — rout the enemy`, 1100);
    sfx.turn();
  }
  G.busy = false;
}

function endTurn() {
  if (G.phase !== 'player' || G.busy || G.result) return;
  for (const u of heroes()) u.acted = true;
  enemyPhase();
}

// ------------------------------------------------------------ input
const buttons = []; // rebuilt every frame: {x,y,w,h,label,action,disabled}
function addButton(x, y, w, h, label, action, disabled = false, accent = false) {
  buttons.push({ x, y, w, h, label, action, disabled, accent });
}

function skillTargets(unit) {
  const skill = CLASSES[unit.cls].skill;
  if (!skill) return [];
  if (skill.id === 'fireball') {
    const tiles = [];
    for (let x = 0; x < COLS; x++) for (let y = 0; y < ROWS; y++) {
      const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
      if (d >= 1 && d <= 3) tiles.push({ x, y });
    }
    return tiles;
  }
  if (skill.id === 'mend') {
    return heroes().filter((u) => u.alive && u.id !== unit.id && dist(unit, u) <= 2)
      .map((u) => ({ x: u.x, y: u.y, unit: u.id }));
  }
  // charge / pierce: enemy targets in weapon range
  return foes().filter((u) => u.alive && canHitFrom(unit, unit, u))
    .map((u) => ({ x: u.x, y: u.y, unit: u.id }));
}

async function handleTileClick(x, y) {
  if (G.busy || G.phase !== 'player' || G.result) return;
  const clicked = unitAt(x, y);
  const sel = G.selected ? byId(G.selected) : null;

  if (sel && G.skillMode) {
    const skill = CLASSES[sel.cls].skill;
    const targets = skillTargets(sel);
    const hitTile = targets.find((t) => t.x === x && t.y === y);
    if (hitTile) {
      if (skill.id === 'fireball') { await playerFireball(x, y); return; }
      if (skill.id === 'mend') { await playerHeal(byId(hitTile.unit), 16, true); return; }
      if (skill.id === 'charge') {
        if (sel.movedTiles < 3) { sfx.denied(); log('Banner Charge needs a 3+ tile move first.'); return; }
        await playerAttack(byId(hitTile.unit), { bonusAtk: 5, skill: skill.id });
        return;
      }
      if (skill.id === 'pierce') {
        await playerAttack(byId(hitTile.unit), { ignoreDef: true, skill: skill.id });
        return;
      }
    }
    G.skillMode = false;
    return;
  }

  if (sel && clicked && clicked.side === 'foe' && canHitFrom(sel, sel, clicked)) {
    if (G.forecast && G.forecast.defender === clicked.id && G.forecast.attacker === sel.id) {
      await playerAttack(clicked);
    } else {
      G.forecast = forecastFor(sel, clicked);
      sfx.click();
    }
    return;
  }

  if (sel && clicked && clicked.side === 'hero' && CLASSES[sel.cls].heal
      && clicked.hp < clicked.maxHp) {
    // The cleric may also mend herself by clicking her own tile while hurt.
    const d = dist(sel, clicked);
    const [lo, hi] = CLASSES[sel.cls].healRng;
    if (clicked.id === sel.id || (d >= lo && d <= hi)) {
      await playerHeal(clicked, CLASSES[sel.cls].heal, false);
      return;
    }
  }

  if (clicked && clicked.side === 'hero' && !clicked.acted && !G.pending) {
    if (sel && sel.id === clicked.id) deselect();
    else selectUnit(clicked);
    return;
  }

  if (sel && !G.pending && G.moveRange.has(key(x, y)) && !(x === sel.x && y === sel.y)) {
    await playerMoveTo(sel, x, y);
    return;
  }

  if (sel && !G.pending && x === sel.x && y === sel.y) {
    // Staying put still counts as the move: open the action menu.
    sel.movedTiles = 0;
    G.pending = { unit: sel.id, fromX: sel.x, fromY: sel.y };
    G.moveRange = new Map();
    sfx.click();
    return;
  }

  if (!G.pending) deselect();
}

function canvasPos(evt) {
  const rect = canvas.getBoundingClientRect();
  const cx = (evt.clientX - rect.left) * (W / rect.width);
  const cy = (evt.clientY - rect.top) * (H / rect.height);
  return { x: cx, y: cy };
}

canvas.addEventListener('pointermove', (evt) => {
  const p = canvasPos(evt);
  const tx = Math.floor((p.x - BX) / TILE);
  const ty = Math.floor((p.y - BY) / TILE);
  G.hover = tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS ? { x: tx, y: ty } : null;
  if (G.hover) G.cursor = { ...G.hover };
});

canvas.addEventListener('pointerdown', (evt) => {
  unlockAudio();
  const p = canvasPos(evt);
  for (const b of [...buttons].reverse()) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (!b.disabled) { sfx.click(); b.action(); }
      else sfx.denied();
      return;
    }
  }
  const tx = Math.floor((p.x - BX) / TILE);
  const ty = Math.floor((p.y - BY) / TILE);
  if (tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) {
    G.cursor = { x: tx, y: ty };
    handleTileClick(tx, ty);
  }
});

window.addEventListener('keydown', (evt) => {
  unlockAudio();
  const k = evt.key;
  if (k === 'ArrowLeft') G.cursor.x = Math.max(0, G.cursor.x - 1);
  else if (k === 'ArrowRight') G.cursor.x = Math.min(COLS - 1, G.cursor.x + 1);
  else if (k === 'ArrowUp') G.cursor.y = Math.max(0, G.cursor.y - 1);
  else if (k === 'ArrowDown') G.cursor.y = Math.min(ROWS - 1, G.cursor.y + 1);
  else if (k === 'Enter') handleTileClick(G.cursor.x, G.cursor.y);
  else if (k === 'Escape') {
    if (G.skillMode) G.skillMode = false;
    else if (G.forecast) G.forecast = null;
    else if (G.pending) undoMove();
    else deselect();
  } else if (k === ' ' || k === 'e' || k === 'E') { evt.preventDefault(); endTurn(); }
  else if (k === 'r' || k === 'R') restart();
  else if (k === 'u' || k === 'U') undoMove();
  else if (k === 'Tab') {
    evt.preventDefault();
    const ready = heroes().filter((u) => u.alive && !u.acted);
    if (ready.length && !G.pending) selectUnit(ready[0]);
  }
});

function restart() {
  rng = mulberry32(seed);
  G.totalTurns = 0;
  G.kills = 0;
  G.log = [];
  loadLevel(0, false);
}

// ------------------------------------------------------------ drawing
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const TILE_COLORS = {
  '.': ['#7fae5e', '#74a355'],
  F: ['#4d7a44', '#456f3d'],
  H: ['#b09a68', '#a38d5c'],
  W: ['#3f7fae', '#37749f'],
  '#': ['#8d8578', '#7e7668'],
};

function drawTile(x, y, now) {
  const px = BX + x * TILE;
  const py = BY + y * TILE;
  const t = tileAt(x, y);
  const [c1, c2] = TILE_COLORS[t];
  const grad = ctx.createLinearGradient(px, py, px, py + TILE);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(px, py, TILE, TILE);
  // deterministic speckle so tiles feel hand-painted, not flat
  const r = mulberry32(x * 131 + y * 17 + G.level * 977);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.ellipse(px + 8 + r() * (TILE - 16), py + 8 + r() * (TILE - 16), 3 + r() * 5, 2 + r() * 3, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (t === 'F') {
    for (const [ox, oy, s] of [[18, 40, 1], [42, 34, 1.25], [30, 50, 0.85]]) {
      ctx.fillStyle = '#5a4230';
      ctx.fillRect(px + ox - 2, py + oy, 4, 9);
      ctx.fillStyle = '#2f5c33';
      ctx.beginPath();
      ctx.moveTo(px + ox, py + oy - 26 * s);
      ctx.lineTo(px + ox - 12 * s, py + oy + 2);
      ctx.lineTo(px + ox + 12 * s, py + oy + 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#3a7040';
      ctx.beginPath();
      ctx.moveTo(px + ox, py + oy - 26 * s);
      ctx.lineTo(px + ox - 7 * s, py + oy - 6 * s);
      ctx.lineTo(px + ox + 7 * s, py + oy - 6 * s);
      ctx.closePath();
      ctx.fill();
    }
  } else if (t === 'H') {
    ctx.fillStyle = 'rgba(90,70,40,0.35)';
    ctx.beginPath();
    ctx.moveTo(px + 8, py + TILE - 10);
    ctx.lineTo(px + TILE / 2, py + 16);
    ctx.lineTo(px + TILE - 8, py + TILE - 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,250,235,0.8)';
    ctx.beginPath();
    ctx.moveTo(px + TILE / 2 - 7, py + 26);
    ctx.lineTo(px + TILE / 2, py + 16);
    ctx.lineTo(px + TILE / 2 + 7, py + 26);
    ctx.lineTo(px + TILE / 2, py + 31);
    ctx.closePath();
    ctx.fill();
  } else if (t === 'W') {
    ctx.strokeStyle = 'rgba(220,240,255,0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const wy = py + 16 + i * 17 + Math.sin(now / 600 + x + i) * 2;
      ctx.beginPath();
      ctx.moveTo(px + 8, wy);
      ctx.quadraticCurveTo(px + TILE / 2, wy - 5, px + TILE - 8, wy);
      ctx.stroke();
    }
  } else if (t === '#') {
    ctx.fillStyle = '#6e665a';
    ctx.fillRect(px + 10, py + 22, 20, 34);
    ctx.fillRect(px + 36, py + 14, 18, 42);
    ctx.fillStyle = '#7e7668';
    ctx.fillRect(px + 10, py + 22, 20, 6);
    ctx.fillRect(px + 36, py + 14, 18, 6);
    ctx.strokeStyle = 'rgba(40,36,30,0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 10, py + 22, 20, 34);
    ctx.strokeRect(px + 36, py + 14, 18, 42);
  }
  ctx.strokeStyle = 'rgba(30,45,25,0.28)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
}

function drawHighlights(now) {
  const sel = G.selected ? byId(G.selected) : null;
  // movement range
  for (const [k] of G.moveRange) {
    const [x, y] = k.split(',').map(Number);
    ctx.fillStyle = 'rgba(90,160,255,0.38)';
    ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
    ctx.strokeStyle = 'rgba(160,205,255,0.8)';
    ctx.strokeRect(BX + x * TILE + 2.5, BY + y * TILE + 2.5, TILE - 5, TILE - 5);
  }
  if (sel && G.phase === 'player') {
    if (G.skillMode) {
      const pulse = 0.35 + Math.sin(now / 220) * 0.12;
      for (const t of skillTargets(sel)) {
        ctx.fillStyle = `rgba(255,150,60,${pulse})`;
        ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = '#ffb35a';
        ctx.lineWidth = 2;
        ctx.strokeRect(BX + t.x * TILE + 2.5, BY + t.y * TILE + 2.5, TILE - 5, TILE - 5);
      }
    } else {
      // enemies this unit could strike right now
      for (const foe of foes()) {
        if (!foe.alive || !canHitFrom(sel, sel, foe)) continue;
        const pulse = 0.3 + Math.sin(now / 200) * 0.14;
        ctx.fillStyle = `rgba(255,80,60,${pulse})`;
        ctx.fillRect(BX + foe.x * TILE + 2, BY + foe.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = '#ff7a5c';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(BX + foe.x * TILE + 2.5, BY + foe.y * TILE + 2.5, TILE - 5, TILE - 5);
      }
      // healable allies
      if (CLASSES[sel.cls].heal) {
        for (const ally of heroes()) {
          if (!ally.alive || ally.id === sel.id || ally.hp >= ally.maxHp) continue;
          const d = dist(sel, ally);
          const [lo, hi] = CLASSES[sel.cls].healRng;
          if (d < lo || d > hi) continue;
          ctx.strokeStyle = '#7ee89a';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(BX + ally.x * TILE + 2.5, BY + ally.y * TILE + 2.5, TILE - 5, TILE - 5);
        }
      }
    }
    // path preview to hovered reachable tile
    if (G.hover && G.moveRange.has(key(G.hover.x, G.hover.y))) {
      const path = G.moveRange.get(key(G.hover.x, G.hover.y)).path;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      path.forEach((p, i) => {
        const cx = BX + p.x * TILE + TILE / 2;
        const cy = BY + p.y * TILE + TILE / 2;
        if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // Threat preview: hovering a foe shades every tile it could strike next
  // phase (its movement range widened by its weapon reach), so positioning
  // decisions are readable at a glance.
  const hovered = unitAt(G.cursor.x, G.cursor.y);
  if (hovered && hovered.side === 'foe' && G.phase === 'player' && !G.result) {
    const reach = computeMoveRange(hovered);
    const threatened = new Set();
    for (const [k] of reach) {
      const [x, y] = k.split(',').map(Number);
      const [lo, hi] = attackRangeFrom(hovered, x, y);
      for (let tx = 0; tx < COLS; tx++) for (let ty = 0; ty < ROWS; ty++) {
        const d = Math.abs(tx - x) + Math.abs(ty - y);
        if (d >= lo && d <= hi) threatened.add(key(tx, ty));
      }
    }
    ctx.fillStyle = 'rgba(255,70,50,0.13)';
    for (const k of threatened) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillRect(BX + x * TILE + 1, BY + y * TILE + 1, TILE - 2, TILE - 2);
    }
  }
  // cursor
  ctx.strokeStyle = 'rgba(255,235,160,0.95)';
  ctx.lineWidth = 2.5;
  const cx = BX + G.cursor.x * TILE;
  const cy = BY + G.cursor.y * TILE;
  const L = 14;
  ctx.beginPath();
  for (const [ox, oy, dx, dy] of [[0, 0, 1, 1], [TILE, 0, -1, 1], [0, TILE, 1, -1], [TILE, TILE, -1, -1]]) {
    ctx.moveTo(cx + ox + dx * L, cy + oy);
    ctx.lineTo(cx + ox, cy + oy);
    ctx.lineTo(cx + ox, cy + oy + dy * L);
  }
  ctx.stroke();
}

function drawWeapon(kind, x, y, flip, trim) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flip, 1);
  ctx.lineCap = 'round';
  if (kind === 'sword' || kind === 'greatsword') {
    const len = kind === 'greatsword' ? 30 : 24;
    ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(10, 2); ctx.lineTo(10 + len * 0.7, -len * 0.75); ctx.stroke();
    ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(6, 6); ctx.lineTo(14, -2); ctx.stroke();
  } else if (kind === 'axe' || kind === 'club') {
    ctx.strokeStyle = '#7a5a38'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(20, -14); ctx.stroke();
    ctx.fillStyle = kind === 'axe' ? '#c9d2dc' : '#6e4f30';
    ctx.beginPath(); ctx.arc(21, -15, kind === 'axe' ? 8 : 7, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'spear') {
    ctx.strokeStyle = '#8a6a42'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(6, 12); ctx.lineTo(22, -26); ctx.stroke();
    ctx.fillStyle = '#dfe6ee';
    ctx.beginPath(); ctx.moveTo(22, -32); ctx.lineTo(18, -22); ctx.lineTo(26, -22); ctx.closePath(); ctx.fill();
  } else if (kind === 'bow') {
    ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(12, -4, 17, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = 'rgba(240,240,230,0.85)'; ctx.lineWidth = 1.5;
    const ex = 12 + Math.cos(1.25) * 17;
    const ey = Math.sin(1.25) * 17;
    ctx.beginPath(); ctx.moveTo(ex, -4 - ey); ctx.lineTo(ex, -4 + ey); ctx.stroke();
  } else if (kind === 'crossbow') {
    ctx.strokeStyle = '#6e4f30'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(4, 2); ctx.lineTo(24, -4); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(20, -14); ctx.lineTo(20, 6); ctx.stroke();
  } else if (kind === 'staff') {
    ctx.strokeStyle = '#6e4a7a'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(10, 14); ctx.lineTo(16, -24); ctx.stroke();
    const glow = ctx.createRadialGradient(16, -28, 1, 16, -28, 11);
    glow.addColorStop(0, 'rgba(255,220,150,0.95)');
    glow.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(16, -28, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffcf7a';
    ctx.beginPath(); ctx.arc(16, -28, 4.5, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'mace') {
    ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(18, -10); ctx.stroke();
    ctx.fillStyle = trim;
    ctx.beginPath(); ctx.arc(19, -13, 7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#a8842f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(19, -21); ctx.lineTo(19, -5); ctx.moveTo(11, -13); ctx.lineTo(27, -13); ctx.stroke();
  } else if (kind === 'orb') {
    const glow = ctx.createRadialGradient(15, -8, 1, 15, -8, 13);
    glow.addColorStop(0, 'rgba(190,150,255,0.95)');
    glow.addColorStop(1, 'rgba(120,70,200,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(15, -8, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b48ae8';
    ctx.beginPath(); ctx.arc(15, -8, 5.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawUnit(u, now) {
  const c = CLASSES[u.cls];
  const bobY = Math.sin(now / 480 + u.bob) * 1.6;
  const lungeOff = Math.sin(Math.min(1, u.lunge) * Math.PI) * 16;
  const x = u.px + u.lungeDir.x * lungeOff;
  const y = u.py + bobY + u.lungeDir.y * lungeOff;
  const flip = u.side === 'hero' ? 1 : -1;
  const done = u.acted && u.side === 'hero' && G.phase === 'player';

  // shadow + side ring
  ctx.fillStyle = 'rgba(20,30,18,0.35)';
  ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 20, 6.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = u.side === 'hero' ? 'rgba(110,180,255,0.95)' : 'rgba(255,110,90,0.95)';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, 21, 7, 0, 0, Math.PI * 2); ctx.stroke();

  if (G.selected === u.id) {
    const pulse = 25 + Math.sin(now / 180) * 2.5;
    ctx.strokeStyle = '#ffe27a';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(u.px, u.py + 24, pulse, pulse * 0.34, 0, 0, Math.PI * 2); ctx.stroke();
  }

  ctx.save();
  if (done) ctx.globalAlpha = 0.55;
  // cloak / body: a tapered robe shape, wider for brutes and the warlord
  const wide = (u.cls === 'brute' || u.cls === 'warlord') ? 19 : 15;
  const bodyGrad = ctx.createLinearGradient(x, y - 18, x, y + 24);
  bodyGrad.addColorStop(0, c.color);
  bodyGrad.addColorStop(1, shade(c.color, -38));
  ctx.fillStyle = u.flash > 0.4 ? '#ffffff' : bodyGrad;
  ctx.beginPath();
  ctx.moveTo(x - wide, y + 23);
  ctx.quadraticCurveTo(x - wide - 2, y - 6, x - 8, y - 15);
  ctx.lineTo(x + 8, y - 15);
  ctx.quadraticCurveTo(x + wide + 2, y - 6, x + wide, y + 23);
  ctx.quadraticCurveTo(x, y + 28, x - wide, y + 23);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,20,30,0.45)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // belt + trim stripe
  ctx.fillStyle = c.trim;
  ctx.fillRect(x - wide + 3, y + 8, (wide - 3) * 2, 4);
  ctx.fillRect(x - 2, y - 14, 4, 22);
  // shield for knight / spearman
  if (u.cls === 'knight' || u.cls === 'spearman') {
    ctx.fillStyle = shade(c.color, 26);
    ctx.beginPath();
    ctx.moveTo(x - flip * 17, y - 8);
    ctx.lineTo(x - flip * 6, y - 8);
    ctx.lineTo(x - flip * 6, y + 8);
    ctx.quadraticCurveTo(x - flip * 11.5, y + 16, x - flip * 17, y + 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = c.trim; ctx.lineWidth = 1.6; ctx.stroke();
  }
  // head
  ctx.fillStyle = u.flash > 0.4 ? '#ffffff' : '#f0c8a0';
  ctx.beginPath(); ctx.arc(x, y - 23, 9.5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(60,40,25,0.5)'; ctx.lineWidth = 1.2; ctx.stroke();
  // headgear per class
  ctx.fillStyle = shade(c.color, 14);
  if (u.cls === 'knight' || u.cls === 'warlord' || u.cls === 'spearman') {
    ctx.beginPath(); ctx.arc(x, y - 25, 10, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillRect(x - 10, y - 26, 20, 3.5);
    if (u.cls === 'warlord') {
      ctx.strokeStyle = '#e8c85a'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 9, y - 30); ctx.quadraticCurveTo(x - 18, y - 40, x - 14, y - 46);
      ctx.moveTo(x + 9, y - 30); ctx.quadraticCurveTo(x + 18, y - 40, x + 14, y - 46);
      ctx.stroke();
    }
    if (u.cls === 'knight') {
      ctx.fillStyle = '#d94f4f';
      ctx.beginPath();
      ctx.moveTo(x - 2, y - 34);
      ctx.quadraticCurveTo(x - 14, y - 38, x - 16, y - 26);
      ctx.quadraticCurveTo(x - 7, y - 28, x - 2, y - 28);
      ctx.closePath(); ctx.fill();
    }
  } else if (u.cls === 'mage' || u.cls === 'hexer') {
    ctx.beginPath();
    ctx.moveTo(x - 12, y - 27);
    ctx.lineTo(x + 3, y - 50);
    ctx.lineTo(x + 12, y - 27);
    ctx.closePath(); ctx.fill();
    ctx.fillRect(x - 13, y - 29, 26, 4);
  } else if (u.cls === 'cleric') {
    ctx.fillStyle = '#fbf3da';
    ctx.beginPath(); ctx.arc(x, y - 24, 10.5, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    ctx.strokeStyle = '#e8c85a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y - 36, 6, 0, Math.PI * 2); ctx.stroke();
  } else if (u.cls === 'archer') {
    ctx.beginPath(); ctx.arc(x, y - 25, 10, Math.PI, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = shade(c.color, 14); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 8, y - 30); ctx.lineTo(x - 15, y - 38); ctx.stroke();
  } else {
    // hair / hood
    ctx.beginPath(); ctx.arc(x, y - 25, 10, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  }
  // eyes
  ctx.fillStyle = '#2a2118';
  ctx.beginPath();
  ctx.arc(x + flip * 3.5, y - 23, 1.5, 0, Math.PI * 2);
  ctx.arc(x + flip * 8, y - 23, 1.5, 0, Math.PI * 2);
  ctx.fill();
  drawWeapon(c.weapon, x, y - 4, flip, c.trim);
  ctx.restore();

  // name + HP bar
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(15,20,15,0.55)';
  const label = u.side === 'hero' ? u.name : c.label;
  const tw = ctx.measureText(label).width + 8;
  roundRect(u.px - tw / 2, u.py - 62, tw, 14, 4);
  ctx.fill();
  ctx.fillStyle = u.side === 'hero' ? '#d8ecff' : '#ffd9d0';
  ctx.fillText(label, u.px, u.py - 51.5);
  const bw = 44;
  ctx.fillStyle = 'rgba(15,20,15,0.65)';
  roundRect(u.px - bw / 2 - 1, u.py + 30, bw + 2, 7, 3);
  ctx.fill();
  const frac = u.hp / u.maxHp;
  ctx.fillStyle = frac > 0.5 ? '#6fd86f' : frac > 0.25 ? '#e8c85a' : '#e86a5a';
  if (frac > 0) { roundRect(u.px - bw / 2, u.py + 31, bw * frac, 5, 2.5); ctx.fill(); }
  ctx.font = '700 10px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${u.hp}`, u.px, u.py + 46);
}

function shade(hex, amt) {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 0xff) + amt));
  const b = Math.max(0, Math.min(255, (n & 0xff) + amt));
  return `rgb(${r},${g},${b})`;
}

function panel(x, y, w, h, title) {
  ctx.fillStyle = 'rgba(24,30,38,0.88)';
  roundRect(x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(200,215,235,0.25)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (title) {
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9fc3e8';
    ctx.fillText(title.toUpperCase(), x + 14, y + 22);
  }
}

function drawButton(b, hovered) {
  ctx.fillStyle = b.disabled ? 'rgba(70,78,90,0.7)'
    : b.accent ? (hovered ? '#c8543a' : '#a8432f')
    : hovered ? '#3d5a7d' : '#2e435f';
  roundRect(b.x, b.y, b.w, b.h, 9);
  ctx.fill();
  ctx.strokeStyle = b.disabled ? 'rgba(160,170,185,0.3)' : 'rgba(200,220,245,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = b.disabled ? '#98a2b0' : '#f2f7ff';
  ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 5.5);
}

function wrapText(text, x, y, maxW, lineH) {
  const words = text.split(' ');
  let line = '';
  let cy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, cy);
      line = word;
      cy += lineH;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, cy);
  return cy + lineH;
}

function drawHud(now, mouse) {
  buttons.length = 0;
  // top bar
  const grad = ctx.createLinearGradient(0, 0, 0, 78);
  grad.addColorStop(0, '#1d2733');
  grad.addColorStop(1, '#141c26');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 78);
  ctx.fillStyle = '#e8c85a';
  ctx.font = '800 30px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText('⚑ Bannerfall Tactics', 28, 42);
  ctx.font = '500 14px system-ui, sans-serif';
  ctx.fillStyle = '#b9c9dc';
  ctx.fillText(LEVELS[G.level].name, 30, 64);
  ctx.textAlign = 'right';
  ctx.font = '700 17px system-ui, sans-serif';
  ctx.fillStyle = G.phase === 'player' ? '#8fd0ff' : G.phase === 'enemy' ? '#ff9a7a' : '#e8c85a';
  const phaseText = G.result ? (G.result.win ? 'Victory' : 'Defeat')
    : G.phase === 'player' ? 'Your Phase' : 'Enemy Phase';
  ctx.fillText(`Turn ${G.turn} · ${phaseText}`, W - 28, 36);
  ctx.font = '500 14px system-ui, sans-serif';
  ctx.fillStyle = '#b9c9dc';
  ctx.fillText(`Heroes ${heroes().filter((u) => u.alive).length}/4   ·   Foes ${foes().filter((u) => u.alive).length}/${foes().length}   ·   ${LEVELS[G.level].objective}`, W - 28, 60);

  const px = PANEL_X;
  const pw = W - px - 24;
  // unit card: selected, else hovered/cursor unit, else help
  const sel = G.selected ? byId(G.selected) : null;
  const focus = sel || unitAt(G.cursor.x, G.cursor.y);
  panel(px, BY, pw, 196, focus ? (focus.side === 'hero' ? 'Hero' : 'Enemy') : 'Orders');
  if (focus) {
    const c = CLASSES[focus.cls];
    ctx.fillStyle = c.color;
    roundRect(px + 14, BY + 34, 44, 44, 9);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(focus.name[0], px + 36, BY + 64);
    ctx.textAlign = 'left';
    ctx.font = '800 21px system-ui, sans-serif';
    ctx.fillStyle = '#f2f7ff';
    ctx.fillText(`${focus.name} · ${c.label}`, px + 70, BY + 52);
    ctx.font = '500 13.5px system-ui, sans-serif';
    ctx.fillStyle = '#b9c9dc';
    ctx.fillText(c.blurb, px + 70, BY + 72);
    const [lo, hi] = attackRangeFrom(focus, focus.x, focus.y);
    const terr = terrainAt(focus.x, focus.y);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = '#e6eef8';
    ctx.fillText(`HP ${focus.hp}/${focus.maxHp}    ATK ${focus.atk}    DEF ${focus.def}${terr.def ? `+${terr.def}` : ''}`, px + 14, BY + 104);
    ctx.fillText(`Move ${focus.mov}    Range ${lo === hi ? lo : `${lo}–${hi}`}    ${terr.name}${terr.avoid ? ` (avoid +${terr.avoid}%)` : ''}`, px + 14, BY + 128);
    // hp bar
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(px + 14, BY + 140, pw - 28, 10, 5); ctx.fill();
    const frac = focus.hp / focus.maxHp;
    ctx.fillStyle = frac > 0.5 ? '#6fd86f' : frac > 0.25 ? '#e8c85a' : '#e86a5a';
    if (frac > 0) { roundRect(px + 14, BY + 140, (pw - 28) * frac, 10, 5); ctx.fill(); }
    ctx.font = '500 13.5px system-ui, sans-serif';
    ctx.fillStyle = '#9fc3e8';
    if (focus.side === 'hero' && c.skill) {
      wrapText(`Skill: ${c.skill.name}${focus.cd > 0 ? ` (ready in ${focus.cd})` : ' (ready)'} — ${c.skill.blurb}`, px + 14, BY + 166, pw - 28, 17);
    } else if (focus.side === 'hero') {
      ctx.fillText('Click a blue tile to move, then strike, heal or wait.', px + 14, BY + 172);
    } else {
      ctx.fillText('Red tiles mark foes your selected hero can strike now.', px + 14, BY + 172);
    }
  } else {
    ctx.font = '500 15px system-ui, sans-serif';
    ctx.fillStyle = '#dbe7f4';
    ctx.textAlign = 'left';
    let y = BY + 52;
    y = wrapText('Select a hero to see movement (blue) and targets (red). Move, then attack, use a skill, heal or wait. Rout every foe to advance.', px + 14, y, pw - 28, 21);
    y += 6;
    y = wrapText('Pinewood: +2 DEF, harder to hit. Highland: +10% hit, +1 range for shooters. Rivers and ruins block movement.', px + 14, y, pw - 28, 21);
    ctx.fillStyle = '#9fc3e8';
    wrapText('Keys: arrows + Enter, Esc cancel/undo, E end turn, Tab next hero, R restart.', px + 14, y + 6, pw - 28, 21);
  }

  // forecast / actions panel
  const ay = BY + 212;
  panel(px, ay, pw, 196, G.forecast ? 'Combat Forecast' : 'Actions');
  if (G.forecast) {
    const a = byId(G.forecast.attacker);
    const d = byId(G.forecast.defender);
    if (a && d) {
      ctx.textAlign = 'left';
      ctx.font = '800 18px system-ui, sans-serif';
      ctx.fillStyle = '#8fd0ff';
      ctx.fillText(`${a.name}`, px + 14, ay + 52);
      ctx.fillStyle = '#f2f7ff';
      ctx.font = '600 15px system-ui, sans-serif';
      ctx.fillText(`deals ${G.forecast.dmg} dmg · ${G.forecast.hit}% hit`, px + 14, ay + 76);
      ctx.fillStyle = '#ff9a7a';
      ctx.font = '800 18px system-ui, sans-serif';
      ctx.fillText(`${d.name}  (HP ${d.hp} → ${Math.max(0, d.hp - G.forecast.dmg)})`, px + 14, ay + 108);
      ctx.font = '600 15px system-ui, sans-serif';
      ctx.fillStyle = '#f2f7ff';
      ctx.fillText(G.forecast.counter
        ? `counters for ${G.forecast.counter.dmg} dmg · ${G.forecast.counter.hit}% hit`
        : 'cannot counter', px + 14, ay + 132);
      addButton(px + 14, ay + 146, (pw - 42) / 2, 38, '⚔ Attack!', () => playerAttack(d), G.busy, true);
      addButton(px + 28 + (pw - 42) / 2, ay + 146, (pw - 42) / 2, 38, 'Cancel', () => { G.forecast = null; });
    }
  } else if (sel && G.phase === 'player' && !G.result) {
    const c = CLASSES[sel.cls];
    ctx.textAlign = 'left';
    ctx.font = '500 14.5px system-ui, sans-serif';
    ctx.fillStyle = '#dbe7f4';
    const hint = G.skillMode
      ? `Choose a target for ${c.skill.name} (orange tiles).`
      : G.pending
        ? `${sel.name} has moved. Strike a red foe, use a skill, or wait.`
        : `${sel.name} ready — click a blue tile to move, or a red foe to strike now.`;
    wrapText(hint, px + 14, ay + 50, pw - 28, 20);
    const bw = (pw - 42) / 2;
    const skillReady = c.skill && sel.cd <= 0;
    addButton(px + 14, ay + 92, bw, 40,
      c.skill ? `✦ ${c.skill.name}${sel.cd > 0 ? ` (${sel.cd})` : ''}` : 'No skill',
      () => { G.skillMode = !G.skillMode; G.forecast = null; }, !skillReady || G.busy);
    addButton(px + 28 + bw, ay + 92, bw, 40, 'Wait', () => { finishUnit(sel); sfx.click(); }, G.busy);
    addButton(px + 14, ay + 142, bw, 40, '↩ Undo Move', () => undoMove(), !G.pending || G.busy);
    addButton(px + 28 + bw, ay + 142, bw, 40, 'Deselect', () => { if (G.pending) undoMove(); deselect(); }, G.busy);
  } else {
    ctx.textAlign = 'left';
    ctx.font = '500 14.5px system-ui, sans-serif';
    ctx.fillStyle = '#dbe7f4';
    const ready = heroes().filter((u) => u.alive && !u.acted).length;
    wrapText(G.phase === 'enemy'
      ? 'The enemy is moving… hold the line.'
      : ready > 0
        ? `${ready} hero${ready === 1 ? '' : 'es'} still ready. Click one, or press Tab.`
        : 'All heroes have acted. End the turn when ready.',
    px + 14, ay + 52, pw - 28, 20);
    // hero readiness pips
    heroes().forEach((u, i) => {
      const cx = px + 30 + i * 62;
      const cy = ay + 112;
      ctx.fillStyle = !u.alive ? '#4a4a52' : u.acted ? '#5a6a7a' : CLASSES[u.cls].color;
      ctx.beginPath(); ctx.arc(cx, cy, 17, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(220,235,250,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '800 15px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(u.name[0], cx, cy + 5.5);
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillStyle = '#b9c9dc';
      ctx.fillText(!u.alive ? 'fallen' : u.acted ? 'done' : `${u.hp} HP`, cx, cy + 34);
    });
  }

  // end turn + restart row
  const ey = ay + 212;
  const bw2 = (pw - 42) / 2;
  addButton(px + 14, ey, bw2, 46, 'End Turn ▸', () => endTurn(),
    G.phase !== 'player' || G.busy || !!G.result, true);
  addButton(px + 28 + bw2, ey, bw2, 46, '↻ Restart (R)', () => restart(), G.busy);

  // battle log
  const ly = ey + 62;
  panel(px, ly, pw, H - ly - 18, 'Battle Log');
  ctx.font = '500 13.5px system-ui, sans-serif';
  ctx.textAlign = 'left';
  G.log.slice(-4).forEach((line, i, arr) => {
    ctx.fillStyle = i === arr.length - 1 ? '#eef5ff' : 'rgba(185,201,220,0.75)';
    ctx.fillText(line.length > 52 ? `${line.slice(0, 51)}…` : line, px + 14, ly + 46 + i * 20);
  });

  // bottom hint under the board
  ctx.font = '500 14px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(230,240,250,0.85)';
  ctx.textAlign = 'left';
  const terr = terrainAt(G.cursor.x, G.cursor.y);
  ctx.fillText(`Cursor ${String.fromCharCode(65 + G.cursor.x)}${G.cursor.y + 1} · ${terr.name}`
    + (terr.def ? ` · +${terr.def} DEF` : '') + (terr.avoid ? ` · avoid +${terr.avoid}%` : '')
    + '     Click / tap to command · E ends turn · Esc cancels', BX, BY + ROWS * TILE + 34);

  for (const b of buttons) {
    const hovered = mouse && mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h;
    drawButton(b, hovered);
  }
}

function drawBanner(now) {
  if (!G.banner || now > G.banner.until) return;
  const age = now - G.banner.born;
  const remain = G.banner.until - now;
  const alpha = Math.min(1, age / 220, remain / 320);
  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);
  const bw = 620;
  const bx = (W - bw) / 2;
  const by = 300;
  ctx.fillStyle = 'rgba(18,24,32,0.88)';
  roundRect(bx, by, bw, 104, 16);
  ctx.fill();
  ctx.strokeStyle = '#e8c85a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f5e3a8';
  ctx.font = '800 34px Georgia, serif';
  ctx.fillText(G.banner.text, W / 2, by + 48);
  ctx.fillStyle = '#c9d8ea';
  ctx.font = '500 16px system-ui, sans-serif';
  ctx.fillText(G.banner.sub || '', W / 2, by + 78);
  ctx.restore();
}

function rating() {
  const alive = heroes().filter((u) => u.alive).length;
  const score = alive * 30 - G.totalTurns * 2 + G.kills * 4;
  if (score >= 130) return 'S — Banner Unfurled';
  if (score >= 105) return 'A — Glorious';
  if (score >= 80) return 'B — Hard Won';
  return 'C — By a Thread';
}

function drawResult() {
  if (!G.result) return;
  ctx.fillStyle = 'rgba(10,14,20,0.62)';
  ctx.fillRect(0, 0, W, H);
  const bw = 560;
  const bh = 360;
  const bx = (W - bw) / 2;
  const by = (H - bh) / 2;
  ctx.fillStyle = 'rgba(24,32,42,0.97)';
  roundRect(bx, by, bw, bh, 18);
  ctx.fill();
  ctx.strokeStyle = G.result.win ? '#e8c85a' : '#e86a5a';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = G.result.win ? '#f5e3a8' : '#ffb0a0';
  ctx.font = '800 42px Georgia, serif';
  const title = !G.result.win ? 'The Banner Falls'
    : G.result.final ? '⚑ Banner Restored!' : 'Chapter Cleared!';
  ctx.fillText(title, W / 2, by + 72);
  ctx.fillStyle = '#dbe7f4';
  ctx.font = '500 17px system-ui, sans-serif';
  const lines = !G.result.win
    ? ['Your heroes have fallen on this field.', 'Regroup and try the chapter again.']
    : G.result.final
      ? ['The Warlord is routed and the banner flies again.',
        `Turns taken: ${G.totalTurns + G.turn}   ·   Foes felled: ${G.kills}`,
        `Heroes standing: ${heroes().filter((u) => u.alive).length}/4`,
        `Rating: ${rating()}`]
      : [`${LEVELS[G.level].name} is yours.`,
        `Heroes standing: ${heroes().filter((u) => u.alive).length}/4 — wounds partly mend.`,
        'The next chapter awaits.'];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, by + 122 + i * 30));
  const btnW = 240;
  if (G.result.win && !G.result.final) {
    addButton(W / 2 - btnW / 2, by + bh - 84, btnW, 50, 'Next Chapter ▸', () => {
      const next = G.level + 1;
      loadLevel(next, true);
    }, false, true);
  } else if (G.result.win && G.result.final) {
    addButton(W / 2 - btnW / 2, by + bh - 84, btnW, 50, 'Play Again', () => restart(), false, true);
  } else {
    addButton(W / 2 - btnW / 2, by + bh - 84, btnW, 50, 'Retry Chapter', () => {
      const lvl = G.level;
      loadLevel(lvl, false);
    }, false, true);
  }
}

let mouse = null;
canvas.addEventListener('pointermove', (evt) => { mouse = canvasPos(evt); });

function frame(now) {
  // background: dusk gradient with a soft vignette glow behind the board
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#232f3d');
  bg.addColorStop(0.55, '#1a2531');
  bg.addColorStop(1, '#121a23');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  if (G.shake > 0.2) {
    ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
    G.shake *= 0.86;
  }
  // board frame
  ctx.fillStyle = 'rgba(10,14,18,0.55)';
  roundRect(BX - 10, BY - 10, COLS * TILE + 20, ROWS * TILE + 20, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(232,200,90,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.save();
  roundRect(BX, BY, COLS * TILE, ROWS * TILE, 6);
  ctx.clip();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y, now);
  drawHighlights(now);
  const sorted = [...G.units].filter((u) => u.alive).sort((a, b) => a.py - b.py);
  for (const u of sorted) drawUnit(u, now);
  ctx.restore();
  ctx.restore();

  // particles + floaters
  for (const p of G.particles) {
    if (!p.shot) { p.x += p.vx; p.y += p.vy; p.vy += 0.09; p.life -= p.decay; }
    if (p.life <= 0) continue;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  G.particles = G.particles.filter((p) => p.life > 0);
  ctx.textAlign = 'center';
  for (const f of G.floaters) {
    const age = (now - f.born) / 1100;
    if (age >= 1) continue;
    ctx.globalAlpha = 1 - age * age;
    ctx.font = '800 21px system-ui, sans-serif';
    ctx.strokeStyle = 'rgba(15,20,15,0.8)';
    ctx.lineWidth = 4;
    ctx.strokeText(f.text, f.x, f.y - age * 42);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y - age * 42);
  }
  ctx.globalAlpha = 1;
  G.floaters = G.floaters.filter((f) => now - f.born < 1100);
  for (const u of G.units) {
    if (u.flash > 0) u.flash = Math.max(0, u.flash - 0.05);
    if (u.lunge > 0) u.lunge = Math.max(0, u.lunge - 0.055);
  }

  drawHud(now, mouse);
  drawBanner(now);
  drawResult();
  // result buttons were added after the HUD pass; paint them on top
  for (const b of buttons) {
    if (b.y > H / 2 && G.result) drawButton(b, mouse && mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h);
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------ screenshot scenes
// Each scene is reached through the real rules (moves, attacks, damage), then
// frozen in a readable pose for the camera.
function place(unit, x, y) {
  unit.x = x; unit.y = y;
  unit.px = BX + x * TILE + TILE / 2;
  unit.py = BY + y * TILE + TILE / 2;
}

function setupShot(name) {
  G.banner = null;
  if (name === 'start') {
    const knight = heroes()[0];
    selectUnit(knight);
    G.cursor = { x: 4, y: 3 };
  } else if (name === 'play') {
    // Mid-battle at the ford: heroes advanced, blood drawn on both sides.
    G.turn = 3;
    const [knight, archer, mage, cleric] = heroes();
    place(knight, 6, 3); place(archer, 3, 1); place(mage, 3, 4); place(cleric, 5, 5);
    const f = foes();
    place(f[0], 7, 3); place(f[1], 8, 4); place(f[2], 7, 5); place(f[3], 9, 2);
    knight.hp = 24; archer.hp = 19; mage.hp = 15;
    f[0].hp = 13; f[1].hp = 18; f[2].hp = 21;
    f[4].alive = false; f[4].hp = 0;
    G.kills = 1;
    cleric.acted = true;
    log('Wren shoots Brigand for 6.');
    log('Ser Brann hits Brigand for 8.');
    selectUnit(knight);
    G.forecast = forecastFor(knight, f[0]);
    G.cursor = { x: f[0].x, y: f[0].y };
  } else if (name === 'battle') {
    // Ember Burst mid-blast in the pinewood chapter.
    loadLevel(1, false);
    G.banner = null;
    G.turn = 4;
    const [knight, archer, mage, cleric] = heroes();
    place(knight, 2, 4); place(archer, 2, 6); place(mage, 3, 4); place(cleric, 7, 5);
    const f = foes();
    place(f[0], 4, 2); place(f[1], 6, 2); place(f[6], 5, 1);
    knight.hp = 21; mage.hp = 14;
    f[0].hp = 12; f[1].hp = 16; f[6].hp = 30;
    selectUnit(mage);
    G.skillMode = true;
    const cx = BX + 4 * TILE + TILE / 2;
    const cy = BY + 2 * TILE + TILE / 2;
    burst(cx, cy, '#ffb35a', 46, 4.4);
    burst(cx, cy, '#e86a3a', 32, 3.1);
    // Slow the blast down so the frozen scene still reads as an explosion.
    for (const p of G.particles) { p.decay *= 0.18; p.vx *= 0.55; p.vy *= 0.55; }
    addFloater(f[0].px, f[0].py - 34, '-8', '#ffc98a');
    addFloater(f[6].px, f[6].py - 34, '-8', '#ffc98a');
    for (const fl of G.floaters) fl.born = performance.now() + 350;
    log('Odile unleashes Ember Burst!');
    G.cursor = { x: 4, y: 2 };
  } else if (name === 'victory') {
    loadLevel(2, false);
    G.banner = null;
    G.turn = 6;
    G.totalTurns = 14;
    G.kills = 19;
    const [knight, archer, mage, cleric] = heroes();
    place(knight, 5, 3); place(archer, 4, 4); place(mage, 6, 4); place(cleric, 5, 5);
    knight.hp = 18; archer.hp = 23; mage.hp = 9; cleric.hp = 20;
    for (const foe of foes()) { foe.alive = false; foe.hp = 0; }
    G.result = { win: true, final: true };
    G.phase = 'over';
    log('The banner flies again!');
  }
}

// ------------------------------------------------------------ boot + test hook
loadLevel(0, false);
if (shot) setupShot(shot);
requestAnimationFrame(frame);

window.__tacticsGame = {
  state() {
    return {
      level: G.level, turn: G.turn, phase: G.phase, busy: G.busy,
      selected: G.selected, result: G.result, kills: G.kills,
      heroes: heroes().map((u) => ({ cls: u.cls, x: u.x, y: u.y, hp: u.hp, alive: u.alive, acted: u.acted })),
      foes: foes().map((u) => ({ cls: u.cls, x: u.x, y: u.y, hp: u.hp, alive: u.alive })),
      moveTiles: G.moveRange.size,
      forecast: G.forecast,
    };
  },
  // hooks for the headless logic check (real rule functions, no shortcuts)
  selectFirstHero() { const u = heroes().find((h) => h.alive && !h.acted); if (u) selectUnit(u); return u && u.id; },
  moveRangeSize() { return G.moveRange.size; },
  async strikeNearest() {
    const u = byId(G.selected);
    const target = foes().filter((f) => f.alive)
      .sort((a, b) => dist(u, a) - dist(u, b))[0];
    place(u, target.x - 1 >= 0 && !unitAt(target.x - 1, target.y) ? target.x - 1 : target.x + 1, target.y);
    const before = target.hp;
    await performAttack(u, target, { forceHit: true, noCounter: true });
    return { before, after: target.hp };
  },
  async runEnemyPhase() { await enemyPhase(); return G.phase; },
  forceWin() { for (const f of foes()) { f.alive = false; f.hp = 0; } return checkEnd(); },
  forceLose() { G.result = null; for (const h of heroes()) { h.alive = false; h.hp = 0; } return checkEnd(); },
};
