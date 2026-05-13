/* ═══════════════════════════════════════════════════════════
   MCTS MARIO — JavaScript Engine
   Sections:
     1. Level generation
     2. Mario physics / game state
     3. MCTS Node
     4. MCTS Agent (4 loops)
     5. Game Canvas renderer
     6. Tree Canvas renderer
     7. UI controller
   ═══════════════════════════════════════════════════════════ */

'use strict';

// ─────────────────────────────────────────────────────────────
// 1. LEVEL GENERATION
// ─────────────────────────────────────────────────────────────
const GRID_W = 50;
const GRID_H = 10;
const MAX_STEPS = 160;

const TILE = { AIR: 0, GROUND: 1, GAP: 2, COIN: 3, PIPE: 4 };

function seededRng(seed) {
    let s = seed;
    return () => { s = (s * 1664525 + 1013904223) & 0xffffffff; return (s >>> 0) / 0xffffffff; };
}

function generateLevel(seed = 42) {
    const rng = seededRng(seed);
    const gh = [];   // ground height per column (row index, 0=top)
    let h = 7;

    for (let x = 0; x < GRID_W; x++) {
        if (x > 4 && rng() < 0.12) h = Math.max(5, Math.min(8, h + (rng() < 0.5 ? -1 : 1)));
        gh.push(h);
    }

    // Insert 2 gaps
    const gaps = [];
    for (let g = 0; g < 2; g++) {
        const gx = Math.floor(rng() * (GRID_W - 20)) + 10;
        const gw = Math.floor(rng() * 2) + 2;
        gaps.push({ x: gx, w: gw });
    }
    gaps.forEach(({ x, w }) => {
        for (let dx = 0; dx < w; dx++) if (x + dx < GRID_W) gh[x + dx] = GRID_H + 1; // gap = no ground
    });

    // Enemies (simple Goombas)
    const enemies = [];
    for (let i = 0; i < 4; i++) {
        const ex = Math.floor(rng() * (GRID_W - 15)) + 8;
        const ey = (gh[ex] <= GRID_H) ? gh[ex] - 1 : 7;
        enemies.push({ x: ex + 0.5, y: ey, dir: 1 });
    }

    // Coins
    const coins = [];
    for (let i = 0; i < 8; i++) {
        const cx = Math.floor(rng() * (GRID_W - 6)) + 3;
        const cy = (gh[cx] <= GRID_H) ? gh[cx] - 2 : 5;
        coins.push({ x: cx + 0.5, y: cy, collected: false });
    }

    return { gh, enemies, coins };
}

// ─────────────────────────────────────────────────────────────
// 2. MARIO GAME STATE
// ─────────────────────────────────────────────────────────────
const ACTIONS = [
    { id: 0, name: 'RIGHT', vx: 0.55, jump: false },
    { id: 1, name: 'R+JUMP', vx: 0.70, jump: true },
    { id: 2, name: 'LEFT', vx: -0.35, jump: false },
    { id: 3, name: 'JUMP', vx: 0.10, jump: true },
    { id: 4, name: 'SPEED →', vx: 1.00, jump: false },
    { id: 5, name: 'SPD+JUMP', vx: 0.85, jump: true },
];

const VY_JUMP = -1.5;
const GRAVITY = 0.22;

class GameState {
    constructor(level) {
        this.level = level;   // shared reference — read-only during MCTS
        this.x = 1.5;
        this.y = (level.gh[1] <= GRID_H) ? level.gh[1] - 1 : 6;
        this.vx = 0;
        this.vy = 0;
        this.onGround = true;
        this.dead = false;
        this.won = false;
        this.step = 0;
        this.score = 0;
        // Deep-copy mutable parts
        this.enemies = level.enemies.map(e => ({ ...e }));
        this.coins = level.coins.map(c => ({ ...c }));
    }

    clone() {
        const s = Object.create(GameState.prototype);
        s.level = this.level;
        s.x = this.x;
        s.y = this.y;
        s.vx = this.vx;
        s.vy = this.vy;
        s.onGround = this.onGround;
        s.dead = this.dead;
        s.won = this.won;
        s.step = this.step;
        s.score = this.score;
        s.enemies = this.enemies.map(e => ({ ...e }));
        s.coins = this.coins.map(c => ({ ...c }));
        return s;
    }

    isTerminal() {
        return this.dead || this.won || this.step >= MAX_STEPS;
    }

    _groundAt(xi) {
        xi = Math.max(0, Math.min(GRID_W - 1, xi));
        return this.level.gh[xi];
    }

    applyAction(actionId) {
        if (this.isTerminal()) return;
        const a = ACTIONS[actionId];

        this.vx = a.vx;
        if (a.jump && this.onGround) {
            this.vy = VY_JUMP;
            this.onGround = false;
        }

        // Gravity
        this.vy += GRAVITY;

        // Move
        this.x += this.vx;
        this.y += this.vy;

        // Clamp x
        this.x = Math.max(0, Math.min(GRID_W - 1, this.x));

        // Ground collision
        const xi = Math.floor(this.x);
        const gh = this._groundAt(xi);

        if (gh > GRID_H) {
            // Gap — fall
            if (this.y > GRID_H + 1) { this.dead = true; return; }
        } else {
            if (this.y >= gh - 1) {
                this.y = gh - 1;
                this.vy = 0;
                this.onGround = true;
            } else {
                this.onGround = false;
            }
        }

        // Move enemies
        for (const e of this.enemies) {
            e.x += e.dir * 0.25;
            const exi = Math.floor(e.x);
            const egh = this._groundAt(exi);
            if (egh > GRID_H || exi <= 0 || exi >= GRID_W - 1) e.dir *= -1;
        }

        // Enemy collision
        for (const e of this.enemies) {
            if (Math.abs(this.x - e.x) < 0.8 && Math.abs(this.y - e.y) < 0.8) {
                this.dead = true; return;
            }
        }

        // Coin collection
        for (const c of this.coins) {
            if (!c.collected && Math.abs(this.x - c.x) < 0.7 && Math.abs(this.y - c.y) < 0.7) {
                c.collected = true;
                this.score += 20;
            }
        }

        // Win
        if (this.x >= GRID_W - 2) {
            this.won = true;
            this.score += 500 + (MAX_STEPS - this.step) * 2;
            return;
        }

        this.score += this.vx * 0.3;
        this.step++;
    }

    evaluate() {
        if (this.won) return 1000 + this.score + (MAX_STEPS - this.step);
        if (this.dead) return this.score - 80;
        return this.score + this.x * 8;
    }
}

// ─────────────────────────────────────────────────────────────
// 3. MCTS NODE
// ─────────────────────────────────────────────────────────────
let _nodeId = 0;

class MCTSNode {
    constructor(state, parent = null, actionId = null) {
        this.id = _nodeId++;
        this.state = state;
        this.parent = parent;
        this.actionId = actionId;
        this.children = [];
        this.N = 0;
        this.Q = 0;
        this.depth = parent ? parent.depth + 1 : 0;
        // Shuffle untried actions
        this.untried = [...ACTIONS.map(a => a.id)].sort(() => Math.random() - 0.5);
    }

    get value() { return this.N > 0 ? this.Q / this.N : 0; }

    uct(C = Math.SQRT2) {
        if (this.N === 0) return Infinity;
        return this.Q / this.N + C * Math.sqrt(Math.log(this.parent.N) / this.N);
    }

    isFullyExpanded() { return this.untried.length === 0; }

    bestChild(C = Math.SQRT2) {
        return this.children.reduce((best, c) => c.uct(C) > best.uct(C) ? c : best, this.children[0]);
    }

    mostVisited() {
        return this.children.reduce((best, c) => c.N > best.N ? c : best, this.children[0]);
    }
}

// ─────────────────────────────────────────────────────────────
// 4. MCTS AGENT — THE FOUR LOOPS
// ─────────────────────────────────────────────────────────────
class MCTSAgent {
    constructor(iterations = 200, rolloutDepth = 25, C = Math.SQRT2) {
        this.iterations = iterations;
        this.rolloutDepth = rolloutDepth;
        this.C = C;
    }

    /* ── LOOP 1: SELECTION ────────────────────────────────────
       Walk down tree via UCT until reaching an expandable node */
    _select(root) {
        let node = root;
        while (!node.state.isTerminal()) {
            if (!node.isFullyExpanded()) return node;
            node = node.bestChild(this.C);
        }
        return node;
    }

    /* ── LOOP 2: EXPANSION ────────────────────────────────────
       Add one new child for an untried action               */
    _expand(node) {
        if (node.state.isTerminal() || node.untried.length === 0) return node;
        const actionId = node.untried.pop();
        const ns = node.state.clone();
        ns.applyAction(actionId);
        const child = new MCTSNode(ns, node, actionId);
        node.children.push(child);
        return child;
    }

    /* ── LOOP 3: SIMULATION (ROLLOUT) ────────────────────────
       Play randomly to terminal / depth limit               */
    _simulate(node) {
        const s = node.state.clone();
        let d = 0;
        while (!s.isTerminal() && d < this.rolloutDepth) {
            // Slightly biased: 40% pick action that maximises vx
            const pick = Math.random() < 0.4
                ? ACTIONS.reduce((b, a) => a.vx > b.vx ? a : b, ACTIONS[0]).id
                : ACTIONS[Math.floor(Math.random() * ACTIONS.length)].id;
            s.applyAction(pick);
            d++;
        }
        return s.evaluate();
    }

    /* ── LOOP 4: BACKPROPAGATION ──────────────────────────────
       Walk from expanded node to root updating N, Q         */
    _backprop(node, reward) {
        let cur = node;
        while (cur) {
            cur.N++;
            cur.Q += reward;
            cur = cur.parent;
        }
    }

    /* ── MAIN SEARCH ─────────────────────────────────────────
       Run all 4 loops for n iterations, return best action + root */
    search(state) {
        _nodeId = 0;
        const root = new MCTSNode(state.clone());

        for (let i = 0; i < this.iterations; i++) {
            const leaf = this._select(root);    // 1. Select
            const child = this._expand(leaf);    // 2. Expand
            const reward = this._simulate(child); // 3. Simulate
            this._backprop(child, reward);        // 4. Backprop
        }

        if (!root.children.length) return { actionId: 0, root };
        return { actionId: root.mostVisited().actionId, root };
    }
}

// ─────────────────────────────────────────────────────────────
// 5. GAME CANVAS RENDERER
// ─────────────────────────────────────────────────────────────
const CELL = 14;  // pixels per tile on the game canvas

const PAL = {
    sky: '#1a0a2e',
    skyHi: '#2d1b4e',
    ground: '#7c4a1a',
    groundTop: '#228b22',
    gap: '#0a0514',
    pipe: '#1a7a1a',
    pipeDark: '#0f5c0f',
    coin: '#ffd700',
    coinGlow: 'rgba(255,215,0,0.3)',
    mario: '#e63946',
    marioHat: '#c1121f',
    marioSkin: '#f4a261',
    enemy: '#6d3a2a',
    enemyEye: '#fff',
    path: 'rgba(56,217,169,0.7)',
    rollout: 'rgba(253,150,68,0.4)',
    flag: '#ffd60a',
    flagPole: '#aaa',
    star: '#ffd60a',
};

class GameRenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.cam = 0;   // camera x offset in tiles
    }

    _px(tileX) { return (tileX - this.cam) * CELL; }
    _py(tileY) { return tileY * CELL; }

    render(state, planPath = [], rolloutPts = []) {
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;

        // Camera follows Mario
        const visibleTiles = W / CELL;
        this.cam = Math.max(0, Math.min(GRID_W - visibleTiles, state.x - visibleTiles * 0.35));

        // Sky gradient
        const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
        skyGrad.addColorStop(0, PAL.skyHi);
        skyGrad.addColorStop(1, PAL.sky);
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, W, H);

        // Stars (static, based on position)
        ctx.fillStyle = PAL.star;
        for (let i = 0; i < 30; i++) {
            const sx = ((i * 137 + 7) % GRID_W) * CELL - this.cam * CELL * 0.2;
            const sy = ((i * 97 + 3) % 5) * 14 + 4;
            const sr = (i % 3 === 0) ? 1.5 : 0.8;
            ctx.beginPath();
            ctx.arc(((sx % W) + W) % W, sy, sr, 0, Math.PI * 2);
            ctx.fill();
        }

        // Ground columns
        for (let x = Math.floor(this.cam); x <= Math.ceil(this.cam + visibleTiles + 1); x++) {
            if (x < 0 || x >= GRID_W) continue;
            const px = this._px(x);
            const gh = state.level.gh[x];

            if (gh > GRID_H) {
                // Gap — dark abyss
                ctx.fillStyle = PAL.gap;
                ctx.fillRect(px, 0, CELL, H);
                // Abyss gradient
                const abyssGrad = ctx.createLinearGradient(0, H * 0.6, 0, H);
                abyssGrad.addColorStop(0, 'transparent');
                abyssGrad.addColorStop(1, 'rgba(255,0,50,0.15)');
                ctx.fillStyle = abyssGrad;
                ctx.fillRect(px, 0, CELL, H);
                continue;
            }

            // Grass top
            ctx.fillStyle = PAL.groundTop;
            ctx.fillRect(px, (gh - 1) * CELL, CELL, CELL);

            // Ground body
            const groundGrad = ctx.createLinearGradient(0, gh * CELL, 0, H);
            groundGrad.addColorStop(0, PAL.ground);
            groundGrad.addColorStop(1, '#4a2a0a');
            ctx.fillStyle = groundGrad;
            ctx.fillRect(px, gh * CELL, CELL, H - gh * CELL);

            // Grid lines on ground
            ctx.fillStyle = 'rgba(0,0,0,0.15)';
            for (let gy = gh; gy < GRID_H; gy++) {
                ctx.fillRect(px, gy * CELL, CELL, 1);
            }
            ctx.fillRect(px + CELL - 1, gh * CELL, 1, H - gh * CELL);
        }

        // Flag / goal
        const flagX = this._px(GRID_W - 2);
        const flagGH = state.level.gh[GRID_W - 2];
        const flagTopY = (flagGH <= GRID_H ? (flagGH - 1) : 4) * CELL - 40;
        ctx.fillStyle = PAL.flagPole;
        ctx.fillRect(flagX + CELL / 2 - 1, flagTopY, 2, 50);
        ctx.fillStyle = PAL.flag;
        ctx.beginPath();
        ctx.moveTo(flagX + CELL / 2 + 1, flagTopY);
        ctx.lineTo(flagX + CELL / 2 + 14, flagTopY + 7);
        ctx.lineTo(flagX + CELL / 2 + 1, flagTopY + 14);
        ctx.closePath();
        ctx.fill();

        // Coins
        for (const c of state.coins) {
            if (c.collected) continue;
            const cx = this._px(c.x);
            const cy = this._py(c.y);
            if (cx < -CELL || cx > W + CELL) continue;
            ctx.fillStyle = PAL.coinGlow;
            ctx.beginPath();
            ctx.arc(cx + CELL / 2, cy + CELL / 2, CELL * 0.75, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = PAL.coin;
            ctx.beginPath();
            ctx.arc(cx + CELL / 2, cy + CELL / 2, CELL * 0.35, 0, Math.PI * 2);
            ctx.fill();
        }

        // Rollout ghost path
        if (rolloutPts.length > 1) {
            ctx.save();
            ctx.setLineDash([3, 4]);
            ctx.strokeStyle = PAL.rollout;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            rolloutPts.forEach((p, i) => {
                const px = this._px(p.x) + CELL / 2;
                const py = this._py(p.y) + CELL / 2;
                if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            });
            ctx.stroke();
            ctx.restore();
        }

        // Plan path (best MCTS path)
        if (planPath.length > 1) {
            ctx.save();
            ctx.strokeStyle = PAL.path;
            ctx.lineWidth = 2;
            ctx.shadowColor = PAL.path;
            ctx.shadowBlur = 6;
            ctx.beginPath();
            planPath.forEach((p, i) => {
                const px = this._px(p.x) + CELL / 2;
                const py = this._py(p.y) + CELL / 2;
                if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            });
            ctx.stroke();
            // Dots
            planPath.forEach((p, i) => {
                const alpha = 0.3 + 0.6 * (i / planPath.length);
                ctx.fillStyle = `rgba(56,217,169,${alpha})`;
                ctx.beginPath();
                ctx.arc(this._px(p.x) + CELL / 2, this._py(p.y) + CELL / 2, 2.5, 0, Math.PI * 2);
                ctx.fill();
            });
            ctx.restore();
        }

        // Enemies
        for (const e of state.enemies) {
            const ex = this._px(e.x);
            const ey = this._py(e.y);
            if (ex < -CELL * 2 || ex > W + CELL) continue;
            this._drawEnemy(ctx, ex, ey);
        }

        // Mario
        this._drawMario(ctx, this._px(state.x), this._py(state.y), state.onGround, state.dead);
    }

    _drawMario(ctx, px, py, onGround, dead) {
        if (dead) {
            ctx.fillStyle = 'rgba(255,100,100,0.7)';
            ctx.beginPath();
            ctx.arc(px + CELL / 2, py, CELL * 0.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = `${CELL}px serif`;
            ctx.textAlign = 'center';
            ctx.fillText('✕', px + CELL / 2, py + CELL * 0.4);
            return;
        }
        // Hat
        ctx.fillStyle = PAL.marioHat;
        ctx.fillRect(px + 2, py - 5, CELL - 4, 5);
        ctx.fillRect(px, py - 3, CELL, 3);
        // Body
        ctx.fillStyle = PAL.mario;
        ctx.fillRect(px + 1, py, CELL - 2, CELL - 3);
        // Face
        ctx.fillStyle = PAL.marioSkin;
        ctx.fillRect(px + 3, py + 2, CELL - 6, 5);
        // Eyes
        ctx.fillStyle = '#000';
        ctx.fillRect(px + 4, py + 3, 2, 2);
        ctx.fillRect(px + 8, py + 3, 2, 2);
        // Legs
        ctx.fillStyle = '#3a2a10';
        ctx.fillRect(px + 1, py + CELL - 4, 5, 4);
        ctx.fillRect(px + CELL - 6, py + CELL - 4, 5, 4);
        // Glow when jumping
        if (!onGround) {
            ctx.save();
            ctx.shadowColor = PAL.mario;
            ctx.shadowBlur = 10;
            ctx.strokeStyle = 'rgba(230,57,70,0.4)';
            ctx.lineWidth = 1;
            ctx.strokeRect(px, py - 5, CELL, CELL + 5);
            ctx.restore();
        }
    }

    _drawEnemy(ctx, px, py) {
        // Body
        ctx.fillStyle = PAL.enemy;
        ctx.beginPath();
        ctx.ellipse(px + CELL / 2, py + CELL * 0.6, CELL * 0.45, CELL * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
        // Head
        ctx.fillStyle = '#8b4513';
        ctx.beginPath();
        ctx.ellipse(px + CELL / 2, py + 3, CELL * 0.4, CELL * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
        // Eyes
        ctx.fillStyle = PAL.enemyEye;
        ctx.beginPath();
        ctx.arc(px + 4, py + 3, 2, 0, Math.PI * 2);
        ctx.arc(px + CELL - 4, py + 3, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f00';
        ctx.beginPath();
        ctx.arc(px + 4, py + 3.5, 1, 0, Math.PI * 2);
        ctx.arc(px + CELL - 4, py + 3.5, 1, 0, Math.PI * 2);
        ctx.fill();
    }
}

// ─────────────────────────────────────────────────────────────
// 6. TREE CANVAS RENDERER
// ─────────────────────────────────────────────────────────────
const ACTION_COLORS = [
    '#74b9ff', // RIGHT
    '#38d9a9', // R+JUMP
    '#a29bfe', // LEFT
    '#fd9644', // JUMP
    '#f7c948', // SPEED
    '#ff6b6b', // SPD+JUMP
];

class TreeRenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
    }

    render(root) {
        if (!root) return;
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;

        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#13131c';
        ctx.fillRect(0, 0, W, H);

        // Compute positions (max 4 levels deep for clarity)
        const positions = new Map();
        this._computePositions(root, positions, W, H, 4);

        // Collect best path (most-visited chain)
        const bestPath = new Set();
        let cur = root;
        while (cur && cur.children.length > 0) {
            cur = cur.mostVisited();
            bestPath.add(cur.id);
        }

        // Draw edges first
        this._drawEdges(ctx, root, positions, bestPath, 4);

        // Draw nodes
        this._drawNodes(ctx, root, positions, bestPath, 4);

        // Root label
        ctx.font = '9px "DM Mono", monospace';
        ctx.fillStyle = 'rgba(247,201,72,0.6)';
        ctx.textAlign = 'center';
        ctx.fillText(`N=${root.N}  nodes=${this._countNodes(root)}`, W / 2, H - 6);
    }

    _computePositions(node, map, W, H, maxDepth, depth = 0, xRange = [20, W - 20], nodesByDepth = null) {
        if (!nodesByDepth) nodesByDepth = {};
        if (!nodesByDepth[depth]) nodesByDepth[depth] = [];
        nodesByDepth[depth].push(node);

        // After collecting all nodes, compute positions
        if (depth === 0) {
            this._collectByDepth(node, nodesByDepth, 0, maxDepth);
            const levels = Math.min(maxDepth + 1, Object.keys(nodesByDepth).length);
            const totalH = H - 40;
            for (let d = 0; d < levels; d++) {
                const nodes = nodesByDepth[d];
                const y = 24 + d * (totalH / Math.max(levels - 1, 1));
                nodes.forEach((n, i) => {
                    const x = (W - 40) * (i + 1) / (nodes.length + 1) + 20;
                    map.set(n.id, { x, y });
                });
            }
        }
    }

    _collectByDepth(node, byDepth, depth, maxDepth) {
        if (depth > maxDepth) return;
        if (!byDepth[depth]) byDepth[depth] = [];
        if (!byDepth[depth].includes(node)) byDepth[depth].push(node);
        for (const c of node.children) {
            this._collectByDepth(c, byDepth, depth + 1, maxDepth);
        }
    }

    _drawEdges(ctx, root, positions, bestPath, maxDepth) {
        const draw = (node, depth) => {
            if (depth >= maxDepth) return;
            const pPos = positions.get(node.id);
            if (!pPos) return;
            for (const child of node.children) {
                const cPos = positions.get(child.id);
                if (!cPos) continue;

                const isBest = bestPath.has(child.id);
                const alpha = isBest ? 0.8 : 0.1 + 0.5 * (child.N / Math.max(1, root.N));

                ctx.beginPath();
                ctx.moveTo(pPos.x, pPos.y);
                ctx.lineTo(cPos.x, cPos.y);
                ctx.lineWidth = isBest ? 2.5 : 1;
                ctx.strokeStyle = isBest
                    ? `rgba(247,201,72,${alpha})`
                    : `rgba(200,220,240,${alpha * 0.6})`;
                if (isBest) {
                    ctx.save();
                    ctx.shadowColor = '#f7c948';
                    ctx.shadowBlur = 6;
                }
                ctx.stroke();
                if (isBest) ctx.restore();
                draw(child, depth + 1);
            }
        };
        draw(root, 0);
    }

    _drawNodes(ctx, root, positions, bestPath, maxDepth) {
        const maxN = root.N;
        const draw = (node, depth) => {
            if (depth > maxDepth) return;
            const pos = positions.get(node.id);
            if (!pos) return;

            const isBest = bestPath.has(node.id) || node.parent === null;
            const isRoot = node.parent === null;
            const normN = node.N / Math.max(1, maxN);
            const radius = isRoot ? 13 : 5 + normN * 9;

            // Node color based on value
            const val = node.value;
            const maxVal = 1000;
            const t = Math.min(1, Math.max(0, val / maxVal));
            const nodeColor = t > 0.6
                ? '#f7c948'
                : t > 0.3
                    ? '#38d9a9'
                    : '#ff6b6b';

            // Glow for best path
            if (isBest) {
                ctx.save();
                ctx.shadowColor = isRoot ? '#f7c948' : nodeColor;
                ctx.shadowBlur = 14;
            }

            // Circle fill
            ctx.beginPath();
            ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
            ctx.fillStyle = nodeColor;
            ctx.globalAlpha = isRoot ? 1 : 0.2 + 0.8 * normN;
            ctx.fill();
            ctx.globalAlpha = 1;

            // Stroke
            ctx.strokeStyle = isBest ? '#f7c948' : 'rgba(255,255,255,0.15)';
            ctx.lineWidth = isBest ? 2 : 0.5;
            ctx.stroke();

            if (isBest) ctx.restore();

            // Action label for non-root
            if (!isRoot && node.actionId !== null) {
                const aColor = ACTION_COLORS[node.actionId] || '#fff';
                const aName = ACTIONS[node.actionId].name;
                ctx.font = '7px "DM Mono", monospace';
                ctx.fillStyle = aColor;
                ctx.textAlign = 'center';
                ctx.fillText(aName, pos.x, pos.y - radius - 3);
                ctx.fillStyle = 'rgba(200,220,240,0.55)';
                ctx.fillText(`N=${node.N}`, pos.x, pos.y + radius + 9);
            } else if (isRoot) {
                ctx.font = '8px "DM Mono", monospace';
                ctx.fillStyle = '#f7c948';
                ctx.textAlign = 'center';
                ctx.fillText('ROOT', pos.x, pos.y + 3);
            }

            for (const c of node.children) draw(c, depth + 1);
        };
        draw(root, 0);
    }

    _countNodes(node) {
        return 1 + node.children.reduce((sum, c) => sum + this._countNodes(c), 0);
    }
}

// ─────────────────────────────────────────────────────────────
// 7. UI CONTROLLER
// ─────────────────────────────────────────────────────────────
const PHASE_INFO = {
    select: {
        label: '① SELECTION',
        text: 'Traverse the tree using UCT scores. Always pick the child with max Q/N + C·√(ln N_parent / N). Nodes never visited get score=∞ and are tried first.',
        cls: 'select',
    },
    expand: {
        label: '② EXPANSION',
        text: 'From the selected leaf, add one new child node by trying an untried action. This is how the tree grows — one node per MCTS iteration.',
        cls: 'expand',
    },
    simulate: {
        label: '③ SIMULATION',
        text: 'From the new node, play out random actions until terminal or depth limit. Compute a reward: 1000 if win, –80 if dead, x_progress×8 otherwise.',
        cls: 'simulate',
    },
    backprop: {
        label: '④ BACKPROPAGATION',
        text: 'Walk from expanded node back to root. At each ancestor: N += 1, Q += reward. After many iterations, Q/N converges to the true expected reward.',
        cls: 'backprop',
    },
    ready: {
        label: 'READY',
        text: 'Press PLAY to start the MCTS agent. Each tick: MCTS runs N iterations from the current state, picks the best action, Mario moves.',
        cls: '',
    },
};

class UIController {
    constructor() {
        this.gameCanvas = document.getElementById('gameCanvas');
        this.treeCanvas = document.getElementById('treeCanvas');
        this.gameRen = new GameRenderer(this.gameCanvas);
        this.treeRen = new TreeRenderer(this.treeCanvas);
        this.level = null;
        this.state = null;
        this.agent = null;
        this.lastRoot = null;
        this.planPath = [];
        this.running = false;
        this.timer = null;
        this.totalIters = 0;
        this.levelSeed = 42;

        this._bindUI();
        this._bindTabs();
        this._initGame();
        this._renderAll();
    }

    _bindUI() {
        document.getElementById('playBtn').addEventListener('click', () => this._togglePlay());
        document.getElementById('stepBtn').addEventListener('click', () => this._doStep());
        document.getElementById('resetBtn').addEventListener('click', () => this._resetGame());
        document.getElementById('restartBtn').addEventListener('click', () => {
            this.levelSeed = Math.floor(Math.random() * 1000);
            this._resetGame();
            document.getElementById('gameOverlay').style.display = 'none';
        });

        const speedSlider = document.getElementById('speedSlider');
        speedSlider.addEventListener('input', () => {
            document.getElementById('speedVal').textContent = speedSlider.value;
            if (this.running) { this._stopTimer(); this._startTimer(); }
        });

        const itersSlider = document.getElementById('itersSlider');
        itersSlider.addEventListener('input', () => {
            document.getElementById('itersVal').textContent = itersSlider.value;
            if (this.agent) this.agent.iterations = parseInt(itersSlider.value);
        });
    }

    _bindTabs() {
        const tabs = document.querySelectorAll('.tab-btn');
        const panels = {
            simulator: document.getElementById('simulatorTab'),
            intro: document.getElementById('introTab'),
            about: document.getElementById('aboutTab'),
        };

        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const target = tab.dataset.tab;
                tabs.forEach(btn => btn.classList.toggle('active', btn === tab));

                Object.entries(panels).forEach(([key, panel]) => {
                    panel.classList.toggle('active', key === target);
                });

                if (target === 'simulator') {
                    requestAnimationFrame(() => this._renderAll());
                }
            });
        });
    }

    _initGame() {
        this.level = generateLevel(this.levelSeed);
        this.state = new GameState(this.level);
        this.agent = new MCTSAgent(
            parseInt(document.getElementById('itersSlider').value),
            25
        );
        this.lastRoot = null;
        this.planPath = [];
        this.totalIters = 0;
        this._updateStats();
        this._buildActionChips(null);
        this._setPhase('ready');
    }

    _resetGame() {
        this._stopTimer();
        this.running = false;
        document.getElementById('playBtn').textContent = '▶ PLAY';
        this._initGame();
        this._renderAll();
    }

    _togglePlay() {
        if (this.state.isTerminal()) return;
        this.running = !this.running;
        document.getElementById('playBtn').textContent = this.running ? '⏸ PAUSE' : '▶ PLAY';
        if (this.running) this._startTimer(); else this._stopTimer();
    }

    _startTimer() {
        const speed = parseInt(document.getElementById('speedSlider').value);
        const ms = Math.max(60, 1200 - speed * 55);
        this.timer = setInterval(() => this._doStep(), ms);
    }

    _stopTimer() {
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
    }

    _doStep() {
        if (this.state.isTerminal()) {
            this._stopTimer();
            this.running = false;
            this._showEndScreen();
            return;
        }

        this._setPhase('select');
        this._log('select', `[SELECT] UCT traversal from root...`);

        setTimeout(() => {
            this._setPhase('expand');
            this._log('expand', `[EXPAND] Adding unexplored action child...`);

            setTimeout(() => {
                this._setPhase('simulate');

                // Do the actual MCTS search
                const { actionId, root } = this.agent.search(this.state);
                this.lastRoot = root;
                this.totalIters += this.agent.iterations;

                const simReward = root.children.length > 0 ? root.mostVisited().value : 0;
                this._log('simulate', `[SIMULATE] Rollout reward: ${simReward.toFixed(1)}`);

                setTimeout(() => {
                    this._setPhase('backprop');
                    this._log('backprop', `[BACKPROP] Propagated through ${root.N} nodes. Best: ${ACTIONS[actionId].name}`);

                    // Apply action
                    this.state.applyAction(actionId);

                    // Extract plan path
                    this.planPath = this._extractPath(root);

                    this._updateStats(root, actionId);
                    this._buildActionChips(root);
                    this._renderAll();

                    this._log('info', `[STEP] Mario at x=${this.state.x.toFixed(1)} action=${ACTIONS[actionId].name} score=${this.state.score.toFixed(0)}`);

                    if (this.state.isTerminal()) {
                        this._stopTimer();
                        this.running = false;
                        this._showEndScreen();
                    }
                }, 80);
            }, 80);
        }, 80);
    }

    _extractPath(root) {
        const path = [{ x: root.state.x, y: root.state.y }];
        let cur = root;
        while (cur.children.length > 0) {
            cur = cur.mostVisited();
            path.push({ x: cur.state.x, y: cur.state.y });
        }
        return path;
    }

    _renderAll() {
        this.gameRen.render(this.state, this.planPath);
        this.treeRen.render(this.lastRoot);
    }

    _showEndScreen() {
        const overlay = document.getElementById('gameOverlay');
        const text = document.getElementById('overlayText');
        overlay.style.display = 'flex';
        if (this.state.won) {
            text.innerHTML = `🏆 WIN!\nScore: ${this.state.score.toFixed(0)}\nSteps: ${this.state.step}`;
            text.style.color = '#38d9a9';
            this._log('win', `[WIN] Mario reached the flag! Score=${this.state.score.toFixed(0)}`);
        } else {
            text.innerHTML = `💀 GAME OVER\nScore: ${this.state.score.toFixed(0)}`;
            text.style.color = '#ff6b6b';
            this._log('dead', `[DEAD] Mario died. Score=${this.state.score.toFixed(0)}`);
        }
        document.getElementById('statOutcome').textContent = this.state.won ? 'WIN 🏆' : 'DEAD 💀';
        document.getElementById('statOutcome').style.color = this.state.won ? '#38d9a9' : '#ff6b6b';
    }

    _updateStats(root = null, actionId = null) {
        document.getElementById('statX').textContent = this.state.x.toFixed(1);
        document.getElementById('statStep').textContent = this.state.step;
        document.getElementById('scoreVal').textContent = Math.round(this.state.score);
        document.getElementById('iterCount').textContent = this.totalIters;
        document.getElementById('statAction').textContent = actionId !== null ? ACTIONS[actionId].name : '—';
        if (root) {
            const nodes = this._countNodes(root);
            document.getElementById('statNodes').textContent = nodes;
            if (root.children.length > 0) {
                const best = root.mostVisited();
                document.getElementById('statBestQ').textContent = best.value.toFixed(1);
            }
        }
    }

    _buildActionChips(root) {
        const container = document.getElementById('actionChips');
        container.innerHTML = '';
        if (!root || !root.children.length) {
            container.innerHTML = '<span style="color:rgba(200,220,240,0.3);font-size:0.65rem;">No tree yet</span>';
            return;
        }
        const sorted = [...root.children].sort((a, b) => b.N - a.N);
        sorted.forEach(child => {
            const a = ACTIONS[child.actionId];
            const col = ACTION_COLORS[child.actionId] || '#fff';
            const chip = document.createElement('div');
            chip.className = 'action-chip';
            chip.style.background = col;
            chip.style.borderColor = col;
            chip.style.color = '#0d0d12';
            chip.style.fontFamily = `'Press Start 2P', monospace`;
            chip.style.fontSize = '0.38rem';
            chip.style.padding = '0.25rem 0.5rem';
            chip.style.borderRadius = '2px';
            chip.style.border = `1px solid ${col}`;
            chip.textContent = `${a.name} N=${child.N} Q=${child.value.toFixed(0)}`;
            container.appendChild(chip);
        });
    }

    _setPhase(phase) {
        document.querySelectorAll('.phase-pill').forEach(p => p.classList.remove('active'));
        const pill = document.querySelector(`.phase-pill[data-phase="${phase}"]`);
        if (pill) pill.classList.add('active');
        const info = PHASE_INFO[phase] || PHASE_INFO.ready;
        document.getElementById('phaseLabel').textContent = info.label;
        document.getElementById('phaseText').textContent = info.text;
    }

    _log(cls, msg) {
        const scroll = document.getElementById('logScroll');
        const line = document.createElement('div');
        line.className = `log-line ${cls}`;
        line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
        scroll.appendChild(line);
        // Keep only last 3 lines visible
        while (scroll.children.length > 3) scroll.removeChild(scroll.firstChild);
    }

    _countNodes(node) {
        return 1 + node.children.reduce((s, c) => s + this._countNodes(c), 0);
    }
}

// ── Boot ──────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
    // Resize tree canvas to fill its container
    const treeWrap = document.querySelector('.tree-wrap');
    const treeCanvas = document.getElementById('treeCanvas');
    const ro = new ResizeObserver(entries => {
        for (const e of entries) {
            treeCanvas.width = e.contentRect.width;
            treeCanvas.height = e.contentRect.height;
        }
    });
    ro.observe(treeWrap);

    const gameWrap = document.querySelector('.game-wrap');
    const gameCanvas = document.getElementById('gameCanvas');
    const roGame = new ResizeObserver(entries => {
        for (const e of entries) {
            const ratio = 700 / 280;
            gameCanvas.width = e.contentRect.width;
            gameCanvas.height = e.contentRect.width / ratio;
        }
    });
    roGame.observe(gameWrap);

    window._ui = new UIController();
});
