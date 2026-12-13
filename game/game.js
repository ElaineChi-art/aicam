// 叢林突擊（第 20 章 pygame 遊戲的網頁版）
// 遊戲邏輯照原本 Python 版（player.py / monster.py / monster_manager.py / bullet.py）逐段移植：
//   角色固定在畫面 15% 處、往右走時改成「地圖與怪物往左移」；三種怪物：地雷（炸彈）、無人機、機器人兵；
//   子彈碰到地面或飛出畫面就刪除（Python 版修過的 bug 一併保留）。
// 為了手勢操作（比按鍵粗略、慢半拍）做的調整：開局怪物較少、怪物之間保持距離、按住「開火」會自動連發、
// 增加分數；其餘數值（速度、血量、傷害、子彈速度）與原版相同。
// 用法：const g = createGame(canvas, {onEvent}); g.start(); g.setInput({left, right, jump, fire});

const W = 1200, H = 600;                 // 原版 pygame 視窗大小（邏輯座標）
const X_DEFAULT = W * 15 / 100;          // 角色固定的 X
const Y_DEFAULT = H * 75 / 100;          // 地面
const Y_JUMP_MAX = H * 50 / 100;         // 跳躍最高點
const MAX_HP = 50;
const MAX_LEFT_SHOOT_TIME = 6;
const FPS = 30;                          // 原版 clock.tick(30)
const TYPE_BOMB = 1, TYPE_FLY = 2, TYPE_MAN = 3;
const DIR_RIGHT = 1, DIR_LEFT = 2;
const A = { STAND_R: 1, STAND_L: 2, RUN_R: 3, RUN_L: 4, JUMP_R: 5, JUMP_L: 6 };
const MOVE_STAND = 0, MOVE_RIGHT = 1, MOVE_LEFT = 2;
const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif';
const SCORE = { [TYPE_FLY]: 15, [TYPE_MAN]: 10, [TYPE_BOMB]: 5 };

const BASE = new URL('./assets/', import.meta.url).href;
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));   // 同 Python randint（含兩端）

const IMG_LIST = {
  map: 'map.jpg', back: 'game_back.jpg', again: 'again.png', start_n: 'start_n.png', start_s: 'start_s.png', head: 'head.png',
  leg_stand: ['leg_stand.png'], head_stand: ['head_stand_1.png', 'head_stand_2.png', 'head_stand_1_3.png'],
  leg_run: [1, 2, 3].map(i => `leg_run_${i}.png`), head_run: [1, 2, 3].map(i => `head_run_${i}.png`),
  leg_jump: [1, 2, 3, 4, 5].map(i => `leg_jum_${i}.png`), head_jump: [1, 2, 3, 4, 5].map(i => `head_jump_${i}.png`),
  head_shoot: [1, 2, 3, 4, 5, 6].map(i => `head_shoot_${i}.png`), bullet: [1, 2, 3, 4].map(i => `bullet_${i}.png`),
  bomb: ['bomb_1.png', 'bomb_2.png'], bomb2: Array.from({ length: 13 }, (_, i) => `bomb2_${i + 1}.png`),
  fly: Array.from({ length: 6 }, (_, i) => `fly_${i + 1}.png`), fly_die: Array.from({ length: 10 }, (_, i) => `fly_die_${i + 1}.png`),
  man: [1, 2, 3].map(i => `man_${i}.png`), man_die: Array.from({ length: 5 }, (_, i) => `man_die_${i + 1}.png`),
};
let IMG = null, imgPromise = null;
function loadImages() {
  if (imgPromise) return imgPromise;
  const one = f => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('圖片載入失敗：' + f)); im.src = BASE + f; });
  imgPromise = Promise.all(Object.entries(IMG_LIST).map(async ([k, v]) => [k, Array.isArray(v) ? await Promise.all(v.map(one)) : await one(v)]))
    .then(e => (IMG = Object.fromEntries(e)));
  return imgPromise;
}

// ---------- 子彈（bullet.py） ----------
class Bullet {
  constructor(type, x, y, dir) { this.type = type; this.x = x; this.y = y; this.dir = dir; this.yAcc = 0; this.effect = true; }
  speedX() { const s = this.dir === DIR_RIGHT ? 1 : -1; return (this.type === 1 ? 12 : 8) * s; }
  speedY() { if (this.yAcc !== 0) return this.yAcc; return this.type === 3 ? 6 : 0; }
  move() { this.x += this.speedX(); this.y += this.speedY(); }
  img() { return IMG.bullet[this.type - 1]; }
}

// ---------- 怪物（monster.py） ----------
class Monster {
  constructor(type, x) {
    this.type = type; this.die = false; this.sx = this.sy = this.ex = this.ey = 0;
    this.drawCount = 0; this.drawIndex = 0; this.dieLeft = Infinity; this.bullets = [];
    this.y = type === TYPE_FLY ? H * 50 / 100 - rnd(0, 99) : Y_DEFAULT;
    this.x = x;
  }
  frames() {
    if (this.type === TYPE_BOMB) return this.die ? IMG.bomb2 : IMG.bomb;
    if (this.type === TYPE_FLY) return this.die ? IMG.fly_die : IMG.fly;
    return this.die ? IMG.man_die : IMG.man;
  }
  // 原版把「算框」和「畫圖」寫在同一個 draw_anim；這裡拆成 update（每個邏輯幀）＋ render
  update() {
    const arr = this.frames();
    if (this.die && this.dieLeft === Infinity) this.dieLeft = arr.length;
    this.drawIndex %= arr.length;
    const bm = arr[this.drawIndex];
    let dx = this.x;
    if (this.die) { if (this.type === TYPE_BOMB) dx = this.x - 50; else if (this.type === TYPE_MAN) dx = this.x + 50; }
    this.sx = dx; this.sy = this.y - bm.height; this.ex = dx + bm.width; this.ey = this.sy + bm.height; this.bm = bm;
    this.drawCount++;
    if (this.drawCount >= (this.type === TYPE_MAN ? 10 : 8)) {
      if (!this.die && this.type === TYPE_MAN && this.drawIndex === 2) this.addBullet();
      if (!this.die && this.type === TYPE_FLY && this.drawIndex === arr.length - 1) this.addBullet();
      this.drawIndex++; this.drawCount = 0;
      if (this.die) this.dieLeft--;
    }
    this.updateBullets();
  }
  hurt(x, y) { return this.sx < x && x < this.ex && this.sy < y && y < this.ey; }
  addBullet() {
    const t = this.type === TYPE_FLY ? 3 : this.type === TYPE_MAN ? 2 : 0;
    if (!t) return;
    this.bullets.push(new Bullet(t, this.x, this.type === TYPE_FLY ? this.y - 30 : this.y - 60, DIR_LEFT));
  }
  shift(s) { this.x -= s; for (const b of this.bullets) b.x -= s; }
  updateBullets() {
    // 碰到地面也刪除（Python 版修過：無人機子彈斜飛會鑽進地底）
    this.bullets = this.bullets.filter(b => !(b.x <= 0 || b.x > W || b.y > Y_DEFAULT - 6));
    for (const b of this.bullets) b.move();
  }
  checkBullets(p) {
    for (const b of this.bullets) {
      if (!b.effect) continue;
      if (p.hurt(b.x, b.x, b.y, b.y)) { b.effect = false; p.hp -= 5; p.flash = 6; this.bullets = this.bullets.filter(x => x !== b); }
    }
  }
  render(ctx) {
    if (!this.bm) return;
    ctx.drawImage(this.bm, this.sx, this.sy);
    for (const b of this.bullets) ctx.drawImage(b.img(), b.x, b.y);
  }
}

// ---------- 角色（player.py） ----------
class Player {
  constructor() { this.reset(); }
  reset() {
    this.hp = MAX_HP; this.action = A.STAND_R; this.x = X_DEFAULT; this.y = Y_DEFAULT; this.bullets = [];
    this.move = MOVE_STAND; this.shootLeft = 0; this.jump = false; this.jumpMax = false; this.jumpStop = 0;
    this.iLeg = 0; this.iHead = 0; this.drawCount = 0; this.leg = null; this.head = null; this.flash = 0;
  }
  dir() { return this.action % 2 === 1 ? DIR_RIGHT : DIR_LEFT; }
  startJump() { if (this.jump) return; this.jump = true; this.jumpStop = 6; }
  addBullet() {
    const bx = this.dir() === DIR_RIGHT ? X_DEFAULT + 50 : X_DEFAULT - 50;
    this.bullets.push(new Bullet(1, bx, this.y - 60, this.dir()));
    this.shootLeft = MAX_LEFT_SHOOT_TIME;
  }
  setBulletYAcc(a) { for (const b of this.bullets) if (b.yAcc === 0) b.yAcc = a; }
  hurt(sx, ex, sy, ey) {
    if (!this.leg) return false;
    const px0 = X_DEFAULT, px1 = px0 + this.leg.width, py0 = this.y - this.leg.height - this.head.height + 10, py1 = this.y;
    return sx <= px1 && ex >= px0 && sy <= py1 && ey >= py0;
  }
  movePosition(game) {
    if (this.move === MOVE_RIGHT) {
      game.shiftAll(6); this.x += 6; if (!this.jump) this.action = A.RUN_R;
    } else if (this.move === MOVE_LEFT) {
      const s = this.x - 6 < X_DEFAULT ? -(this.x - X_DEFAULT) : -6;
      game.shiftAll(s); this.x = Math.max(X_DEFAULT, this.x - 6);
      if (!this.jump) this.action = A.RUN_L;
    } else if (this.action !== A.JUMP_R && this.action !== A.JUMP_L) {
      if (!this.jump) this.action = this.dir() === DIR_RIGHT ? A.STAND_R : A.STAND_L;
    }
  }
  logic(game) {
    if (this.jump) {
      const ja = this.dir() === DIR_RIGHT ? A.JUMP_R : A.JUMP_L;
      if (!this.jumpMax) {
        this.action = ja; this.y -= 8; this.setBulletYAcc(-2);
        if (this.y <= Y_JUMP_MAX) this.jumpMax = true;
      } else if (--this.jumpStop <= 0) {
        this.y += 8; this.setBulletYAcc(2);
        if (this.y >= Y_DEFAULT) { this.y = Y_DEFAULT; this.jump = false; this.jumpMax = false; this.action = this.dir() === DIR_RIGHT ? A.STAND_R : A.STAND_L; }
        else this.action = ja;
      }
    }
    this.movePosition(game);
    // 動畫幀（原版在 draw 裡推進）
    let legs, heads;
    if (this.action === A.STAND_R || this.action === A.STAND_L) { legs = IMG.leg_stand; heads = IMG.head_stand; }
    else if (this.action === A.RUN_R || this.action === A.RUN_L) { legs = IMG.leg_run; heads = IMG.head_run; }
    else { legs = IMG.leg_jump; heads = IMG.head_jump; }
    const shooting = this.shootLeft > 0;
    if (shooting) { heads = IMG.head_shoot; this.iHead = MAX_LEFT_SHOOT_TIME - this.shootLeft; this.shootLeft--; }
    this.iLeg %= legs.length; this.iHead %= heads.length;
    this.leg = legs[this.iLeg]; this.head = heads[this.iHead];
    if (++this.drawCount >= 4) { this.iLeg++; if (this.shootLeft <= 0) this.iHead++; this.drawCount = 0; }
    // 子彈：出界、碰到地面、飛出上緣就刪（Python 版修過）
    this.bullets = this.bullets.filter(b => !(b.x < 0 || b.x > W || b.y > Y_DEFAULT - 8 || b.y < -20));
    for (const b of this.bullets) b.move();
    if (this.flash > 0) this.flash--;
  }
  render(ctx) {
    if (!this.leg) return;
    const flip = this.dir() === DIR_LEFT, x = X_DEFAULT;
    const ly = this.y - this.leg.height, hy = ly - this.head.height + 10;
    ctx.save();
    if (this.flash % 2 === 1) ctx.globalAlpha = 0.45;   // 被打中時閃爍
    if (flip) {
      ctx.translate(x + this.leg.width / 2, 0); ctx.scale(-1, 1);
      ctx.drawImage(this.leg, -this.leg.width / 2, ly); ctx.drawImage(this.head, -this.leg.width / 2 - 8, hy);
    } else { ctx.drawImage(this.leg, x, ly); ctx.drawImage(this.head, x - 8, hy); }
    ctx.restore();
    for (const b of this.bullets) {
      const im = b.img();
      if (b.dir === DIR_LEFT) { ctx.save(); ctx.translate(b.x + im.width, b.y); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0); ctx.restore(); }
      else ctx.drawImage(im, b.x, b.y);
    }
  }
}

// ---------- 音效（make_assets.py 產生的原創音效） ----------
class Sfx {
  constructor(on) { this.on = on; this.ctx = null; this.buf = {}; }
  unlock() {
    if (!this.on || this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC();
      for (const n of ['shot', 'bomb', 'oh']) fetch(BASE + n + '.wav').then(r => r.arrayBuffer()).then(a => this.ctx.decodeAudioData(a)).then(b => (this.buf[n] = b)).catch(() => {});
    } catch (e) { this.ctx = null; }
  }
  play(n, vol = 0.5) {
    if (!this.ctx || !this.buf[n]) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); g.gain.value = vol; s.buffer = this.buf[n]; s.connect(g).connect(this.ctx.destination); s.start();
  }
}

// ---------- 遊戲本體 ----------
export function createGame(canvas, opts = {}) {
  const ctx = canvas.getContext('2d');
  const onEvent = opts.onEvent || (() => {});
  const sfx = new Sfx(opts.sound !== false);
  const player = new Player();
  let monsters = [], dying = [], scene = 'title', score = 0, frame = 0, playFrames = 0;
  let input = { left: false, right: false, jump: false, fire: false }, prev = { jump: false, fire: false };
  let kb = { left: false, right: false, jump: false, fire: false };
  let ui = 1, running = false, raf = 0, last = 0, acc = 0, hoverBtn = false, deadAt = 0, ready = false;

  // 畫布：維持 2:1、依 devicePixelRatio 畫清楚
  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const cw = Math.max(1, Math.round(r.width * dpr)), ch = Math.max(1, Math.round(r.width / 2 * dpr));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    if (!canvas.style.aspectRatio) canvas.style.aspectRatio = '2 / 1';
    ui = Math.min(1.9, Math.max(1, 640 / Math.max(1, r.width)));   // 手機上畫布很小 → 介面文字放大，仍看得清楚
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(canvas); else window.addEventListener('resize', resize);

  const btn = () => { const b = IMG.again; return { x: (W - b.width) / 2, y: (H - b.height) / 2 + 40, w: b.width, h: b.height }; };
  const toLogical = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; };
  const onBtn = p => { if (!IMG) return false; const b = btn(); return p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h; };

  function startPlay() {
    if (scene === 'title') { scene = 'play'; onEvent('start', { revive: false }); }
    else if (scene === 'dead') {
      if (performance.now() - deadAt < 700) return;   // 剛死亡時「開火」還按著，不要立刻復活
      player.hp = MAX_HP; player.flash = 0; scene = 'play';
      for (const m of monsters) m.bullets = [];       // 原地復活：清掉飛行中的敵彈，給一點喘息
      onEvent('start', { revive: true });
    }
  }
  canvas.addEventListener('pointerdown', e => {
    sfx.unlock();
    if (scene !== 'play') { e.preventDefault(); startPlay(); }
  });
  canvas.addEventListener('pointermove', e => { hoverBtn = onBtn(toLogical(e)); canvas.style.cursor = scene !== 'play' && hoverBtn ? 'pointer' : 'default'; });

  // 鍵盤：← → / A D 移動，↑ / W / 空白 跳，J / K / Enter 開火
  const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'jump', KeyW: 'jump', Space: 'jump', KeyJ: 'fire', KeyK: 'fire', Enter: 'fire' };
  const kd = e => { const k = KEYS[e.code]; if (!k || !running) return; if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; e.preventDefault(); sfx.unlock(); kb[k] = true; };
  const ku = e => { const k = KEYS[e.code]; if (!k) return; kb[k] = false; };
  if (opts.keyboard !== false) { window.addEventListener('keydown', kd); window.addEventListener('keyup', ku); }

  function shiftAll(s) {
    for (const m of monsters) m.shift(s);
    for (const m of dying) m.shift(s);
    monsters = monsters.filter(m => m.x >= 0); dying = dying.filter(m => m.x >= 0);
    for (const b of player.bullets) b.x -= s;
  }
  const game = { shiftAll };

  // 生怪：原版「少於 3~5 隻就補一隻、X 在畫面右側 900~1500 隨機」；手勢版開局只放 2 隻、慢慢加到原版數量，並保持 260 以上間距
  function generate() {
    const sec = playFrames / FPS;
    const cap = sec < 20 ? 2 : sec < 45 ? 3 : 3 + rnd(0, 2);
    if (monsters.length >= cap) return;
    const type = rnd(1, 3);
    for (let t = 0; t < 6; t++) {
      const x = W + rnd(0, W >> 1) - (W >> 2);
      if (monsters.every(m => Math.abs(m.x - x) > 260)) { monsters.push(new Monster(type, x)); return; }
    }
  }
  function checkMonsters() {
    const dead = [];
    for (const m of monsters) {
      if (m.type === TYPE_BOMB) {
        if (player.hurt(m.x, m.ex, m.sy, m.ey)) { m.die = true; sfx.play('bomb'); dead.push(m); player.hp -= 10; player.flash = 8; }
        continue;
      }
      for (const b of player.bullets) {
        if (!b.effect) continue;
        if (m.hurt(b.x, b.y)) {
          b.effect = false; m.die = true; sfx.play(m.type === TYPE_FLY ? 'bomb' : 'oh'); dead.push(m);
          player.bullets = player.bullets.filter(x => x !== b);
          score += SCORE[m.type]; onEvent('score', { score, kill: m.type === TYPE_FLY ? '無人機' : '機器人兵' });
          break;
        }
      }
      m.checkBullets(player);
    }
    // 炸彈也可以用子彈引爆（原版沒有；手勢跳躍慢，給玩家另一種解法）
    for (const m of monsters) {
      if (m.type !== TYPE_BOMB || m.die) continue;
      for (const b of player.bullets) if (b.effect && b.x + 18 > m.sx && b.x < m.ex && b.y + 8 > m.sy - 30) {
        b.effect = false; m.die = true; sfx.play('bomb'); dead.push(m); player.bullets = player.bullets.filter(x => x !== b);
        score += SCORE[TYPE_BOMB]; onEvent('score', { score, kill: '地雷' }); break;
      }
    }
    if (dead.length) { monsters = monsters.filter(m => !dead.includes(m)); dying.push(...dead); }
  }

  function step() {
    frame++;
    const inp = { left: input.left || kb.left, right: input.right || kb.right, jump: input.jump || kb.jump, fire: input.fire || kb.fire };
    const jumpEdge = inp.jump && !prev.jump, fireEdge = inp.fire && !prev.fire;
    prev = { jump: inp.jump, fire: inp.fire };
    if (scene !== 'play') { if (fireEdge || jumpEdge) startPlay(); return; }
    playFrames++;
    player.move = inp.right && !inp.left ? MOVE_RIGHT : inp.left && !inp.right ? MOVE_LEFT : MOVE_STAND;
    if (inp.left && !inp.right && player.dir() === DIR_RIGHT && !player.jump) player.action = A.STAND_L;
    if (inp.right && !inp.left && player.dir() === DIR_LEFT && !player.jump) player.action = A.STAND_R;
    if (jumpEdge) player.startJump();
    // 開火：按一下射一發；按住則每 8 幀自動連發（手勢「持續比著」就會連射）
    if (inp.fire && player.shootLeft <= 0 && (fireEdge || frame % 8 === 0)) { player.addBullet(); sfx.play('shot', 0.35); }
    generate();
    player.logic(game);
    for (const m of monsters) m.update();
    for (const m of dying) m.update();
    dying = dying.filter(m => m.dieLeft > 0);
    checkMonsters();
    if (player.hp <= 0) { player.hp = 0; scene = 'dead'; deadAt = performance.now(); onEvent('dead', { score }); }
  }

  function drawMap() {
    const map = IMG.map, mw = map.width;
    let off = ((player.x - X_DEFAULT) % mw + mw) % mw;   // 地圖循環捲動（原版 blit 拼接）
    ctx.drawImage(map, off, 0, mw - off, H, 0, 0, mw - off, H);
    let drawn = mw - off;
    while (drawn < W) { const w = Math.min(mw, W - drawn); ctx.drawImage(map, 0, 0, w, H, drawn, 0, w, H); drawn += w; }
  }
  function text(t, x, y, size, color, align = 'left', weight = 700, stroke = null) {
    ctx.font = `${weight} ${size}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
    if (stroke) { ctx.lineWidth = size / 6; ctx.strokeStyle = stroke; ctx.lineJoin = 'round'; ctx.strokeText(t, x, y); }
    ctx.fillStyle = color; ctx.fillText(t, x, y);
  }
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function fitText(t, x, y, size, color, align, weight, stroke) {   // 說明文字：手機放大、但不超出畫面
    ctx.font = `${weight} ${size * ui}px ${FONT}`; const w = ctx.measureText(t).width; const s = w > W - 40 ? size * ui * (W - 40) / w : size * ui;
    text(t, x, y, s, color, align, weight, stroke);
  }
  function hud() {
    ctx.save(); ctx.scale(ui, ui); ctx.fillStyle = 'rgba(10,14,20,.55)'; roundRect(10, 10, 330, 74, 14); ctx.fill();
    ctx.translate(18 + 56, 16); ctx.scale(-1, 1); ctx.drawImage(IMG.head, 0, 0, 56, 56); ctx.restore();
    ctx.save(); ctx.scale(ui, ui); text('突擊隊員', 84, 30, 22, '#fff');
    const bw = 230, f = Math.max(0, player.hp) / MAX_HP;
    ctx.fillStyle = 'rgba(255,255,255,.18)'; roundRect(84, 50, bw, 18, 9); ctx.fill();
    ctx.fillStyle = f > 0.5 ? '#4ade80' : f > 0.25 ? '#fbbf24' : '#f87171'; if (f > 0) { roundRect(84, 50, Math.max(18, bw * f), 18, 9); ctx.fill(); }
    text(`HP ${Math.max(0, player.hp)}`, 84 + bw / 2, 59.5, 14, '#0b0f14', 'center'); ctx.restore();
    ctx.save(); ctx.translate(W, 0); ctx.scale(ui, ui); ctx.translate(-W, 0); ctx.fillStyle = 'rgba(10,14,20,.55)'; roundRect(W - 210, 10, 200, 56, 14); ctx.fill();
    text('分數', W - 192, 38, 20, '#cbd5e1'); text(String(score), W - 26, 38, 32, '#fde047', 'right', 800); ctx.restore();
  }
  function render() {
    resize();
    const sx = canvas.width / W, sy = canvas.height / H;
    ctx.setTransform(sx, 0, 0, sy, 0, 0); ctx.imageSmoothingEnabled = true;
    if (!IMG) { ctx.fillStyle = '#0b1210'; ctx.fillRect(0, 0, W, H); text('載入中…', W / 2, H / 2, 36, '#fff', 'center'); return; }
    if (scene === 'title') {
      drawMap();
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(0, 0, W, H);
      text('叢林突擊', W / 2, 150, 96, '#fff', 'center', 900, '#14532d');
      fitText('第 20 章 pygame 遊戲｜網頁版', W / 2, 228 + 10 * (ui - 1), 24, '#e2e8f0', 'center', 600, 'rgba(0,0,0,.6)');
      const b = btn(); ctx.drawImage(hoverBtn || Math.floor(frame / 15) % 2 ? IMG.start_s : IMG.start_n, b.x, b.y);
      fitText(opts.hint || '點按鈕或「開火」開始　｜　鍵盤：← → 移動　↑／空白 跳　J 開火', W / 2, b.y + b.h + 50 * ui, 22, '#f8fafc', 'center', 600, 'rgba(0,0,0,.65)');
    } else {
      drawMap();
      for (const m of monsters) m.render(ctx);
      for (const m of dying) m.render(ctx);
      player.render(ctx);
      hud();
      if (scene === 'dead') {
        ctx.globalAlpha = 0.92; ctx.drawImage(IMG.back, 0, 0, W, H); ctx.globalAlpha = 1;
        text('任務失敗', W / 2, 150, 80, '#fff', 'center', 900, '#7f1d1d');
        fitText(`本局分數 ${score}`, W / 2, 228 + 10 * (ui - 1), 30, '#fde047', 'center', 700, 'rgba(0,0,0,.6)');
        const b = btn(); ctx.drawImage(IMG.again, b.x, b.y);
        fitText('點按鈕或「開火」原地復活（分數保留）', W / 2, b.y + b.h + 50 * ui, 22, '#f8fafc', 'center', 600, 'rgba(0,0,0,.65)');
      }
    }
  }

  function loop(t) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (!ready) { render(); return; }
    if (!last) last = t;
    acc += Math.min(250, t - last); last = t;
    const dt = 1000 / FPS;
    let n = 0;
    while (acc >= dt && n < 5) { step(); acc -= dt; n++; }
    if (n === 5) acc = 0;
    render();
  }
  const onVis = () => { if (document.hidden) { last = 0; acc = 0; } };
  document.addEventListener('visibilitychange', onVis);
  loadImages().then(() => { ready = true; render(); }).catch(e => { console.error(e); });

  return {
    start() { if (running) return; running = true; last = 0; acc = 0; raf = requestAnimationFrame(loop); },
    stop() { running = false; cancelAnimationFrame(raf); kb = { left: false, right: false, jump: false, fire: false }; },
    reset() { player.reset(); monsters = []; dying = []; score = 0; playFrames = 0; scene = 'title'; prev = { jump: false, fire: false }; render(); },
    setInput(o = {}) { input = { left: !!o.left, right: !!o.right, jump: !!o.jump, fire: !!o.fire }; },
    state() { return { scene, score, hp: Math.max(0, player.hp) }; },
    destroy() {
      this.stop(); if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); document.removeEventListener('visibilitychange', onVis);
    },
  };
}
