"""
MCTS Mario — Minimal Implementation
====================================
Inspired by rasmusgreve/MCTSMario (Java / Infinite Mario Bros framework).

This is a self-contained Python implementation that replicates the same
architecture:
  - A simplified Mario-like side-scroller environment (no external deps)
  - MCTS agent with UCT selection (same logic as the Java reference)
  - Visual playback with pygame (optional; falls back to text mode)

Install:
    pip install pygame numpy

Run:
    python mcts_mario.py              # visual mode (pygame)
    python mcts_mario.py --text       # text / headless mode
"""

import math
import random
import copy
import time
import sys
import argparse
from dataclasses import dataclass, field
from typing import Optional, List, Tuple

# ──────────────────────────────────────────────────────────────────────────────
# 1.  MARIO ENVIRONMENT
#     A minimal side-scroller: Mario must reach the flag while avoiding enemies
#     and gaps.  State is fully serialisable so MCTS can clone it cheaply.
# ──────────────────────────────────────────────────────────────────────────────

GRID_W   = 40      # level width  in tiles
GRID_H   = 12      # level height in tiles
TILE_AIR = 0
TILE_GND = 1
TILE_GAP = 2       # tile below ground = gap (death)
TILE_PIPE= 3

# Mario action indices
A_RIGHT      = 0   # walk right
A_RIGHT_JUMP = 1   # run right + jump
A_LEFT       = 2   # walk left
A_JUMP       = 3   # jump in place
A_SPEED_RIGHT= 4   # speed right
ACTIONS      = [A_RIGHT, A_RIGHT_JUMP, A_LEFT, A_JUMP, A_SPEED_RIGHT]
ACTION_NAMES = ['RIGHT', 'R+JUMP', 'LEFT', 'JUMP', 'SPEED']

# Physics constants (tile units per tick)
VX = {A_RIGHT: 0.5, A_RIGHT_JUMP: 0.7, A_LEFT: -0.4,
      A_JUMP: 0.1,  A_SPEED_RIGHT: 1.0}
VY_JUMP = -1.4   # upward velocity on jump
GRAVITY = 0.25
MAX_STEPS = 200


def generate_level(seed: int = 42) -> Tuple[list, list]:
    """
    Returns (ground_heights, enemies).
    ground_heights[x] = y-tile of ground surface (0 = top).
    enemies = list of (x, y) starting positions.
    """
    rng = random.Random(seed)
    gh = []
    h  = 9            # default ground at row 9
    for x in range(GRID_W):
        # vary ground height slightly
        if rng.random() < 0.12 and x > 3:
            h = max(7, min(10, h + rng.choice([-1, 1])))
        gh.append(h)

    # Introduce 2-3 gaps
    gaps = []
    for _ in range(3):
        gx = rng.randint(8, GRID_W - 8)
        gw = rng.randint(2, 3)
        gaps.append((gx, gw))

    for gx, gw in gaps:
        for dx in range(gw):
            if gx + dx < GRID_W:
                gh[gx + dx] = GRID_H  # "no ground" = gap

    # 3 enemies (Goombas)
    enemies = [(rng.randint(10, GRID_W - 5), gh[rng.randint(10, GRID_W-5)] - 1)
               for _ in range(3)]

    return gh, enemies


@dataclass
class MarioState:
    """
    Minimal Mario game state — fully copyable for MCTS tree nodes.
    """
    x:    float              # Mario x position (tile units, can be fractional)
    y:    float              # Mario y position
    vx:   float = 0.0        # velocity x
    vy:   float = 0.0        # velocity y
    on_ground: bool = True
    dead:      bool = False
    won:       bool = False
    step:      int  = 0
    score:     float = 0.0   # accumulated reward

    # Level data (shared reference — do NOT mutate during MCTS)
    ground_heights: List[int] = field(default_factory=list, repr=False)
    enemies:        List[Tuple[float, float]] = field(default_factory=list, repr=False)

    def clone(self) -> 'MarioState':
        s = MarioState(
            x=self.x, y=self.y, vx=self.vx, vy=self.vy,
            on_ground=self.on_ground,
            dead=self.dead, won=self.won,
            step=self.step, score=self.score,
            ground_heights=self.ground_heights,       # shared — read-only
            enemies=list(self.enemies),               # mutable copy
        )
        return s

    def is_terminal(self) -> bool:
        return self.dead or self.won or self.step >= MAX_STEPS

    def step_physics(self, action: int):
        """Apply one action and advance the simulation by one tick."""
        if self.is_terminal():
            return

        # ── Apply action ──────────────────────────────────────────
        self.vx = VX[action]
        if action in (A_RIGHT_JUMP, A_JUMP) and self.on_ground:
            self.vy = VY_JUMP
            self.on_ground = False

        # ── Gravity ───────────────────────────────────────────────
        self.vy += GRAVITY

        # ── Move ──────────────────────────────────────────────────
        self.x += self.vx
        self.y += self.vy

        # ── Clamp x ───────────────────────────────────────────────
        self.x = max(0.0, min(GRID_W - 1.0, self.x))

        # ── Ground collision ──────────────────────────────────────
        xi = int(self.x)
        xi = max(0, min(GRID_W - 1, xi))
        gh = self.ground_heights[xi]

        if gh >= GRID_H:                    # gap — fall to death
            if self.y > GRID_H:
                self.dead = True
                return
        else:
            if self.y >= gh - 1:            # landed
                self.y = gh - 1
                self.vy = 0.0
                self.on_ground = True
            else:
                self.on_ground = False

        # ── Enemy collision ───────────────────────────────────────
        for ex, ey in self.enemies:
            if abs(self.x - ex) < 0.8 and abs(self.y - ey) < 0.8:
                self.dead = True
                return

        # ── Win condition ─────────────────────────────────────────
        if self.x >= GRID_W - 2:
            self.won = True
            self.score += 1000.0
            return

        # ── Step reward: progress to the right ───────────────────
        self.score += self.vx * 0.5
        self.step  += 1

    def evaluate(self) -> float:
        """
        Heuristic evaluation for MCTS backpropagation.
        Mirrors the Mario AI reward: progress + completion bonus.
        """
        if self.won:
            return 1000.0 + self.score + (MAX_STEPS - self.step)  # fast win bonus
        if self.dead:
            return self.score - 100.0                              # death penalty
        # Progress heuristic: x distance + score
        return self.score + self.x * 5.0


# ──────────────────────────────────────────────────────────────────────────────
# 2.  MCTS NODE
# ──────────────────────────────────────────────────────────────────────────────

class MCTSNode:
    """
    Tree node for MCTS.
    Each node stores a game state and statistics from simulations
    that passed through it.
    """

    __slots__ = ('state', 'parent', 'action',
                 'children', 'N', 'Q', 'untried')

    def __init__(self,
                 state:  MarioState,
                 parent: Optional['MCTSNode'] = None,
                 action: Optional[int]        = None):
        self.state   = state
        self.parent  = parent
        self.action  = action          # action that produced this node

        self.children: List['MCTSNode'] = []
        self.N: int   = 0              # visit count
        self.Q: float = 0.0            # total reward

        # untried = actions not yet expanded as children
        self.untried: List[int] = list(ACTIONS)
        random.shuffle(self.untried)

    # ── Statistics ────────────────────────────────────────────────

    @property
    def value(self) -> float:
        return self.Q / self.N if self.N > 0 else 0.0

    def uct(self, C: float = math.sqrt(2)) -> float:
        """
        UCT = Q/N  +  C * sqrt( ln(N_parent) / N )
        Returns +inf for unvisited nodes (guarantees they are tried first).
        """
        if self.N == 0:
            return float('inf')
        return (self.Q / self.N) + C * math.sqrt(math.log(self.parent.N) / self.N)

    # ── Tree helpers ──────────────────────────────────────────────

    def is_fully_expanded(self) -> bool:
        return len(self.untried) == 0

    def best_child(self, C: float = math.sqrt(2)) -> 'MCTSNode':
        return max(self.children, key=lambda c: c.uct(C))

    def most_visited(self) -> 'MCTSNode':
        return max(self.children, key=lambda c: c.N)

    def __repr__(self):
        a = ACTION_NAMES[self.action] if self.action is not None else 'ROOT'
        return f'Node({a} N={self.N} Q={self.value:.1f})'


# ──────────────────────────────────────────────────────────────────────────────
# 3.  MCTS AGENT — THE FOUR LOOPS
# ──────────────────────────────────────────────────────────────────────────────

class MCTSAgent:
    """
    Monte Carlo Tree Search agent for Mario.

    Architecture mirrors rasmusgreve/MCTSMario:
    - Search is re-run from scratch each decision step (no tree reuse)
    - Rollout = random action sequence to terminal / depth limit
    - UCT selection with C = sqrt(2)
    - Final decision = most-visited root child
    """

    def __init__(self,
                 n_iterations: int = 500,
                 rollout_depth: int = 30,
                 C: float = math.sqrt(2)):
        self.n_iterations  = n_iterations
        self.rollout_depth = rollout_depth
        self.C             = C

    # ──────────────────────────────────────────────────────────────
    # LOOP 1 — SELECTION
    # Walk down the tree using UCT until we find an expandable node.
    # ──────────────────────────────────────────────────────────────
    def _select(self, node: MCTSNode) -> MCTSNode:
        while not node.state.is_terminal():
            if not node.is_fully_expanded():
                return node        # has untried children → expand here
            node = node.best_child(self.C)
        return node                # terminal leaf

    # ──────────────────────────────────────────────────────────────
    # LOOP 2 — EXPANSION
    # Add one new child for an untried action.
    # ──────────────────────────────────────────────────────────────
    def _expand(self, node: MCTSNode) -> MCTSNode:
        if node.state.is_terminal() or not node.untried:
            return node            # nothing to expand
        action    = node.untried.pop()
        new_state = node.state.clone()
        new_state.step_physics(action)
        child = MCTSNode(new_state, parent=node, action=action)
        node.children.append(child)
        return child

    # ──────────────────────────────────────────────────────────────
    # LOOP 3 — SIMULATION (ROLLOUT)
    # Play randomly from the new node to terminal / depth limit.
    # Return the final evaluation score.
    # ──────────────────────────────────────────────────────────────
    def _simulate(self, node: MCTSNode) -> float:
        state = node.state.clone()
        depth = 0
        while not state.is_terminal() and depth < self.rollout_depth:
            action = random.choice(ACTIONS)
            state.step_physics(action)
            depth += 1
        return state.evaluate()

    # ──────────────────────────────────────────────────────────────
    # LOOP 4 — BACKPROPAGATION
    # Walk from expanded node to root; update N and Q at each node.
    # ──────────────────────────────────────────────────────────────
    def _backpropagate(self, node: MCTSNode, reward: float):
        cur = node
        while cur is not None:
            cur.N += 1
            cur.Q += reward
            cur    = cur.parent

    # ──────────────────────────────────────────────────────────────
    # MAIN SEARCH — combines all four loops
    # ──────────────────────────────────────────────────────────────
    def search(self, state: MarioState) -> int:
        """
        Run MCTS from `state` for `n_iterations`.
        Returns the best action index.
        """
        root = MCTSNode(state.clone())

        for _ in range(self.n_iterations):
            leaf   = self._select(root)           # 1. Selection
            child  = self._expand(leaf)           # 2. Expansion
            reward = self._simulate(child)        # 3. Simulation
            self._backpropagate(child, reward)    # 4. Backpropagation

        if not root.children:
            return random.choice(ACTIONS)

        best = root.most_visited()
        return best.action

    def search_with_stats(self, state: MarioState):
        """Same as search() but also returns the root node for analysis."""
        root = MCTSNode(state.clone())
        for _ in range(self.n_iterations):
            leaf   = self._select(root)
            child  = self._expand(leaf)
            reward = self._simulate(child)
            self._backpropagate(child, reward)
        best_action = root.most_visited().action if root.children else random.choice(ACTIONS)
        return best_action, root


# ──────────────────────────────────────────────────────────────────────────────
# 4.  TEXT / HEADLESS RUNNER
# ──────────────────────────────────────────────────────────────────────────────

def run_text(n_iter: int = 300):
    print("=" * 55)
    print("  MCTS MARIO — Headless Mode")
    print("=" * 55)

    ground_heights, enemies = generate_level(seed=7)
    state = MarioState(x=1.0, y=ground_heights[1] - 1,
                       ground_heights=ground_heights, enemies=enemies)
    agent = MCTSAgent(n_iterations=n_iter, rollout_depth=25)

    step = 0
    while not state.is_terminal():
        action, root = agent.search_with_stats(state)
        state.step_physics(action)

        best_child = root.most_visited() if root.children else None
        print(f"  [{step:3d}]  action={ACTION_NAMES[action]:6s}  "
              f"x={state.x:5.1f}  y={state.y:4.1f}  "
              f"score={state.score:7.1f}  "
              f"best_Q={best_child.value:.1f}" if best_child else "")
        step += 1

    outcome = "🏆 WIN!" if state.won else "💀 DEAD" if state.dead else "⏱  TIMEOUT"
    print(f"\n  Result : {outcome}  |  Steps: {step}  |  Final score: {state.score:.1f}")
    print("=" * 55)
    return state


# ──────────────────────────────────────────────────────────────────────────────
# 5.  PYGAME VISUAL RUNNER
# ──────────────────────────────────────────────────────────────────────────────

def run_visual(n_iter: int = 300):
    import pygame

    TILE   = 28
    WIDTH  = GRID_W * TILE
    HEIGHT = GRID_H * TILE
    FPS    = 12

    # Colors
    SKY     = (30,  110, 200)
    GROUND  = (139, 90,  43)
    GRASS   = (60,  179, 60)
    MARIO_C = (220, 60,  20)
    ENEMY_C = (80,  30,  10)
    FLAG_C  = (255, 220, 0)
    GAP_C   = (10,  20,  50)
    TEXT_C  = (255, 255, 255)
    HUD_BG  = (0,   0,   0)
    PIPE_C  = (40,  160, 40)

    # Phase colors for HUD
    PHASE_COLORS = {
        'SELECT':   (0,   212, 255),
        'EXPAND':   (0,   255, 136),
        'SIMULATE': (255, 107, 43),
        'BACKPROP': (255, 214, 10),
    }

    pygame.init()
    screen = pygame.display.set_mode((WIDTH, HEIGHT + 120))
    pygame.display.set_caption("MCTS Mario")
    clock  = pygame.time.Clock()
    font_s = pygame.font.SysFont('monospace', 13)
    font_m = pygame.font.SysFont('monospace', 15, bold=True)
    font_l = pygame.font.SysFont('monospace', 22, bold=True)

    ground_heights, enemies = generate_level(seed=7)
    state = MarioState(x=1.0, y=ground_heights[1] - 1,
                       ground_heights=ground_heights, enemies=list(enemies))
    agent = MCTSAgent(n_iterations=n_iter, rollout_depth=25)

    # Pre-plan first move
    current_action, current_root = agent.search_with_stats(state)
    step      = 0
    outcome   = None
    plan_time = 0.0

    def draw_level():
        screen.fill(SKY)
        for x in range(GRID_W):
            gh = ground_heights[x]
            if gh >= GRID_H:
                # Gap
                pygame.draw.rect(screen, GAP_C,
                    (x*TILE, 0, TILE, HEIGHT))
            else:
                # Sky
                # Grass top
                pygame.draw.rect(screen, GRASS,
                    (x*TILE, (gh-1)*TILE, TILE, TILE))
                # Ground fill
                for gy in range(gh, GRID_H):
                    pygame.draw.rect(screen, GROUND,
                        (x*TILE, gy*TILE, TILE, TILE))

        # Flag at the right
        fx = (GRID_W - 2) * TILE
        fy = ground_heights[GRID_W-2] - 1
        pygame.draw.rect(screen, FLAG_C, (fx+10, fy*TILE-20, 6, 30))
        pygame.draw.polygon(screen, FLAG_C,
            [(fx+16, fy*TILE-20), (fx+28, fy*TILE-13), (fx+16, fy*TILE-6)])

    def draw_mario(s: MarioState):
        px = int(s.x * TILE)
        py = int(s.y * TILE)
        # Body
        pygame.draw.rect(screen, MARIO_C,         (px,    py,    TILE-2, TILE-2))
        # Hat
        pygame.draw.rect(screen, (180, 40, 10),   (px+4,  py-6,  TILE-10, 8))
        # Face
        pygame.draw.rect(screen, (255, 210, 170), (px+4,  py+4,  12, 10))
        # Eyes
        pygame.draw.rect(screen, (0,0,0),         (px+6,  py+6,  3, 3))
        pygame.draw.rect(screen, (0,0,0),         (px+12, py+6,  3, 3))

    def draw_enemies(s: MarioState):
        for ex, ey in s.enemies:
            px = int(ex * TILE)
            py = int(ey * TILE)
            pygame.draw.rect(screen, ENEMY_C, (px+2, py+4, TILE-4, TILE-6))
            # Feet
            pygame.draw.ellipse(screen, ENEMY_C,
                (px, py+TILE-10, TILE, 12))
            # Eyes
            pygame.draw.rect(screen, (255,255,255), (px+5, py+6, 5, 5))
            pygame.draw.rect(screen, (255,255,255), (px+16, py+6, 5, 5))
            pygame.draw.rect(screen, (0,0,0),       (px+6, py+7, 3, 3))
            pygame.draw.rect(screen, (0,0,0),       (px+17, py+7, 3, 3))

    def draw_mcts_path(root: MCTSNode):
        """Draw the best planned path (most-visited child chain)."""
        if root is None: return
        cur = root
        prev_x, prev_y = cur.state.x, cur.state.y
        while cur.children:
            cur = cur.most_visited()
            px1 = int(prev_x * TILE) + TILE//2
            py1 = int(prev_y * TILE) + TILE//2
            px2 = int(cur.state.x * TILE) + TILE//2
            py2 = int(cur.state.y * TILE) + TILE//2
            pygame.draw.line(screen, (0, 255, 200, 120), (px1,py1), (px2,py2), 2)
            prev_x, prev_y = cur.state.x, cur.state.y

    def draw_hud():
        # HUD background
        pygame.draw.rect(screen, HUD_BG, (0, HEIGHT, WIDTH, 120))
        pygame.draw.line(screen, (0,212,255), (0, HEIGHT), (WIDTH, HEIGHT), 1)

        # Score / status
        status = "PLANNING..." if outcome is None else (
            "🏆 WIN!" if state.won else "💀 DEAD" if state.dead else "TIMEOUT")
        screen.blit(font_l.render(status, True, (255,220,0) if outcome != "dead" else (255,60,60)),
                    (10, HEIGHT + 5))

        screen.blit(font_s.render(
            f"step={step:3d}  x={state.x:.1f}  score={state.score:.0f}  "
            f"plan={plan_time*1000:.0f}ms  iters={n_iter}", True, TEXT_C),
            (10, HEIGHT + 32))

        # MCTS phase bar
        phases = ['SELECT', 'EXPAND', 'SIMULATE', 'BACKPROP']
        bw = WIDTH // 4
        for i, ph in enumerate(phases):
            col = PHASE_COLORS[ph]
            pygame.draw.rect(screen, col, (i*bw, HEIGHT+55, bw-2, 22))
            lbl = font_s.render(ph, True, (0,0,0))
            screen.blit(lbl, (i*bw + 4, HEIGHT+58))

        # Action taken
        if current_action is not None:
            screen.blit(font_m.render(
                f"Action: {ACTION_NAMES[current_action]}", True, (0,255,136)),
                (10, HEIGHT + 85))

        # Tree stats
        if current_root and current_root.children:
            best = current_root.most_visited()
            screen.blit(font_s.render(
                f"Best child: {ACTION_NAMES[best.action]}  N={best.N}  Q={best.value:.1f}",
                True, (0,212,255)), (200, HEIGHT + 85))

    running = True
    while running:
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False
            if event.type == pygame.KEYDOWN and event.key == pygame.K_q:
                running = False

        if not state.is_terminal():
            state.step_physics(current_action)
            step += 1

            if not state.is_terminal():
                t0 = time.time()
                current_action, current_root = agent.search_with_stats(state)
                plan_time = time.time() - t0
        else:
            outcome = "win" if state.won else "dead" if state.dead else "timeout"

        draw_level()
        draw_mcts_path(current_root)
        draw_enemies(state)
        draw_mario(state)
        draw_hud()

        pygame.display.flip()
        clock.tick(FPS)

        # Auto-restart after 3s
        if state.is_terminal():
            pygame.time.wait(3000)
            ground_heights, enemies = generate_level(seed=random.randint(0,99))
            state = MarioState(x=1.0, y=ground_heights[1]-1,
                               ground_heights=ground_heights, enemies=list(enemies))
            current_action, current_root = agent.search_with_stats(state)
            step = 0; outcome = None

    pygame.quit()


# ──────────────────────────────────────────────────────────────────────────────
# 6.  ENTRY POINT
# ──────────────────────────────────────────────────────────────────────────────

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='MCTS Mario')
    parser.add_argument('--text',  action='store_true', help='Headless text mode')
    parser.add_argument('--iters', type=int, default=300, help='MCTS iterations per step')
    args = parser.parse_args()

    if args.text:
        run_text(n_iter=args.iters)
    else:
        try:
            run_visual(n_iter=args.iters)
        except ImportError:
            print("pygame not installed — running in text mode instead.")
            print("Install: pip install pygame\n")
            run_text(n_iter=args.iters)
