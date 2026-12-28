// Game of Sees — Real-Time 2D Side-View Arcade Brawl Engine
import { COLORS } from './data.js';
import { sfx } from './audio.js';

const W = 960;
const H = 520;
const FLOOR_Y = 448;
const GRAVITY = 1520;

const PLATFORMS = [
  { x: 145, y: 332, w: 215, h: 16 },
  { x: 600, y: 332, w: 215, h: 16 },
  { x: 392, y: 224, w: 176, h: 16 },
];

export class BrawlEngine {
  constructor(canvas, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = sprites;
    this.running = false;
    this.rafId = null;
    this.keys = new Set();
    this.onKeyDown = this.handleKeyDown.bind(this);
    this.onKeyUp = this.handleKeyUp.bind(this);
  }

  handleKeyDown(e) {
    if (!this.running) return;
    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }
    this.keys.add(code);
  }

  handleKeyUp(e) {
    this.keys.delete(e.code);
  }

  /**
   * Starts a 2D arcade brawl.
   * @param {Object} opts
   * @param {Object} opts.left - { id, name, color, sprite, stats, isHuman }
   * @param {Object} opts.right - { id, name, color, sprite, stats, isHuman }
   * @param {Object} opts.see - see object
   * @param {boolean} opts.isPrimateDuel
   * @param {Function} opts.onHudUpdate
   * @returns {Promise<{winner: 'left'|'right', skipped: boolean}>}
   */
  start({ left, right, see, isPrimateDuel, onHudUpdate }) {
    this.stop();
    this.see = see;
    this.isPrimateDuel = isPrimateDuel;
    this.onHudUpdate = onHudUpdate;
    this.bothAI = !left.isHuman && !right.isHuman;
    this.bothHuman = left.isHuman && right.isHuman;
    this.timeScale = this.bothAI ? 1.35 : 1.0;

    this.fighters = [
      this.createFighter(left, 220, 1, 0),
      this.createFighter(right, W - 220, -1, 1),
    ];
    this.barrels = [];
    this.particles = [];
    this.floatTexts = [];
    this.shakeTimer = 0;
    this.shakeMag = 0;
    this.hitstop = 0;
    this.introTimer = 0.75;
    this.koTimer = 0;
    this.winnerSide = null;
    this.running = true;
    this.lastTs = performance.now();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);

    return new Promise((resolve) => {
      this.resolvePromise = resolve;
      this.loop(performance.now());
    });
  }

  skip() {
    if (!this.running || this.winnerSide) return;
    const f0 = this.fighters[0];
    const f1 = this.fighters[1];
    // Weight resolution by current HP + slight stat advantage + randomness
    const score0 = (f0.hp / f0.maxHp) * 0.65 + (f0.stats.maxHp / 120) * 0.25 + Math.random() * 0.45;
    const score1 = (f1.hp / f1.maxHp) * 0.65 + (f1.stats.maxHp / 120) * 0.25 + Math.random() * 0.45;
    const winner = score0 >= score1 ? 'left' : 'right';
    this.finish(winner, true);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.keys.clear();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  finish(winner, skipped = false) {
    const res = this.resolvePromise;
    this.resolvePromise = null;
    this.stop();
    if (res) res({ winner, skipped });
  }

  createFighter(cfg, x, facing, index) {
    const scale = cfg.stats.size || 1;
    const w = Math.round(54 * scale);
    const h = Math.round(86 * scale);
    return {
      index,
      side: index === 0 ? 'left' : 'right',
      id: cfg.id,
      name: cfg.name,
      color: cfg.color,
      spriteKey: cfg.sprite,
      isHuman: cfg.isHuman,
      stats: cfg.stats,
      x,
      y: FLOOR_Y,
      vx: 0,
      vy: 0,
      w,
      h,
      facing,
      hp: cfg.stats.maxHp,
      maxHp: cfg.stats.maxHp,
      onGround: true,
      coyote: 0,
      meleeTimer: 0,
      meleeCooldown: 0,
      meleeHitDone: false,
      barrelCooldown: 0.4,
      hurtTimer: 0,
      invulnTimer: 0,
      dropTimer: 0,
      gliding: false,
      animTime: 0,
      aiThink: 0.15 + Math.random() * 0.2,
      aiMoveDir: 0,
      aiJumpWant: false,
      aiMeleeWant: false,
      aiBarrelWant: false,
    };
  }

  loop(ts) {
    if (!this.running) return;
    const rawDt = Math.min(0.04, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    const dt = rawDt * this.timeScale;

    this.update(dt);
    this.render();

    if (this.onHudUpdate) {
      this.onHudUpdate(this.fighters[0], this.fighters[1]);
    }

    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  update(dt) {
    if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt);

    if (this.introTimer > 0) {
      this.introTimer = Math.max(0, this.introTimer - dt);
      return;
    }

    if (this.winnerSide) {
      this.koTimer -= dt;
      this.updateParticles(dt * 0.45);
      if (this.koTimer <= 0) {
        this.finish(this.winnerSide, false);
      }
      return;
    }

    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return;
    }

    // Update fighters
    for (let i = 0; i < 2; i++) {
      const f = this.fighters[i];
      const opp = this.fighters[1 - i];
      const input = this.getFighterInput(f, opp, dt);
      this.updateFighter(f, opp, input, dt);
    }

    // Update barrels
    this.updateBarrels(dt);
    this.updateParticles(dt);

    // Check KO
    if (this.fighters[0].hp <= 0 || this.fighters[1].hp <= 0) {
      this.winnerSide = this.fighters[0].hp > 0 ? 'left' : 'right';
      this.koTimer = 1.15;
      sfx.playKO();
      const loser = this.winnerSide === 'left' ? this.fighters[1] : this.fighters[0];
      this.spawnBurst(loser.x, loser.y - loser.h * 0.5, '#fde047', 26);
      this.triggerShake(0.32, 10);
    }
  }

  getFighterInput(f, opp, dt) {
    if (f.isHuman) {
      const k = this.keys;
      if (this.bothHuman) {
        if (f.index === 0) {
          return {
            left: k.has('KeyA'),
            right: k.has('KeyD'),
            jump: k.has('KeyW'),
            down: k.has('KeyS'),
            melee: k.has('KeyF'),
            barrel: k.has('KeyG'),
          };
        } else {
          return {
            left: k.has('ArrowLeft'),
            right: k.has('ArrowRight'),
            jump: k.has('ArrowUp'),
            down: k.has('ArrowDown'),
            melee: k.has('KeyK') || k.has('Comma'),
            barrel: k.has('KeyL') || k.has('Period'),
          };
        }
      } else {
        // Single human player: allow both WASD+FG and Arrows+JK/Space
        return {
          left: k.has('KeyA') || k.has('ArrowLeft'),
          right: k.has('KeyD') || k.has('ArrowRight'),
          jump: k.has('KeyW') || k.has('ArrowUp') || k.has('Space'),
          down: k.has('KeyS') || k.has('ArrowDown'),
          melee: k.has('KeyF') || k.has('KeyJ') || k.has('KeyZ'),
          barrel: k.has('KeyG') || k.has('KeyK') || k.has('KeyX'),
        };
      }
    }

    // AI Controller
    f.aiThink -= dt;
    const isLocalMonkey = f.id === 'local_monkey';
    if (f.aiThink <= 0) {
      f.aiThink = isLocalMonkey ? 0.18 + Math.random() * 0.16 : 0.10 + Math.random() * 0.12;
      const dx = opp.x - f.x;
      const absDx = Math.abs(dx);
      const dy = opp.y - f.y;

      f.aiJumpWant = false;
      f.aiMeleeWant = false;
      f.aiBarrelWant = false;

      // Dodge incoming barrel by jumping!
      const incomingBarrel = this.barrels.find(
        (b) => b.owner !== f.index && Math.abs(b.x - f.x) < 125 && Math.abs(b.y - (f.y - 25)) < 75 && Math.sign(b.vx) === Math.sign(f.x - b.x)
      );
      if (incomingBarrel && f.onGround && Math.random() < (isLocalMonkey ? 0.55 : 0.82)) {
        f.aiJumpWant = true;
      }

      if (absDx > 86) {
        f.aiMoveDir = Math.sign(dx);
        // Throw barrel at medium/long range
        if (absDx > 155 && absDx < 580 && f.barrelCooldown <= 0 && Math.random() < (isLocalMonkey ? 0.36 : 0.58)) {
          f.aiBarrelWant = true;
        }
      } else if (absDx < 48) {
        // Close combat: melee or slight spacing
        f.aiMoveDir = Math.random() < 0.4 ? -Math.sign(dx) : Math.sign(dx);
        if (Math.random() < (isLocalMonkey ? 0.55 : 0.82)) {
          f.aiMeleeWant = true;
        }
      } else {
        f.aiMoveDir = Math.sign(dx);
        if (Math.abs(dy) < 70 && Math.random() < (isLocalMonkey ? 0.62 : 0.85)) {
          f.aiMeleeWant = true;
        }
      }

      // Jump to reach higher opponent or hop around
      if (dy < -75 && f.onGround && Math.random() < 0.55) {
        f.aiJumpWant = true;
      } else if (f.onGround && Math.random() < 0.12) {
        f.aiJumpWant = true;
      }
    }

    return {
      left: f.aiMoveDir < 0,
      right: f.aiMoveDir > 0,
      jump: f.aiJumpWant || (f.stats.glide && f.vy > 80 && f.y < FLOOR_Y - 60),
      down: false,
      melee: f.aiMeleeWant,
      barrel: f.aiBarrelWant,
    };
  }

  updateFighter(f, opp, input, dt) {
    f.animTime += dt;
    if (f.meleeTimer > 0) f.meleeTimer = Math.max(0, f.meleeTimer - dt);
    if (f.meleeCooldown > 0) f.meleeCooldown = Math.max(0, f.meleeCooldown - dt);
    if (f.barrelCooldown > 0) f.barrelCooldown = Math.max(0, f.barrelCooldown - dt);
    if (f.hurtTimer > 0) f.hurtTimer = Math.max(0, f.hurtTimer - dt);
    if (f.invulnTimer > 0) f.invulnTimer = Math.max(0, f.invulnTimer - dt);
    if (f.dropTimer > 0) f.dropTimer = Math.max(0, f.dropTimer - dt);

    const accel = f.onGround ? 2100 : 1450;
    const maxSpd = f.stats.speed;

    if (f.hurtTimer <= 0.08) {
      if (input.left && !input.right) {
        f.vx = Math.max(-maxSpd, f.vx - accel * dt);
        f.facing = -1;
      } else if (input.right && !input.left) {
        f.vx = Math.min(maxSpd, f.vx + accel * dt);
        f.facing = 1;
      } else {
        const friction = f.onGround ? 1900 : 420;
        if (Math.abs(f.vx) <= friction * dt) f.vx = 0;
        else f.vx -= Math.sign(f.vx) * friction * dt;
      }
    }

    // Coyote time & Jump
    if (f.onGround) f.coyote = 0.09;
    else f.coyote = Math.max(0, f.coyote - dt);

    if (input.down && input.jump && f.onGround && f.y < FLOOR_Y - 5) {
      f.dropTimer = 0.22;
      f.onGround = false;
      f.y += 4;
    } else if (input.jump && f.coyote > 0) {
      f.vy = f.stats.jumpVel;
      f.onGround = false;
      f.coyote = 0;
      sfx.playJump();
      this.spawnBurst(f.x, f.y, '#e7e5e4', 5);
    }

    // Dixie Kong ponytail glide
    f.gliding = false;
    if (f.stats.glide && !f.onGround && input.jump && f.vy > 75) {
      f.vy = Math.min(f.vy, 95);
      f.gliding = true;
    }

    // Melee Attack
    if (input.melee && f.meleeCooldown <= 0 && f.hurtTimer <= 0) {
      f.meleeTimer = 0.20;
      f.meleeCooldown = 0.42;
      f.meleeHitDone = false;
      f.vx += f.facing * 120;
      sfx.playMelee();
    }

    // Check melee hit window
    if (f.meleeTimer > 0.04 && !f.meleeHitDone) {
      const reach = 64 * (f.stats.size || 1);
      const hitX = f.x + f.facing * (f.w * 0.45 + reach * 0.5);
      const hitY = f.y - f.h * 0.52;
      if (
        Math.abs(hitX - opp.x) < reach * 0.55 + opp.w * 0.45 &&
        Math.abs(hitY - (opp.y - opp.h * 0.5)) < f.h * 0.55
      ) {
        f.meleeHitDone = true;
        this.damageFighter(opp, f.stats.meleeDamage, f.facing * 310, -260, '#fde047');
      }
    }

    // Throw Barrel
    if (input.barrel && f.barrelCooldown <= 0 && f.hurtTimer <= 0) {
      f.barrelCooldown = 1.15;
      sfx.playBarrelThrow();
      this.barrels.push({
        owner: f.index,
        x: f.x + f.facing * (f.w * 0.55),
        y: f.y - f.h * 0.62,
        vx: f.facing * f.stats.barrelSpeed,
        vy: -240,
        r: 19,
        rot: 0,
        damage: f.stats.barrelDamage,
        bounces: 0,
        life: 3.4,
      });
    }

    // Gravity & Position
    const prevY = f.y;
    f.vy += GRAVITY * dt;
    f.x += f.vx * dt;
    f.y += f.vy * dt;

    // Arena walls
    const margin = f.w * 0.5 + 16;
    if (f.x < margin) {
      f.x = margin;
      f.vx = Math.max(0, f.vx);
    } else if (f.x > W - margin) {
      f.x = W - margin;
      f.vx = Math.min(0, f.vx);
    }

    // Ground & One-way Platforms
    f.onGround = false;
    if (f.vy >= 0 && f.dropTimer <= 0) {
      for (const p of PLATFORMS) {
        if (
          f.x + f.w * 0.3 > p.x &&
          f.x - f.w * 0.3 < p.x + p.w &&
          prevY <= p.y + 4 &&
          f.y >= p.y
        ) {
          f.y = p.y;
          f.vy = 0;
          f.onGround = true;
          break;
        }
      }
    }
    if (f.y >= FLOOR_Y) {
      f.y = FLOOR_Y;
      f.vy = 0;
      f.onGround = true;
    }
  }

  updateBarrels(dt) {
    for (let i = this.barrels.length - 1; i >= 0; i--) {
      const b = this.barrels[i];
      b.life -= dt;
      b.vy += GRAVITY * 0.88 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += (b.vx / 28) * dt;

      // Platform bounce
      if (b.vy > 0) {
        for (const p of PLATFORMS) {
          if (b.x > p.x && b.x < p.x + p.w && b.y + b.r >= p.y && b.y + b.r <= p.y + 22) {
            b.y = p.y - b.r;
            b.vy = -Math.max(140, Math.abs(b.vy) * 0.52);
            b.bounces++;
            break;
          }
        }
      }

      // Floor bounce & roll
      if (b.y + b.r >= FLOOR_Y) {
        b.y = FLOOR_Y - b.r;
        if (Math.abs(b.vy) > 150) {
          b.vy = -Math.abs(b.vy) * 0.45;
          b.bounces++;
        } else {
          b.vy = 0;
        }
      }

      // Hit opponent
      const target = this.fighters[1 - b.owner];
      if (
        Math.abs(b.x - target.x) < b.r + target.w * 0.44 &&
        b.y + b.r > target.y - target.h &&
        b.y - b.r < target.y
      ) {
        this.damageFighter(target, b.damage, Math.sign(b.vx) * 280, -240, '#f59e0b');
        sfx.playBarrelSmash();
        this.spawnBurst(b.x, b.y, '#b45309', 14);
        this.barrels.splice(i, 1);
        continue;
      }

      // Wall smash or expire
      if (b.x < -30 || b.x > W + 30 || b.life <= 0) {
        this.barrels.splice(i, 1);
      }
    }
  }

  damageFighter(target, amount, knockX, knockY, sparkColor) {
    if (target.invulnTimer > 0) return;
    target.hp = Math.max(0, target.hp - amount);
    target.vx = knockX;
    target.vy = knockY;
    target.onGround = false;
    target.hurtTimer = 0.24;
    target.invulnTimer = 0.26;
    this.hitstop = 0.045;
    this.triggerShake(0.14, 6);
    sfx.playHit();
    this.spawnBurst(target.x, target.y - target.h * 0.55, sparkColor, 12);
    this.floatTexts.push({
      x: target.x + (Math.random() - 0.5) * 20,
      y: target.y - target.h - 10,
      text: `-${amount}`,
      color: '#fef08a',
      life: 0.75,
    });
  }

  triggerShake(duration, mag) {
    this.shakeTimer = Math.max(this.shakeTimer, duration);
    this.shakeMag = Math.max(this.shakeMag, mag);
  }

  spawnBurst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 230;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        r: 3 + Math.random() * 4,
        color,
        life: 0.3 + Math.random() * 0.35,
        maxLife: 0.65,
      });
    }
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy += 520 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const ft = this.floatTexts[i];
      ft.life -= dt;
      ft.y -= 55 * dt;
      if (ft.life <= 0) this.floatTexts.splice(i, 1);
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.save();

    if (this.shakeTimer > 0) {
      const sx = (Math.random() - 0.5) * 2 * this.shakeMag;
      const sy = (Math.random() - 0.5) * 2 * this.shakeMag;
      ctx.translate(sx, sy);
    }

    this.drawArenaBackground(ctx);
    this.drawPlatforms(ctx);
    this.drawBarrels(ctx);
    for (const f of this.fighters) {
      this.drawFighter(ctx, f);
    }
    this.drawParticles(ctx);
    this.drawOverlays(ctx);

    ctx.restore();
  }

  drawArenaBackground(ctx) {
    const seeColor = COLORS[this.see?.color || 'grey'] || COLORS.grey;

    // Warm cathedral interior sky/wall gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#1e1b2e');
    bgGrad.addColorStop(0.55, '#31263d');
    bgGrad.addColorStop(1, '#261b18');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Cathedral stone arches
    ctx.fillStyle = 'rgba(255, 244, 214, 0.05)';
    for (let i = 0; i < 5; i++) {
      const ax = 96 + i * 192;
      ctx.beginPath();
      ctx.arc(ax, 190, 74, Math.PI, 0);
      ctx.lineTo(ax + 74, FLOOR_Y);
      ctx.lineTo(ax - 74, FLOOR_Y);
      ctx.closePath();
      ctx.fill();
    }

    // Central Stained-Glass Rose Window tinted with the See's color
    ctx.save();
    ctx.translate(W / 2, 165);
    const roseGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, 105);
    roseGrad.addColorStop(0, seeColor.light);
    roseGrad.addColorStop(0.6, seeColor.hex);
    roseGrad.addColorStop(1, 'rgba(20, 15, 30, 0.1)');
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = roseGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 102, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 96, 0, Math.PI * 2);
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 96, Math.sin(a) * 96);
    }
    ctx.stroke();
    ctx.restore();

    // Hanging cathedral banners
    for (const bx of [110, W - 110]) {
      ctx.fillStyle = seeColor.dark;
      ctx.fillRect(bx - 24, 30, 48, 128);
      ctx.beginPath();
      ctx.moveTo(bx - 24, 158);
      ctx.lineTo(bx, 182);
      ctx.lineTo(bx + 24, 158);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(bx - 20, 34, 40, 120);
      // Little gold emblem
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(bx, 92, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cobblestone Cathedral Floor
    const floorGrad = ctx.createLinearGradient(0, FLOOR_Y, 0, H);
    floorGrad.addColorStop(0, '#78614c');
    floorGrad.addColorStop(0.18, '#574435');
    floorGrad.addColorStop(1, '#2b2018');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, FLOOR_Y, W, H - FLOOR_Y);

    ctx.strokeStyle = '#d6b485';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, FLOOR_Y);
    ctx.lineTo(W, FLOOR_Y);
    ctx.stroke();

    // Stone brick lines
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 2;
    for (let x = 0; x < W; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, FLOOR_Y);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
  }

  drawPlatforms(ctx) {
    for (const p of PLATFORMS) {
      // Wooden scaffolding beam
      ctx.fillStyle = '#7c4a21';
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.fillStyle = '#a1622d';
      ctx.fillRect(p.x, p.y, p.w, 6);
      ctx.strokeStyle = '#3b210d';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(p.x, p.y, p.w, p.h);
      // Rivets
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(p.x + 12, p.y + p.h / 2, 3, 0, Math.PI * 2);
      ctx.arc(p.x + p.w - 12, p.y + p.h / 2, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawFighter(ctx, f) {
    const img = this.sprites[f.spriteKey];
    const col = COLORS[f.color] || COLORS.grey;

    // Ground shadow
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    const shadowScale = Math.max(0.4, 1 - (FLOOR_Y - f.y) / 360);
    ctx.beginPath();
    ctx.ellipse(f.x, f.onGround ? f.y + 2 : FLOOR_Y + 2, f.w * 0.48 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    const bob = f.onGround && Math.abs(f.vx) > 20 ? Math.abs(Math.sin(f.animTime * 15)) * 6 : Math.sin(f.animTime * 4) * 1.5;
    ctx.translate(f.x, f.y - bob);

    // Glide aura for Dixie Kong
    if (f.gliding) {
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, -f.h * 0.85, 26, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }

    // Hurt flash
    if (f.hurtTimer > 0 && Math.floor(f.hurtTimer * 30) % 2 === 0) {
      ctx.filter = 'brightness(2.2) saturate(0.2)';
    }

    // Squash & stretch
    let sx = f.facing;
    let sy = 1;
    if (!f.onGround) {
      sx *= 0.94;
      sy = 1.06;
    } else if (f.meleeTimer > 0) {
      sx *= 1.12;
      sy = 0.94;
    }
    ctx.scale(sx, sy);

    if (img && img.complete && img.naturalWidth > 0) {
      const aspect = img.naturalWidth / img.naturalHeight;
      const drawH = f.h * 1.16;
      const drawW = drawH * aspect;
      ctx.drawImage(img, -drawW / 2, -drawH + 6, drawW, drawH);
    } else {
      ctx.fillStyle = col.hex;
      ctx.fillRect(-f.w / 2, -f.h, f.w, f.h);
    }
    ctx.restore();

    // Melee slash arc
    if (f.meleeTimer > 0) {
      ctx.save();
      ctx.translate(f.x + f.facing * 24, f.y - f.h * 0.54);
      ctx.scale(f.facing, 1);
      ctx.strokeStyle = col.light;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, 44 * (f.stats.size || 1), -0.9, 0.9);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 44 * (f.stats.size || 1), -0.7, 0.7);
      ctx.stroke();
      ctx.restore();
    }

    // Player indicator tag above head
    ctx.save();
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const tag = f.isHuman ? (this.bothHuman ? (f.index === 0 ? 'P1' : 'P2') : 'YOU') : 'CPU';
    ctx.fillStyle = col.hex;
    ctx.beginPath();
    ctx.roundRect(f.x - 20, f.y - f.h - 28, 40, 18, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(tag, f.x, f.y - f.h - 15);
    ctx.restore();
  }

  drawBarrels(ctx) {
    for (const b of this.barrels) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      // Oak barrel body
      ctx.fillStyle = '#92400e';
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 3;
      ctx.stroke();
      // Iron hoops
      ctx.strokeStyle = '#57534e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-b.r + 3, -7);
      ctx.lineTo(b.r - 3, -7);
      ctx.moveTo(-b.r + 3, 7);
      ctx.lineTo(b.r - 3, 7);
      ctx.stroke();
      // Golden banana mark
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawParticles(ctx) {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    for (const ft of this.floatTexts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, ft.life * 2);
      ctx.font = '900 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 4;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  drawOverlays(ctx) {
    if (this.introTimer > 0) {
      ctx.save();
      ctx.font = '900 64px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 8;
      const txt = this.introTimer > 0.3 ? 'READY...' : 'BRAWL!';
      ctx.strokeText(txt, W / 2, H / 2 - 10);
      ctx.fillStyle = '#fde047';
      ctx.fillText(txt, W / 2, H / 2 - 10);
      ctx.restore();
    }

    if (this.winnerSide) {
      const winF = this.winnerSide === 'left' ? this.fighters[0] : this.fighters[1];
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.38)';
      ctx.fillRect(0, 0, W, H);
      ctx.font = '900 58px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 8;
      ctx.strokeText('K.O.!', W / 2, H / 2 - 26);
      ctx.fillStyle = '#fde047';
      ctx.fillText('K.O.!', W / 2, H / 2 - 26);

      ctx.font = 'bold 28px Georgia, serif';
      const sub = `${winF.name} Wins!`;
      ctx.strokeText(sub, W / 2, H / 2 + 24);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sub, W / 2, H / 2 + 24);
      ctx.restore();
    }
  }
}
