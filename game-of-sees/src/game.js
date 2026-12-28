// Game of Sees — Main Game State Machine, AI, Turn Flow & UI Controller
import {
  BOARD_WIDTH,
  BOARD_HEIGHT,
  COLORS,
  INITIAL_PRIMATES,
  INITIAL_SEES,
  LOCAL_MONKEY_ARCHETYPE,
  LOCAL_MONKEY_VARIANTS,
  TOTAL_SEES,
  getLocalMonkeyForSee,
} from './data.js';
import { OverworldRenderer } from './overworld.js';
import { BrawlEngine } from './brawl.js';
import { sfx } from './audio.js';

function cloneInitialSees() {
  const sees = {};
  for (const [id, s] of Object.entries(INITIAL_SEES)) {
    sees[id] = { ...s, color: s.initialColor, neighbors: [...s.neighbors] };
  }
  return sees;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

class GameController {
  constructor() {
    this.mapCanvas = document.getElementById('overworld-canvas');
    this.brawlCanvas = document.getElementById('brawl-canvas');
    this.tooltipEl = document.getElementById('map-tooltip');
    this.bannerEl = document.getElementById('event-banner');
    this.scoreboardEl = document.getElementById('scoreboard');
    this.turnBannerEl = document.getElementById('turn-banner');
    this.logListEl = document.getElementById('event-log');

    this.setupModal = document.getElementById('setup-modal');
    this.brawlModal = document.getElementById('brawl-modal');
    this.victoryModal = document.getElementById('victory-modal');

    this.sprites = {};
    this.boardImg = null;
    this.renderer = null;
    this.brawlEngine = null;

    this.state = null;
    this.lastFrameTs = performance.now();
    this.bannerTimeout = null;
    this.autoSkipCpu = false;
    this.playerConfigs = {
      dk: 'human',
      cranky: 'ai',
      diddy: 'ai',
      dixie: 'ai',
    };

    this.init();
  }

  async init() {
    // Load board.jpg and all character sprites (primates + denominational local monkeys)
    const spritePaths = Array.from(
      new Set([
        ...INITIAL_PRIMATES.map((p) => p.sprite),
        LOCAL_MONKEY_ARCHETYPE.sprite,
        ...Object.values(LOCAL_MONKEY_VARIANTS).map((v) => v.sprite),
      ])
    );
    const [boardImg, ...loadedSprites] = await Promise.all([
      loadImage(`board.jpg?v=${Date.now()}`),
      ...spritePaths.map((p) => loadImage(p)),
    ]);

    this.boardImg = boardImg;
    spritePaths.forEach((path, idx) => {
      this.sprites[path] = loadedSprites[idx];
    });

    this.renderer = new OverworldRenderer(this.mapCanvas, this.boardImg, this.sprites);
    this.brawlEngine = new BrawlEngine(this.brawlCanvas, this.sprites);

    this.bindUI();
    this.resetGameState();
    this.showSetupModal();
    this.startRenderLoop();
  }

  bindUI() {
    // Map mouse hover & click
    this.mapCanvas.addEventListener('mousemove', (e) => {
      if (!this.state) return;
      const { x, y } = this.renderer.getCanvasCoords(e.clientX, e.clientY);
      const hitId = this.renderer.hitTestSee(this.state.sees, x, y);
      this.renderer.hoveredSeeId = hitId;

      const active = this.state.primates[this.state.turnIndex];
      const isValidMove =
        this.state.phase === 'CHOOSE_MOVE' &&
        active?.isHuman &&
        hitId &&
        this.state.sees[active.see].neighbors.includes(hitId);

      this.mapCanvas.style.cursor = isValidMove ? 'pointer' : 'default';
      this.updateTooltip(hitId, e.clientX, e.clientY);
    });

    this.mapCanvas.addEventListener('mouseleave', () => {
      this.renderer.hoveredSeeId = null;
      this.tooltipEl.classList.add('hidden');
    });

    this.mapCanvas.addEventListener('click', (e) => {
      if (!this.state || this.state.phase !== 'CHOOSE_MOVE') return;
      const active = this.state.primates[this.state.turnIndex];
      if (!active || !active.isHuman) return;

      const { x, y } = this.renderer.getCanvasCoords(e.clientX, e.clientY);
      const hitId = this.renderer.hitTestSee(this.state.sees, x, y);
      if (hitId && this.state.sees[active.see].neighbors.includes(hitId)) {
        this.executeMove(active, hitId);
      }
    });

    // Setup modal buttons
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.preset;
        if (preset === '1p') {
          this.playerConfigs = { dk: 'human', cranky: 'ai', diddy: 'ai', dixie: 'ai' };
        } else if (preset === '2p') {
          this.playerConfigs = { dk: 'human', cranky: 'human', diddy: 'ai', dixie: 'ai' };
        } else if (preset === '4p') {
          this.playerConfigs = { dk: 'human', cranky: 'human', diddy: 'human', dixie: 'human' };
        } else if (preset === 'ai') {
          this.playerConfigs = { dk: 'ai', cranky: 'ai', diddy: 'ai', dixie: 'ai' };
        }
        this.syncSetupButtons();
      });
    });

    document.querySelectorAll('.role-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.primate;
        this.playerConfigs[pid] = this.playerConfigs[pid] === 'human' ? 'ai' : 'human';
        this.syncSetupButtons();
      });
    });

    document.getElementById('start-game-btn').addEventListener('click', () => {
      this.setupModal.classList.add('hidden');
      this.resetGameState();
      this.logEvent('The Game of Sees has begun! Capture all 23 sees to win.');
      this.beginTurn();
    });

    document.getElementById('new-game-btn').addEventListener('click', () => {
      this.brawlEngine.stop();
      this.brawlModal.classList.add('hidden');
      this.victoryModal.classList.add('hidden');
      this.showSetupModal();
    });

    document.getElementById('play-again-btn').addEventListener('click', () => {
      this.victoryModal.classList.add('hidden');
      this.showSetupModal();
    });

    document.getElementById('skip-brawl-btn').addEventListener('click', () => {
      this.brawlEngine.skip();
    });

    document.getElementById('mute-btn').addEventListener('click', (e) => {
      sfx.muted = !sfx.muted;
      e.target.textContent = sfx.muted ? '🔇 Muted' : '🔊 Sound';
    });

    const autoSkipChk = document.getElementById('auto-skip-cpu-chk');
    this.autoSkipCpu = Boolean(autoSkipChk?.checked);
    autoSkipChk.addEventListener('change', (e) => {
      this.autoSkipCpu = e.target.checked;
      // If a CPU vs CPU / CPU vs Monkey brawl is currently open and user checks the box, skip it immediately
      if (this.autoSkipCpu && this.state?.phase === 'BRAWL' && this.brawlEngine?.bothAI) {
        this.brawlEngine.skip();
      }
    });

    document.getElementById('end-turn-btn').addEventListener('click', () => {
      if (!this.state || this.state.phase !== 'CHOOSE_MOVE') return;
      const active = this.state.primates[this.state.turnIndex];
      if (!active || !active.isHuman || this.state.movesLeft >= 2) return;
      this.logEvent(`✋ ${active.name} ended their turn at ${this.state.sees[active.see].name}.`);
      this.nextTurn();
    });
  }

  syncSetupButtons() {
    document.querySelectorAll('.role-toggle').forEach((btn) => {
      const pid = btn.dataset.primate;
      const isHuman = this.playerConfigs[pid] === 'human';
      btn.textContent = isHuman ? '👤 Human' : '🤖 AI';
      btn.classList.toggle('is-human', isHuman);
      btn.classList.toggle('is-ai', !isHuman);
    });
  }

  showSetupModal() {
    this.syncSetupButtons();
    this.setupModal.classList.remove('hidden');
  }

  resetGameState() {
    const sees = cloneInitialSees();
    const primates = INITIAL_PRIMATES.map((p, idx) => ({
      ...p,
      see: p.startSee,
      capital: p.startSee,
      needsCapital: false,
      eliminated: false,
      isHuman: this.playerConfigs[p.id] === 'human',
      xOffset: idx * 1.3,
      brawlsWon: 0,
      capitalsGanked: 0,
    }));

    this.state = {
      sees,
      primates,
      turnIndex: 0,
      round: 1,
      movesLeft: 2,
      prevSeeThisTurn: null,
      phase: 'SETUP', // SETUP | CHOOSE_MOVE | ANIMATING | BRAWL | VICTORY
      winner: null,
    };

    this.logListEl.innerHTML = '';
    this.updateScoreboard();
    this.updateTurnBanner();
  }

  startRenderLoop() {
    const step = (ts) => {
      const dt = Math.min(0.05, (ts - this.lastFrameTs) / 1000);
      this.lastFrameTs = ts;
      if (this.state && this.renderer) {
        this.renderer.update(dt);
        this.renderer.render(this.state);
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  countSeesForColor(color) {
    let count = 0;
    for (const s of Object.values(this.state.sees)) {
      if (s.color === color) count++;
      else if (color === 'purple' && s.color === 'purple_grey') count++;
    }
    return count;
  }

  countSolidSeesForColor(color) {
    let count = 0;
    for (const s of Object.values(this.state.sees)) {
      if (s.color === color) count++;
    }
    return count;
  }

  eliminatePrimate(primate, seeName) {
    primate.eliminated = true;
    primate.capital = null;
    primate.needsCapital = false;
    primate.see = null;
    sfx.playGanked();
    this.showBanner(
      `💀 ${primate.name} fell in their last see (${seeName})! Their denomination is finished!`,
      '#991b1b',
      2800
    );
    this.logEvent(`💀 ${primate.name} was defeated in their last see (${seeName}) — end of the ${COLORS[primate.color].name} denomination!`);
    this.updateScoreboard();
  }

  isSeeFriendly(primate, see) {
    if (see.color === primate.color) return true;
    if (primate.color === 'purple' && see.color === 'purple_grey') return true;
    return false;
  }

  canBeCapital(see) {
    // Purple/Grey sees (Königsberg, Berlin, Copenhagen) cannot be turned into a denominational headquarters
    return see.color !== 'purple_grey';
  }

  async beginTurn() {
    if (!this.state || this.state.phase === 'VICTORY') return;
    const p = this.state.primates[this.state.turnIndex];
    if (!p || p.eliminated) {
      this.nextTurn();
      return;
    }
    this.state.movesLeft = 2;
    this.state.prevSeeThisTurn = null;
    this.updateScoreboard();
    this.updateTurnBanner();

    // Check Capital Ganked rule:
    // "if his capital gets ganked he loses a turn to turn wherever hes standing into his denominational capital"
    if (p.needsCapital) {
      const currentSee = this.state.sees[p.see];
      if (this.canBeCapital(currentSee)) {
        this.state.phase = 'ANIMATING';
        sfx.playConsecrate();
        p.capital = currentSee.id;
        p.needsCapital = false;

        // Turn the see into this primate's color if it wasn't already
        const prevColor = currentSee.color;
        if (prevColor !== p.color) {
          currentSee.color = p.color;
          this.checkCapitalGanked(currentSee.id, p);
        }
        this.renderer.triggerConsecrateFx(currentSee, p.color);
        this.showBanner(
          `${p.name} loses a turn to consecrate ${currentSee.name} as their new Denominational Capital!`,
          COLORS[p.color].hex,
          2100
        );
        this.logEvent(`👑 ${p.name} lost a turn to establish ${currentSee.name} as their new HQ!`);
        this.updateScoreboard();

        if (this.checkVictory()) return;

        await this.delay(1650);
        this.nextTurn();
        return;
      } else {
        // Standing on a purple_grey see which CANNOT be turned into a denominational headquarters!
        this.showBanner(
          `${currentSee.name} is Purple/Grey and cannot be a HQ! ${p.name} must move to another see first.`,
          COLORS.purple.hex,
          2200
        );
        this.logEvent(`⚠️ ${p.name} cannot establish HQ at ${currentSee.name} (Purple/Grey) — must move first.`);
      }
    }

    await this.promptMove(p);
  }

  async promptMove(p) {
    this.state.phase = 'CHOOSE_MOVE';
    this.updateTurnBanner();

    if (!p.isHuman) {
      await this.delay(this.state.movesLeft === 1 ? 420 : 600);
      if (this.state.phase !== 'CHOOSE_MOVE') return;
      const targetId = this.chooseAIMove(p);
      this.executeMove(p, targetId);
    }
  }

  chooseAIMove(p) {
    const currentSee = this.state.sees[p.see];
    const neighbors = currentSee.neighbors;

    // 1. Score each immediate neighbor
    let bestScore = -Infinity;
    let bestNeighbors = [];

    for (const nId of neighbors) {
      const nSee = this.state.sees[nId];
      let score = Math.random() * 6;

      // Avoid immediately backtracking on step 2 of a friendly march
      if (this.state.prevSeeThisTurn && nId === this.state.prevSeeThisTurn) {
        score -= 50;
      }

      // If we need a capital and are currently stuck on purple_grey, move to any non-purple_grey see immediately
      if (p.needsCapital && !this.canBeCapital(currentSee) && this.canBeCapital(nSee)) {
        score += 100;
      }

      // Rival capital right next door? High priority gank!
      const capVictim = this.state.primates.find((other) => !other.eliminated && other.id !== p.id && other.capital === nId);
      if (capVictim) score += 65;

      // Unowned see? Strong priority to expand!
      if (!this.isSeeFriendly(p, nSee)) {
        score += 42;
        if (nSee.color === 'grey') score += 8;
      }

      // Rival primate standing there? Exciting duel if we're strong
      const rivalHere = this.state.primates.find((other) => !other.eliminated && other.id !== p.id && other.see === nId);
      if (rivalHere) score += 22;

      if (score > bestScore) {
        bestScore = score;
        bestNeighbors = [nId];
      } else if (Math.abs(score - bestScore) < 0.01) {
        bestNeighbors.push(nId);
      }
    }

    // 2. If all immediate neighbors are already friendly, BFS toward nearest non-friendly see!
    const hasUnownedNeighbor = neighbors.some((nId) => !this.isSeeFriendly(p, this.state.sees[nId]));
    if (!hasUnownedNeighbor && !(p.needsCapital && !this.canBeCapital(currentSee))) {
      const bfsNext = this.findStepTowardNearestTarget(p);
      if (bfsNext) return bfsNext;
    }

    return bestNeighbors[Math.floor(Math.random() * bestNeighbors.length)];
  }

  findStepTowardNearestTarget(p) {
    const queue = [[p.see, null]];
    const visited = new Set([p.see]);
    while (queue.length > 0) {
      const [curr, firstStep] = queue.shift();
      const see = this.state.sees[curr];
      if (curr !== p.see && !this.isSeeFriendly(p, see)) {
        return firstStep;
      }
      for (const nId of see.neighbors) {
        if (!visited.has(nId)) {
          visited.add(nId);
          queue.push([nId, firstStep || nId]);
        }
      }
    }
    return null;
  }

  async executeMove(primate, targetSeeId) {
    this.state.phase = 'ANIMATING';
    this.tooltipEl.classList.add('hidden');
    document.getElementById('end-turn-btn')?.classList.add('hidden');
    const fromSee = this.state.sees[primate.see];
    const toSee = this.state.sees[targetSeeId];

    sfx.playStep();
    await this.renderer.animateMove(primate.id, fromSee, toSee, 0.42);
    primate.see = targetSeeId;

    // 1. Check if another primate is occupying the destination see
    const defender = this.state.primates.find((other) => !other.eliminated && other.id !== primate.id && other.see === targetSeeId);
    if (defender) {
      const skipNow = this.isAutoSkipActive() && !primate.isHuman && !defender.isHuman;
      this.logEvent(`⚔️ PRIMATE DUEL at ${toSee.name}: ${primate.name} vs ${defender.name}!`);
      if (!skipNow) {
        this.showBanner(`PRIMATE DUEL at ${toSee.name}! ${primate.name} vs ${defender.name}!`, COLORS[primate.color].hex, 1400);
        await this.delay(700);
      }

      const result = await this.runBrawl(primate, defender, toSee, true);
      if (result.winner === 'left') {
        primate.brawlsWon++;
        this.logEvent(`🏆 ${primate.name} defeated ${defender.name} at ${toSee.name}!`);
        // Claim the see if it's not already friendly
        if (!this.isSeeFriendly(primate, toSee)) {
          this.claimSee(primate, toSee);
        }
        // If defender has no sees left after being defeated here, that's the end of their denomination!
        if (this.countSolidSeesForColor(defender.color) === 0) {
          this.eliminatePrimate(defender, toSee.name);
        } else {
          await this.respawnPrimateAtCapital(defender, toSee.id);
        }
      } else {
        defender.brawlsWon++;
        this.logEvent(`🏆 ${defender.name} repelled ${primate.name} at ${toSee.name}!`);
        if (this.countSolidSeesForColor(primate.color) === 0) {
          this.eliminatePrimate(primate, toSee.name);
        } else {
          await this.respawnPrimateAtCapital(primate, toSee.id);
        }
      }

      this.updateScoreboard();
      if (this.checkVictory()) return;
      await this.delay(550);
      this.nextTurn();
      return;
    }

    // 2. No other primate here — check color & Purple/Grey rule
    if (toSee.color === primate.color || (primate.color === 'purple' && toSee.color === 'purple_grey')) {
      this.state.movesLeft -= 1;
      this.state.prevSeeThisTurn = fromSee.id;

      if (primate.color === 'purple' && toSee.color === 'purple_grey') {
        this.logEvent(`🕊️ ${primate.name} walked freely into ${toSee.name} (Purple/Grey — no fight!).`);
      } else {
        this.logEvent(`🚶 ${primate.name} moved across friendly see ${toSee.name}.`);
      }

      if (this.state.movesLeft > 0) {
        if (primate.isHuman) {
          this.showBanner(`${primate.name} has 1 bonus move across friendly territory!`, COLORS[primate.color].hex, 1300);
        }
        await this.delay(220);
        await this.promptMove(primate);
        return;
      }

      await this.delay(250);
      this.nextTurn();
      return;
    }

    // 3. Not primate's color -> Fight the Local Denominational Monkey!
    const localMonkey = getLocalMonkeyForSee(toSee);
    const skipNow = this.isAutoSkipActive() && !primate.isHuman;
    this.logEvent(`🐒 ${primate.name} challenges the ${localMonkey.name}!`);
    if (!skipNow) {
      this.showBanner(`${primate.name} fights the ${localMonkey.name}!`, COLORS[primate.color].hex, 1200);
      await this.delay(550);
    }

    const result = await this.runBrawl(primate, localMonkey, toSee, false);
    if (result.winner === 'left') {
      primate.brawlsWon++;
      this.claimSee(primate, toSee);
      this.logEvent(`🚩 ${primate.name} conquered ${toSee.name}!`);
    } else {
      // Repelled back to previous see!
      this.logEvent(`💥 The ${localMonkey.name} repelled ${primate.name} back to ${fromSee.name}!`);
      this.showBanner(`${primate.name} was repelled back to ${fromSee.name}!`, '#dc2626', 1600);
      await this.renderer.animateMove(primate.id, toSee, fromSee, 0.36);
      primate.see = fromSee.id;
    }

    this.updateScoreboard();
    if (this.checkVictory()) return;
    await this.delay(500);
    this.nextTurn();
  }

  claimSee(primate, see) {
    see.color = primate.color;
    sfx.playCapture();
    this.renderer.triggerConsecrateFx(see, primate.color);
    this.checkCapitalGanked(see.id, primate);
  }

  checkCapitalGanked(seeId, conqueror) {
    const victim = this.state.primates.find((p) => !p.eliminated && p.id !== conqueror.id && p.capital === seeId);
    if (victim) {
      victim.capital = null;
      victim.needsCapital = true;
      conqueror.capitalsGanked++;
      // If they were just defeated on their last see, eliminatePrimate handles the announcement
      if (this.countSolidSeesForColor(victim.color) === 0 && victim.see === seeId) {
        return;
      }
      sfx.playGanked();
      const seeName = this.state.sees[seeId].name;
      this.showBanner(
        `🔥 ${seeName.toUpperCase()} GANKED! ${victim.name} will lose their next turn to make a new HQ!`,
        '#b91c1c',
        2600
      );
      this.logEvent(`🔥 ${conqueror.name} GANKED ${victim.name}'s capital (${seeName})!`);
    }
  }

  async respawnPrimateAtCapital(loser, foughtSeeId) {
    let destId = loser.capital;
    // If loser has no capital right now (or just got ganked on their capital), retreat to nearest owned see or an adjacent see
    if (!destId || destId === foughtSeeId) {
      const owned = Object.values(this.state.sees).filter(
        (s) => s.id !== foughtSeeId && this.isSeeFriendly(loser, s)
      );
      if (owned.length > 0) {
        destId = owned[0].id;
      } else {
        const adj = this.state.sees[foughtSeeId].neighbors;
        destId = adj[0] || loser.startSee;
      }
      this.logEvent(`💨 ${loser.name} retreated to ${this.state.sees[destId].name} (no HQ!).`);
    } else {
      this.logEvent(`↩️ ${loser.name} respawned at their capital: ${this.state.sees[destId].name}!`);
      this.showBanner(`${loser.name} respawns at ${this.state.sees[destId].name}!`, COLORS[loser.color].hex, 1600);
    }

    const fromSee = this.state.sees[loser.see];
    const toSee = this.state.sees[destId];
    await this.renderer.animateMove(loser.id, fromSee, toSee, 0.48);
    loser.see = destId;
  }

  isAutoSkipActive() {
    const chk = document.getElementById('auto-skip-cpu-chk');
    return Boolean(this.autoSkipCpu || chk?.checked);
  }

  async runBrawl(leftFighter, rightFighter, see, isPrimateDuel) {
    const bothAI = !leftFighter.isHuman && !rightFighter.isHuman;
    if (bothAI && this.isAutoSkipActive()) {
      const power = (f) =>
        (f.stats.maxHp / 100) * 0.5 +
        ((f.stats.meleeDamage + f.stats.barrelDamage) / 40) * 0.25 +
        Math.random() * 0.65;
      const winner = power(leftFighter) >= power(rightFighter) ? 'left' : 'right';
      await this.delay(120);
      return { winner, skipped: true };
    }

    this.state.phase = 'BRAWL';
    this.brawlModal.classList.remove('hidden');

    // Update Brawl Modal Header & Controls Hint
    document.getElementById('brawl-title').textContent = isPrimateDuel
      ? `⚔️ PRIMATE DUEL — ${see.name.toUpperCase()}`
      : `🐒 MONASTERY BRAWL — ${see.name.toUpperCase()}`;

    const leftNameEl = document.getElementById('brawl-left-name');
    const rightNameEl = document.getElementById('brawl-right-name');
    const leftBar = document.getElementById('brawl-left-hp');
    const rightBar = document.getElementById('brawl-right-hp');
    const leftText = document.getElementById('brawl-left-hp-text');
    const rightText = document.getElementById('brawl-right-hp-text');
    const skipBtn = document.getElementById('skip-brawl-btn');
    const controlsHint = document.getElementById('brawl-controls-hint');

    leftNameEl.textContent = leftFighter.name;
    leftNameEl.style.color = COLORS[leftFighter.color]?.light || '#fff';
    rightNameEl.textContent = rightFighter.name;
    rightNameEl.style.color = COLORS[rightFighter.color]?.light || '#fff';

    leftBar.style.background = COLORS[leftFighter.color]?.hex || '#dc2626';
    rightBar.style.background = COLORS[rightFighter.color]?.hex || '#78716c';

    const bothHuman = leftFighter.isHuman && rightFighter.isHuman;
    skipBtn.classList.toggle('hidden', !bothAI);

    if (bothHuman) {
      controlsHint.textContent = `P1 (${leftFighter.name}): A/D Move · W Jump · F Attack · G Barrel   |   P2 (${rightFighter.name}): ←/→ Move · ↑ Jump · K Attack · L Barrel`;
    } else if (bothAI) {
      controlsHint.textContent = `AI vs AI Brawl (1.35x speed) — Watch or click "Skip Brawl" to auto-resolve!`;
    } else {
      const human = leftFighter.isHuman ? leftFighter : rightFighter;
      const glideNote = human.stats.glide ? ' (Hold Jump to Glide!)' : '';
      controlsHint.textContent = `Controls: A/D or ←/→ Move · W/↑/Space Jump${glideNote} · F/J Melee · G/K Throw Barrel`;
    }

    const result = await this.brawlEngine.start({
      left: leftFighter,
      right: rightFighter,
      see,
      isPrimateDuel,
      onHudUpdate: (f0, f1) => {
        leftBar.style.width = `${Math.max(0, (f0.hp / f0.maxHp) * 100)}%`;
        rightBar.style.width = `${Math.max(0, (f1.hp / f1.maxHp) * 100)}%`;
        leftText.textContent = `${Math.ceil(f0.hp)}/${f0.maxHp}`;
        rightText.textContent = `${Math.ceil(f1.hp)}/${f1.maxHp}`;
      },
    });

    this.brawlModal.classList.add('hidden');
    return result;
  }

  checkVictory() {
    for (const p of this.state.primates) {
      if (this.countSeesForColor(p.color) >= TOTAL_SEES) {
        this.state.phase = 'VICTORY';
        this.state.winner = p;
        sfx.playVictory();
        this.showVictoryModal(p);
        return true;
      }
    }
    return false;
  }

  showVictoryModal(winner) {
    const capSeeId = winner.capital || winner.startSee;
    const capName = this.state.sees[capSeeId]?.name || winner.startSee;
    document.getElementById('victory-sprite').src = winner.sprite;
    document.getElementById('victory-name').textContent = `${winner.name} Wins!`;
    document.getElementById('victory-name').style.color = COLORS[winner.color].light;
    document.getElementById('victory-sub').textContent = `All ${TOTAL_SEES} European Sees bow to the Primate of ${capName}!`;
    document.getElementById('victory-stats').innerHTML = `
      <div><strong>Rounds:</strong> ${this.state.round}</div>
      <div><strong>Brawls Won:</strong> ${winner.brawlsWon}</div>
      <div><strong>Capitals Ganked:</strong> ${winner.capitalsGanked}</div>
    `;
    this.victoryModal.classList.remove('hidden');
  }

  nextTurn() {
    const total = this.state.primates.length;
    for (let step = 0; step < total; step++) {
      this.state.turnIndex = (this.state.turnIndex + 1) % total;
      if (this.state.turnIndex === 0) {
        this.state.round++;
      }
      if (!this.state.primates[this.state.turnIndex].eliminated) {
        this.beginTurn();
        return;
      }
    }
  }

  updateScoreboard() {
    if (!this.state) return;
    const activeId = this.state.primates[this.state.turnIndex]?.id;
    this.scoreboardEl.innerHTML = this.state.primates
      .map((p) => {
        const count = this.countSeesForColor(p.color);
        const col = COLORS[p.color];
        const capBlock = p.eliminated
          ? `<div class="cap-box"><span class="cap-tag ganked">💀 EXTINCT</span></div>`
          : `<div class="cap-box">
               <span class="cap-prefix">Primate of</span>
               <span class="cap-tag ${p.needsCapital ? 'ganked' : ''}">${p.capital ? `👑 ${this.state.sees[p.capital].name}` : '👑 GANKED!'}</span>
             </div>`;
        const isActive = !p.eliminated && p.id === activeId && this.state.phase !== 'SETUP';
        return `
          <div class="faction-card ${isActive ? 'active' : ''} ${p.eliminated ? 'eliminated' : ''}" style="--faction-color: ${col.hex}; --faction-light: ${col.light}">
            <img class="faction-avatar" src="${p.sprite}" alt="${p.name}" />
            <div class="faction-info">
              <div class="faction-name">${p.name} <span class="role-badge">${p.isHuman ? 'P' : 'AI'}</span></div>
              <div class="faction-meta">
                <span class="see-count">${count}/${TOTAL_SEES} Sees</span>
              </div>
            </div>
            ${capBlock}
          </div>
        `;
      })
      .join('');
  }

  updateTurnBanner() {
    if (!this.state) return;
    const p = this.state.primates[this.state.turnIndex];
    const col = COLORS[p.color];
    const seeName = this.state.sees[p.see].name;
    const isBonusStep = this.state.movesLeft === 1;
    let actionText = p.isHuman
      ? (isBonusStep
          ? `Bonus Friendly Move (2/2)! Click an adjacent see from ${seeName} or End Turn`
          : `Click an adjacent see to move from ${seeName} (2 moves across friendly sees)`)
      : `AI is plotting a move from ${seeName}...`;
    if (p.needsCapital) {
      actionText = `Capital ganked! Must establish new HQ.`;
    }
    this.turnBannerEl.innerHTML = `
      <span class="turn-dot" style="background:${col.hex}"></span>
      <strong>Round ${this.state.round}</strong> · <span style="color:${col.light}">${p.name}'s Turn</span> — ${actionText}
    `;
    const endTurnBtn = document.getElementById('end-turn-btn');
    if (endTurnBtn) {
      endTurnBtn.classList.toggle('hidden', !(this.state.phase === 'CHOOSE_MOVE' && p.isHuman && isBonusStep));
    }
  }

  updateTooltip(seeId, clientX, clientY) {
    if (!seeId || !this.state) {
      this.tooltipEl.classList.add('hidden');
      return;
    }
    const see = this.state.sees[seeId];
    const col = COLORS[see.color] || COLORS.grey;
    const active = this.state.primates[this.state.turnIndex];
    const capOwner = this.state.primates.find((p) => !p.eliminated && p.capital === seeId);
    const occupant = this.state.primates.find((p) => !p.eliminated && p.see === seeId);

    let moveHint = '';
    if (this.state.phase === 'CHOOSE_MOVE' && active?.isHuman && this.state.sees[active.see].neighbors.includes(seeId)) {
      if (occupant && occupant.id !== active.id) {
        moveHint = `<div class="tt-action duel">⚔️ Click to DUEL ${occupant.name}!</div>`;
      } else if (see.color === active.color) {
        moveHint = `<div class="tt-action safe">✓ Click to move (Friendly See)</div>`;
      } else if (active.color === 'purple' && see.color === 'purple_grey') {
        moveHint = `<div class="tt-action safe">🕊️ Click for Free Passage (No Fight!)</div>`;
      } else {
        const localMonkey = getLocalMonkeyForSee(see);
        moveHint = `<div class="tt-action fight">🐒 Click to Fight ${localMonkey.shortLabel}!</div>`;
      }
    }

    const colorLabel = see.color === 'grey' && see.startsCalvinist ? 'Neutral (Calvinist)' : col.label;
    this.tooltipEl.innerHTML = `
      <div class="tt-title">${see.name}</div>
      <div class="tt-row"><span class="tt-swatch" style="background:${col.hex}"></span> ${colorLabel}</div>
      ${see.color === 'purple_grey' ? `<div class="tt-note">Purple enters free · Cannot be HQ</div>` : ''}
      ${capOwner ? `<div class="tt-cap">👑 ${capOwner.name}'s Denominational Capital</div>` : ''}
      ${occupant ? `<div class="tt-occ">📍 Occupied by ${occupant.name}</div>` : ''}
      ${moveHint}
    `;

    this.tooltipEl.classList.remove('hidden');
    const pad = 16;
    const left = Math.min(window.innerWidth - 250, clientX + pad);
    const top = Math.min(window.innerHeight - 150, clientY + pad);
    this.tooltipEl.style.left = `${left}px`;
    this.tooltipEl.style.top = `${top}px`;
  }

  showBanner(text, color = '#eab308', duration = 1800) {
    this.bannerEl.textContent = text;
    this.bannerEl.style.borderColor = color;
    this.bannerEl.classList.remove('hidden');
    clearTimeout(this.bannerTimeout);
    this.bannerTimeout = setTimeout(() => {
      this.bannerEl.classList.add('hidden');
    }, duration);
  }

  logEvent(text) {
    const li = document.createElement('li');
    li.textContent = text;
    this.logListEl.prepend(li);
    while (this.logListEl.children.length > 18) {
      this.logListEl.removeChild(this.logListEl.lastChild);
    }
  }

  delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GameController();
});
