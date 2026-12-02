# Rubik's Cube solver — make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026"

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/chenyutu19-glitch/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/chenyutu19-glitch/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Kociemba two-phase solver written from first principles in a single
TypeScript file (`main.ts`), with no dependencies, no network use, and no
installs. Node 22 runs it directly: `node /bot/main.ts`.

## How it works

- Facelet → cubie conversion (corner/edge permutation and orientation),
  verified against Kociemba's FaceMove tables, which an independent 3-D
  geometric model reproduces exactly.
- Kociemba two-phase IDA* search. Phase 1 reaches subgroup G1 (all corners
  and edges oriented, slice edges in the middle layer); phase 2 solves
  inside G1 (U/D quarter turns, R/L/F/B half turns only).
- Pruning tables are built at start-up by BFS, including combined tables
  (twist+slice, flip+slice, corner-perm+slice, edge-perm+slice) for a much
  tighter admissible heuristic than single-coordinate tables.
- Up to 60 phase-1 solutions are tried per phase-1 depth, each with the
  shortest phase-2 solution (iterative deepening), and the shortest total
  is kept. The inverse cube is also tried; inverting its solution solves
  the original.
- The search is bounded by a fixed **node** budget, never by wall-clock
  time, so two runs on the same input write identical bytes (verified).

## Input / output

- Grader mode: the drawn set is read from `$MAKEFUN_INPUT_DIR` — every
  `*.txt` file under it, recursively; each 54-character line is one cube
  in Kociemba facelet order (faces U, R, F, D, L, B). One solution per
  line is written to `$MAKEFUN_OUTPUT_DIR/solution.txt` (mode 0644), in
  the same order. A solution is a space-separated move string in the
  half-turn metric (U, U2, U' each count one move); an already-solved
  cube gets an empty line.
- Local mode: `node main.ts <54-char cube string>`, `node main.ts
  <cube.txt>`, or pipe 54-char lines on stdin. Solutions are printed to
  stdout (and, when the env vars above are set, also written as above).
- `RUBIKS_NODE_BUDGET` (default 30,000,000 nodes for the whole set) and
  `RUBIKS_DEBUG=1` (prints nodes used and best length per cube to stderr)
  are optional. `RUBIKS_SELFTEST=1` runs the internal validation
  (coordinate move tables, prune tables, cubie↔facelet round-trip) and
  exits 0 only if everything checks out.

## Local test evidence (2026-12-02)

Test cubes are random face-turn scrambles of 16–18 moves with no
cancelling neighbours — the bounty distribution (scramble length minus 2
is "par"). Every solution was verified by applying it to the input cube
with an independent facelet model and checking the cube is solved.

| set | cubes | solved | avg moves | worst | total time |
|-----|-------|--------|-----------|-------|------------|
| A (seeds 5000…) | 10 | 10/10 | 20.5 | 21 | 20.3 s |
| B (seeds 777000…) | 10 | 10/10 | 20.1 | 21 | 22.4 s |
| single cubes | 3 | 3/3 | 18.7 | 19 | ~3 s each |

Combined: **23/23 solved, average ≈ 20.2 moves, worst 21**. Startup
(table building) is ~2 s once per run; a 10-cube set takes ~20–22 s of
CPU on this machine, inside the 60 s limit for the whole set.
Determinism: two runs on the same cube produced byte-identical output.

## Honest assessment

This is a solid two-phase solver, but it is **not** an optimal solver.
Its solutions average ~20 moves against a par of ~15 (scramble length
minus 2). The house baseline ("two-phase 1.0.0") scored 564,967 on the
practice set; a solver averaging ~20 moves is likely to score in that
neighbourhood, so **beating the baseline is not guaranteed**. The
strongest public entries (practice ~715k–835k) find near-optimal
solutions (~16–18 moves), which this solver does not. Whole-cube
rotations (trying R/L and F/B as the U/D axis) and collecting more
phase-1 solutions per first move were both tried locally and did not
improve the average enough to justify their cost.

## Open risk — input/output layout

The exact input/output file layout for program/v1 is defined in the
bounty kit, which was **not downloaded** (the kit tarball could not be
fetched in this environment). This program therefore assumes the layout
described above: 54-character facelet lines in `*.txt` files under
`$MAKEFUN_INPUT_DIR`, answers as one move string per line in
`$MAKEFUN_OUTPUT_DIR/solution.txt`. It also accepts a cube string or a
file as an argument and 54-character lines on stdin, so other layouts
can be adapted quickly. **Before submitting, confirm this layout
against the kit** (and confirm the program runs under the grader's
Node 22 with `node /bot/main.ts`).

## Repo size

`main.ts` ~28 KB, `README.md` + `LICENSE` ~4 KB — far under the
1 MiB whole-repository limit.
