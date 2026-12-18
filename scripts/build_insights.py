#!/usr/bin/env python3
"""Utility Lens — VALORANT utility placement & operator scouting aggregator.

Reads the GRID "Sky's The Limit 2026" hackathon starter data (a local clone of
https://github.com/cloud9esports/stl-hackathon-2026-grid-starter, passed with
--data-dir / STL_DATA_DIR) and writes an aggregate-only JSON file used by the
static web dashboard (web/).

Only aggregates are written to the output: grid-cell counts, phase splits and
summary statistics. No raw GRID events, coordinates or supplement rows are
copied to the output file. Raw data must stay outside the project repository
(see the GRID license).

Usage:
    STL_DATA_DIR=/path/to/stl-hackathon-2026-grid-starter \\
        python scripts/build_insights.py --teams Cloud9 --out data/insights.json
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import pathlib
import sys
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime, timezone

try:  # Python 3.14+ ships zstd in the standard library
    from compression import zstd as _zstd  # type: ignore
except Exception:  # pragma: no cover - older interpreters use the wheel
    import zstandard as _zstd


SCHEMA_VERSION = "1.0"
DEFAULT_GRID = 24
SIDES = ("attacker", "defender")


# --------------------------------------------------------------------------
# small helpers
# --------------------------------------------------------------------------

def iso_to_epoch(value: str) -> float:
    """Parse an ISO-8601 UTC timestamp (e.g. 2026-09-02T23:59:06.087Z)."""
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    return datetime.fromisoformat(value).timestamp()


def parse_iso_duration(value: str) -> float:
    """Parse the tiny subset of ISO-8601 durations GRID uses (PT1M50.498S)."""
    if not value:
        return 0.0
    text = value.startswith("PT") and value[2:] or value
    total = 0.0
    number = ""
    for ch in text:
        if ch.isdigit() or ch == ".":
            number += ch
            continue
        if ch == "H" and number:
            total += float(number) * 3600
        elif ch == "M" and number:
            total += float(number) * 60
        elif ch == "S" and number:
            total += float(number)
        number = ""
    return total


def read_jsonl_zst(path: pathlib.Path):
    """Yield decoded JSON lines from a zstd-compressed JSON Lines file."""
    with _zstd.open(str(path), "rt", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                yield json.loads(line)


def clamp(value: int, lo: int, hi: int) -> int:
    return lo if value < lo else hi if value > hi else value


# --------------------------------------------------------------------------
# meta tables
# --------------------------------------------------------------------------

def load_series_index(data_dir: pathlib.Path) -> list[dict]:
    path = data_dir / "val" / "series.csv"
    with open(path, newline="", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    return rows


def load_games(data_dir: pathlib.Path, series_ids: set[str]) -> dict[str, dict]:
    games: dict[str, dict] = {}
    path = data_dir / "meta" / "games.csv"
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row["title"] != "val" or row["series_id"] not in series_ids:
                continue
            games[row["game_id"]] = {
                "series_id": row["series_id"],
                "game_number": int(row["game_number"] or 0),
                "map": row["map"],
                "patch": row["patch"],
                "started_at": row["started_at"],
                "winner_team_id": row["winner_team_id"],
                "teams": {
                    row["team1_id"]: {"name": row["team1_name"], "side": row["team1_side"],
                                      "score": row["team1_score"]},
                    row["team2_id"]: {"name": row["team2_name"], "side": row["team2_side"],
                                      "score": row["team2_score"]},
                },
                "session_valid": row.get("session_valid", "True"),
            }
    return games


def load_rosters(data_dir: pathlib.Path, series_ids: set[str]) -> list[dict]:
    rows: list[dict] = []
    path = data_dir / "meta" / "rosters.csv"
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if row["title"] != "val" or row["series_id"] not in series_ids:
                continue
            if row.get("participation_status", "active") != "active":
                continue
            rows.append(row)
    return rows


# --------------------------------------------------------------------------
# per-series feed analysis
# --------------------------------------------------------------------------

def read_series_timeline(events_path: pathlib.Path) -> dict[str, dict]:
    """Return per-game map bounds and round timelines from the last full state.

    The GRID feed only carries a complete series state on `includesFullState`
    events. The last such event in the file holds the final box score,
    including every round segment (start time, freezetime length, team sides).
    """
    last_state = None
    for env in read_jsonl_zst(events_path):
        for event in env.get("events", []):
            if event.get("includesFullState") and event.get("seriesState"):
                last_state = event["seriesState"]
    if last_state is None:
        return {}

    timeline: dict[str, dict] = {}
    for game in last_state.get("games", []):
        game_id = game.get("id")
        if not game_id:
            continue
        map_info = game.get("map") or {}
        bounds = map_info.get("bounds") or {}
        rounds: list[dict] = []
        for seg in game.get("segments", []):
            if seg.get("type") != "round":
                continue
            started_at = seg.get("startedAt")
            if not started_at:
                continue
            freezetime = 0.0
            for sub in seg.get("segments", []):
                if sub.get("type") == "freezetime":
                    freezetime = parse_iso_duration(sub.get("duration", ""))
                    break
            sides = {t.get("id"): t.get("side") for t in seg.get("teams", []) if t.get("id")}
            rounds.append({
                "start": iso_to_epoch(started_at),
                "freezetime": freezetime,
                "sides": sides,
            })
        rounds.sort(key=lambda r: r["start"])
        timeline[game_id] = {
            "map": map_info.get("name"),
            "bounds": bounds,
            "rounds": rounds,
        }
    return timeline


# --------------------------------------------------------------------------
# main aggregation
# --------------------------------------------------------------------------

def build(data_dir: pathlib.Path, teams_filter: list[str] | None, grid: int,
          limit: int | None = None) -> dict:
    series_index = load_series_index(data_dir)
    if teams_filter:
        needles = [t.lower() for t in teams_filter]
        selected = [r for r in series_index
                    if r.get("ability_supplement")
                    and any(n in r.get("teams", "").lower() for n in needles)]
    else:
        selected = [r for r in series_index if r.get("ability_supplement")]
    if limit:
        selected = selected[:limit]

    series_ids = {r["series_id"] for r in selected}
    games = load_games(data_dir, series_ids)
    rosters = load_rosters(data_dir, series_ids)

    roster_lookup: dict[tuple[str, str], dict] = {}
    for row in rosters:
        roster_lookup[(row["game_id"], row["player_id"])] = {
            "character": row["character_name"],
            "team_id": row["team_id"],
            "team_name": row["team_name"],
            "player_name": row["player_name"],
        }

    # --- aggregate containers ------------------------------------------------
    # cube key: (team_id, map, side, agent, ability, phase) -> counters
    cube: dict[tuple, dict] = defaultdict(lambda: {
        "n": 0, "cells": Counter(),
        "elapsed_sum": 0.0, "sin": 0.0, "cos": 0.0,
        "x_sum": 0.0, "y_sum": 0.0, "out": 0,
    })
    map_bounds: dict[str, dict] = {}
    team_rounds: dict[str, dict] = defaultdict(lambda: defaultdict(lambda: Counter()))
    team_games = Counter()
    team_names: dict[str, str] = {}
    agent_ability: dict[str, Counter] = defaultdict(Counter)
    totals = Counter()
    series_meta: list[dict] = []

    for row in selected:
        series_id = row["series_id"]
        events_path = data_dir / row["file"]
        supplement_path = data_dir / row["ability_supplement"]
        if not events_path.exists() or not supplement_path.exists():
            print(f"[skip] {series_id}: data files not present locally", file=sys.stderr)
            continue

        timeline = read_series_timeline(events_path)
        series_meta.append({
            "series_id": series_id, "event": row["event"], "stage": row["stage"],
            "start": row["scheduled_start"], "teams": row["teams"],
        })

        # rounds / maps / games
        for game_id, info in timeline.items():
            map_name = info["map"]
            bounds = info["bounds"] or {}
            if bounds and map_name:
                map_bounds.setdefault(map_name, bounds)
            meta_game = games.get(game_id)
            if meta_game:
                for team_id in meta_game["teams"]:
                    team_games[team_id] += 1
                    team_names[team_id] = meta_game["teams"][team_id]["name"]
            for rnd in info["rounds"]:
                for team_id, side in rnd["sides"].items():
                    if side in SIDES:
                        team_rounds[team_id][map_name][side] += 1

        # supplement casts
        for cast in read_jsonl_zst(supplement_path):
            totals["rows"] += 1
            if not cast.get("in_grid", False):
                totals["not_in_grid"] += 1
                continue
            if cast.get("quality") != "ok":
                totals["quality_excluded"] += 1
                continue
            game_id = cast.get("game_id")
            info = timeline.get(game_id)
            player_id = str(cast.get("player_id"))
            roster = roster_lookup.get((game_id, player_id))
            if info is None or roster is None:
                totals["unmatched"] += 1
                continue
            occurred = iso_to_epoch(cast["occurred_at"])
            rounds = info["rounds"]
            starts = [r["start"] for r in rounds]
            idx = bisect_right(starts, occurred) - 1
            if idx < 0:
                idx = 0
            rnd = rounds[idx] if rounds else None
            if rnd is not None:
                elapsed = max(0.0, occurred - rnd["start"])
                phase = "pre" if elapsed <= rnd["freezetime"] else "live"
                side = rnd["sides"].get(roster["team_id"])
            else:
                elapsed, phase, side = 0.0, "live", None
            if side not in SIDES:
                continue

            pos = (cast.get("interpolated") or {}).get("position") or {}
            view = (cast.get("interpolated") or {}).get("view") or {}
            x, y = float(pos.get("x", 0.0)), float(pos.get("y", 0.0))
            bounds = info["bounds"] or {}
            bmin, bmax = bounds.get("min", {}), bounds.get("max", {})
            minx, miny = float(bmin.get("x", 0.0)), float(bmin.get("y", 0.0))
            maxx, maxy = float(bmax.get("x", 1.0)), float(bmax.get("y", 1.0))
            if maxx <= minx or maxy <= miny:
                totals["no_bounds"] += 1
                continue
            nx = (x - minx) / (maxx - minx)
            ny = (y - miny) / (maxy - miny)
            out_of_bounds = nx < 0 or nx > 1 or ny < 0 or ny > 1
            cx = clamp(int(nx * grid), 0, grid - 1)
            cy = clamp(int(ny * grid), 0, grid - 1)

            map_name = info["map"]
            agent = roster["character"]
            ability = cast.get("ability", "unknown")
            team_id = roster["team_id"]
            key = (team_id, map_name, side, agent, ability, phase)
            entry = cube[key]
            entry["n"] += 1
            entry["cells"][cy * grid + cx] += 1
            entry["elapsed_sum"] += elapsed
            # aim bearing (degrees, 0 = +Y/north, clockwise positive)
            vx, vy = float(view.get("x", 0.0)), float(view.get("y", 0.0))
            mag = math.hypot(vx, vy)
            if mag > 1e-6:
                entry["cos"] += vy / mag  # north component
                entry["sin"] += vx / mag  # east component
            entry["x_sum"] += x
            entry["y_sum"] += y
            if out_of_bounds:
                entry["out"] += 1
            totals["used"] += 1
            agent_ability[agent][ability] += 1

    # --- serialise cube ------------------------------------------------------
    catalog = []
    for (team_id, map_name, side, agent, ability, phase), entry in sorted(
            cube.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2], -kv[1]["n"])):
        n = entry["n"]
        if n == 0:
            continue
        bearing = None
        if abs(entry["cos"]) + abs(entry["sin"]) > 1e-6:
            bearing = round(math.degrees(math.atan2(entry["sin"], entry["cos"])), 1)
        catalog.append({
            "team": team_id,
            "map": map_name,
            "side": side,
            "agent": agent,
            "ability": ability,
            "phase": phase,
            "n": n,
            "cells": sorted(([cell, count] for cell, count in entry["cells"].items()),
                            key=lambda p: -p[1]),
            "avgElapsed": round(entry["elapsed_sum"] / n, 1),
            "aim": bearing,
            "cx": round(entry["x_sum"] / n, 1),
            "cy": round(entry["y_sum"] / n, 1),
            "out": entry["out"],
        })

    # --- team & agent profiles (from rosters + cube) -------------------------
    # team -> agent -> {picks, players: {player: games}, maps: {map: picks}}
    agent_profile: dict[str, dict] = defaultdict(lambda: defaultdict(lambda: {
        "picks": 0, "players": Counter(), "maps": Counter(),
    }))
    seen_pick = set()
    for row in rosters:
        key = (row["team_id"], row["game_id"], row["player_id"], row["character_name"])
        if key in seen_pick:
            continue
        seen_pick.add(key)
        meta_game = games.get(row["game_id"])
        map_name = meta_game["map"] if meta_game else "?"
        prof = agent_profile[row["team_id"]][row["character_name"]]
        prof["picks"] += 1
        prof["players"][row["player_name"]] += 1
        prof["maps"][map_name] += 1

    agents_out: dict[str, dict] = {}
    for team_id, per_agent in agent_profile.items():
        agents = {}
        for agent, prof in per_agent.items():
            casts: Counter = Counter()
            for k, v in cube.items():
                if k[0] == team_id and k[3] == agent:
                    casts[k[4]] += v["n"]
            agents[agent] = {
                "picks": prof["picks"],
                "players": dict(prof["players"].most_common()),
                "maps": dict(prof["maps"].most_common()),
                "casts": sum(casts.values()),
                "abilities": dict(sorted(casts.items(), key=lambda kv: -kv[1])),
            }
        agents_out[team_id] = agents

    teams_out = {}
    for team_id in sorted(team_games, key=lambda t: -team_games[t]):
        teams_out[team_id] = {
            "name": team_names.get(team_id, team_id),
            "games": team_games[team_id],
            "rounds": {m: dict(s) for m, s in team_rounds[team_id].items()},
            "agents": agents_out.get(team_id, {}),
        }

    maps_out = {}
    for map_name, bounds in sorted(map_bounds.items()):
        maps_out[map_name] = {
            "min": {"x": bounds.get("min", {}).get("x"), "y": bounds.get("min", {}).get("y")},
            "max": {"x": bounds.get("max", {}).get("x"), "y": bounds.get("max", {}).get("y")},
        }

    agents_catalog = {}
    for agent, abilities in sorted(agent_ability.items(), key=lambda kv: -sum(kv[1].values())):
        agents_catalog[agent] = {
            "casts": sum(abilities.values()),
            "abilities": [a for a, _ in abilities.most_common()],
        }

    generated = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": generated,
        "source": "GRID event feeds + VALORANT ability supplement (Sky's The Limit 2026 starter data)",
        "corpus": {
            "series": len(series_meta),
            "games": len(games),
            "grid": grid,
            "castsTotal": totals["rows"],
            "castsUsed": totals["used"],
            "qualityExcluded": totals["quality_excluded"],
            "notInGrid": totals["not_in_grid"],
            "unmatched": totals["unmatched"],
            "seriesIndex": sorted(series_meta, key=lambda s: s["start"]),
        },
        "maps": maps_out,
        "teams": teams_out,
        "agents": agents_catalog,
        "catalog": catalog,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Utility Lens aggregate insights")
    parser.add_argument("--data-dir", default=None,
                        help="Path to the GRID starter clone (default: $STL_DATA_DIR)")
    parser.add_argument("--out", default="data/insights.json")
    parser.add_argument("--teams", nargs="*", default=None,
                        help="Only include series whose teams contain one of these names")
    parser.add_argument("--grid", type=int, default=DEFAULT_GRID)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--js-out", default=None,
                        help="Also write a JS wrapper (window.UTILITY_LENS_DATA=...) for file:// use")
    args = parser.parse_args()

    import os
    data_dir = args.data_dir or os.environ.get("STL_DATA_DIR")
    if not data_dir:
        parser.error("--data-dir or STL_DATA_DIR is required")
    root = pathlib.Path(data_dir)
    out = pathlib.Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    payload = build(root, args.teams, args.grid, args.limit)
    with open(out, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
    if args.js_out:
        js_path = pathlib.Path(args.js_out)
        js_path.parent.mkdir(parents=True, exist_ok=True)
        with open(js_path, "w", encoding="utf-8") as handle:
            handle.write("window.UTILITY_LENS_DATA = ")
            json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
            handle.write(";\n")
        print(f"wrote {js_path} ({js_path.stat().st_size / 1024:.0f} KB)")
    size = out.stat().st_size / 1024
    c = payload["corpus"]
    print(f"wrote {out} ({size:.0f} KB) — {c['series']} series, {c['games']} games, "
          f"{c['castsUsed']} casts used / {c['castsTotal']} rows, "
          f"{len(payload['catalog'])} heatmap slices")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
