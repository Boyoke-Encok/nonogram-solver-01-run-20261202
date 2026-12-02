// Nonogram solver — written from scratch for nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving (prefix/suffix DP over block placements),
// constraint propagation over a dirty-line queue, 1-ply probing, then
// depth-first search with a fixed work budget. No clocks, no randomness:
// every budget is a count of nodes/probes, so two runs are byte-identical.
//
// Input:  /input/<id>/puzzle.txt  ("W H", H row clues, W column clues;
//         a clue line is space-separated block lengths, "0" = no blocks)
// Output: /output/<id>/solution.txt ('#' filled, '.' empty, one line a row)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Work budgets (fixed counts, never wall clock). Shared across the whole set
// so total work is bounded no matter how hard the final set is.
// ---------------------------------------------------------------------------
const MAX_DFS_NODES_TOTAL = 30000;
const MAX_PROBES_TOTAL = 120000;
const MAX_DFS_NODES_PER_PUZZLE = 10000;
const MAX_PROBES_PER_PUZZLE = 15000;
// Only run DFS when probing reduced the puzzle to this many unknowns;
// above it the tree is hopeless and the nodes are better saved.
const DFS_UNKNOWN_LIMIT = 400;

const budget = { dfsNodes: 0, probes: 0 };

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------
type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const [w, h] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (s: string): number[] => {
    const t = s.trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  for (let r = 0; r < h!; r++) rows.push(clue(lines[1 + r]!));
  const cols: number[][] = [];
  for (let c = 0; c < w!; c++) cols.push(clue(lines[1 + h! + c]!));
  return { w: w!, h: h!, rows, cols };
}

// ---------------------------------------------------------------------------
// Scratch buffers reused by every line solve of one puzzle.
// pref/suff: (n+1) x (k+1) feasibility tables, flat.
// ---------------------------------------------------------------------------
type Scratch = {
  pref: Uint8Array;
  suff: Uint8Array;
  pz: Int32Array;
  canE: Uint8Array;
  canF: Uint8Array;
  line: Int8Array;
  forced: Int8Array;
};

function makeScratch(maxN: number, maxK: number): Scratch {
  return {
    pref: new Uint8Array((maxN + 1) * (maxK + 1)),
    suff: new Uint8Array((maxN + 1) * (maxK + 1)),
    pz: new Int32Array(maxN + 1),
    canE: new Uint8Array(maxN),
    canF: new Uint8Array(maxN),
    line: new Int8Array(maxN),
    forced: new Int8Array(maxN),
  };
}

// Exact line solve. cells: -1 unknown, 0 empty, 1 filled. clue: block lengths.
// Fills `forced` (length n, -1 = not forced, else 0/1) and returns false when
// no placement of the clue is consistent with the known cells.
function lineSolve(cells: Int8Array, clue: number[], s: Scratch): boolean {
  const n = cells.length;
  const k = clue.length;
  const K = k + 1;
  const { pref, suff, pz, canE, canF, forced } = s;

  pz[0] = 0;
  for (let i = 0; i < n; i++) pz[i + 1] = pz[i] + (cells[i] === 0 ? 1 : 0);

  // pref[i][j]: first i cells hold the first j blocks.
  pref.fill(0, 0, (n + 1) * K);
  pref[0] = 1;
  for (let i = 1; i <= n; i++) {
    const base = i * K;
    const prev = (i - 1) * K;
    pref[base] = cells[i - 1] !== 1 && pref[prev] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (cells[i - 1] !== 1 && pref[prev + j]) v = 1;
      if (v === 0) {
        const c = clue[j - 1]!;
        if (i >= c && pz[i] - pz[i - c] === 0) {
          if (i - c === 0) {
            if (j === 1) v = 1;
          } else if (cells[i - c - 1] !== 1 && pref[(i - c - 1) * K + j - 1]) {
            v = 1;
          }
        }
      }
      pref[base + j] = v;
    }
  }
  if (!pref[n * K + k]) return false;

  // suff[i][j]: cells i..n-1 hold blocks j..k-1.
  suff.fill(0, 0, (n + 1) * K);
  suff[n * K + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * K;
    const next = (i + 1) * K;
    suff[base + k] = cells[i] !== 1 && suff[next + k] ? 1 : 0;
    for (let j = 0; j < k; j++) {
      let v = 0;
      if (cells[i] !== 1 && suff[next + j]) v = 1;
      if (v === 0) {
        const c = clue[j]!;
        if (i + c <= n && pz[i + c] - pz[i] === 0) {
          if (i + c === n) {
            if (j + 1 === k) v = 1;
          } else if (cells[i + c] !== 1 && suff[(i + c + 1) * K + j + 1]) {
            v = 1;
          }
        }
      }
      suff[base + j] = v;
    }
  }

  // canE[p]: some consistent placement leaves p empty.
  // canF[p]: some consistent placement fills p.
  canE.fill(0, 0, n);
  canF.fill(0, 0, n);
  for (let p = 0; p < n; p++) {
    for (let j = 0; j <= k; j++) {
      if (pref[p * K + j] && suff[(p + 1) * K + j]) {
        canE[p] = 1;
        break;
      }
    }
  }
  for (let j = 0; j < k; j++) {
    const c = clue[j]!;
    for (let st = 0; st + c <= n; st++) {
      const preOk =
        st === 0 ? j === 0 : cells[st - 1] !== 1 && pref[(st - 1) * K + j];
      if (!preOk) continue;
      if (pz[st + c] - pz[st] !== 0) continue;
      const e = st + c;
      const tailOk =
        e === n ? j + 1 === k : cells[e] !== 1 && suff[(e + 1) * K + j + 1];
      if (!tailOk) continue;
      for (let p = st; p < e; p++) canF[p] = 1;
    }
  }

  for (let p = 0; p < n; p++) {
    if (cells[p] !== -1) {
      forced[p] = -1;
      continue;
    }
    if (!canE[p] && !canF[p]) return false;
    if (!canE[p]) forced[p] = 1;
    else if (!canF[p]) forced[p] = 0;
    else forced[p] = -1;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Per-puzzle solver state
// ---------------------------------------------------------------------------
class Solver {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
  grid: Int8Array; // -1 unknown, 0 empty, 1 filled
  scratch: Scratch;
  // dirty-line queue: ids 0..h-1 rows, h..h+w-1 columns. A plain array:
  // lines re-enqueue many times over one propagation, so a fixed buffer
  // would overflow.
  queue: number[] = [];
  qHead = 0;
  queued: Uint8Array;
  density: number;

  constructor(p: Puzzle) {
    this.w = p.w;
    this.h = p.h;
    this.rows = p.rows;
    this.cols = p.cols;
    this.grid = new Int8Array(p.w * p.h).fill(-1);
    let maxK = 0;
    for (const c of p.rows) maxK = Math.max(maxK, c.length);
    for (const c of p.cols) maxK = Math.max(maxK, c.length);
    this.scratch = makeScratch(Math.max(p.w, p.h), maxK);
    this.queue = [];
    this.queued = new Uint8Array(p.w + p.h);
    let filled = 0;
    for (const r of p.rows) for (const b of r) filled += b;
    this.density = filled / (p.w * p.h);
  }

  markDirty(lineId: number): void {
    if (this.queued[lineId]) return;
    this.queued[lineId] = 1;
    this.queue.push(lineId);
  }

  markAllDirty(): void {
    this.qHead = 0;
    this.queue.length = 0;
    this.queued.fill(0);
    for (let i = 0; i < this.h + this.w; i++) this.markDirty(i);
  }

  setCell(r: number, c: number, v: number): void {
    this.grid[r * this.w + c] = v;
    this.markDirty(r);
    this.markDirty(this.h + c);
  }

  // Propagate until the dirty queue drains. Returns false on contradiction.
  // If `grid` is passed, work on that grid instead of this.grid (used by
  // probing/search on copies); the queue is rebuilt from scratch then.
  propagate(grid: Int8Array): boolean {
    const { w, h, scratch } = this;
    while (this.qHead < this.queue.length) {
      const id = this.queue[this.qHead++];
      this.queued[id] = 0;
      const isRow = id < h;
      const idx = isRow ? id : id - h;
      const clue = isRow ? this.rows[idx]! : this.cols[idx]!;
      const n = isRow ? w : h;
      const line = scratch.line;
      if (isRow) {
        const base = idx * w;
        for (let i = 0; i < n; i++) line[i] = grid[base + i];
      } else {
        for (let i = 0; i < n; i++) line[i] = grid[i * w + idx];
      }
      if (!lineSolve(scratch.line.subarray(0, n), clue, scratch)) return false;
      const forced = scratch.forced;
      for (let p = 0; p < n; p++) {
        const v = forced[p];
        if (v === -1) continue;
        if (isRow) {
          if (grid[idx * w + p] === -1) {
            grid[idx * w + p] = v;
            this.markDirty(idx);
            this.markDirty(h + p);
          }
        } else {
          if (grid[p * w + idx] === -1) {
            grid[p * w + idx] = v;
            this.markDirty(p);
            this.markDirty(h + idx);
          }
        }
      }
    }
    return true;
  }

  unknownCount(grid: Int8Array): number {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === -1) n++;
    return n;
  }

  // Pick a branching cell: first unknown cell of the line (row or column)
  // with the fewest unknown cells. Deterministic.
  pickBranch(grid: Int8Array): number {
    const { w, h } = this;
    let bestLine = -1;
    let bestUnknowns = Infinity;
    let bestIsRow = true;
    for (let r = 0; r < h; r++) {
      let u = 0;
      const base = r * w;
      for (let c = 0; c < w; c++) if (grid[base + c] === -1) u++;
      if (u > 0 && u < bestUnknowns) {
        bestUnknowns = u;
        bestLine = r;
        bestIsRow = true;
      }
    }
    for (let c = 0; c < w; c++) {
      let u = 0;
      for (let r = 0; r < h; r++) if (grid[r * w + c] === -1) u++;
      if (u > 0 && u < bestUnknowns) {
        bestUnknowns = u;
        bestLine = c;
        bestIsRow = false;
      }
    }
    if (bestLine === -1) return -1;
    if (bestIsRow) {
      const base = bestLine * w;
      for (let c = 0; c < w; c++) if (grid[base + c] === -1) return base + c;
    } else {
      for (let r = 0; r < h; r++) if (grid[r * w + bestLine] === -1) return r * w + bestLine;
    }
    return -1;
  }

  // Try setting cell `cell` to `v` on a copy and propagate. Returns the
  // solved/propagated copy, or null on contradiction. Callers count the
  // work against the budget they own (probing or search).
  tryValue(grid: Int8Array, cell: number, v: number): Int8Array | null {
    const copy = grid.slice();
    copy[cell] = v;
    this.qHead = 0;
    this.queue.length = 0;
    this.queued.fill(0);
    this.markDirty(Math.floor(cell / this.w));
    this.markDirty(this.h + (cell % this.w));
    if (!this.propagate(copy)) return null;
    return copy;
  }

  // Consensus probing: for each unknown cell, try both values with
  // propagation. A contradicting value fixes the cell to the other value
  // AND adopts that trial's whole propagated grid (every deduction in it
  // follows from the forced value). When neither value contradicts, every
  // cell the two trials agree on is fixed, then the grid is re-propagated.
  // Passes repeat until a full pass moves nothing. Returns a solved grid,
  // the best grid reached, or null on contradiction (never happens: planted
  // grids always have a solution). Work is capped by fixed probe counts.
  probe(grid: Int8Array, probeCap: number): Int8Array | null {
    let cur = grid;
    let used = 0;
    for (;;) {
      if (this.unknownCount(cur) === 0) return cur;
      let moved = false;
      for (let cell = 0; cell < cur.length; cell++) {
        if (used >= probeCap || budget.probes >= MAX_PROBES_TOTAL) return cur;
        if (cur[cell] !== -1) continue;
        used++;
        budget.probes++;
        const a = this.tryValue(cur, cell, 1);
        if (a !== null && this.unknownCount(a) === 0) return a;
        budget.probes++;
        const b = this.tryValue(cur, cell, 0);
        if (b !== null && this.unknownCount(b) === 0) return b;
        if (a === null && b === null) return null;
        if (a === null) {
          cur = b!;
          moved = true;
          continue;
        }
        if (b === null) {
          cur = a;
          moved = true;
          continue;
        }
        // Consensus: cells both trials agree on.
        let changed = false;
        for (let i = 0; i < cur.length; i++) {
          if (cur[i] === -1 && a[i] !== -1 && a[i] === b[i]) {
            cur[i] = a[i];
            this.markDirty(Math.floor(i / this.w));
            this.markDirty(this.h + (i % this.w));
            changed = true;
          }
        }
        if (changed) {
          // Re-propagate from the newly fixed cells (queue already holds
          // their lines; other lines are clean).
          if (!this.propagate(cur)) return null;
          moved = true;
          if (this.unknownCount(cur) === 0) return cur;
        }
      }
      if (!moved) return cur;
    }
  }

  // Depth-first search with a fixed node budget. nodeLimit is an absolute
  // value of budget.dfsNodes. Returns a solved grid or null.
  dfs(grid: Int8Array, nodeLimit: number): Int8Array | null {
    if (budget.dfsNodes >= nodeLimit) return null;
    budget.dfsNodes++;
    const cell = this.pickBranch(grid);
    if (cell === -1) return grid; // solved
    const order = this.density >= 0.5 ? [1, 0] : [0, 1];
    for (const v of order) {
      const child = this.tryValue(grid, cell, v);
      if (child === null) continue;
      if (this.unknownCount(child) === 0) return child;
      const res = this.dfs(child, nodeLimit);
      if (res !== null) return res;
      if (budget.dfsNodes >= nodeLimit) return null;
    }
    return null;
  }

  solve(): Int8Array {
    this.markAllDirty();
    if (!this.propagate(this.grid)) {
      // Contradiction on a puzzle that must have a solution: fall through
      // with the partial grid (should not happen).
      return this.grid;
    }
    if (this.unknownCount(this.grid) === 0) return this.grid;

    const probed = this.probe(this.grid, MAX_PROBES_PER_PUZZLE);
    if (probed === null) return this.grid;
    this.grid = probed;
    if (this.unknownCount(this.grid) === 0) return this.grid;
    if (this.unknownCount(this.grid) > DFS_UNKNOWN_LIMIT) return this.grid;

    const nodeLimit = Math.min(
      budget.dfsNodes + MAX_DFS_NODES_PER_PUZZLE,
      MAX_DFS_NODES_TOTAL,
    );
    const solved = this.dfs(this.grid, nodeLimit);
    if (solved !== null) return solved;
    return this.grid;
  }
}

// ---------------------------------------------------------------------------
// Driver: one run answers every instance in the input dir.
// ---------------------------------------------------------------------------
function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    let puzzle: Puzzle;
    try {
      puzzle = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    } catch {
      continue;
    }
    const solver = new Solver(puzzle);
    const solved = solver.solve();
    const lines: string[] = [];
    for (let r = 0; r < puzzle.h; r++) {
      let row = '';
      for (let c = 0; c < puzzle.w; c++) {
        const v = solved[r * puzzle.w + c];
        row += v === 1 ? '#' : '.';
      }
      lines.push(row);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
