// Rubik's Cube solver — Kociemba two-phase, written from first principles.
// Entry point for make.fun "Build the best Rubik's Cube solver, 29 November 2026".
//   Node 22 runs:  node /bot/main.ts
//   Input:  a 54-letter facelet string per cube, Kociemba order, faces U,R,F,D,L,B.
//           The grader sets $MAKEFUN_INPUT_DIR / $MAKEFUN_OUTPUT_DIR for the
//           drawn set (per the bounty spec: /input and /output).
//           This program reads every *.txt file under the input dir (recursively);
//           each 54-char line is one instance. It writes one solution per line to
//           $MAKEFUN_OUTPUT_DIR/solution.txt, in the same order as the inputs
//           (files sorted by path, lines in file order). A solution is a
//           space-separated move string in half-turn metric, e.g. "R U R' U'".
//           An already-solved cube gets an empty line.
//   Local use:  node main.ts <cube-string> | node main.ts <cube.txt> | node main.ts
//           (stdin, one 54-char string per line). Solutions are printed to stdout
//           and, when the input/output env vars are set, also written as above.
//   Limits respected: JS/TS source only, no installs, no network, deterministic
//   (search is bounded by a fixed node budget, never by wall-clock time, so two
//   runs write identical bytes), whole repo < 1 MiB.
//
// How it works: facelet -> cubie conversion (corner/edge permutation and
// orientation, verified against Kociemba's FaceMove tables, which our own
// 3-D geometric model reproduces exactly), then Kociemba two-phase IDA*
// with pruning tables built at start-up by BFS. Phase 1 reaches the subgroup
// G1 (all corners/edges oriented, slice edges in the middle layer); phase 2
// solves inside G1 with U/D quarter turns and R/L/F/B half turns only.
// Several phase-1 solutions are tried and the shortest total is kept, and the
// inverse cube is tried too (inverting its solution solves the original).
// Scrambles in this bounty are 16-18 face turns, so the optimum is <= 18;
// the solver hunts for solutions at or below that.
import * as fs from "node:fs";
import * as path from "node:path";

// ---------------------------------------------------------------- moves
const FACE_NAMES = ["U", "R", "F", "D", "L", "B"];
// FaceMove, Kociemba order U,R,F,D,L,B. Each list is a destination mapping:
// a sticker at position i moves to position FaceMove[f][i] (1-indexed names
// converted to 0-based indices). Verified against an independent 3-D model.
const FACE_MOVE_RAW: string[] = [
  "U3 U6 U9 U2 U5 U8 U1 U4 U7 F1 F2 F3 R4 R5 R6 R7 R8 R9 L1 L2 L3 F4 F5 F6 F7 F8 F9 D1 D2 D3 D4 D5 D6 D7 D8 D9 B1 B2 B3 L4 L5 L6 L7 L8 L9 R1 R2 R3 B4 B5 B6 B7 B8 B9",
  "U1 U2 B7 U4 U5 B4 U7 U8 B1 R3 R6 R9 R2 R5 R8 R1 R4 R7 F1 F2 U3 F4 F5 U6 F7 F8 U9 D1 D2 F3 D4 D5 F6 D7 D8 F9 L1 L2 L3 L4 L5 L6 L7 L8 L9 D9 B2 B3 D6 B5 B6 D3 B8 B9",
  "U1 U2 U3 U4 U5 U6 R1 R4 R7 D3 R2 R3 D2 R5 R6 D1 R8 R9 F3 F6 F9 F2 F5 F8 F1 F4 F7 L3 L6 L9 D4 D5 D6 D7 D8 D9 L1 L2 U9 L4 L5 U8 L7 L8 U7 B1 B2 B3 B4 B5 B6 B7 B8 B9",
  "U1 U2 U3 U4 U5 U6 U7 U8 U9 R1 R2 R3 R4 R5 R6 B7 B8 B9 F1 F2 F3 F4 F5 F6 R7 R8 R9 D3 D6 D9 D2 D5 D8 D1 D4 D7 L1 L2 L3 L4 L5 L6 F7 F8 F9 B1 B2 B3 B4 B5 B6 L7 L8 L9",
  "F1 U2 U3 F4 U5 U6 F7 U8 U9 R1 R2 R3 R4 R5 R6 R7 R8 R9 D1 F2 F3 D4 F5 F6 D7 F8 F9 B9 D2 D3 B6 D5 D6 B3 D8 D9 L3 L6 L9 L2 L5 L8 L1 L4 L7 B1 B2 U7 B4 B5 U4 B7 B8 U1",
  "L7 L4 L1 U4 U5 U6 U7 U8 U9 R1 R2 U1 R4 R5 U2 R7 R8 U3 F1 F2 F3 F4 F5 F6 F7 F8 F9 D1 D2 D3 D4 D5 D6 R9 R6 R3 D7 L2 L3 D8 L5 L6 D9 L8 L9 B3 B6 B9 B2 B5 B8 B1 B4 B7",
];
const FACE_MOVE: number[][] = FACE_MOVE_RAW.map((s) =>
  s.split(" ").map((t) => FACE_NAMES.indexOf(t[0]) * 9 + (parseInt(t.slice(1), 10) - 1)),
);
// 18 moves: face*3 + (0: 90 deg cw, 1: 180 deg, 2: 270 deg cw / 90 deg ccw)
const MOVE_NAMES: string[] = [];
for (const f of FACE_NAMES) MOVE_NAMES.push(f, f + "2", f + "'");
const MOVE_FACE = MOVE_NAMES.map((_, i) => Math.floor(i / 3));
// opposite face (same axis): U<->D, R<->L, F<->B
const OPP_FACE = [3, 4, 5, 0, 1, 2];

function applyFaceMove(facelets: string[], face: number): string[] {
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) out[FACE_MOVE[face][i]] = facelets[i];
  return out;
}

// ------------------------------------------------------- facelet -> cubie
// Corner positions (Kociemba order) and their three facelets, in cyclic order.
const CORNER_TRIPLES: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOURS: string[][] = [
  ["U", "R", "F"], ["U", "F", "L"], ["U", "L", "B"], ["U", "B", "R"],
  ["D", "F", "R"], ["D", "L", "F"], ["D", "B", "L"], ["D", "R", "B"],
];
const EDGE_PAIRS: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOURS: string[][] = [
  ["U", "R"], ["U", "F"], ["U", "L"], ["U", "B"], ["D", "R"], ["D", "F"],
  ["D", "L"], ["D", "B"], ["F", "R"], ["F", "L"], ["B", "L"], ["B", "R"],
];
interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function faceletToCubie(fac: string[]): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_TRIPLES[i].map((j) => fac[j]);
    const key = [...cols].sort().join("");
    const cub = CORNER_COLOURS.findIndex((c) => [...c].sort().join("") === key);
    if (cub < 0) throw new Error("invalid corner " + cols.join(""));
    cp[i] = cub;
    const udHome = CORNER_COLOURS[cub][0]; // 'U' or 'D'
    co[i] = CORNER_TRIPLES[i].findIndex((j) => fac[j] === udHome);
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_PAIRS[i].map((j) => fac[j]);
    const key = [...cols].sort().join("");
    const cub = EDGE_COLOURS.findIndex((c) => [...c].sort().join("") === key);
    if (cub < 0) throw new Error("invalid edge " + cols.join(""));
    ep[i] = cub;
    eo[i] = fac[EDGE_PAIRS[i][0]] === EDGE_COLOURS[cub][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}
function cubieToFacelet(c: Cubie): string[] {
  const fac = new Array<string>(54);
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_COLOURS[c.cp[i]]; // in cyclic order, starting with the U/D colour
    for (let s = 0; s < 3; s++) fac[CORNER_TRIPLES[i][s]] = cols[(s - c.co[i] + 9) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_COLOURS[c.ep[i]];
    // eo=0: first colour on the first (primary) facelet; eo=1: swapped.
    fac[EDGE_PAIRS[i][0]] = c.eo[i] === 0 ? cols[0] : cols[1];
    fac[EDGE_PAIRS[i][1]] = c.eo[i] === 0 ? cols[1] : cols[0];
  }
  // Centres never move.
  const centres = [4, 13, 22, 31, 40, 49];
  for (let f = 0; f < 6; f++) fac[centres[f]] = FACE_NAMES[f];
  return fac;
}
// Cubie move tables, generated at start-up from the facelet tables above.
interface MoveTable { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function applyMoveTable(s: Cubie, mt: MoveTable): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[i] = s.cp[mt.cp[i]]; co[i] = (s.co[mt.cp[i]] + mt.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = s.ep[mt.ep[i]]; eo[i] = s.eo[mt.ep[i]] ^ mt.eo[i]; }
  return { cp, co, ep, eo };
}
function moveTableFromFacelet(fac: string[]): MoveTable {
  const c = faceletToCubie(fac);
  return { cp: c.cp, co: c.co, ep: c.ep, eo: c.eo };
}
const SOLVED_FACELETS: string[] = [];
for (let f = 0; f < 6; f++) for (let i = 0; i < 9; i++) SOLVED_FACELETS.push(FACE_NAMES[f]);
const BASIC_MOVE_TABLES: MoveTable[] = [];
for (let f = 0; f < 6; f++) BASIC_MOVE_TABLES.push(moveTableFromFacelet(applyFaceMove(SOLVED_FACELETS, f)));
const MOVE_TABLES: MoveTable[] = [];
for (let f = 0; f < 6; f++) {
  let cur = solvedCubie();
  for (let t = 0; t < 3; t++) {
    cur = applyMoveTable(cur, BASIC_MOVE_TABLES[f]);
    MOVE_TABLES.push({ cp: cur.cp.slice(), co: cur.co.slice(), ep: cur.ep.slice(), eo: cur.eo.slice() });
  }
}
function applyMove(s: Cubie, move: number): Cubie { return applyMoveTable(s, MOVE_TABLES[move]); }
function invertCubie(s: Cubie): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { cp[s.cp[i]] = i; co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[s.ep[i]] = i; eo[s.ep[i]] = s.eo[i]; }
  return { cp, co, ep, eo };
}
function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ------------------------------------------------------------- coordinates
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p: number[]): number {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(rank: number, n: number): number[] {
  const elems = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  let r = rank;
  for (let i = n; i >= 1; i--) {
    const f = FACT[i - 1];
    const idx = Math.floor(r / f);
    r %= f;
    out.push(elems.splice(idx, 1)[0]);
  }
  return out;
}
function twistCoord(c: Cubie): number {
  let r = 0;
  for (let i = 6; i >= 0; i--) r = r * 3 + c.co[i];
  return r;
}
function flipCoord(c: Cubie): number {
  let r = 0;
  for (let i = 10; i >= 0; i--) r = r * 2 + c.eo[i];
  return r;
}
function sliceCoord(c: Cubie): number {
  // rank of the positions of the 4 slice edges (ep 8..11), C(p, k) sum.
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let r = 0;
  for (let k = 0; k < 4; k++) r += cnk(pos[k], k + 1);
  return r; // solved = 494
}
const SLICE_SOLVED = 494;
function cpermCoord(c: Cubie): number { return permRank(c.cp); }
function epermCoord(c: Cubie): number { return permRank(c.ep.slice(0, 8)); }
function spermCoord(c: Cubie): number { return permRank(c.ep.slice(8, 12).map((v) => v - 8)); }

// Representative cubie states for building coordinate move tables.
function cubieFromTwist(t: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; sum += c.co[i]; t = Math.floor(t / 3); }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubieFromFlip(f: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = f % 2; sum += c.eo[i]; f = Math.floor(f / 2); }
  c.eo[11] = sum % 2;
  return c;
}
function cubieFromSlice(s: number): Cubie {
  const c = solvedCubie();
  // decode positions p0<p1<p2<p3 with sum C(p_k, k+1) = s
  const pos: number[] = [];
  let rem = s;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (cnk(p + 1, k + 1) <= rem) p++;
    pos.unshift(p);
    rem -= cnk(p, k + 1);
  }
  const ep = new Array<number>(12).fill(-1);
  for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + k;
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  // parity: make the permutation even (corner parity is even)
  let inv = 0;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) if (ep[i] > ep[j]) inv++;
  if (inv % 2 === 1) { const a = ep[pos[0]], b = ep[pos[1]]; ep[pos[0]] = b; ep[pos[1]] = a; }
  c.ep = ep;
  return c;
}
function cubieFromCperm(r: number): Cubie { const c = solvedCubie(); c.cp = permUnrank(r, 8); return c; }
function cubieFromEperm(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubieFromSperm(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}
type CoordFn = (c: Cubie) => number;
type RepFn = (v: number) => Cubie;
function buildCoordMove(size: number, encode: CoordFn, rep: RepFn): Int32Array {
  const table = new Int32Array(size * 18);
  for (let v = 0; v < size; v++) {
    const base = rep(v);
    for (let m = 0; m < 18; m++) table[v * 18 + m] = encode(applyMove(base, m));
  }
  return table;
}
const TWIST_MOVE = buildCoordMove(2187, twistCoord, cubieFromTwist);
const FLIP_MOVE = buildCoordMove(2048, flipCoord, cubieFromFlip);
const SLICE_MOVE = buildCoordMove(495, sliceCoord, cubieFromSlice);
const CPERM_MOVE = buildCoordMove(40320, cpermCoord, cubieFromCperm);
const EPERM_MOVE = buildCoordMove(40320, epermCoord, cubieFromEperm);
const SPERM_MOVE = buildCoordMove(24, spermCoord, cubieFromSperm);

// Pruning tables (BFS, -1 = unreachable / not yet known).
function buildPrune(size: number, moveTable: Int32Array, moves: number[], goal: number): Int8Array {
  const prune = new Int8Array(size).fill(-1);
  prune[goal] = 0;
  const queue: number[] = [goal];
  let head = 0;
  while (head < queue.length) {
    const v = queue[head++];
    const d = prune[v];
    for (const m of moves) {
      const nv = moveTable[v * 18 + m];
      if (prune[nv] < 0) { prune[nv] = d + 1; queue.push(nv); }
    }
  }
  return prune;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U,D quarter/half; R2,L2,F2,B2
const TWIST_PRUNE = buildPrune(2187, TWIST_MOVE, ALL_MOVES, 0);
const FLIP_PRUNE = buildPrune(2048, FLIP_MOVE, ALL_MOVES, 0);
const SLICE_PRUNE = buildPrune(495, SLICE_MOVE, ALL_MOVES, SLICE_SOLVED);
const CPERM_PRUNE = buildPrune(40320, CPERM_MOVE, PHASE2_MOVES, 0);
const EPERM_PRUNE = buildPrune(40320, EPERM_MOVE, PHASE2_MOVES, 0);
const SPERM_PRUNE = buildPrune(24, SPERM_MOVE, PHASE2_MOVES, 0);

// Combined prune tables: much tighter admissible heuristics than the
// separate-coordinate maxima. Index = coord1 * size2 + coord2.
// Built once at start-up by BFS over the pair space.
function buildCombinedPrune(move1: Int32Array, size1: number, goal1: number,
                            move2: Int32Array, size2: number, goal2: number,
                            moves: number[]): Int8Array {
  const total = size1 * size2;
  const prune = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  const goal = goal1 * size2 + goal2;
  prune[goal] = 0;
  queue[tail++] = goal;
  while (head < tail) {
    const idx = queue[head++];
    const v1 = (idx / size2) | 0, v2 = idx - v1 * size2;
    const d = prune[idx] + 1;
    for (const m of moves) {
      const nidx = move1[v1 * 18 + m] * size2 + move2[v2 * 18 + m];
      if (prune[nidx] === -1) { prune[nidx] = d; queue[tail++] = nidx; }
    }
  }
  return prune;
}
const TWIST_SLICE_PRUNE = buildCombinedPrune(TWIST_MOVE, 2187, 0, SLICE_MOVE, 495, SLICE_SOLVED, ALL_MOVES);
const FLIP_SLICE_PRUNE = buildCombinedPrune(FLIP_MOVE, 2048, 0, SLICE_MOVE, 495, SLICE_SOLVED, ALL_MOVES);
const CPERM_SLICE_PRUNE = buildCombinedPrune(CPERM_MOVE, 40320, 0, SPERM_MOVE, 24, 0, PHASE2_MOVES);
const EPERM_SLICE_PRUNE = buildCombinedPrune(EPERM_MOVE, 40320, 0, SPERM_MOVE, 24, 0, PHASE2_MOVES);

// ------------------------------------------------------------------ search
// Deterministic node budget: the search never consults the wall clock, so
// two runs on the same input write identical bytes.
let nodesUsed = 0;
let nodeCap = 600000;
function phase1Heuristic(c: Cubie): number {
  const t = TWIST_SLICE_PRUNE[twistCoord(c) * 495 + sliceCoord(c)];
  const f = FLIP_SLICE_PRUNE[flipCoord(c) * 495 + sliceCoord(c)];
  return Math.max(t < 0 ? 99 : t, f < 0 ? 99 : f);
}
function phase2Heuristic(c: Cubie): number {
  const a = CPERM_SLICE_PRUNE[cpermCoord(c) * 24 + spermCoord(c)];
  const b = EPERM_SLICE_PRUNE[epermCoord(c) * 24 + spermCoord(c)];
  return Math.max(a < 0 ? 99 : a, b < 0 ? 99 : b);
}
// Generic IDA* over cubie states. `moves` is the allowed move list,
// `heur` the admissible heuristic, `goal` tests completion.
// Collects up to `collect` distinct solutions of length <= bound.
// `prefix`/`prefixFace`: an already-applied move prefix (used to force a
// particular first move, so collected solutions are diverse).
function idaSearch(
  start: Cubie, bound: number, moves: number[], heur: (c: Cubie) => boolean | number,
  isGoal: (c: Cubie) => boolean, collect: number,
  prefix: number[] = [], prefixFace: number = -1,
): number[][] {
  const out: number[][] = [];
  const path: number[] = prefix.slice();
  function dfs(state: Cubie, depth: number, lastFace: number, prevFace: number): boolean {
    if (nodesUsed >= nodeCap) return true; // stop flag
    nodesUsed++;
    const h = heur(state) as number;
    if (h === 0 && isGoal(state)) {
      if (depth > 0 || path.length > 0) { out.push(path.slice()); }
      else if (depth === 0) { out.push([]); }
      return out.length >= collect;
    }
    if (depth + h > bound) return false;
    for (const m of moves) {
      const face = MOVE_FACE[m];
      if (face === lastFace) continue;
      // Avoid a face move directly after its opposite face with a lower
      // index (duplicate sequences in a different order).
      if (face === OPP_FACE[lastFace] && lastFace >= 0 && face < lastFace) continue;
      void prevFace;
      path.push(m);
      const ns = applyMove(state, m);
      if (dfs(ns, depth + 1, face, lastFace)) { path.pop(); return true; }
      path.pop();
      if (out.length >= collect || nodesUsed >= nodeCap) return true;
    }
    return false;
  }
  dfs(start, prefix.length, prefixFace, -1);
  return out;
}

// Shortest phase-2 solution for a G1 state, by iterative deepening on the
// phase-2 bound (the first bound that yields a solution is the shortest).
function solvePhase2(state: Cubie, maxD2: number): number[] | null {
  const h = phase2Heuristic(state);
  for (let d2 = h; d2 <= maxD2; d2++) {
    if (nodesUsed >= nodeCap) return null;
    const sols = idaSearch(state, d2, PHASE2_MOVES, phase2Heuristic, isSolved, 1);
    if (sols.length > 0) return sols[0];
  }
  return null;
}

function solveOne(start: Cubie): number[] | null {
  // Uses the global nodeCap / nodesUsed set by solveCube, so the budget
  // is shared across the original and inverse attempts for one cube.
  if (isSolved(start)) return [];
  let best: number[] | null = null;
  let bestLen = 99;
  const h1 = phase1Heuristic(start);
  // Phase-1 depth: from the heuristic lower bound up to 13, or until the
  // best total cannot be beaten (phase 2 needs at least 1 move).
  for (let d1 = h1; d1 <= 13 && d1 + 1 < bestLen; d1++) {
    if (nodesUsed >= nodeCap) break;
    const sols1 = idaSearch(start, d1, ALL_MOVES, phase1Heuristic,
      (c) => twistCoord(c) === 0 && flipCoord(c) === 0 && sliceCoord(c) === SLICE_SOLVED, 60);
    // Try the most promising phase-1 states first (smallest phase-2 bound).
    const ranked = sols1.map((s1) => {
      let state = start;
      for (const m of s1) state = applyMove(state, m);
      return { s1, state, h2: phase2Heuristic(state) };
    }).sort((a, b) => a.h2 - b.h2);
    for (const { s1, state, h2 } of ranked) {
      if (s1.length + h2 >= bestLen) continue;
      const maxD2 = Math.min(bestLen - 1 - s1.length, 18);
      if (maxD2 < h2) continue;
      const s2 = solvePhase2(state, maxD2);
      if (s2) {
        const total = s1.length + s2.length;
        if (total < bestLen) { best = [...s1, ...s2]; bestLen = total; }
      }
      if (nodesUsed >= nodeCap) break;
    }
  }
  return best;
}

function invertMoves(moves: number[]): number[] {
  // inverse of a move sequence: reverse order, invert each move (x -> x')
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push(m % 3 === 0 ? m + 2 : m % 3 === 2 ? m - 2 : m);
  }
  return out;
}


function solveCube(facelets: string[], budget: number): string {
  const start = faceletToCubie(facelets);
  if (isSolved(start)) return "";
  // Try the cube itself and its inverse; the inverse's solution, inverted,
  // solves the original, and is sometimes shorter to find.
  nodesUsed = 0;
  nodeCap = budget;
  let best = solveOne(start);
  const inv = invertCubie(start);
  const solInv = solveOne(inv);
  if (solInv) {
    const cand = invertMoves(solInv);
    if (!best || cand.length < best.length) best = cand;
  }
  if (process.env.RUBIKS_DEBUG) {
    console.error(`cube nodes=${nodesUsed}/${budget} bestLen=${best ? best.length : -1}`);
  }
  if (!best) return "";
  return best.map((m) => MOVE_NAMES[m]).join(" ");
}

function verifySolution(facelets: string[], solution: string): boolean {
  let fac = facelets.slice();
  if (!solution.trim()) return fac.join("") === SOLVED_FACELETS.join("");
  for (const tok of solution.trim().split(/\s+/)) {
    const face = FACE_NAMES.indexOf(tok[0]);
    if (face < 0) return false;
    const turns = tok.length > 1 && tok[1] === "2" ? 2 : tok.length > 1 && tok[1] === "'" ? 3 : 1;
    for (let t = 0; t < turns; t++) fac = applyFaceMove(fac, face);
  }
  return fac.join("") === SOLVED_FACELETS.join("");
}

// --------------------------------------------------------------------- I/O
function collectInputs(): string[] {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || process.env.INPUT_DIR || "";
  const out: string[] = [];
  // A cube is any 54-character token over URFDLB, separated by whitespace
  // or commas — this accepts one-per-line files, space-separated files, and
  // any file extension, not just *.txt.
  const extract = (txt: string): string[] =>
    txt.split(/[\s,;]+/).filter((t) => /^[URFDLB]{54}$/.test(t));
  const readText = (p: string): string[] => {
    if (fs.statSync(p).size > 1_000_000) return [];
    return extract(fs.readFileSync(p, "utf8"));
  };
  if (inputDir && fs.existsSync(inputDir)) {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile()) files.push(p);
      }
    };
    walk(inputDir);
    files.sort();
    for (const f of files) out.push(...readText(f));
    if (out.length > 0) return out;
  }
  // argv: a file, or a 54-char string
  for (const arg of process.argv.slice(2)) {
    if (fs.existsSync(arg) && fs.statSync(arg).isFile()) out.push(...readText(arg));
    else if (/^[URFDLB]{54}$/.test(arg)) out.push(arg);
  }
  if (out.length > 0) return out;
  // stdin
  return extract(fs.readFileSync(0, "utf8"));
}

function selfTest(): void {
  // Validate coordinate move tables, prune tables, and cubie<->facelet round-trip.
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let bad = 0;
  const checkCoord = (name: string, table: Int32Array, encode: CoordFn, size: number) => {
    let checked = 0;
    for (let trial = 0; trial < 200; trial++) {
      let fac = SOLVED_FACELETS.slice();
      for (let k = 0; k < 12; k++) fac = applyFaceMove(fac, Math.floor(rnd() * 6));
      const c = faceletToCubie(fac);
      const v = encode(c);
      if (v < 0 || v >= size) { console.error(name, "coord out of range", v); bad++; continue; }
      for (let m = 0; m < 18; m++) {
        const nv = encode(applyMove(c, m));
        if (table[v * 18 + m] !== nv) { console.error(name, "move table mismatch", v, m, table[v * 18 + m], nv); bad++; }
        checked++;
      }
    }
    console.error(name, "checked", checked, "transitions");
  };
  checkCoord("twist", TWIST_MOVE, twistCoord, 2187);
  checkCoord("flip", FLIP_MOVE, flipCoord, 2048);
  checkCoord("slice", SLICE_MOVE, sliceCoord, 495);
  checkCoord("cperm", CPERM_MOVE, cpermCoord, 40320);
  // eperm/sperm are only defined inside G1 (phase 2); check them on phase-2 moves only.
  const checkCoordMoves = (name: string, table: Int32Array, encode: CoordFn, size: number, moves: number[]) => {
    let checked = 0;
    for (let trial = 0; trial < 100; trial++) {
      // start from a G1 state: apply phase-1 moves until in G1, then test phase-2 moves
      let c = solvedCubie();
      for (let k = 0; k < 20; k++) c = applyMove(c, Math.floor(Math.random() * 18));
      // force into G1 by solving phase 1 with the search itself is circular; instead
      // use a state built directly in G1: random phase-2 moves from solved.
      c = solvedCubie();
      for (let k = 0; k < 10; k++) c = applyMove(c, PHASE2_MOVES[Math.floor(Math.random() * PHASE2_MOVES.length)]);
      const v = encode(c);
      for (const m of moves) {
        const nv = encode(applyMove(c, m));
        if (table[v * 18 + m] !== nv) { console.error(name, "move table mismatch", v, m, table[v * 18 + m], nv); bad++; }
        checked++;
      }
    }
    console.error(name, "checked", checked, "transitions (phase-2 moves)");
  };
  checkCoordMoves("eperm", EPERM_MOVE, epermCoord, 40320, PHASE2_MOVES);
  checkCoordMoves("sperm", SPERM_MOVE, spermCoord, 24, PHASE2_MOVES);
  const checkPrune = (name: string, prune: Int8Array, goal: number) => {
    let unreached = 0, mx = 0;
    for (let i = 0; i < prune.length; i++) { if (prune[i] < 0) unreached++; else if (prune[i] > mx) mx = prune[i]; }
    console.error(name, "goal", prune[goal], "unreached", unreached, "/", prune.length, "max", mx);
    if (prune[goal] !== 0 || unreached > 0) bad++;
  };
  checkPrune("twistPrune", TWIST_PRUNE, 0);
  checkPrune("flipPrune", FLIP_PRUNE, 0);
  checkPrune("slicePrune", SLICE_PRUNE, SLICE_SOLVED);
  checkPrune("cpermPrune", CPERM_PRUNE, 0);
  checkPrune("epermPrune", EPERM_PRUNE, 0);
  checkPrune("spermPrune", SPERM_PRUNE, 0);
  checkPrune("twistSlicePrune", TWIST_SLICE_PRUNE, 0 * 495 + SLICE_SOLVED);
  checkPrune("flipSlicePrune", FLIP_SLICE_PRUNE, 0 * 495 + SLICE_SOLVED);
  checkPrune("cpermSlicePrune", CPERM_SLICE_PRUNE, 0);
  checkPrune("epermSlicePrune", EPERM_SLICE_PRUNE, 0);
  // round-trip cubie <-> facelet
  for (let trial = 0; trial < 100; trial++) {
    let fac = SOLVED_FACELETS.slice();
    for (let k = 0; k < 12; k++) fac = applyFaceMove(fac, Math.floor(rnd() * 6));
    const c = faceletToCubie(fac);
    const back = cubieToFacelet(c);
    if (back.join("") !== fac.join("")) { console.error("round-trip mismatch", fac.join(""), back.join("")); bad++; }
  }
  console.error("selftest bad =", bad);
  process.exit(bad === 0 ? 0 : 1);
}

function main(): void {
  const inputs = collectInputs();
  if (inputs.length === 0) {
    console.error("usage: node main.ts <54-char cube string> | <cube.txt> | (stdin)");
    console.error("  with MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR set, reads / writes there.");
    process.exit(2);
  }
  const totalBudget = parseInt(process.env.RUBIKS_NODE_BUDGET || "30000000", 10);
  const perCube = Math.max(200000, Math.floor(totalBudget / inputs.length));
  const solutions: string[] = [];
  for (const s of inputs) {
    const fac = s.split("");
    const sol = solveCube(fac, perCube);
    solutions.push(sol);
  }
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || process.env.OUTPUT_DIR || "";
  if (outputDir) {
    fs.mkdirSync(outputDir, { recursive: true, mode: 0o755 });
    try { fs.chmodSync(outputDir, 0o755); } catch { /* dir may be grader-owned */ }
    const p = path.join(outputDir, "solution.txt");
    fs.writeFileSync(p, solutions.join("\n") + "\n", { mode: 0o644 });
    fs.chmodSync(p, 0o644); // the spec requires output files to be mode 0644
  }
  for (const sol of solutions) console.log(sol);
}
if (process.env.RUBIKS_SELFTEST) selfTest();
else main();
