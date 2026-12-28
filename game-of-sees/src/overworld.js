// Game of Sees — Overworld Canvas Renderer & Mouse Interaction
import { BOARD_WIDTH, BOARD_HEIGHT, COLORS } from './data.js';

export class OverworldRenderer {
  constructor(canvas, boardImg, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.boardImg = boardImg;
    this.sprites = sprites;
    this.hoveredSeeId = null;
    this.animTime = 0;
    this.movingAnim = null; // { primateId, fromX, fromY, toX, toY, t, duration, resolve }
    this.consecrateFx = null; // { x, y, color, t }
  }

  getCanvasCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * BOARD_WIDTH,
      y: ((clientY - rect.top) / rect.height) * BOARD_HEIGHT,
    };
  }

  hitTestSee(sees, x, y) {
    let best = null;
    let bestDist = Infinity;
    for (const see of Object.values(sees)) {
      const dx = x - see.x;
      const dy = y - see.y;
      const dist = Math.hypot(dx, dy);
      const hitR = Math.max(see.radius + 14, 30);
      if (dist <= hitR && dist < bestDist) {
        best = see.id;
        bestDist = dist;
      }
    }
    return best;
  }

  animateMove(primateId, fromSee, toSee, duration = 0.42) {
    return new Promise((resolve) => {
      this.movingAnim = {
        primateId,
        fromX: fromSee.x,
        fromY: fromSee.y,
        toX: toSee.x,
        toY: toSee.y,
        t: 0,
        duration,
        resolve,
      };
    });
  }

  triggerConsecrateFx(see, color) {
    this.consecrateFx = {
      x: see.x,
      y: see.y,
      color: COLORS[color]?.hex || '#fde047',
      t: 0,
    };
  }

  update(dt) {
    this.animTime += dt;
    if (this.movingAnim) {
      this.movingAnim.t += dt / this.movingAnim.duration;
      if (this.movingAnim.t >= 1) {
        const res = this.movingAnim.resolve;
        this.movingAnim = null;
        if (res) res();
      }
    }
    if (this.consecrateFx) {
      this.consecrateFx.t += dt;
      if (this.consecrateFx.t > 1.2) {
        this.consecrateFx = null;
      }
    }
  }

  render(state) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);

    // 1. Overworld map image
    if (this.boardImg && this.boardImg.complete) {
      ctx.drawImage(this.boardImg, 0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    }

    const activePrimate = state.primates[state.turnIndex];
    const validTargets = state.phase === 'CHOOSE_MOVE' && activePrimate?.isHuman && !activePrimate.eliminated && activePrimate.see
      ? new Set(state.sees[activePrimate.see].neighbors)
      : new Set();

    // 2. Highlight glowing paths to valid moves
    if (validTargets.size > 0) {
      const fromSee = state.sees[activePrimate.see];
      const pColor = COLORS[activePrimate.color];
      ctx.save();
      for (const nId of validTargets) {
        const toSee = state.sees[nId];
        const isHover = this.hoveredSeeId === nId;
        ctx.strokeStyle = isHover ? '#ffffff' : pColor.light;
        ctx.lineWidth = isHover ? 5.5 : 3.5;
        ctx.setLineDash([10, 8]);
        ctx.lineDashOffset = -this.animTime * 42;
        ctx.globalAlpha = isHover ? 0.95 : 0.72;
        ctx.beginPath();
        ctx.moveTo(fromSee.x, fromSee.y);
        ctx.lineTo(toSee.x, toSee.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Draw colored medallions on all 23 sees
    const capitalMap = new Map();
    for (const p of state.primates) {
      if (p.capital) capitalMap.set(p.capital, p);
    }

    for (const see of Object.values(state.sees)) {
      const isTarget = validTargets.has(see.id);
      const isHover = this.hoveredSeeId === see.id;
      const capOwner = capitalMap.get(see.id);
      this.drawSeeMedallion(ctx, see, isTarget, isHover, capOwner);
    }

    // 4. Consecration burst effect
    if (this.consecrateFx) {
      const fx = this.consecrateFx;
      const prog = fx.t / 1.2;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - prog);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 6 * (1 - prog * 0.5);
      ctx.beginPath();
      ctx.ellipse(fx.x, fx.y, 18 + prog * 68, (18 + prog * 68) * 0.58, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(fx.x, fx.y, 10 + prog * 46, (10 + prog * 46) * 0.58, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Draw Primates sorted by Y so lower ones overlap cleanly
    const activePrimates = state.primates.filter((p) => !p.eliminated && p.see && state.sees[p.see]);
    const seeOccupants = new Map();
    for (const p of activePrimates) {
      const list = seeOccupants.get(p.see) || [];
      list.push(p);
      seeOccupants.set(p.see, list);
    }

    const drawList = activePrimates.map((p) => {
      let x, y, hopY = 0;
      if (this.movingAnim && this.movingAnim.primateId === p.id) {
        const t = Math.min(1, this.movingAnim.t);
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        x = this.movingAnim.fromX + (this.movingAnim.toX - this.movingAnim.fromX) * ease;
        y = this.movingAnim.fromY + (this.movingAnim.toY - this.movingAnim.fromY) * ease;
        hopY = Math.sin(t * Math.PI) * 34;
      } else {
        const see = state.sees[p.see];
        const occ = seeOccupants.get(p.see) || [p];
        const idx = occ.indexOf(p);
        const spread = occ.length > 1 ? (idx - (occ.length - 1) / 2) * 34 : 0;
        x = see.x + spread;
        y = see.y;
      }
      return { p, x, y, hopY };
    });

    drawList.sort((a, b) => a.y - b.y);

    for (const item of drawList) {
      const isActive = item.p.id === activePrimate?.id;
      this.drawPrimateToken(ctx, item.p, item.x, item.y, item.hopY, isActive);
    }
  }

  drawSeeMedallion(ctx, see, isTarget, isHover, capOwner) {
    const rx = see.radius;
    const ry = see.radius * 0.58;

    ctx.save();

    // Pulsing target ring for reachable sees
    if (isTarget) {
      const pulse = 1 + Math.sin(this.animTime * 6.5) * 0.14;
      ctx.strokeStyle = isHover ? '#ffffff' : '#fde047';
      ctx.lineWidth = isHover ? 4.5 : 3;
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, (rx + 9) * pulse, (ry + 6) * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Capital golden halo ring
    if (capOwner) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, rx + 5, ry + 3.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Colored fill on the stone pedestal top
    if (see.color === 'purple_grey') {
      // Split half Purple / half Grey
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, rx - 2, ry - 1.5, 0, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = COLORS.purple.hex;
      ctx.fillRect(see.x - rx, see.y - ry, rx, ry * 2);

      ctx.fillStyle = COLORS.grey.hex;
      ctx.fillRect(see.x, see.y - ry, rx, ry * 2);

      // Subtle gloss
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.ellipse(see.x, see.y - ry * 0.25, rx * 0.72, ry * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Diagonal divider + dashed inner border
      ctx.strokeStyle = '#e9d5ff';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, rx - 2, ry - 1.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      const col = COLORS[see.color] || COLORS.grey;
      ctx.fillStyle = col.hex;
      ctx.globalAlpha = see.color === 'grey' ? 0.55 : 0.88;
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, rx - 2, ry - 1.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Gloss highlight
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(see.x, see.y - ry * 0.28, rx * 0.68, ry * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = col.dark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(see.x, see.y, rx - 2, ry - 1.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Capital Crown badge right at the bottom-right of the medallion
    if (capOwner) {
      const cx = see.x + rx + 4;
      const cy = see.y - ry - 2;
      ctx.fillStyle = COLORS[capOwner.color].hex;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny gold crown icon
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 4);
      ctx.lineTo(cx - 6, cy - 3);
      ctx.lineTo(cx - 2, cy);
      ctx.lineTo(cx, cy - 5);
      ctx.lineTo(cx + 2, cy);
      ctx.lineTo(cx + 6, cy - 3);
      ctx.lineTo(cx + 6, cy + 4);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  drawPrimateToken(ctx, p, x, y, hopY, isActive) {
    const col = COLORS[p.color];
    const img = this.sprites[p.sprite];
    const bob = isActive ? Math.abs(Math.sin(this.animTime * 4.5)) * 5 : Math.sin(this.animTime * 2.5 + p.xOffset) * 1.5;

    ctx.save();

    // Active turn spotlight ring
    if (isActive) {
      const pulse = 1 + Math.sin(this.animTime * 6) * 0.1;
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 26 * pulse, 14 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Drop shadow on pedestal
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    const sScale = Math.max(0.55, 1 - hopY / 90);
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 20 * sScale, 9 * sScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Character sprite standing on the pedestal
    const drawH = isActive ? 86 : 74;
    if (img && img.complete && img.naturalWidth > 0) {
      const aspect = img.naturalWidth / img.naturalHeight;
      const drawW = drawH * aspect;
      ctx.shadowColor = isActive ? col.glow : 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = isActive ? 14 : 6;
      ctx.drawImage(img, x - drawW / 2, y - drawH - hopY - bob + 4, drawW, drawH);
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = col.hex;
      ctx.beginPath();
      ctx.arc(x, y - 28 - hopY - bob, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    // "NO HQ!" warning pill if capital was ganked
    if (p.needsCapital) {
      const blink = Math.sin(this.animTime * 8) > -0.3;
      if (blink) {
        const ty = y - drawH - hopY - bob - 14;
        ctx.fillStyle = '#991b1b';
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(x - 31, ty - 11, 62, 18, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('NO HQ!', x, ty + 2);
      }
    }

    ctx.restore();
  }
}
