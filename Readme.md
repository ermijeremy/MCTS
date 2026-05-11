# MCTS Drone Navigator 🚁

An interactive, web-based simulation demonstrating **Monte Carlo Tree Search (MCTS)** for autonomous drone navigation in a dynamic environment.

## Overview

Autonomous delivery drones face unpredictable, dynamic environments moving obstacles, changing weather zones, and unpredictable interference. Static pathfinding algorithms (like A* or Dijkstra) fail when the map changes underneath them.

**Monte Carlo Tree Search (MCTS)** solves this by building a search tree in **real-time**, simulating potential futures (rollouts), and balancing the need to explore unknown paths against exploiting known safe routes using the UCB1 (Upper Confidence Bound) formula.

The project features:
* A **Python Flask Backend** that computes the MCTS algorithm.
* A **Vanilla JS/HTML/CSS Frontend** featuring a responsive, dynamic 5-tab educational interface and a 14x14 live MiniGrid simulation.

---

## 🚀 How to Run

1. **Activate your virtual environment**:
   ```bash
   python3 -m venv venv
   source venv/bin/activate
   ```
2. **Install requirements**:
   ```bash
   pip install -r requirements.txt
   ```
3. **Run the server**:
   ```bash
   python fe/app.py
   ```
4. **View the Application**:  `http://localhost:5000`

---

## MCTS for Drone Navigation

```mermaid
graph TD
    Root["Root Node (State: 1,1)"] -->|Right| C1["State: 1,2 (Safe Path)"]
    Root -->|Down| C2["State: 2,1 (Obstacle Near)"]
    Root -->|Diag| C3["State: 2,2 (Danger Zone)"]

    %% Selection Phase
    C1 -->|Right| C1_1["State: 1,3"]
    C1 -->|Down| C1_2["State: 2,2"]

    %% Expansion Phase
    C1_1 -->|1. EXPANSION| E1["State: 1,4"]
    
    %% Simulation Phase
    E1 -.->|2. ROLLOUT Random Play| Sim1["State: 2,5"]
    Sim1 -.-> Sim2["State: 3,6"]
    Sim2 -.-> SimEnd["Rollout End: Reward 0.8"]

    %% Backpropagation Phase
    SimEnd -.->|3. BACKPROPAGATION| E1
    E1 -.->|Update N and Q| C1_1
    C1_1 -.->|Update N and Q| C1
    C1 -.->|Update N and Q| Root

    classDef root fill:#ffb800,stroke:#333,stroke-width:2px,color:#000;
    classDef selected fill:#7c3aff,stroke:#333,stroke-width:2px,color:#fff;
    classDef expanded fill:#ff6b2b,stroke:#333,stroke-width:2px,color:#000;
    classDef rollout fill:#00ff9d,stroke:#333,stroke-width:2px,color:#000;

    class Root root;
    class C1,C1_1 selected;
    class E1 expanded;
    class SimEnd rollout;
```

### The 4 Phases in Action

1. **Selection (`#ffb800`)**: The drone starts at its current position `(1,1)` and looks at its memory tree. It uses the **UCT Formula** to pick the best child node. Here, it favors moving right because the Score-to-Visits ratio is high.
2. **Expansion (`#7c3aff`)**: Upon reaching a node that hasn't had all its possible moves explored `(1,3)`, the drone "imagines" a new move it hasn't tried yet: moving right again to `(1,4)`.
3. **Simulation/Rollout (`#ff6b2b`)**: From `(1,4)`, the algorithm plays out a fast, random (heuristically biased) simulation. It projects the drone moving forward and the obstacles shifting. It evaluates the final state—say it gets close to the target, yielding a reward of `0.8`.
4. **Backpropagation (`#00ff9d`)**: That `0.8` reward is sent back up the chain. The new node `(1,4)`, its parent `(1,3)`, its grandparent `(1,2)`, and the root `(1,1)` all have their Visit Count (`N`) increased by 1, and their Total Score (`Q`) increased by 0.8.

*Once thousands of iterations like this complete, the drone simply looks at the Root node and executes the move with the highest visit count.*

---

## 📊 Comparison with Traditional Algorithms

| Algorithm | Handles Dynamic Maps? | Forward-looking? | Limitations |
| :--- | :---: | :---: | :--- |
| **A* Search** | ⚠️ Partial | ❌ No | Optimal for static maps, but requires full recalculation when obstacles move. |
| **Dijkstra** | ❌ No | ❌ No | Explores all directions blindly; catastrophically slow when map changes. |
| **Random Walk** | ✅ Yes | ❌ No | Survives dynamic environments but almost never reaches the target efficiently. |
| **MCTS**| ✅ Yes | ✅ Yes | Uses simulations to forecast dynamic obstacle movement naturally, constantly adapting. |

---

## 🛠 Project Structure

* `mcts_drone_navigation.ipynb`: Jupyter notebook explaining and demonstrating the MCTS algorithm for drone navigation.
* `fe/app.py`: The Python Flask backend. Exposes REST APIs.
* `fe/index.html`: The multi-tab interface displaying tutorials, logic breakdowns, and the simulation container.
* `fe/style.css`: Modern, dark-mode CSS utilizing custom properties and subtle glow effects.
* `fe/script.js`: Handles API polling, tab-switching, and rendering the 14x14 grid and real-time SVG search tree.