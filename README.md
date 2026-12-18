# Utility Lens — VALORANT utility placement &amp; operator scouting

**Category 1 (VAL/GC) · Sky's The Limit 2026 — Cloud9 × JetBrains Hackathon**

Utility Lens turns GRID's VALORANT ability supplement into a scouting board a coach can actually read: *which utility, from which agent, lands in which place — on which map and side — and is it a scripted freezetime setup or a reactive mid-round tool?*

Live demo: **https://forlig85.github.io/cloud9-utility-lens/**
(served from the `gh-pages` branch — `scripts/publish_pages.sh` mirrors `main` there after a change)

![Utility Lens heatmap](docs/evidence/screenshot-heatmap.png)

---

## What it does

| View | Question it answers |
| --- | --- |
| **Utility Heatmap** | For any team × map × side × agent × ability × phase, where does the utility fall? 24×24 normalised grid over the map's playable bounds, ranked hotspots, freezetime vs in-round split, mean time in round, circular-mean aim. |
| **Operator Profiler** | What is this team's agent pool, who plays what, and what is each agent's utility signature (share of casts per ability)? |
| **Methodology** | How the join and projection work, how to read the board, and what the numbers do and do not claim. |

Everything is computed from the official hackathon data set: GRID's event feeds plus the **ability supplement** that records each ability cast's interpolated 3D position, view vector and velocity.

## Quick start

```bash
# 1. Clone the GRID starter data NEXT TO this project (never inside it — see the data license)
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter && git sparse-checkout set val meta val-ability-supplements && cd ..

# 2. Install the one dependency for Python < 3.14
python -m pip install -r requirements.txt   # zstandard; Python 3.14+ needs nothing

# 3. Build the aggregates (Cloud9's 28 VAL series, 66 games, 48,082 casts)
STL_DATA_DIR=../stl-hackathon-2026-grid-starter \
  python scripts/build_insights.py --teams Cloud9 --out data/insights.json --js-out data/insights-data.js

# 4. Open the dashboard
python -m http.server 8000   # then http://localhost:8000/
```

Opening `index.html` straight from disk also works: the dashboard reads `data/insights-data.js`, which defines `window.UTILITY_LENS_DATA`, so no server or fetch is required.

### Pipeline options

```
--data-dir PATH     GRID starter clone (or set STL_DATA_DIR)
--out PATH          aggregate JSON (default data/insights.json)
--js-out PATH       also write a JS wrapper for file:// use
--teams NAME...     keep only series whose team field contains one of these names
--grid N            grid resolution (default 24)
--limit N           cap the number of series (fast smoke test)
```

Runtime for the Cloud9 subset: about 50 s and ~830 KB of aggregate JSON on a laptop-class CPU.

## How the data is joined

1. **Series → game.** `val/series.csv` lists every match; `meta/games.csv` gives its maps, patches, scores and sides.
2. **Cast → game/round/side.** Every supplement row has `grid_event_id`, `game_id`, `player_id`, `ability`, `interpolated.position` and `interpolated.view`. The final `includesFullState` envelope of the GRID feed holds every round segment with its `startedAt`, freezetime duration and each team's side — that is what turns a cast into *"round 7, 34 s in, Cloud9 defending, Lotus"*.
3. **Player → agent.** `meta/rosters.csv` maps `player_id` to the agent they played in that game.
4. **Position → grid.** `x, y` game units are normalised into the map's `bounds` (from the game state) and binned into an *N×N* grid.
5. **Quality gate.** Only rows with `quality == "ok"` and `in_grid == true` are counted; `gap_exceeded` and `missing_after` rows are reported but excluded (168 of 52,562 rows for Cloud9).

`data/insights.json` holds **aggregates only** — cell counts, phase splits, per-agent ability tallies, team/agent profiles. No raw GRID events, coordinates or supplement rows are committed.

## Results on the Cloud9 corpus

* 28 VALORANT series (VCT Americas 2025 Kickoff/Stage 1/Stage 2 + Game Changers NA Split 2 2026), 66 games, 12 maps.
* 52,562 supplement rows → **48,082 usable casts** (91.5%), 168 excluded by quality flag, 4,312 outside the GRID join.
* 4,085 heatmap slices (team × map × side × agent × ability × phase).
* Example read: Cloud9 (VCT) on Lotus defense with Omen `dark-cover` — 361 casts, 8% of them in a single cell (grid 15·19), only 2% inside freezetime, mean 74 s into the round: this is a reactive, mid-round smoke pattern, not a scripted setup.

## JetBrains tooling used

| Tool | What it did here |
| --- | --- |
| **PyCharm 2026.3.2 (All Products Pack)** | Project opened and indexed by the PyCharm backend (`remote-dev-server.sh warmup`, 326 files indexed) — `.idea/` is committed. The Python pipeline and the whole JS/CSS front end were inspected with PyCharm's headless **Code Inspection** (`bin/inspect.sh`), whose findings were fixed and re-run. Reports: `docs/evidence/pycharm-inspection-before-fixes.txt`, `docs/evidence/pycharm-inspection-after-fixes.txt`. |
| **JetBrains AI Ultimate (subscription)** | Redeemed on the same account (licence `90GDAGIP3L`, to 2027-02-18). JetBrains' AI agents (Junie, Claude Agent, Codex via Air) were **not** used in this build — Air CLI could not complete its OAuth login on the headless build host (see `docs/TOOLING.md`). The development agent was an external AI assistant; its workflow is documented honestly in `AI_SHOWCASE.md`. |
| **JetBrains Air CLI** | Installed and verified (`air 3.2.0`, `air status`) but **not authenticated** in this environment — reported as such rather than implied. |

Details, versions and honest limitations are in [`docs/TOOLING.md`](docs/TOOLING.md).

## Repository layout

```
index.html, app.js, styles.css   static dashboard (no build step, no CDN)
data/insights.json               aggregate output consumed by the dashboard
data/insights-data.js            same payload wrapped for file:// use
scripts/build_insights.py        GRID → aggregates pipeline (single dependency: zstandard)
docs/METHODOLOGY.md              approach, definitions, limitations
docs/TOOLING.md                  which JetBrains tools were used and how
docs/evidence/                   PyCharm inspection reports, dashboard screenshots
AI_SHOWCASE.md                   how the project was built with AI agents
.idea/                           PyCharm project files (real, generated by the IDE)
```

## Data licence

The GRID feeds and ability supplements are © GRID eSports GmbH and Riot Games, Inc., licensed **only** for building this hackathon project and **not** redistributable. This repository ships aggregates and screenshots only. The GRID starter repository must stay outside this project (`.gitignore` covers the common accidents: `*.zst`, `*.jsonl`, `stl-hackathon-2026-grid-starter/`, `*.parquet`, `*.sqlite`, `*.duckdb`). Small excerpts in screenshots are for demonstrating the project to judges.

Code in this repository: MIT (see `LICENSE`). The data licence notice that comes with it is in `NOTICE`.

VALORANT and League of Legends are trademarks of Riot Games, Inc. This project is not endorsed by Riot Games, Cloud9 or GRID.
