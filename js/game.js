(() => {
"use strict";

// ---------- constants ----------
const TILE = 18;
const VW = 480, VH = 270;          // world pixels on screen
const SCALE = 2;                    // canvas is 960x540
const STEP = 1 / 120;               // fixed physics step

const PHYS = {
  gravity: 1100,
  jumpV: 330,
  jumpCut: 0.45,
  maxFall: 420,
  runSpeed: 100,
  accelGround: 1500,
  accelAir: 950,
  friction: 1700,
  coyote: 0.1,
  buffer: 0.12,
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

// ---------- input ----------
const keys = new Set();
const pressed = new Set();
const KEYMAP = {
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  ArrowUp: "jump", KeyW: "jump", Space: "jump",
  ArrowDown: "down", KeyS: "down",
  KeyR: "restart", Escape: "pause", KeyM: "mute",
  Enter: "confirm",
};
window.addEventListener("keydown", (e) => {
  const a = KEYMAP[e.code];
  if (!a) return;
  e.preventDefault();
  if (!keys.has(a)) pressed.add(a);
  keys.add(a);
});
window.addEventListener("keyup", (e) => {
  const a = KEYMAP[e.code];
  if (a) keys.delete(a);
});
window.addEventListener("blur", () => keys.clear());

// ---------- level ----------
let level = null;

function parseLevel(def) {
  const rows = def.map;
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  const tiles = [];
  let start = { x: 2 * TILE, y: 10 * TILE }, exit = null;
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      let c = rows[y][x] || ".";
      if (c === "P") { start = { x: x * TILE + TILE / 2, y: (y + 1) * TILE }; c = "."; }
      if (c === "E") { exit = { x: x * TILE, y: (y - 1) * TILE, w: TILE, h: TILE * 2 }; c = "."; }
      row.push(c);
    }
    tiles.push(row);
  }
  return { def, w, h, tiles, start, exit, pxW: w * TILE, pxH: h * TILE };
}

function tileAt(tx, ty) {
  if (tx < 0 || tx >= level.w) return "#";
  if (ty < 0) return ".";
  if (ty >= level.h) return "#";
  return level.tiles[ty][tx];
}
const isSolid = (c) => c === "#" || c === "=";

// ---------- player ----------
const player = { x: 0, y: 0, w: 12, h: 18, vx: 0, vy: 0, onGround: false, coyote: 0, buffer: 0, face: 1 };

function spawnPlayer() {
  player.x = level.start.x - player.w / 2;
  player.y = level.start.y - player.h;
  player.vx = player.vy = 0;
  player.onGround = false;
}

function overlapsSolid(x, y, w, h) {
  const x0 = Math.floor(x / TILE), x1 = Math.floor((x + w - 0.001) / TILE);
  const y0 = Math.floor(y / TILE), y1 = Math.floor((y + h - 0.001) / TILE);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++)
      if (isSolid(tileAt(tx, ty))) return { tx, ty };
  return null;
}

function moveX(p, dx) {
  p.x += dx;
  const hit = overlapsSolid(p.x, p.y, p.w, p.h);
  if (hit) {
    if (dx > 0) p.x = hit.tx * TILE - p.w;
    else if (dx < 0) p.x = (hit.tx + 1) * TILE;
    p.vx = 0;
  }
}

function moveY(p, dy) {
  p.y += dy;
  p.onGround = false;
  const hit = overlapsSolid(p.x, p.y, p.w, p.h);
  if (hit) {
    if (dy > 0) { p.y = hit.ty * TILE - p.h; p.onGround = true; }
    else if (dy < 0) p.y = (hit.ty + 1) * TILE;
    p.vy = 0;
  }
}

function touchesSlime(p) {
  const x0 = Math.floor(p.x / TILE), x1 = Math.floor((p.x + p.w) / TILE);
  const ty = Math.floor((p.y + p.h - 4) / TILE);
  for (let tx = x0; tx <= x1; tx++) if (tileAt(tx, ty) === "~") return true;
  return false;
}

function updatePlayer(dt) {
  const dir = (keys.has("right") ? 1 : 0) - (keys.has("left") ? 1 : 0);
  const accel = player.onGround ? PHYS.accelGround : PHYS.accelAir;
  if (dir) {
    player.vx += dir * accel * dt;
    player.vx = Math.max(-PHYS.runSpeed, Math.min(PHYS.runSpeed, player.vx));
    player.face = dir;
  } else if (player.onGround) {
    const f = PHYS.friction * dt;
    player.vx = Math.abs(player.vx) <= f ? 0 : player.vx - Math.sign(player.vx) * f;
  } else {
    player.vx *= 0.995;
  }

  player.coyote = player.onGround ? PHYS.coyote : player.coyote - dt;
  player.buffer -= dt;
  if (player.buffer > 0 && player.coyote > 0) {
    player.vy = -PHYS.jumpV;
    player.buffer = 0;
    player.coyote = 0;
    player.onGround = false;
  }
  if (!keys.has("jump") && player.vy < 0) player.vy *= Math.pow(PHYS.jumpCut, dt * 30);

  player.vy = Math.min(PHYS.maxFall, player.vy + PHYS.gravity * dt);
  moveX(player, player.vx * dt);
  moveY(player, player.vy * dt);

  if (touchesSlime(player) || player.y > level.pxH) spawnPlayer();
  const e = level.exit;
  if (e && player.x < e.x + e.w && player.x + player.w > e.x && player.y < e.y + e.h && player.y + player.h > e.y) {
    state.won = true;
  }
}

// ---------- camera ----------
const cam = { x: 0, y: 0 };
function updateCamera(dt, snap) {
  const tx = player.x + player.w / 2 - VW / 2 + player.face * 30;
  const ty = player.y + player.h / 2 - VH / 2;
  const maxX = Math.max(0, level.pxW - VW), maxY = Math.max(0, level.pxH - VH);
  const cx = Math.max(0, Math.min(maxX, tx)), cy = Math.max(0, Math.min(maxY, ty));
  if (snap) { cam.x = cx; cam.y = cy; return; }
  const k = 1 - Math.pow(0.002, dt);
  cam.x += (cx - cam.x) * k;
  cam.y += (cy - cam.y) * k;
}

// ---------- game state ----------
const state = { levelIndex: 0, won: false };

function loadLevel(i) {
  state.levelIndex = i;
  state.won = false;
  level = parseLevel(LEVELS[i]);
  spawnPlayer();
  updateCamera(0, true);
}

function update(dt) {
  if (pressed.has("jump")) player.buffer = PHYS.buffer;
  if (pressed.has("restart")) loadLevel(state.levelIndex);
  if (!state.won) updatePlayer(dt);
  updateCamera(dt, false);
}

// ---------- render ----------
const COLORS = { "#": "#5a4a6a", "=": "#c0603a", "~": "#4fd26a" };

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#1d1a29";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(SCALE, 0, 0, SCALE, -Math.round(cam.x * SCALE), -Math.round(cam.y * SCALE));

  const x0 = Math.floor(cam.x / TILE), x1 = Math.ceil((cam.x + VW) / TILE);
  for (let ty = 0; ty < level.h; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const c = tileAt(tx, ty);
      if (COLORS[c]) { ctx.fillStyle = COLORS[c]; ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE); }
    }
  if (level.exit) { ctx.fillStyle = "#e0b040"; ctx.fillRect(level.exit.x, level.exit.y, level.exit.w, level.exit.h); }
  ctx.fillStyle = "#7de07d";
  ctx.fillRect(Math.round(player.x), Math.round(player.y), player.w, player.h);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#fff";
  ctx.font = "20px monospace";
  ctx.fillText(state.won ? "EXIT REACHED" : LEVELS[state.levelIndex].name, 16, 30);
}

// ---------- loop ----------
let last = performance.now(), acc = 0;
function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= STEP) {
    update(STEP);
    pressed.clear();
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}

loadLevel(0);
canvas.focus();
requestAnimationFrame(frame);

window.__game = { state, player, get level() { return level; }, loadLevel };
})();
