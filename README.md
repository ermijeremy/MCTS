# MCTS Mario

> **Monte Carlo Tree Search** applied to autonomous Super Mario Bros navigation.


## What is this?

An MCTS agent that plays a procedurally-generated Mario-style side-scroller.
At every game tick the agent runs **N iterations** of the four MCTS loops,
picks the most-visited action, and Mario moves. The tree is rebuilt from scratch
each step.

```
Project
├── fe 
    |__ /mcts_mario.py   ← Python engine (headless / pygame)
    |__ /index.html           ← Frontend visualizer
    |__ /style.css      
└── mcts_mario.ipynb     ← Jupyter notebook
```


## The Problem

| Dimension | Value |
|-----------|-------|
| Level width | 50 tiles |
| Actions per step | 6 (RIGHT, R+JUMP, LEFT, JUMP, SPEED, SPD+JUMP) |
| Episode horizon | 160 steps |
| Hazards | Moving Goombas, deadly gaps |
| Reward | +500 flag · +20/coin · −80 death · +x·0.3 progress |
| Branching factor | 6<sup>160</sup> ≈ 10<sup>124</sup> paths |

Classical planners (A\*, Dijkstra) **fail** because:
- Enemies move dynamically — the map changes every tick
- The reward is **delayed** — success only revealed at episode end
- No admissible heuristic exists for stochastic dynamic obstacles

**MCTS solves all three simultaneously.**


## The Four Loops — Overview

```
for i in range(n_iterations):
    leaf   = select(root)      # 1. UCB traversal down the tree
    child  = expand(leaf)      # 2. Add one new child node
    reward = simulate(child)   # 3. Random rollout → evaluate
    backprop(child, reward)    # 4. Update N, Q up to root
```


## Building the Tree — First 6 Iterations Step by Step

The diagrams below trace the exact tree construcBion, one node at a time.

> **Node format:** `ACTION · N=visits · Q/N=mean reward`
>
> 🟡 Root &nbsp;|&nbsp; 🔵 Previously visited &nbsp;|&nbsp; 🟢 Newly expanded this iteration &nbsp;|&nbsp; 🔴 Low-reward branch

---

### Iteration 1 — Root has no children; every UCB score is ∞

All six actions are untried → UCB = ∞ for all → pick the first shuffled one: **RIGHT**.

**① Select:** root (only node, has untried children)
**② Expand:** create child `RIGHT` · x=2.05 y=6
**③ Simulate:** random rollout → reward = **+42.0**
**④ Backprop:** `ROOT` N=1 Q=42.0 · `RIGHT` N=1 Q=42.0

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=1 · Q/N=42.0"])
    N1(["🟢 RIGHT<br/>N=1 · Q/N=42.0<br/>pos (2.05, 6)"])

    ROOT -->|"expand<br/>reward +42"| N1

    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N1   fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
```

---

### Iteration 2 — Root still has 5 untried actions (UCB still ∞ for unvisited)

**① Select:** root (still has untried children)
**② Expand:** `R+JUMP` · x=2.7 y=4.5 (jump arc begins)
**③ Simulate:** reward = **+67.3** (jumped over a gap in rollout)
**④ Backprop:** ROOT N=2 Q/N=54.6

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=2 · Q/N=54.6"])
    N1(["🔵 RIGHT<br/>N=1 · Q/N=42.0<br/>UCB = 42.0 + 1.18 = 43.2"])
    N2(["🟢 R+JUMP<br/>N=1 · Q/N=67.3<br/>pos (2.7, 4.5)"])

    ROOT --> N1
    ROOT -->|"expand<br/>reward +67.3"| N2

    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style N2   fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
```

---

### Iteration 3 — Third action `SPEED` tried; all others still UCB=∞

**① Select:** root (4 untried remain)
**② Expand:** `SPEED` · x=3.05 y=6 (fast rightward move)
**③ Simulate:** reward = **+55.1**
**④ Backprop:** ROOT N=3 Q/N=54.8

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=3 · Q/N=54.8"])
    N1(["🔵 RIGHT<br/>N=1 · Q/N=42"])
    N2(["🔵 R+JUMP<br/>N=1 · Q/N=67"])
    N3(["🟢 SPEED<br/>N=1 · Q/N=55.1<br/>pos (3.05, 6)"])

    ROOT --> N1 & N2
    ROOT -->|"expand<br/>reward +55.1"| N3

    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style N2   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style N3   fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
```

---

### Iterations 4–6 — Remaining root actions are tried (still UCB=∞ while N=0)

After all six actions are tried once, the UCB scores are finally comparable.

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=6 · Q/N=46.7"])

    N1(["🔵 RIGHT<br/>N=1 · Q/N=42<br/>UCB=42+2.36=44.4"])
    N2(["🔵 R+JUMP<br/>N=1 · Q/N=67<br/>UCB=67+2.36=69.4 ⭐"])
    N3(["🔵 SPEED<br/>N=1 · Q/N=55<br/>UCB=55+2.36=57.4"])
    N4(["🔵 LEFT<br/>N=1 · Q/N=18<br/>UCB=18+2.36=20.4"])
    N5(["🔵 JUMP<br/>N=1 · Q/N=33<br/>UCB=33+2.36=35.4"])
    N6(["🟢 SPD+JUMP<br/>N=1 · Q/N=61<br/>UCB=61+2.36=63.4"])

    ROOT --> N1 & N2 & N3 & N4 & N5 & N6

    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N2   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:2px
    style N6   fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
    style N1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style N3   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style N4   fill:#ff6b6b,color:#0d0d14,stroke:#ff6b6b
    style N5   fill:#ff6b6b,color:#0d0d14,stroke:#ff6b6b
```

> After 6 iterations every root child has `N=1`.
> **UCB now ranks them by Q/N + exploration bonus.**
> `R+JUMP` (Q/N=67) has the highest score → it will be selected next.

---

### Iteration 7 — First time UCB drives selection *down* into the tree

The exploration term `C·√(ln 7 / 1) = 2.50` is the same for all N=1 nodes,
so `R+JUMP` wins on `Q/N` alone.

```
UCB(R+JUMP)  = 67.3 + 2.50 = 69.8  ← selected
UCB(SPD+JMP) = 61.0 + 2.50 = 63.5
UCB(SPEED)   = 55.1 + 2.50 = 57.6
UCB(RIGHT)   = 42.0 + 2.50 = 44.5
UCB(JUMP)    = 33.0 + 2.50 = 35.5
UCB(LEFT)    = 18.0 + 2.50 = 20.5
```

**① Select:** ROOT → **R+JUMP** (best UCB). R+JUMP has 6 untried children → stop here.
**② Expand:** add depth-2 child `SPD+JUMP` under R+JUMP
**③ Simulate:** rollout from depth=2 → reward = **+88.4** (cleared the gap!)
**④ Backprop:** R+JUMP N=2 Q/N=77.9 · ROOT N=7

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=7 · Q/N=52.8"])

    N2(["⭐ R+JUMP<br/>N=2 · Q/N=77.9<br/>selected by UCB"])
    OTHER(["🔵 5 other children<br/>N=1 each · not selected"])

    D1(["🟢 SPD+JUMP<br/>N=1 · Q/N=88.4<br/>depth=2 · cleared gap!"])

    ROOT ==>|"UCB=69.8<br/>selected"| N2
    ROOT --> OTHER
    N2   -->|"expand<br/>reward +88.4"| D1

    style ROOT  fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N2    fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style D1    fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
    style OTHER fill:#2a2a45,color:#9090b0,stroke:#3a3a55
```

> 💡 **Key insight:** the depth-2 rollout discovered that jumping from `R+JUMP` position
> clears the upcoming gap — reward `+88.4` propagates back and makes `R+JUMP` even
> more attractive in future iterations.

---

### Iteration 8 — Backprop effect: R+JUMP dominates

`R+JUMP` now has `N=2 Q/N=77.9`.
Its UCB = `77.9 + √2·√(ln 8 / 2) = 77.9 + 1.32 = 79.2` — still the best.
Selection descends again into `R+JUMP`, then into `SPD+JUMP`.

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=8 · Q/N=55.4"])

    subgraph depth1 ["Depth 1 — root children"]
        N2(["⭐ R+JUMP<br/>N=3 · Q/N=80.7<br/>UCB=79.2 → selected again"])
        OTHER(["🔵 5 others · N=1"])
    end

    subgraph depth2 ["Depth 2 — under R+JUMP"]
        D1(["🔵 SPD+JUMP<br/>N=2 · Q/N=83.1"])
        D2(["🟢 RIGHT<br/>N=1 · Q/N=71.0<br/>new depth-2 node"])
    end

    ROOT ==> N2
    ROOT --> OTHER
    N2   ==> D1
    N2   -->|"expand"| D2

    style ROOT  fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style N2    fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style D1    fill:#74b9ff,color:#0d0d14,stroke:#74b9ff,stroke-width:2px
    style D2    fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
    style OTHER fill:#2a2a45,color:#9090b0,stroke:#3a3a55
```

---

### After 200 Iterations — The Converged Tree

Visit counts have concentrated on the strongest branches.
The **gold path** is the recommended action sequence Mario will execute.

```mermaid
graph TD
    ROOT(["🟡 ROOT<br/>N=200 · Q/N=79.4"])

    R1(["🔵 RIGHT<br/>N=12 · Q/N=48"])
    R2(["⭐ R+JUMP<br/>N=98 · Q/N=91<br/>← BEST ACTION"])
    R3(["🔵 SPEED<br/>N=31 · Q/N=74"])
    R4(["🔴 LEFT<br/>N=8 · Q/N=22"])
    R5(["🔴 JUMP<br/>N=11 · Q/N=39"])
    R6(["🔵 SPD+JMP<br/>N=40 · Q/N=82"])

    D1(["⭐ SPD+JUMP<br/>N=52 · Q/N=94"])
    D2(["🔵 RIGHT<br/>N=22 · Q/N=71"])
    D3(["🔵 SPEED<br/>N=14 · Q/N=68"])
    D4(["🔵 JUMP<br/>N=10 · Q/N=58"])

    E1(["⭐ R+JUMP<br/>N=31 · Q/N=96"])
    E2(["🔵 SPEED<br/>N=11 · Q/N=78"])
    E3(["🔵 RIGHT<br/>N=10 · Q/N=72"])

    F1(["⭐ SPEED<br/>N=18 · Q/N=97<br/>clears gap ✓"])
    F2(["🔵 R+JUMP<br/>N=9 · Q/N=88"])

    ROOT ==>|"N=98"| R2
    ROOT --> R1 & R3 & R4 & R5 & R6
    R2   ==>|"N=52"| D1
    R2   --> D2 & D3 & D4
    D1   ==>|"N=31"| E1
    D1   --> E2 & E3
    E1   ==>|"N=18"| F1
    E1   --> F2

    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:4px
    style R2   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style D1   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style E1   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style F1   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style R1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style R3   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style R6   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style R4   fill:#ff6b6b,color:#0d0d14,stroke:#ff6b6b
    style R5   fill:#ff6b6b,color:#0d0d14,stroke:#ff6b6b
    style D2   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style D3   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style D4   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style E2   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style E3   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style F2   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
```

> The thick gold path `ROOT → R+JUMP → SPD+JUMP → R+JUMP → SPEED` is the 4-step
> plan. Mario commits to `R+JUMP` at this tick, then the tree is **discarded and
> rebuilt** from scratch at the next tick.

---

## Full Algorithm Flow

```mermaid
flowchart TD
    START(["`🍄 Mario's current state
    x=1.5  y=6  battery=100%`"])

    subgraph MCTS_LOOP ["MCTS Search  ×N iterations"]
        direction TB
        SEL["🔵 1. SELECTION
        Walk down tree via UCB
        stop at expandable leaf"]
        EXP["🟢 2. EXPANSION
        Pop untried action
        attach new child node"]
        SIM["🟠 3. SIMULATION
        Random rollout to
        terminal / depth limit"]
        BP["🟡 4. BACKPROP
        Walk child → root
        N += 1,  Q += reward"]
        SEL --> EXP --> SIM --> BP --> SEL
    end

    DECIDE["🏆 Pick best action
    argmax N  (most-visited child)"]
    MOVE["🎮 Apply action · env steps"]
    NEXT["New state — rebuild tree"]

    START --> MCTS_LOOP --> DECIDE --> MOVE --> NEXT
    NEXT  -->|"next tick"| START

    style START  fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:2px
    style SEL    fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style EXP    fill:#38d9a9,color:#0d0d14,stroke:#38d9a9
    style SIM    fill:#fd9644,color:#0d0d14,stroke:#fd9644
    style BP     fill:#f7c948,color:#0d0d14,stroke:#f7c948
    style DECIDE fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
    style MOVE   fill:#a29bfe,color:#0d0d14,stroke:#a29bfe
    style NEXT   fill:#2a2a45,color:#c8c8e8,stroke:#4a4a65
```

---

## UCB Formula — Annotated

```mermaid
graph LR
    subgraph FORMULA ["UCB(v)  ="]
        E["Q(v) / N(v)"]
        PLUS["  +  C ·"]
        X["√( ln N_parent / N(v) )"]
    end

    subgraph EXP_BOX ["Exploitation"]
        E1(["Mean reward of all\nrollouts through v\nHow good is this move?"])
    end

    subgraph EXPL_BOX ["Exploration bonus"]
        X1(["Shrinks as N(v) grows\nGrows as parent is visited\nForces under-explored nodes"])
    end

    E --> E1
    X --> X1

    style E        fill:#74b9ff,color:#0d0d14,stroke:#74b9ff,stroke-width:2px
    style X        fill:#fd9644,color:#0d0d14,stroke:#fd9644,stroke-width:2px
    style E1       fill:#0d1a2e,color:#c8e6f0,stroke:#2a3a50
    style X1       fill:#1a0d06,color:#f0d0b0,stroke:#4a2a10
    style EXP_BOX  fill:#071420,color:#74b9ff,stroke:#74b9ff
    style EXPL_BOX fill:#120900,color:#fd9644,stroke:#fd9644
    style FORMULA  fill:#0d0d14,color:#f7c948,stroke:#f7c948
```

When `N(v) = 0` → UCB = ∞ → **always selected first** (try everything before exploiting).

---

## Backpropagation — Reward Flowing Upward

```mermaid
graph BT
    F1(["🟢 Expanded node  depth=4
    reward = +88.4"])
    E1(["depth=3
    N: 4 → 5
    Q += 88.4"])
    D1(["depth=2
    N: 7 → 8
    Q += 88.4"])
    R2(["depth=1  R+JUMP
    N: 18 → 19
    Q += 88.4"])
    ROOT(["🟡 ROOT
    N: 52 → 53
    Q += 88.4"])

    F1 -->|"+ 88.4"| E1
    E1 -->|"+ 88.4"| D1
    D1 -->|"+ 88.4"| R2
    R2 -->|"+ 88.4"| ROOT

    style F1   fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:3px
    style E1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style D1   fill:#74b9ff,color:#0d0d14,stroke:#74b9ff
    style R2   fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:2px
    style ROOT fill:#f7c948,color:#0d0d14,stroke:#f7c948,stroke-width:3px
```

Every ancestor's `Q/N` increases → the path becomes more attractive in future selections.

---

## Decision-Making Per Game Tick

```mermaid
sequenceDiagram
    participant G  as 🎮 Game Engine
    participant A  as 🤖 MCTS Agent
    participant T  as 🌳 Search Tree

    G  ->> A: state (x, y, enemies, coins…)
    A  ->> T: root = MCTSNode(state)

    loop ×300 iterations
        A  ->> T: select via UCB
        T -->> A: leaf node
        A  ->> T: expand (untried action)
        T -->> A: new child node
        A  ->> T: simulate (random rollout)
        T -->> A: reward value
        A  ->> T: backprop reward to root
    end

    A  ->> T: most_visited_child(root)
    T -->> A: best_action = R+JUMP  (N=98)
    A  ->> G: execute R+JUMP
    G  ->> G: mario.x+=0.7, vy=−1.5
    G  ->> A: new state
    Note over T: Tree discarded — rebuild next tick
```

---

## Why `argmax N` not `argmax Q/N` for the final decision?

```mermaid
graph LR
    Q["argmax Q/N  (greedy)"]
    N["argmax N    (robust)"]

    Q -->|"vulnerable to\n1 lucky rollout"| BAD["Risk: picks N=1 node
    with Q/N=120 from
    one outlier rollout"]

    N -->|"statistical\nevidence"| GOOD["Safe: picks the node
    tested 98 times with
    consistently high reward"]

    style Q    fill:#ff6b6b,color:#0d0d14,stroke:#ff6b6b,stroke-width:2px
    style N    fill:#38d9a9,color:#0d0d14,stroke:#38d9a9,stroke-width:3px
    style BAD  fill:#3a0d0d,color:#ffb0b0,stroke:#ff6b6b
    style GOOD fill:#0d2e1a,color:#b0ffd0,stroke:#38d9a9
```


## MCTS Tree — matplotlib Visualisation (80 iterations)

Node size ∝ visit count N · Color = Q/N value · Gold edges = best path

![](figures/fig6_tree_readme.png)

---

## Tree Growth over Iterations

![](figures/fig2_tree_growth.png)

As iterations increase:
- The tree grows wider and deeper
- Visit counts concentrate on promising branches (gold nodes dominate)
- The best-path chain stabilises and reliably points toward the flag


## UCB: Exploration vs Exploitation

![](figures/fig3_ucB_convergence.png)

**Left** — UCB score for a fixed `Q/N=0.55` node as visit count grows.
High C = more exploration; low C = more exploitation; C=√2 is theoretically optimal.

**Right** — Three nodes competing for visits under UCB. The highest-value node
naturally dominates while the others still receive periodic exploratory visits.


## Mario Level & MCTS Trajectory

![](figures/fig4_mario_trajectory.png)


## MCTS vs Baselines

![](figures/fig5_comparison.png)

| Method | Strategy | Win Rate | Notes |
|--------|----------|----------|-------|
| **Random** | Uniform random | ~10% | Falls into every gap |
| **Greedy** | Always max-vx | ~25% | Never jumps → falls into gaps |
| **MCTS** | UCB + rollout (N=200) | ~55% | Plans jumps, avoids enemies |


## Quick Start

```bash
python3 -m venv venv
source venv/bin/activate
pip install pygame numpy networkx matplotlib

python fe/mcts_mario.py --iters 300        # pygame visual
python fe/mcts_mario.py --text --iters 300 # headless
open fe/index.html                          # browser frontend
```


## Implementation

| Component | Lines | Responsibility |
|-----------|-------|----------------|
| `GameState` | ~80 | Physics, collision, reward |
| `MCTSNode` | ~40 | UCB formula, tree helpers |
| `MCTSAgent` | ~50 | 4 loops, search entry point |
| Game renderer | ~120 | Pixel-art Mario canvas |
| Tree renderer | ~80 | NetworkX-style on canvas |

## References

- Greve, R. (2014). [MCTSMario](https://github.com/rasmusgreve/MCTSMario) — Java MCTS for Infinite Mario Bros
- Kocsis, L. & Szepesvári, C. (2006). *Bandit based Monte-Carlo Planning* — [UCB paper](https://www.researchgate.net/publication/)