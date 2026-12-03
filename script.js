/* =====================================================================
   BRICK BREAKER — script.js
   ---------------------------------------------------------------------
   What this file does (top to bottom):
     1. Settings, level layouts + small helpers (storage, sound, vibration)
     2. Game state (paddle, balls, bricks, power-ups, score)
     3. Building a level from the text layouts
     4. Physics: one call to step(dt) moves everything forward in time
     5. Drawing the field on the <canvas>
     6. Input: mouse, touch (drag) and keyboard
     7. Overlay card, HUD, scoreboard, buttons, and start-up

   Coordinates: the field is a fixed "logical" size of 480 x 600 units.
   The canvas is scaled to fit the screen, so the same numbers work on
   a phone and on a desktop.
   ===================================================================== */
(() => {
  'use strict';

  /* ---------------------------------------------------------------
     1. SETTINGS
     --------------------------------------------------------------- */
  const W = 480, H = 600;            // logical field size
  const PAD_H = 12, PAD_Y = H - 44;  // paddle thickness and its fixed height on the field
  const PAD_W = 84, PAD_W_WIDE = 130;// normal paddle width, and width while the "wide" power-up is active
  const BALL_R = 7;                  // ball radius
  const PAD_MAX_SPEED = 2200;        // how fast the paddle can chase your finger/mouse (units/second)
  const KEY_SPEED = 560;             // paddle speed while a keyboard key is held
  const MAX_BALLS = 5;               // multi-ball never creates more than this many balls
  const MAX_ANGLE = 1.05;            // max bounce angle from straight up (radians, ~60°) at the paddle edge
  const MAX_SPEED = 720;             // ball speed never goes above this
  const POWER_CHANCE = 0.18;         // chance that a destroyed brick drops a power-up
  const WIDE_S = 12, SLOW_S = 10;    // how long the wide / slow power-ups last (seconds)

  // Brick grid: 8 columns. Position of brick (col,row) is worked out from these numbers.
  const COLS = 8, BRICK_W = 54, BRICK_H = 20, GAP = 4, LEFT = 10, TOP = 64;

  // Difficulty: starting lives and starting ball speed (units/second). Speed also rises a little each level.
  const DIFFS = {
    easy:   { lives: 5, speed: 300 },
    normal: { lives: 3, speed: 360 },
    hard:   { lives: 2, speed: 430 }
  };
  const LEVEL_SPEED_BONUS = 22;      // extra ball speed per level

  // LEVELS: each row of text is one row of bricks, 8 characters wide.
  //   '.' = empty space,  '1' / '2' / '3' = a brick that needs that many hits to break.
  // Add your own level by adding another array (and it will be used automatically).
  const LEVELS = [
    ['11111111', '11111111', '11111111', '11111111'],
    ['1.1.1.1.', '.2.2.2.2', '1.1.1.1.', '.2.2.2.2', '11111111'],
    ['...22...', '..2222..', '.222222.', '22222222', '11111111'],
    ['33333333', '22222222', '1.1111.1', '11111111', '1......1'],
    ['3.3.3.3.', '22222222', '3.3.3.3.', '22222222', '11111111', '3......3']
  ];

  // Brick colours by how many hits are left. Power-up looks are defined in POWERS.
  const BRICK_COL = { 1: '#22d3ee', 2: '#facc15', 3: '#ff3d9a' };   // neon cyan / yellow / hot pink
  const POWERS = {
    wide:  { letter: 'W', color: '#8b5cf6', weight: 30 },  // paddle gets wider
    multi: { letter: 'M', color: '#ffa94d', weight: 25 },  // ball splits into three
    slow:  { letter: 'S', color: '#4ade80', weight: 25 },  // ball slows down for a while
    life:  { letter: '+', color: '#ff8fc8', weight: 10 }   // extra life
  };
  const COL = { field: '#0a0320', paddle: '#f3ecff', ball: '#ffffff', text: '#e0d4ff' };

  /* ---------------------------------------------------------------
     Tiny helpers
     --------------------------------------------------------------- */
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Safe localStorage wrapper: private browsing or blocked storage must never break the game.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };

  // Build a DOM element in one line: el('div','cls','text').
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* ---------------------------------------------------------------
     SOUND — made with the Web Audio API (no sound files needed).
     The AudioContext is created lazily on the first tap/click, because
     browsers only allow audio after a user gesture.
     --------------------------------------------------------------- */
  let actx = null;
  let soundOn = true;
  function audio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  // Play one short beep: freq (Hz), dur (s), options for wave type, volume, delay and pitch slide.
  function tone(freq, dur, o = {}) {
    if (!soundOn) return;
    const a = audio(); if (!a) return;
    const t0 = a.currentTime + (o.delay || 0);
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.08, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(a.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  const sfx = {
    paddle() { tone(300, 0.06, { vol: 0.09 }); },
    wall()   { tone(190, 0.05, { type: 'triangle', vol: 0.07 }); },
    brick(hp) { tone(520 + hp * 90, 0.07, { type: 'square', vol: 0.07 }); },   // higher pitch for tougher bricks
    crack()  { tone(260, 0.05, { type: 'square', vol: 0.06 }); },               // brick hit but not broken yet
    power()  { [600, 800, 1000].forEach((f, i) => tone(f, 0.08, { type: 'sine', delay: i * 0.06, vol: 0.09 })); },
    lose()   { tone(300, 0.35, { type: 'sawtooth', vol: 0.08, slide: 80 }); },
    launch() { tone(440, 0.08, { type: 'sine', vol: 0.09 }); },
    clear()  { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, { type: 'triangle', delay: i * 0.1, vol: 0.1 })); },
    over()   { [330, 262, 196].forEach((f, i) => tone(f, 0.2, { type: 'triangle', delay: i * 0.14, vol: 0.09 })); }
  };
  // Short vibration on phones that support it (ignored elsewhere).
  const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };
  // Unlock audio on the very first touch/click.
  document.addEventListener('pointerdown', () => audio(), { once: true });

  /* ---------------------------------------------------------------
     Saved data: your choices (difficulty, sound) and the scoreboard.
     --------------------------------------------------------------- */
  const prefs = Object.assign({ diff: 'normal', sound: true }, store.get('brick-prefs', {}));
  const data  = Object.assign({ best: 0, games: 0, bestLevel: 0 }, store.get('brick-data', {}));
  if (!DIFFS[prefs.diff]) prefs.diff = 'normal';
  soundOn = prefs.sound !== false;
  const savePrefs = () => store.set('brick-prefs', prefs);
  const saveData  = () => store.set('brick-data', data);

  /* ---------------------------------------------------------------
     2. GAME STATE
     status: 'ready' (before start) · 'serve' (ball sitting on the paddle, waiting for launch)
             'playing' · 'paused' · 'clear' (level finished) · 'over' (out of lives) · 'won' (all levels done)
     --------------------------------------------------------------- */
  const S = {
    status: 'ready',
    score: 0, level: 1, lives: 3,
    baseSpeed: 360,                         // ball speed right now (rises as bricks break)
    paddle: { x: W / 2, target: W / 2 },    // x = centre of the paddle
    balls: [],                              // each: {x, y, vx, vy}
    bricks: [],                             // each: {x, y, hp, max}
    drops: [],                              // falling power-up capsules: {x, y, type}
    fx: { wide: 0, slow: 0 },               // seconds left on each timed power-up
    parts: [],                              // little spark particles
    popups: [],                             // floating "+10" texts
    shake: 0,
    pausedFrom: 'playing'
  };
  const keys = { dir: 0 };                  // keyboard direction: -1 left, 0 none, 1 right

  const padW = () => (S.fx.wide > 0 ? PAD_W_WIDE : PAD_W);          // current paddle width
  const diff = () => DIFFS[prefs.diff];

  /* ---------------------------------------------------------------
     3. BUILDING A LEVEL
     --------------------------------------------------------------- */
  function buildBricks(levelNum) {
    // Levels beyond the list repeat the last layout (keeps the game safe if you change LEVELS).
    const layout = LEVELS[Math.min(levelNum, LEVELS.length) - 1];
    const out = [];
    layout.forEach((row, r) => {
      for (let c = 0; c < COLS; c++) {
        const hp = Number(row[c]) || 0;          // '.' becomes 0 = no brick
        if (hp > 0) out.push({ x: LEFT + c * (BRICK_W + GAP), y: TOP + r * (BRICK_H + GAP), hp, max: hp });
      }
    });
    return out;
  }

  // Set up a level: new bricks, ball back on the paddle, power-ups cleared.
  function loadLevel(n) {
    S.level = n;
    S.bricks = buildBricks(n);
    S.drops.length = 0;
    S.fx.wide = S.fx.slow = 0;
    S.baseSpeed = Math.min(MAX_SPEED - 60, diff().speed + (n - 1) * LEVEL_SPEED_BONUS);
    prepareServe();
  }

  // Put one ball on the paddle and wait for the player to launch it.
  function prepareServe() {
    S.status = 'serve';
    S.balls = [{ x: S.paddle.x, y: PAD_Y - BALL_R - 1, vx: 0, vy: 0 }];
    S.fx.slow = 0;
    hideOverlay(); updateHud(); updateButtons(); draw();
  }

  // Launch the ball up from the paddle at a slight random angle.
  function launch() {
    if (S.status !== 'serve') return;
    const b = S.balls[0], a = rnd(-0.35, 0.35);
    b.vx = Math.sin(a) * S.baseSpeed;
    b.vy = -Math.cos(a) * S.baseSpeed;
    S.status = 'playing';
    sfx.launch();
    updateButtons(); startLoop();
  }

  /* ---------------------------------------------------------------
     4. PHYSICS
     --------------------------------------------------------------- */
  // Burst of sparks at (x,y) in a colour.
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(40, 200);
      S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rnd(0.25, 0.55), max: 0.55, color });
    }
  }

  // Keep a ball at the right speed, and never let it travel almost perfectly sideways (boring + endless).
  function normalize(b, speed) {
    const sp = Math.hypot(b.vx, b.vy) || speed;
    let vx = b.vx / sp, vy = b.vy / sp;                  // direction as a unit vector
    const minVy = 0.28;                                  // smallest allowed vertical share
    if (Math.abs(vy) < minVy) {
      vy = (vy < 0 ? -1 : 1) * minVy;
      vx = (vx < 0 ? -1 : 1) * Math.sqrt(1 - minVy * minVy);
    }
    b.vx = vx * speed; b.vy = vy * speed;
  }

  // Choose a power-up type at random using the weights in POWERS.
  function pickPower() {
    const total = Object.values(POWERS).reduce((s, p) => s + p.weight, 0);
    let r = Math.random() * total;
    for (const [k, p] of Object.entries(POWERS)) { if ((r -= p.weight) < 0) return k; }
    return 'wide';
  }

  // Add points and show a little floating number.
  function addScore(n, x, y) {
    S.score += n;
    S.popups.push({ x, y, text: '+' + n, life: 0.7 });
    updateHud();
  }

  // A ball hit a brick (index i). Damage it; break it if it has no hits left.
  function hitBrick(i) {
    const br = S.bricks[i];
    br.hp--;
    S.baseSpeed = Math.min(MAX_SPEED - 60, S.baseSpeed + 1.5);     // the ball creeps faster as you smash bricks
    if (br.hp > 0) { sfx.crack(); burst(br.x + BRICK_W / 2, br.y + BRICK_H / 2, BRICK_COL[br.hp], 3); return; }
    // Brick destroyed.
    S.bricks.splice(i, 1);
    sfx.brick(br.max); buzz(8);
    burst(br.x + BRICK_W / 2, br.y + BRICK_H / 2, BRICK_COL[br.max], 10);
    addScore(10 * br.max, br.x + BRICK_W / 2, br.y);
    if (Math.random() < POWER_CHANCE) S.drops.push({ x: br.x + BRICK_W / 2, y: br.y + BRICK_H / 2, type: pickPower() });
  }

  // Apply a caught power-up.
  function applyPower(type) {
    sfx.power(); buzz(15);
    if (type === 'wide') S.fx.wide = WIDE_S;
    else if (type === 'slow') S.fx.slow = SLOW_S;
    else if (type === 'life') { S.lives++; updateHud(); }
    else if (type === 'multi') {
      // Split: every ball spawns two more, aimed a little left and right of it (up to MAX_BALLS total).
      const copy = S.balls.slice();
      for (const b of copy) {
        for (const turn of [-0.45, 0.45]) {
          if (S.balls.length >= MAX_BALLS) break;
          const sp = Math.hypot(b.vx, b.vy) || S.baseSpeed, a = Math.atan2(b.vy, b.vx) + turn;
          S.balls.push({ x: b.x, y: b.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
        }
      }
    }
    S.popups.push({ x: S.paddle.x, y: PAD_Y - 14, text: { wide: 'WIDE!', multi: 'MULTI!', slow: 'SLOW', life: '+1 LIFE' }[type], life: 0.9 });
  }

  // Move one ball forward by dt seconds. Returns false if it fell off the bottom.
  function moveBall(b, dt) {
    const scale = S.fx.slow > 0 ? 0.7 : 1;                         // slow power-up
    const pw = padW(), px = S.paddle.x - pw / 2;
    // Split into small sub-steps so a fast ball can never skip through a brick or the paddle.
    const dist = Math.hypot(b.vx, b.vy) * scale * dt;
    const n = Math.max(1, Math.ceil(dist / 3));
    const h = dt * scale / n;
    for (let i = 0; i < n; i++) {
      b.x += b.vx * h; b.y += b.vy * h;

      // Side walls and ceiling.
      if (b.x - BALL_R < 0)  { b.x = BALL_R;     b.vx = Math.abs(b.vx);  sfx.wall(); }
      if (b.x + BALL_R > W)  { b.x = W - BALL_R; b.vx = -Math.abs(b.vx); sfx.wall(); }
      if (b.y - BALL_R < 0)  { b.y = BALL_R;     b.vy = Math.abs(b.vy);  sfx.wall(); }

      // Paddle (only while the ball is moving down). Where it lands sets the bounce angle.
      if (b.vy > 0 && b.y + BALL_R >= PAD_Y && b.y - BALL_R <= PAD_Y + PAD_H && b.x >= px - BALL_R && b.x <= px + pw + BALL_R) {
        const off = clamp((b.x - S.paddle.x) / (pw / 2), -1, 1);   // -1 left edge … 0 middle … 1 right edge
        const a = off * MAX_ANGLE;
        b.vx = Math.sin(a) * S.baseSpeed;
        b.vy = -Math.cos(a) * S.baseSpeed;
        b.y = PAD_Y - BALL_R;                                      // pop out so it can't hit twice
        sfx.paddle(); buzz(6);
      }

      // Bricks: find the first one the ball overlaps, bounce off it, and stop checking this sub-step.
      for (let k = 0; k < S.bricks.length; k++) {
        const br = S.bricks[k];
        const cx = clamp(b.x, br.x, br.x + BRICK_W), cy = clamp(b.y, br.y, br.y + BRICK_H);
        const dx = b.x - cx, dy = b.y - cy;
        if (dx * dx + dy * dy > BALL_R * BALL_R) continue;
        // Hit from the side (left/right) or from above/below? Compare how far the ball centre is from the brick centre.
        const ox = (BRICK_W / 2 + BALL_R) - Math.abs(b.x - (br.x + BRICK_W / 2));
        const oy = (BRICK_H / 2 + BALL_R) - Math.abs(b.y - (br.y + BRICK_H / 2));
        if (ox < oy) { b.vx = (b.x < br.x + BRICK_W / 2 ? -1 : 1) * Math.abs(b.vx); b.x += (b.x < br.x + BRICK_W / 2 ? -ox : ox); }
        else         { b.vy = (b.y < br.y + BRICK_H / 2 ? -1 : 1) * Math.abs(b.vy); b.y += (b.y < br.y + BRICK_H / 2 ? -oy : oy); }
        hitBrick(k);
        break;
      }
    }
    return b.y - BALL_R <= H;
  }

  // Advance the game by dt seconds. Called ~60 times per second while playing.
  function step(dt) {
    // Paddle: the keyboard moves its target, then the paddle follows the target.
    if (keys.dir) S.paddle.target = clamp(S.paddle.target + keys.dir * KEY_SPEED * dt, 0, W);
    const half = padW() / 2;
    const want = clamp(S.paddle.target, half, W - half);
    const d = want - S.paddle.x, mx = PAD_MAX_SPEED * dt;
    S.paddle.x = clamp(S.paddle.x + (Math.abs(d) <= mx ? d : Math.sign(d) * mx), half, W - half);

    if (S.status === 'serve') {                                   // ball rides on the paddle until launched
      S.balls[0].x = S.paddle.x;
      return;
    }
    if (S.status !== 'playing') return;

    // Timed power-ups count down.
    if (S.fx.wide > 0) S.fx.wide = Math.max(0, S.fx.wide - dt);
    if (S.fx.slow > 0) S.fx.slow = Math.max(0, S.fx.slow - dt);

    // Balls. Remove any that fell out; if none are left the player loses a life.
    for (let i = S.balls.length - 1; i >= 0; i--) {
      if (!moveBall(S.balls[i], dt)) S.balls.splice(i, 1);
      else normalize(S.balls[i], Math.max(60, Math.hypot(S.balls[i].vx, S.balls[i].vy)));
    }
    // Level cleared? (check right after balls move, before anything else changes)
    if (S.bricks.length === 0) { levelCleared(); return; }
    if (S.balls.length === 0) { loseLife(); return; }

    // Falling power-up capsules: move down, caught by the paddle, or lost off the bottom.
    for (let i = S.drops.length - 1; i >= 0; i--) {
      const p = S.drops[i];
      p.y += 130 * dt;
      const pw = padW();
      if (p.y + 10 >= PAD_Y && p.y - 10 <= PAD_Y + PAD_H && Math.abs(p.x - S.paddle.x) <= pw / 2 + 10) { applyPower(p.type); S.drops.splice(i, 1); }
      else if (p.y - 12 > H) S.drops.splice(i, 1);
    }
  }

  // Particles, popups and screen shake keep animating in every state (cheap).
  function stepFx(dt) {
    for (let i = S.parts.length - 1; i >= 0; i--) {
      const p = S.parts[i];
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life <= 0) S.parts.splice(i, 1);
    }
    for (let i = S.popups.length - 1; i >= 0; i--) {
      const p = S.popups[i];
      p.life -= dt; p.y -= 30 * dt;
      if (p.life <= 0) S.popups.splice(i, 1);
    }
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt);
  }

  /* ---------------------------------------------------------------
     Game flow: losing a life, clearing a level, finishing the game
     --------------------------------------------------------------- */
  function loseLife() {
    S.lives--;
    S.shake = 0.25; sfx.lose(); buzz(60);
    S.drops.length = 0;
    updateHud();
    if (S.lives <= 0) { finishGame(false); return; }
    prepareServe();
  }

  function levelCleared() {
    S.balls.length = 0;
    S.drops.length = 0;
    sfx.clear();
    if (S.level > data.bestLevel) { data.bestLevel = S.level; saveData(); }
    if (S.level >= LEVELS.length) { finishGame(true); return; }
    S.status = 'clear';
    updateButtons(); updateHud();
    showOverlay('Level ' + S.level + ' cleared! 🎉', ['Score: ' + S.score], [{ label: 'Next level', fn: nextLevel }]);
  }

  function nextLevel() {
    if (S.status !== 'clear') return;
    loadLevel(S.level + 1);
    startLoop();
  }

  // The run is over (won = true when every level was cleared). Save the score and show the result card.
  function finishGame(won) {
    S.status = won ? 'won' : 'over';
    if (won) S.score += S.lives * 50;                              // bonus for lives you kept
    data.games++;
    const newBest = S.score > data.best;
    if (newBest) data.best = S.score;
    saveData();
    won ? sfx.clear() : sfx.over();
    updateHud(); updateStats(); updateButtons();
    showOverlay(won ? 'You cleared them all! 🏆' : 'Game over', [
      'Score: ' + S.score + (newBest ? ' — new best!' : ''),
      won ? 'Bonus: 50 points for each life left.' : 'You reached level ' + S.level + '.'
    ], [{ label: 'Play again', fn: () => newGame(true) }]);
    startLoop();                                                   // lets the last sparks finish
  }

  /* ---------------------------------------------------------------
     5. DRAWING
     The canvas is resized to fit its wrapper, and scaled by devicePixelRatio
     so lines stay crisp on retina/phone screens. In tests (no canvas support) ctx is null and we skip drawing.
     --------------------------------------------------------------- */
  const canvas = $('board');
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  let scale = 1;       // canvas pixels per logical unit

  function resize() {
    const wrap = $('boardWrap');
    const cssW = wrap.clientWidth || 480;
    const cssH = Math.round(cssW * H / W);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = canvas.width / W;
    draw();
  }

  // Filled rounded rectangle helper (uses the current fillStyle).
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COL.field; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (S.shake > 0) ctx.translate(rnd(-3, 3) * (S.shake / 0.25), rnd(-3, 3) * (S.shake / 0.25));

    // Bricks: colour shows how many hits are left; a lighter strip on top gives a 3-D look.
    for (const br of S.bricks) {
      ctx.fillStyle = BRICK_COL[br.hp]; roundRect(br.x, br.y, BRICK_W, BRICK_H, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; roundRect(br.x + 3, br.y + 2, BRICK_W - 6, 4, 2);
    }

    // Falling power-up capsules.
    ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of S.drops) {
      const def = POWERS[p.type];
      ctx.fillStyle = def.color; roundRect(p.x - 14, p.y - 10, 28, 20, 10);
      ctx.fillStyle = '#0b1220'; ctx.fillText(def.letter, p.x, p.y + 1);
    }

    // Paddle (glows blue while "wide" is active).
    const pw = padW();
    ctx.fillStyle = S.fx.wide > 0 ? '#c4b5fd' : COL.paddle;
    roundRect(S.paddle.x - pw / 2, PAD_Y, pw, PAD_H, 6);

    // Balls (pale green while "slow" is active).
    ctx.fillStyle = S.fx.slow > 0 ? '#9ff3cd' : COL.ball;
    for (const b of S.balls) { ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2); ctx.fill(); }

    // Sparks.
    for (const p of S.parts) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color; ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;

    // Floating score / power-up texts.
    ctx.font = '700 14px system-ui, sans-serif'; ctx.fillStyle = '#ffcf8a';
    for (const p of S.popups) { ctx.globalAlpha = clamp(p.life / 0.5, 0, 1); ctx.fillText(p.text, p.x, p.y); }
    ctx.globalAlpha = 1;

    // Active power-up timers in the top-left corner.
    ctx.textAlign = 'left'; ctx.font = '700 12px system-ui, sans-serif';
    let ty = 14;
    if (S.fx.wide > 0) { ctx.fillStyle = POWERS.wide.color; ctx.fillText('WIDE ' + Math.ceil(S.fx.wide) + 's', 8, ty); ty += 14; }
    if (S.fx.slow > 0) { ctx.fillStyle = POWERS.slow.color; ctx.fillText('SLOW ' + Math.ceil(S.fx.slow) + 's', 8, ty); }

    // Hint while waiting to launch.
    if (S.status === 'serve') {
      ctx.textAlign = 'center'; ctx.fillStyle = COL.text; ctx.font = '600 15px system-ui, sans-serif';
      ctx.fillText('Tap, click or press Space to launch', W / 2, H / 2 + 60);
    }
  }

  /* ---------------------------------------------------------------
     Animation loop. It only runs while something is moving, so the page uses no battery on a menu or when paused.
     --------------------------------------------------------------- */
  let raf = 0, lastT = 0;
  function frame(t) {
    raf = 0;
    const dt = Math.min(0.05, (t - lastT) / 1000 || 0);   // cap dt so a lag spike can't teleport the ball
    lastT = t;
    if (S.status === 'playing' || S.status === 'serve') step(dt);
    stepFx(dt);
    draw();
    if (S.status === 'playing' || S.status === 'serve' || S.parts.length || S.popups.length || S.shake > 0) raf = requestAnimationFrame(frame);
  }
  function startLoop() {
    if (raf || !window.requestAnimationFrame) return;
    lastT = performance.now();
    raf = requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------
     6. INPUT
     --------------------------------------------------------------- */
  // Mouse hover or finger drag: the paddle follows the pointer's x position.
  function pointerMove(e) {
    const r = canvas.getBoundingClientRect();
    S.paddle.target = clamp((e.clientX - r.left) / r.width * W, 0, W);
    // When the game isn't running, snap the paddle so it still follows (and redraw once).
    if (S.status !== 'playing' && S.status !== 'serve') {
      const half = padW() / 2;
      S.paddle.x = clamp(S.paddle.target, half, W - half); draw();
    }
  }
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pointerMove(e);
    if (S.status === 'serve') launch();                    // tapping the field launches the ball
  });
  canvas.addEventListener('pointermove', pointerMove);

  // Keyboard: ← → or A / D steer; Space launches (or pauses); P pauses.
  const KEYMAP = { arrowleft: -1, a: -1, arrowright: 1, d: 1 };
  document.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    // Space on a focused button should just press that button (avoids acting twice).
    if (k === ' ' && e.target.tagName === 'BUTTON') return;
    if (k === ' ' || k === 'p') {
      e.preventDefault();
      if (e.repeat) return;
      if (k === ' ' && S.status === 'serve') launch();
      else if (k === ' ' && S.status === 'ready') startGame();
      else togglePause();
      return;
    }
    if (k === 'enter' && S.status === 'ready') { startGame(); return; }
    if (k in KEYMAP) { e.preventDefault(); keys.dir = KEYMAP[k]; }
  });
  document.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    // Only stop if the released key is the one currently driving (prevents sticking when two keys overlap).
    if (k in KEYMAP && keys.dir === KEYMAP[k]) keys.dir = 0;
  });
  // Pause automatically if the tab is hidden, so a phone call never costs a life.
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('blur', () => { keys.dir = 0; });

  /* ---------------------------------------------------------------
     7. OVERLAY, HUD, SCOREBOARD, BUTTONS
     --------------------------------------------------------------- */
  const overlay = $('overlay');
  function hideOverlay() { overlay.hidden = true; overlay.textContent = ''; }
  // Show a card over the field. buttons: [{label, fn, alt}]
  function showOverlay(title, lines, buttons) {
    overlay.textContent = '';
    overlay.appendChild(el('h3', '', title));
    lines.forEach(l => overlay.appendChild(el('p', '', l)));
    const row = el('div', 'row');
    buttons.forEach(b => {
      const btn = el('button', 'btn' + (b.alt ? ' alt' : ''), b.label);
      btn.addEventListener('click', b.fn);
      row.appendChild(btn);
    });
    overlay.appendChild(row);
    overlay.hidden = false;
  }

  function showReady() {
    const chips = el('div', 'chips');
    ['Level 1 of ' + LEVELS.length, { easy: 'Easy', normal: 'Normal', hard: 'Hard' }[prefs.diff] + ' · ' + diff().lives + ' lives'].forEach(t => chips.appendChild(el('span', '', t)));
    showOverlay('Ready?', ['Move to steer the paddle, then tap to launch.', 'Catch the falling capsules: W wide · M multi-ball · S slow · + life.'], [{ label: 'Start', fn: startGame }]);
    overlay.insertBefore(chips, overlay.querySelector('p'));
  }
  function showPaused() {
    showOverlay('Paused', ['Take a breath — the ball is waiting.'], [
      { label: 'Resume', fn: resumeGame },
      { label: 'New game', fn: () => newGame(false), alt: true }
    ]);
  }

  // Top scoreboard (score, level, lives as hearts).
  function updateHud() {
    $('score').textContent = S.score;
    $('level').textContent = S.level + '/' + LEVELS.length;
    $('lives').textContent = S.lives > 5 ? '♥ ×' + S.lives : '♥'.repeat(Math.max(0, S.lives)) || '–';
  }
  // Saved scoreboard tiles.
  function updateStats() {
    const box = $('stats'); box.textContent = '';
    [['Best score', data.best], ['Games', data.games], ['Best level', data.bestLevel]].forEach(([label, val]) => {
      const t = el('div', 'stat'); t.appendChild(el('span', '', label)); t.appendChild(el('b', '', String(val))); box.appendChild(t);
    });
  }
  // Button labels and the pressed state of the pickers.
  function updateButtons() {
    const labels = { ready: 'Start', over: 'Start', won: 'Start', serve: 'Launch', playing: 'Pause', paused: 'Resume', clear: 'Next level' };
    $('startBtn').textContent = labels[S.status] || 'Start';
    $('hintText').textContent = 'Move the mouse or drag your finger left and right to steer. Tap, click or press Space to launch. Keyboard: ← → or A / D. P = pause.';
    $('soundBtn').setAttribute('aria-pressed', String(soundOn));
    $('soundBtn').textContent = soundOn ? '🔊 Sound' : '🔇 Muted';
    document.querySelectorAll('#diffSeg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.diff === prefs.diff)));
  }

  /* ---------------------------------------------------------------
     Game flow
     --------------------------------------------------------------- */
  // Reset everything and show the "Ready?" card. If autoStart is true, jump straight into level 1.
  function newGame(autoStart) {
    S.score = 0; S.lives = diff().lives;
    S.paddle.x = S.paddle.target = W / 2;
    S.parts.length = 0; S.popups.length = 0; S.shake = 0;
    keys.dir = 0;
    S.level = 1; S.bricks = buildBricks(1); S.drops.length = 0; S.fx.wide = S.fx.slow = 0;
    S.baseSpeed = diff().speed;
    S.balls = [{ x: W / 2, y: PAD_Y - BALL_R - 1, vx: 0, vy: 0 }];
    S.status = 'ready';
    updateHud(); updateButtons(); draw();
    if (autoStart) startGame(); else showReady();
  }
  function startGame() { audio(); loadLevel(1); startLoop(); }
  function pauseGame() {
    if (S.status !== 'playing' && S.status !== 'serve') return;
    S.pausedFrom = S.status;
    S.status = 'paused';
    keys.dir = 0;
    updateButtons(); showPaused(); draw();
  }
  function resumeGame() {
    if (S.status !== 'paused') return;
    S.status = S.pausedFrom || 'playing';
    hideOverlay(); updateButtons(); startLoop();
  }
  function togglePause() {
    if (S.status === 'paused') resumeGame();
    else if (S.status === 'playing' || S.status === 'serve') pauseGame();
  }

  /* ---------------------------------------------------------------
     Button wiring
     --------------------------------------------------------------- */
  $('startBtn').addEventListener('click', () => {
    if (S.status === 'ready' || S.status === 'over' || S.status === 'won') { if (S.status === 'ready') startGame(); else newGame(true); }
    else if (S.status === 'serve') launch();
    else if (S.status === 'clear') nextLevel();
    else togglePause();
  });
  $('newBtn').addEventListener('click', () => newGame(false));
  $('soundBtn').addEventListener('click', () => {
    soundOn = !soundOn; prefs.sound = soundOn; savePrefs(); updateButtons();
    if (soundOn) sfx.paddle();
  });
  // Difficulty picker: changing it restarts the game (lives and speed would no longer match).
  $('diffSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    prefs.diff = b.dataset.diff; savePrefs(); newGame(false);
  });
  // Reset scoreboard (asks first so a stray tap can't wipe your record).
  $('resetScores').addEventListener('click', () => {
    if (!window.confirm('Reset your best score, games played and best level?')) return;
    data.best = data.games = data.bestLevel = 0; saveData(); updateStats();
  });
  window.addEventListener('resize', resize);

  /* ---------------------------------------------------------------
     START-UP
     --------------------------------------------------------------- */
  updateStats();
  newGame(false);
  resize();
})();
