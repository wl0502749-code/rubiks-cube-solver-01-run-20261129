# Rubik's Cube Solver — make.fun entry

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/wl0502749-code/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/wl0502749-code/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)


A from-scratch implementation of Herbert Kociemba's two-phase algorithm,
written for the `rubiks-cube-solver-01-run-20261129` competition. One file,
no dependencies, no network: `main.ts` reads each scrambled cube from
`/input/<id>/cube.txt` (a 54-letter facelet string, faces U R F D L B) and
writes the solution to `/output/<id>/solution.txt` (moves space-separated,
half-turn metric).

## How it works

- **Cube model.** A cubie model (corner/edge permutation and orientation)
  in the cubejs convention, verified against the kit's own cube model: all
  18 moves, 100 random sequences, group orders and facelet round-trips all
  agree.
- **Phase 1** (reach the subgroup G1: all twist and flip zero, slice edges
  in the slice). Coordinates twist (0..2186), flip (0..2047) and slice
  (0..494), with BFS pruning tables `twist×slice` and `flip×slice` built
  at start-up. Phase-1 solutions are enumerated at exact lengths, shortest
  first.
- **Phase 2** (solve inside G1). The stronger coordinates the classic
  solvers use: the six corners URF..DLF (0..20159), the six edges UR..DF
  (0..20159), the slice permutation (0..23) and the corner parity (0..1),
  with two parity-augmented BFS pruning tables (each 20160×24×2). The
  parity ties the two halves together, which makes the bound far tighter
  than tracking either half alone (phase-2 diameter 14/12 moves in these
  coordinates, not 18).
- **Search.** Cube Explorer style: phase-1 lengths from the heuristic
  bound upward (at most 12), and for each phase-1 solution the shortest
  phase-2 that still beats the best total found so far. The search keeps
  improving while a fixed node budget lasts, so the answer is the shortest
  two-phase solution the budget could find, not merely the first one.
  The budget is counted in **nodes visited, never the clock**, so the
  solver is deterministic: two runs write byte-identical output.
- **Safety net.** Every solution is replayed on the cube before it is
  returned; a sequence that does not solve the cube is never handed back.
  A cube that cannot be solved inside the budget yields an empty
  `solution.txt` rather than a wrong one.

## Budget and speed

`TOTAL_NODES = 5,000,000` per cube. Measured on this machine (Node 24):

| set | cubes | solved | mean moves | score | wall time |
| --- | --- | --- | --- | --- | --- |
| practice (kit) | 10 | 10/10 | 20.1 | 637,656 | ~10 s |
| fresh set 1 | 10 | 10/10 | 20.1 | 612,824 | ~9 s |
| fresh set 2 | 10 | 10/10 | 20.0 | 655,457 | ~8 s |
| fresh set 3 | 10 | 10/10 | 19.9 | 651,006 | ~10 s |

40/40 cubes solved, every solution verified against the kit checker.
The house two-phase baseline scores 564,967 on the practice set
(21–22 moves each); this entry beats it by ~73,000 points there.
Total run time is about 10 seconds for a 10-cube set, against the 60 s
limit — a 6× margin even if the grader's machine is twice as slow.

## Run it

```sh
node main.ts                                  # uses /input and /output
MAKEFUN_INPUT_DIR=./in MAKEFUN_OUTPUT_DIR=./out node main.ts
```

Node 22 or newer. The pruning tables are built at start-up (~2 s);
nothing is read from or written to anywhere else.
