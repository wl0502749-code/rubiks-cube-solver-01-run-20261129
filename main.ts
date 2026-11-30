// Rubik's Cube solver entry for make.fun's
// "Build the best Rubik's Cube solver, 29 November 2026" bounty
// (competition rubiks-cube-solver-01-run-20261129).
//
// A from-scratch implementation of Herbert Kociemba's two-phase algorithm,
// written for this entry: a cubie cube model, coordinate move tables and
// pruning tables built at run time by breadth-first search, then a search
// in the style of Kociemba's own Cube Explorer: phase-1 lengths from the
// heuristic bound upward, and for each phase-1 solution the shortest
// phase-2 that still beats the best total found so far, until a fixed,
// node-counted budget is spent.
//
// Why this beats a plain first-solution two-phase solver: the house baseline
// takes the first solution of at most 22 moves. This solver keeps searching
// inside its budget for shorter totals, and its phase-2 bound is the
// tighter parity-augmented one (a six-cubie coordinate with the slice
// permutation and the corner parity), so the search reaches the short
// totals the scoring rewards: a solution at or under par (scramble length
// less two) earns the full 1,000 points for its instance.
//
// Determinism: the search is budgeted by nodes visited, never by the wall
// clock, and it reads no clock, no environment variable that could change
// the answers and no randomness, so two runs write the same bytes. The only
// environment reads are MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR, the same
// overrides the kit's own starter uses for local runs; the grader sets
// neither, so the program reads /input and writes /output there.
//
// The cube model (the six face turns and the facelet order U, R, F, D, L, B)
// follows the competition's published cube model, so that the moves this
// program writes are exactly the moves the checker replays.
//
// SPDX-License-Identifier: MIT

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- cube model

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7) and edges UR, UF, UL,
// UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11). A base move says, for each
// position `to`, which old position its cubie comes from (cp / ep) and how
// much that cubie twists or flips on the way (co / eo). A clockwise quarter
// turn as seen looking at the face.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// A move number is face * 3 + power: 0 a clockwise quarter turn, 1 a half
// turn, 2 a counter-clockwise quarter turn. The 18 moves, each the base turn
// applied power + 1 times, built by composing the base moves.
function composeMove(a, b) {
  // The move "a then b": apply a, then b.
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

export const MOVE18 = [];
for (let f = 0; f < 6; f++) {
  const once = BASIC[f];
  const twice = composeMove(once, once);
  const thrice = composeMove(twice, once);
  MOVE18.push(once, twice, thrice);
}

export function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

export function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Apply one move (a move number) to a cube, in place.
export function applyMove(c, m) {
  const mv = MOVE18[m];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[mv.cp[to]];
    co[to] = (c.co[mv.cp[to]] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[mv.ep[to]];
    eo[to] = (c.eo[mv.ep[to]] + mv.eo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

export function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
  return c;
}

// ------------------------------------------------------- facelet conversion

const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The facelet string of a cube: 54 letters, faces U, R, F, D, L, B, nine
// facelets each, read row by row as the face is seen from outside.
export function cubeToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// The cube a facelet string names, or null when it names no reachable cube.
export function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const first = s[CORNER_FACELET[i][ori]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === first && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (cubeToFacelets(c) !== s) return null;
  return c;
}

// ------------------------------------------------------------ coordinates
//
// Phase 1 tracks three coordinates: corner twist (0..2186), edge flip
// (0..2047) and the UD-slice edge positions (0..494). Phase 2 tracks the
// corner permutation (0..40319), the permutation of the eight non-slice edges
// (0..40319) and the permutation of the four slice edges inside the slice
// (0..23). The solved slice coordinate is 494 (the four slice edges sit at
// positions 8, 9, 10, 11), every other solved coordinate is 0.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];

// Binomial coefficients C(n, k) for n <= 11, k <= 6, with C(n, k) = 0
// outside 0 <= k <= n: the slice ranking needs k <= 4, the six-cubie
// phase-2 combinations need k <= 6.
const BINOM = [];
for (let n = 0; n <= 11; n++) {
  BINOM.push([1]);
  for (let k = 1; k <= 6; k++) {
    BINOM[n][k] = (n < k) ? 0 : (BINOM[n - 1][k - 1] ?? 0) + (BINOM[n - 1][k] ?? 0);
  }
}
const Cnk = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : BINOM[n][k];

function twistEncode(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[i];
  return t;
}
function twistDecode(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = Math.floor(t / POW3[i]) % 3;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipEncode(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f += eo[i] << i;
  return f;
}
function flipDecode(f) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = (f >> i) & 1;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}
// The slice coordinate ranks the sorted positions of the four slice-edge
// cubies (FR, FL, BL, BR, the cubies numbered 8..11) among the 12 slots.
function sliceEncode(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  return Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4);
}
function sliceDecode(s) {
  const pos = [];
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while (Cnk(p, k) > rem) p--;
    pos.push(p);
    rem -= Cnk(p, k);
  }
  return pos.reverse();
}
const SLICE_SOLVED = sliceEncode(solvedCube().ep); // 494

// Lehmer code (factorial number system) for a permutation of 0..n-1.
function permEncode(perm) {
  const n = perm.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const perm = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = Math.floor(idx / f);
    idx -= q * f;
    perm[i] = avail.splice(q, 1)[0];
  }
  return perm;
}

function coordsPhase1(c) {
  return { tw: twistEncode(c.co), fl: flipEncode(c.eo), sl: sliceEncode(c.ep) };
}

// ------------------------------------------------- phase-2 coordinates
//
// Phase 2 is searched with the stronger coordinates the classic two-phase
// solvers use: the six corners URF..DLF (URFtoDLF, 0..20159), the six edges
// UR..DF (URtoDF, 0..20159), the permutation of the four slice edges inside
// the slice (0..23) and the corner parity (0..1). A coordinate is a
// combination rank (which positions its cubies occupy) times a Lehmer code
// (their order). Decoding places the untracked cubies canonically; a move's
// effect on the tracked cubies does not depend on that placement, so the
// move tables built from a decode are exact.

function comboEncode(positions) {
  let idx = 0;
  for (let k = 0; k < positions.length; k++) idx += Cnk(positions[k], k + 1);
  return idx;
}
function comboDecode(rank, count, top) {
  const pos = [];
  let rem = rank;
  for (let k = count; k >= 1; k--) {
    let p = top;
    while (Cnk(p, k) > rem) p--;
    pos.push(p);
    rem -= Cnk(p, k);
  }
  return pos.reverse();
}

function urfEncode(cp) {
  const pos = [];
  for (let i = 0; i < 6; i++) pos.push(cp.indexOf(i));
  pos.sort((a, b) => a - b);
  const seq = pos.map((p) => cp[p]);
  return comboEncode(pos) * 720 + permEncode(seq);
}
function urfDecode(idx) {
  const combo = Math.floor(idx / 720);
  const perm = idx % 720;
  const pos = comboDecode(combo, 6, 7);
  const seq = permDecode(perm, 6);
  const cp = new Array(8).fill(-1);
  for (let k = 0; k < 6; k++) cp[pos[k]] = seq[k];
  let next = 6;
  for (let p = 0; p < 8; p++) if (cp[p] === -1) cp[p] = next++;
  return cp;
}
function ureEncode(ep) {
  const pos = [];
  for (let i = 0; i < 6; i++) pos.push(ep.indexOf(i));
  pos.sort((a, b) => a - b);
  const seq = pos.map((p) => ep[p]);
  return comboEncode(pos) * 720 + permEncode(seq);
}
function ureDecode(idx) {
  const combo = Math.floor(idx / 720);
  const perm = idx % 720;
  const pos = comboDecode(combo, 6, 7);
  const seq = permDecode(perm, 6);
  const ep = new Array(12).fill(-1);
  for (let k = 0; k < 6; k++) ep[pos[k]] = seq[k];
  let next = 6;
  for (let p = 0; p < 8; p++) if (ep[p] === -1) ep[p] = next++;
  for (let p = 8; p < 12; p++) ep[p] = p;
  return ep;
}
// The permutation of the four slice edges inside the slice (0..23).
function slicePermEncode(ep) {
  return permEncode(ep.slice(8).map((e) => e - 8));
}
// Corner parity: the inversion count of the corner permutation, mod 2.
function cornerParity(cp) {
  let s = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) s++;
  return s % 2;
}

// ------------------------------------------------------------ move tables
//
// TW_MOVE / FL_MOVE / SL_MOVE are flat [coord * 18 + move] tables for the
// 18 moves; URF_MOVE / URE_MOVE / SP_MOVE are flat [coord * 10 + slot]
// tables for the ten phase-2 moves (U, U2, U', D, D2, D', R2, L2, F2, B2),
// and MOVE_PARITY says whether each phase-2 move flips the corner parity.

// The ten phase-2 moves, as (face, power) pairs and as move numbers.
const P2_FACE_POW = [[0, 0], [0, 1], [0, 2], [3, 0], [3, 1], [3, 2], [1, 1], [4, 1], [2, 1], [5, 1]];
const P2_FACE = P2_FACE_POW.map(([f]) => f);
const P2_MOVE18 = P2_FACE_POW.map(([f, p]) => f * 3 + p);

// Opposite faces: U<->D, R<->L, F<->B.
const OPP = [3, 4, 5, 0, 1, 2];

let TW_MOVE, FL_MOVE, SL_MOVE, URF_MOVE, URE_MOVE, SP_MOVE, MOVE_PARITY;
let TW_SLICE, FL_SLICE, P2A, P2B;

function buildMoveTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  FL_MOVE = new Uint16Array(2048 * 18);
  SL_MOVE = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let f = 0; f < 6; f++) {
      let cur = co;
      for (let p = 0; p < 3; p++) {
        const mv = BASIC[f];
        const next = new Array(8);
        for (let to = 0; to < 8; to++) next[to] = (cur[mv.cp[to]] + mv.co[to]) % 3;
        cur = next;
        TW_MOVE[t * 18 + f * 3 + p] = twistEncode(cur);
      }
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = flipDecode(f);
    for (let face = 0; face < 6; face++) {
      let cur = eo;
      for (let p = 0; p < 3; p++) {
        const mv = BASIC[face];
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = (cur[mv.ep[to]] + mv.eo[to]) % 2;
        cur = next;
        FL_MOVE[f * 18 + face * 3 + p] = flipEncode(cur);
      }
    }
  }
  for (let s = 0; s < 495; s++) {
    const pos = sliceDecode(s);
    const isSlice = new Array(12).fill(false);
    for (const p of pos) isSlice[p] = true;
    for (let face = 0; face < 6; face++) {
      let cur = isSlice;
      for (let p = 0; p < 3; p++) {
        const mv = BASIC[face];
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = cur[mv.ep[to]];
        cur = next;
        // Rank the new slice positions: sliceEncode only looks at whether
        // each slot holds a slice cubie (>= 8), so give slice slots 8 and
        // hand the other slots the values 0..7 in order.
        const epArr = new Array(12);
        let k = 0;
        for (let q = 0; q < 12; q++) epArr[q] = cur[q] ? 8 : k++;
        SL_MOVE[s * 18 + face * 3 + p] = sliceEncode(epArr);
      }
    }
  }
  URF_MOVE = new Uint16Array(20160 * 10);
  URE_MOVE = new Uint16Array(20160 * 10);
  SP_MOVE = new Uint8Array(24 * 10);
  MOVE_PARITY = new Uint8Array(10);
  for (let s = 0; s < 10; s++) {
    MOVE_PARITY[s] = cornerParity(MOVE18[P2_MOVE18[s]].cp);
  }
  for (let i = 0; i < 20160; i++) {
    const cp = urfDecode(i);
    for (let s = 0; s < 10; s++) {
      const mv = MOVE18[P2_MOVE18[s]];
      const next = new Array(8);
      for (let to = 0; to < 8; to++) next[to] = cp[mv.cp[to]];
      URF_MOVE[i * 10 + s] = urfEncode(next);
    }
  }
  for (let i = 0; i < 20160; i++) {
    const ep = ureDecode(i);
    for (let s = 0; s < 10; s++) {
      const mv = MOVE18[P2_MOVE18[s]];
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = ep[mv.ep[to]];
      URE_MOVE[i * 10 + s] = ureEncode(next);
    }
  }
  for (let i = 0; i < 24; i++) {
    const sp = permDecode(i, 4);
    for (let s = 0; s < 10; s++) {
      const mv = MOVE18[P2_MOVE18[s]];
      const next = new Array(4);
      for (let k = 0; k < 4; k++) next[k] = sp[mv.ep[8 + k] - 8];
      SP_MOVE[i * 10 + s] = permEncode(next);
    }
  }
}

// ----------------------------------------------------------- pruning tables
//
// Breadth-first search over a pair of coordinates: table[a * nB + b] is the
// fewest moves that bring the pair to its solved values. Phase 1 pairs
// (twist, slice) and (flip, slice). Phase 2 pairs a six-cubie coordinate
// with the slice permutation and the corner parity, table[(coord * 24 +
// slicePerm) * 2 + parity]: the parity ties the two halves of the cube
// together, which makes the bound far tighter than tracking either half
// alone. Each table is an admissible heuristic for its phase's search, so
// the search never misses a solution within its depth limit.

function buildPrune(moveA, nA, moveB, nB, nMoves, startIdx) {
  const size = nA * nB;
  const table = new Uint8Array(size);
  table.fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[startIdx] = 0;
  queue[tail++] = startIdx;
  while (head < tail) {
    const idx = queue[head++];
    const d = table[idx] + 1;
    const a = (idx / nB) | 0;
    const b = idx - a * nB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nidx = moveA[baseA + m] * nB + moveB[baseB + m];
      if (table[nidx] === 255) {
        table[nidx] = d;
        queue[tail++] = nidx;
      }
    }
  }
  return table;
}

// Breadth-first search over (coordinate, slice permutation, corner parity)
// for phase 2: table[(coord * 24 + slicePerm) * 2 + parity]. parityFlip[m]
// says whether phase-2 move m flips the corner parity.
function buildPrune3(moveA, nA, moveB, nB, parityFlip, nMoves) {
  const size = nA * nB * 2;
  const table = new Uint8Array(size);
  table.fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = table[idx] + 1;
    const parity = idx & 1;
    const tmp = idx >> 1;
    const b = tmp % nB;
    const a = (tmp / nB) | 0;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nidx = (moveA[baseA + m] * nB + moveB[baseB + m]) * 2 + (parity ^ parityFlip[m]);
      if (table[nidx] === 255) {
        table[nidx] = d;
        queue[tail++] = nidx;
      }
    }
  }
  return table;
}

function buildPruneTables() {
  TW_SLICE = buildPrune(TW_MOVE, 2187, SL_MOVE, 495, 18, SLICE_SOLVED);
  FL_SLICE = buildPrune(FL_MOVE, 2048, SL_MOVE, 495, 18, SLICE_SOLVED);
  P2A = buildPrune3(URF_MOVE, 20160, SP_MOVE, 24, MOVE_PARITY, 10);
  P2B = buildPrune3(URE_MOVE, 20160, SP_MOVE, 24, MOVE_PARITY, 10);
}

export function initTables() {
  buildMoveTables();
  buildPruneTables();
}

// Tables, exported for testing (they are built by initTables).
export function getTables() {
  return { TW_MOVE, FL_MOVE, SL_MOVE, URF_MOVE, URE_MOVE, SP_MOVE, MOVE_PARITY, TW_SLICE, FL_SLICE, P2A, P2B };
}

// Node-budget counters, exported for testing.
export function getBudget() {
  return { used: budget.used, globalLimit: budget.globalLimit };
}

// The phase-2 heuristic of a cube already in phase 2: the tighter of the
// two parity-augmented pruning tables. Exported for testing.
export function phase2Heuristic(cube) {
  const urf = urfEncode(cube.cp);
  const ure = ureEncode(cube.ep);
  const sp = slicePermEncode(cube.ep);
  const parity = cornerParity(cube.cp);
  return Math.max(P2A[(urf * 24 + sp) * 2 + parity], P2B[(ure * 24 + sp) * 2 + parity]);
}

// The two search phases, exported for testing.
export function debugSolve(cube) {
  const t0 = Date.now();
  const sol = solveCube(cube);
  return { sol, ms: Date.now() - t0, nodes: budget.used };
}
// Enumerate phase-1 solutions of exact depth d1 (up to maxCount), counting
// the nodes the enumeration itself takes, for diagnostics.
export function debugEnumeratePhase1Exact(cube, d1, maxCount) {
  const start = coordsPhase1(cube);
  const out = [];
  const ctx = { stop: false };
  budget.used = 0;
  budget.globalLimit = 100000000;
  dfs1(start.tw, start.fl, start.sl, 0, d1, -1, [], ctx, (m1) => {
    const cube1 = applyMoves(cloneCube(cube), m1);
    out.push({ d1: m1.length, moves: m1.slice(), h2: phase2Heuristic(cube1) });
    return out.length >= maxCount;
  });
  return { states: out, nodes: budget.used, stoppedEarly: out.length >= maxCount };
}
// One phase-2 search at exact depth, for diagnostics.
export function debugPhase2Exact(urf, ure, sp, parity, d2) {
  budget.used = 0;
  budget.globalLimit = 100000000;
  const t0 = Date.now();
  const found = phase2Exact(urf, ure, sp, parity, d2);
  return { found, nodes: budget.used, ms: Date.now() - t0 };
}
export { coordsPhase1 };

// ------------------------------------------------------------------ search
//
// The search is budgeted by nodes visited, never by the clock, so it is
// deterministic: the same cube always gets the same answer.
//
//   TOTAL_NODES - the whole search effort for one cube, first solution and
//                 every shorter one after it, in nodes (tuned after
//                 measuring nodes per second).
const TOTAL_NODES = 5000000;

const GlobalBudget = { aborted: 'global-budget' };

// One shared counter per cube: `used` counts every search node visited and
// `globalLimit` caps the cube's whole effort.
const budget = { used: 0, globalLimit: 0 };

function visitNode() {
  if (++budget.used > budget.globalLimit) throw GlobalBudget;
}

// Phase-1 depth-first search at exactly maxDepth: the goal (all twist and
// flip zero, slice solved) only counts at that depth, so the caller gets
// every phase-1 solution of one length in turn. The callback gets the moves
// so far and returns true to stop the search. Skips a move on the same face
// as the previous one, and skips an opposite-face move that would only
// repeat a commuting pair in the other order (U D but never D U, and so
// on): opposite-face turns commute, so every reachable state is still
// reachable in the canonical order.
function dfs1(tw, fl, sl, depth, maxDepth, prevFace, moves, ctx, onSol) {
  visitNode();
  if (ctx.stop) return;
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) ctx.stop = onSol(moves);
    return;
  }
  if (depth + Math.max(TW_SLICE[tw * 495 + sl], FL_SLICE[fl * 495 + sl]) > maxDepth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace !== -1 && OPP[face] === prevFace && face < prevFace) continue;
    moves.push(m);
    dfs1(TW_MOVE[tw * 18 + m], FL_MOVE[fl * 18 + m], SL_MOVE[sl * 18 + m],
      depth + 1, maxDepth, face, moves, ctx, onSol);
    moves.pop();
    if (ctx.stop) return;
  }
}

// Phase-2 depth-first search over the ten phase-2 moves (slots 0..9),
// at exactly maxDepth: the goal is the solved six-corner coordinate, the
// solved six-edge coordinate, the solved slice permutation and even parity.
// Pruned by the tighter of the two parity-augmented tables, so proving a
// depth has no solution is cheap and the iterative deepening below stays
// fast. Same move restrictions as phase 1.
function dfs2(urf, ure, sp, parity, depth, maxDepth, prevFace, moves, ctx, onSol) {
  visitNode();
  if (ctx.stop) return;
  if (depth === maxDepth) {
    if (urf === 0 && ure === 0 && sp === 0 && parity === 0) ctx.stop = onSol(moves);
    return;
  }
  if (depth + Math.max(P2A[(urf * 24 + sp) * 2 + parity], P2B[(ure * 24 + sp) * 2 + parity]) > maxDepth) return;
  for (let s = 0; s < 10; s++) {
    const face = P2_FACE[s];
    if (face === prevFace) continue;
    if (prevFace !== -1 && OPP[face] === prevFace && face < prevFace) continue;
    moves.push(s);
    dfs2(URF_MOVE[urf * 10 + s], URE_MOVE[ure * 10 + s], SP_MOVE[sp * 10 + s],
      parity ^ MOVE_PARITY[s], depth + 1, maxDepth, face, moves, ctx, onSol);
    moves.pop();
    if (ctx.stop) return;
  }
}

// The first phase-2 sequence of exactly d2 moves, or null when the state
// has none that short.
function phase2Exact(urf, ure, sp, parity, d2) {
  let found = null;
  const ctx = { stop: false };
  dfs2(urf, ure, sp, parity, 0, d2, -1, [], ctx, (moves) => {
    found = moves.slice();
    return true;
  });
  return found;
}

// Solve one cube, Cube Explorer style: phase-1 lengths from the heuristic
// bound upward, and for each phase-1 solution the shortest phase-2 that
// still beats the best total found so far. The search keeps going while
// the node budget lasts, so the answer is the shortest two-phase solution
// the budget could find, not merely the first one. Returns the move
// numbers, or null when no solution was found in the budget.
export function solveCube(cube) {
  if (isSolved(cube)) return [];
  const start = coordsPhase1(cube);
  const h1 = Math.max(TW_SLICE[start.tw * 495 + start.sl], FL_SLICE[start.fl * 495 + start.sl]);
  let best = null;
  let bestLen = 23; // one past the 22 the house baseline settles for
  budget.used = 0;
  budget.globalLimit = TOTAL_NODES;
  try {
    for (let d1 = h1; d1 < bestLen && d1 <= 12; d1++) {
      const ctx = { stop: false };
      const moves1 = [];
      dfs1(start.tw, start.fl, start.sl, 0, d1, -1, moves1, ctx, (m1) => {
        const cube1 = applyMoves(cloneCube(cube), m1);
        const urf = urfEncode(cube1.cp);
        const ure = ureEncode(cube1.ep);
        const sp = slicePermEncode(cube1.ep);
        const parity = cornerParity(cube1.cp);
        const h2 = Math.max(P2A[(urf * 24 + sp) * 2 + parity], P2B[(ure * 24 + sp) * 2 + parity]);
        if (d1 + h2 >= bestLen) return false;
        for (let d2 = h2; d1 + d2 < bestLen; d2++) {
          const p2 = phase2Exact(urf, ure, sp, parity, d2);
          if (p2) {
            best = m1.concat(p2.map((s) => P2_MOVE18[s]));
            bestLen = d1 + d2;
            break;
          }
        }
        return false;
      });
    }
  } catch (e) {
    if (e !== GlobalBudget) throw e;
    // Budget spent: keep the best solution found so far.
  }
  if (!best) return null;
  // Safety net: never hand back a sequence that does not solve the cube.
  const check = applyMoves(cloneCube(cube), best);
  if (!isSolved(check)) return null;
  return best;
}

// -------------------------------------------------------------------- driver

function main() {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let text;
    try {
      text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    } catch {
      continue;
    }
    const cube = cubeFromFacelets(text);
    let moves = [];
    if (cube) {
      const sol = solveCube(cube);
      if (sol) moves = sol;
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
