# Methodology

## The problem

A VALORANT coach watching VODs can tell you *that* a team smokes a site. What costs hours is the **repeatable part**: which agent's which utility, on which map and side, lands in which spot, at what point in the round, and how much of it is scripted (freezetime) versus reactive.

GRID's event feed records every ability cast but not where it happened. The hackathon's **ability supplement** closes that gap: for each cast it gives an interpolated 3D position, view vector and velocity at the moment of the cast, joined to the GRID event by `grid_event_id`. Utility Lens turns those rows into a scouting board.

## Pipeline

```
val/series.csv ──► series selection (team filter)
      │
      ├── val/events_{id}_grid.jsonl.zst  ──► last includesFullState
      │                                        ├─ map + bounds
      │                                        └─ round segments: start, freezetime length, sides
      │
      ├── val-ability-supplements/{id}.jsonl.zst ──► cast rows (position, view, quality)
      │
      ├── meta/rosters.csv ──► player → agent, player → team (per game)
      └── meta/games.csv   ──► map, patch, score, side per game
                                   │
                                   ▼
                     scripts/build_insights.py
                                   │
                                   ▼
              data/insights.json  (aggregates only, ~830 KB)
                                   │
                                   ▼
            index.html + app.js  (static, no build step)
```

### 1. Series and games

`val/series.csv` lists all 857 VALORANT series; `--teams Cloud9` keeps the 28 whose `teams` field names Cloud9 or Cloud9 GC. `meta/games.csv` supplies per-game map, patch, teams, sides and scores.

### 2. Round context

The GRID format only carries a complete series snapshot when `includesFullState` is `true`. The pipeline keeps the **last** such envelope: it holds every game, and inside each game every round segment with

* `startedAt` — round start (absolute UTC),
* a nested `freezetime` segment with `duration` (e.g. `PT44.341S`),
* the side (`attacker` / `defender`) each team held **that round** (sides swap at halftime).

Every cast is then placed on this timeline by binary search on round start times:

| Field | Definition |
| --- | --- |
| `phase = pre` | cast `occurred_at` is within `[round.start, round.start + freezetime]` — a setup cast |
| `phase = live` | after freezetime — a reactive/execute cast |
| `avgElapsed` | mean seconds from round start to cast |

### 3. Position projection

Game coordinates are centimetres. Each map's playable area comes from the game state's `map.bounds` (`min`/`max` in x and y). A cast is normalised:

```
nx = (x - min.x) / (max.x - min.x)
ny = (y - min.y) / (max.y - min.y)
cell = (floor(nx * N), floor(ny * N))      # N = 24 by default
```

Cells outside `[0,1]` are clamped and counted in `out` so the number of off-map casts stays visible. **This is a schematic projection — no Riot map artwork is used or reproduced**; corner labels A–D are only there so two people can talk about the same cell.

### 4. Slicing

The aggregate cube is keyed by

```
(team, map, side, agent, ability, phase)
→ {cast count, cell histogram, elapsed-time sum, aim vector sum, centroid}
```

That key set produces 4,085 slices for the Cloud9 corpus, which is why any filter combination the dashboard offers is a lookup rather than a computation. The dashboard sums slices that match the current filters, so "all agents + all phases" is the union of the matching slices.

### 5. Aim

The mean view vector is a **circular** mean: normalise `view.x/view.y`, accumulate `sin`/`cos`, and take `atan2` at the end. Reporting a plain arithmetic mean of angles would flip 179° and −179° apart.

### 6. Quality gate

Supplement rows carry a `quality` flag. The pipeline counts only `quality == "ok"` and `in_grid == true` rows:

| Corpus (Cloud9) | Rows |
| --- | --- |
| supplement rows | 52,562 |
| usable casts | 48,082 (91.5%) |
| excluded by quality (`gap_exceeded`, `missing_after`) | 168 |
| outside the GRID join / unmatched | 4,312 |

A separate counter (`unmatched`) catches casts whose `game_id`/`player_id` are absent from the meta tables, so a silent join failure shows up as a number rather than as missing heat.

## Definitions a coach should check before acting

* **Top-cell share** — share of the slice's casts in one 24×24 cell. A 240-unit cell on a 12,000-unit map is roughly a quarter of a site; it is a "spot", not a pixel.
* **Freezetime share** — high means the setup is scripted and worth memorising; low means utility is held for reacts, and a fixed anti-strat will miss.
* **Sample** — slices below 5 casts are flagged in the UI. A team may simply not play the agent on that map, which is itself a useful read.
* **Scouting cues** — the bullet list under the heatmap is generated from the slice statistics with fixed thresholds. They are prompts for a coach, not verified counters.

## Known limitations

1. **One side per slice.** Sides are taken per round, so retakes and halftime swaps are handled, but a coach still has to read attack and defense separately.
2. **No map zones.** Without official zone polygons (not in the data), the grid is schematic; site names are not inferred.
3. **Single-agent filters.** A slice is one agent's ability. Cross-agent combinations (e.g. smoke + flash timing) are visible only by comparing slices.
4. **Low-rate movement in VCT Americas 2025.** The supplement flags 1 Hz sampling for that event; interpolation there is coarser, and `gap_exceeded` rows are excluded rather than guessed.
5. **Derived, not authoritative.** Everything is computed from the licensed hackathon data set; results describe the sample period (2025–2026), not a team's current form.

## Rebuilding

```bash
STL_DATA_DIR=../stl-hackathon-2026-grid-starter \
  python scripts/build_insights.py --teams Cloud9 --out data/insights.json --js-out data/insights-data.js
```

`--grid 32`, `--limit 5`, or dropping `--teams` (all 857 series, ~20× slower) are the knobs. The output is deterministic apart from `generatedAt`.
