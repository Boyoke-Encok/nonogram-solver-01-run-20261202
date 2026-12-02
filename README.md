# nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Boyoke-Encok/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Boyoke-Encok/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Nonogram solver — a single dependency-free `main.ts` (Node 22) that answers a
set of 10 nonogram puzzles: exact line solving (prefix/suffix DP over block
placements), constraint propagation over a dirty-line queue, consensus
probing, then depth-first search under a fixed work budget. No clocks, no
randomness: every budget is a count of nodes/probes, so two runs are
byte-identical.

Practice score 600,000 (i001–i006 solved; the four 60–70 puzzles stay
unsolved) vs the house baseline line-guess 1.0.0 at 200,000.

## Run it

```sh
node main.ts
```

Reads `/input/<id>/puzzle.txt` for each instance and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).
