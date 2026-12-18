/* Utility Lens dashboard — reads window.UTILITY_LENS_DATA produced by
   scripts/build_insights.py. No network calls, no external assets. */
(function () {
  "use strict";

  const DATA = window.UTILITY_LENS_DATA;
  if (!DATA) {
    document.body.innerHTML = "<p style='padding:24px;font-family:sans-serif'>" +
      "Missing web/insights-data.js — run <code>python scripts/build_insights.py --teams Cloud9 --js-out web/insights-data.js</code>.</p>";
    return;
  }

  const GRID = (DATA.corpus && DATA.corpus.grid) || 24;
  const TEAM_NAMES = {};
  Object.entries(DATA.teams).forEach(([id, t]) => { TEAM_NAMES[id] = t.name; });

  const state = {
    team: null, map: null, side: "defender", agent: "any", ability: "any", phase: "all",
    profileTeam: null,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const fmtInt = (n) => n.toLocaleString("en-US");
  const fmtPct = (x, digits = 0) => (x * 100).toFixed(digits) + "%";

  /* ------------------------------------------------------------------ */
  /* data helpers                                                       */
  /* ------------------------------------------------------------------ */

  function sliceMatches(entry, filters) {
    return !(
      (filters.team && entry.team !== filters.team) ||
      (filters.map && entry.map !== filters.map) ||
      (filters.side && entry.side !== filters.side) ||
      (filters.agent !== "any" && entry.agent !== filters.agent) ||
      (filters.ability !== "any" && entry.ability !== filters.ability) ||
      (filters.phase !== "all" && entry.phase !== filters.phase)
    );
  }

  function aggregate(entries) {
    const cells = new Map();
    let n = 0, pre = 0, live = 0, elapsedSum = 0, sv = 0, cv = 0, xw = 0, yw = 0, out = 0;
    const abilityCounts = new Map();
    const agentCounts = new Map();
    entries.forEach((e) => {
      n += e.n;
      elapsedSum += e.avgElapsed * e.n;
      out += e.out || 0;
      if (e.phase === "pre") pre += e.n; else live += e.n;
      if (typeof e.aim === "number") {
        const rad = (e.aim * Math.PI) / 180;
        sv += Math.sin(rad) * e.n;
        cv += Math.cos(rad) * e.n;
      }
      xw += (e.cx || 0) * e.n;
      yw += (e.cy || 0) * e.n;
      e.cells.forEach(([idx, count]) => cells.set(idx, (cells.get(idx) || 0) + count));
      abilityCounts.set(e.ability, (abilityCounts.get(e.ability) || 0) + e.n);
      agentCounts.set(e.agent, (agentCounts.get(e.agent) || 0) + e.n);
    });
    const ranked = Array.from(cells.entries())
      .map(([idx, count]) => ({ idx, count, cx: idx % GRID, cy: Math.floor(idx / GRID) }))
      .sort((a, b) => b.count - a.count);
    let aim = null;
    if (Math.abs(sv) + Math.abs(cv) > 1e-6) aim = (Math.atan2(sv, cv) * 180) / Math.PI;
    return {
      n, pre, live, out,
      avgElapsed: n ? elapsedSum / n : 0,
      aim,
      centroid: n ? { x: xw / n, y: yw / n } : null,
      cells: ranked,
      top: ranked[0] || null,
      topShare: n && ranked[0] ? ranked[0].count / n : 0,
      coverage: ranked.length,
      abilityCounts, agentCounts,
      slices: entries.length,
    };
  }

  function mapBounds(mapName) {
    const b = DATA.maps[mapName];
    if (!b || b.min.x === null || b.max.x === null) return { minx: 0, miny: 0, maxx: 1, maxy: 1 };
    return { minx: b.min.x, miny: b.min.y, maxx: b.max.x, maxy: b.max.y };
  }

  /* ------------------------------------------------------------------ */
  /* filter UI                                                          */
  /* ------------------------------------------------------------------ */

  function fillSelect(sel, options, value, labelFn) {
    sel.innerHTML = "";
    options.forEach((opt) => {
      const el = document.createElement("option");
      el.value = opt;
      el.textContent = labelFn ? labelFn(opt) : opt;
      sel.appendChild(el);
    });
    if (value !== undefined && value !== null && options.includes(value)) sel.value = value;
  }

  function teamsInCorpus() {
    return Object.keys(DATA.teams).sort((a, b) => {
      const pick = (t) => (DATA.teams[t].name.toLowerCase().includes("cloud9") ? -1 : 0);
      return pick(a) - pick(b) || DATA.teams[b].games - DATA.teams[a].games;
    });
  }

  function refreshAgentOptions() {
    const set = new Set();
    DATA.catalog.forEach((e) => {
      if (e.team === state.team && e.map === state.map && e.side === state.side) set.add(e.agent);
    });
    const agents = Array.from(set).sort((a, b) => {
      const ca = DATA.agents[a] ? DATA.agents[a].casts : 0;
      const cb = DATA.agents[b] ? DATA.agents[b].casts : 0;
      return cb - ca;
    });
    fillSelect($("#fAgent"), ["any"].concat(agents), state.agent,
      (v) => (v === "any" ? "All agents" : v));
    if (!agents.includes(state.agent) && state.agent !== "any") state.agent = "any";
    $("#fAgent").value = state.agent;
  }

  function refreshAbilityOptions() {
    const set = new Set();
    DATA.catalog.forEach((e) => {
      if (e.team !== state.team || e.map !== state.map || e.side !== state.side) return;
      if (state.agent !== "any" && e.agent !== state.agent) return;
      set.add(e.ability);
    });
    const abilities = Array.from(set).sort();
    fillSelect($("#fAbility"), ["any"].concat(abilities), state.ability,
      (v) => (v === "any" ? "All abilities" : v));
    if (!abilities.includes(state.ability) && state.ability !== "any") state.ability = "any";
    $("#fAbility").value = state.ability;
  }

  function initFilters() {
    const teams = teamsInCorpus();
    state.team = DATA.teams["79"] ? "79" : teams[0];
    fillSelect($("#fTeam"), teams, state.team, (id) => `${DATA.teams[id].name} (${DATA.teams[id].games} games)`);

    const maps = Object.keys(DATA.maps).sort();
    const counts = {};
    DATA.catalog.forEach((e) => { counts[e.map] = (counts[e.map] || 0) + e.n; });
    maps.sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
    state.map = maps[0];
    fillSelect($("#fMap"), maps, state.map);

    refreshAgentOptions();
    refreshAbilityOptions();

    $("#fTeam").addEventListener("change", (ev) => {
      state.team = ev.target.value;
      refreshAgentOptions(); refreshAbilityOptions(); render();
    });
    $("#fMap").addEventListener("change", (ev) => {
      state.map = ev.target.value;
      refreshAgentOptions(); refreshAbilityOptions(); render();
    });
    $("#fAgent").addEventListener("change", (ev) => {
      state.agent = ev.target.value;
      refreshAbilityOptions(); render();
    });
    $("#fAbility").addEventListener("change", (ev) => {
      state.ability = ev.target.value; render();
    });

    $$("#fSide button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.side = btn.dataset.value;
        $$("#fSide button").forEach((b) => b.classList.toggle("active", b === btn));
        refreshAgentOptions(); refreshAbilityOptions(); render();
      });
    });
    $$("#fPhase button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.phase = btn.dataset.value;
        $$("#fPhase button").forEach((b) => b.classList.toggle("active", b === btn));
        render();
      });
    });
    $$("#fSide button").forEach((b) => b.classList.toggle("active", b.dataset.value === state.side));
    $$("#fPhase button").forEach((b) => b.classList.toggle("active", b.dataset.value === state.phase));

    $("#btnReset").addEventListener("click", () => {
      state.side = "defender"; state.agent = "any"; state.ability = "any"; state.phase = "all";
      $$("#fSide button").forEach((b) => b.classList.toggle("active", b.dataset.value === "defender"));
      $$("#fPhase button").forEach((b) => b.classList.toggle("active", b.dataset.value === "all"));
      $("#fAgent").value = "any"; $("#fAbility").value = "any";
      refreshAgentOptions(); refreshAbilityOptions(); render();
    });

    $("#gridNote").textContent = `${GRID}×${GRID} grid over each map's playable bounds`;
    $("#aboutGrid").textContent = `${GRID}×${GRID}`;
    $("#corpusChip").textContent =
      `${DATA.corpus.series} series · ${DATA.corpus.games} games · ${fmtInt(DATA.corpus.castsUsed)} casts`;
    $("#generatedAt").textContent = "aggregates built " + DATA.generatedAt;
  }

  /* ------------------------------------------------------------------ */
  /* heatmap canvas                                                     */
  /* ------------------------------------------------------------------ */

  const canvas = () => $("#heatCanvas");

  function heatColor(t) {
    // t in 0..1 — deep blue → cyan → amber → red
    const stops = [
      [0.0, [20, 34, 56]],
      [0.25, [36, 84, 150]],
      [0.5, [47, 176, 160]],
      [0.75, [242, 193, 78]],
      [1.0, [255, 84, 84]],
    ];
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [t0, c0] = stops[i - 1];
        const [t1, c1] = stops[i];
        const f = (t - t0) / (t1 - t0);
        return c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
      }
    }
    return stops[stops.length - 1][1];
  }

  let hoverCell = null;
  let lastRender = null;

  function canvasWrapHint() {
    // one-time note that the grid is a schematic projection, not map artwork
    const hint = document.getElementById("schematicNote");
    if (!hint) return;
    hint.textContent = `Schematic ${GRID}×${GRID} projection of ${state.map}'s playable bounds — no map artwork is used.`;
  }

  function drawHeatmap(agg) {
    const cv = canvas();
    const wrap = cv.parentElement;
    const cssWidth = Math.max(320, wrap.clientWidth || 640);
    const dpr = window.devicePixelRatio || 1;
    const size = Math.round(Math.min(cssWidth, 620));
    cv.style.width = size + "px";
    cv.style.height = size + "px";
    cv.width = Math.round(size * dpr);
    cv.height = Math.round(size * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const pad = 10;
    const inner = size - pad * 2;
    const cell = inner / GRID;

    // background + grid
    ctx.fillStyle = "#0a1220";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(90,169,255,0.10)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID; i++) {
      const p = pad + i * cell;
      ctx.beginPath(); ctx.moveTo(p, pad); ctx.lineTo(p, pad + inner); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad, p); ctx.lineTo(pad + inner, p); ctx.stroke();
    }
    // quadrant guides
    ctx.strokeStyle = "rgba(90,169,255,0.22)";
    ctx.lineWidth = 1.5;
    [0.25, 0.5, 0.75].forEach((f) => {
      const p = pad + inner * f;
      ctx.beginPath(); ctx.moveTo(p, pad); ctx.lineTo(p, pad + inner); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad, p); ctx.lineTo(pad + inner, p); ctx.stroke();
    });

    if (!agg || agg.n === 0) {
      ctx.fillStyle = "rgba(154,168,194,0.8)";
      ctx.font = "13px -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("No casts match this slice", size / 2, size / 2 - 6);
      ctx.fillStyle = "rgba(107,122,150,0.9)";
      ctx.font = "12px -apple-system, sans-serif";
      ctx.fillText("Try another agent, ability or phase", size / 2, size / 2 + 14);
      lastRender = { agg, size, pad, inner, cell };
      return;
    }

    const max = agg.top ? agg.top.count : 1;
    agg.cells.forEach(({ cx, cy, count }) => {
      const t = Math.pow(count / max, 0.55);
      const [r, g, b] = heatColor(t);
      ctx.fillStyle = `rgba(${r},${g},${b},${0.22 + 0.78 * t})`;
      ctx.fillRect(pad + cx * cell + 1, pad + cy * cell + 1, cell - 2, cell - 2);
    });

    // top-3 outlines + ranks
    ctx.font = `700 ${Math.max(10, Math.round(cell * 0.62))}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    agg.cells.slice(0, 3).forEach((c, i) => {
      const x = pad + c.cx * cell;
      const y = pad + c.cy * cell;
      ctx.strokeStyle = i === 0 ? "#ffffff" : "rgba(255,255,255,0.65)";
      ctx.lineWidth = i === 0 ? 2 : 1.2;
      ctx.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
      ctx.fillStyle = "rgba(8,12,22,0.82)";
      ctx.beginPath();
      ctx.arc(x + cell / 2, y + cell / 2, Math.max(7, cell * 0.30), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(String(i + 1), x + cell / 2, y + cell / 2 + 0.5);
    });

    // centroid + aim arrow
    if (agg.centroid) {
      const b = mapBounds(state.map);
      const nx = (agg.centroid.x - b.minx) / (b.maxx - b.minx);
      const ny = (agg.centroid.y - b.miny) / (b.maxy - b.miny);
      if (nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
        const px = pad + nx * inner;
        const py = pad + ny * inner;
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.stroke();
        if (typeof agg.aim === "number") {
          const rad = (agg.aim * Math.PI) / 180;
          const len = Math.max(18, cell * 1.4);
          const ex = px + Math.cos(rad) * len;
          const ey = py + Math.sin(rad) * len;
          ctx.strokeStyle = "rgba(53,224,194,0.9)";
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.beginPath();
          ctx.arc(ex, ey, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(53,224,194,0.95)";
          ctx.fill();
        }
      }
    }

    // highlight hovered cell
    if (hoverCell !== null) {
      const x = pad + (hoverCell % GRID) * cell;
      const y = pad + Math.floor(hoverCell / GRID) * cell;
      ctx.strokeStyle = "#5aa9ff";
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }

    // corner labels
    ctx.fillStyle = "rgba(107,122,150,0.85)";
    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("A", pad + 3, pad + 3);
    ctx.textAlign = "right";
    ctx.fillText("B", pad + inner - 3, pad + 3);
    ctx.textBaseline = "bottom";
    ctx.fillText("C", pad + inner - 3, pad + inner - 3);
    ctx.textAlign = "left";
    ctx.fillText("D", pad + 3, pad + inner - 3);

    lastRender = { agg, size, pad, inner, cell };
  }

  function attachCanvasTools() {
    const cv = canvas();
    const tip = $("#tooltip");
    cv.addEventListener("mousemove", (ev) => {
      if (!lastRender || !lastRender.agg || lastRender.agg.n === 0) return;
      const rect = cv.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      const { pad, cell, agg } = lastRender;
      const cx = Math.floor((x - pad) / cell);
      const cy = Math.floor((y - pad) / cell);
      if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) { tip.hidden = true; return; }
      const idx = cy * GRID + cx;
      const hit = agg.cells.find((c) => c.idx === idx);
      if (!hit) { tip.hidden = true; hoverCell = null; return; }
      if (hoverCell !== idx) { hoverCell = idx; drawHeatmap(agg); }
      const b = mapBounds(state.map);
      const wx = b.minx + ((cx + 0.5) / GRID) * (b.maxx - b.minx);
      const wy = b.miny + ((cy + 0.5) / GRID) * (b.maxy - b.miny);
      tip.hidden = false;
      tip.innerHTML = `cell ${cx + 1}·${cy + 1} &nbsp;<b>${fmtInt(hit.count)}</b> casts
        <br><span style="color:#9aa8c2">${fmtPct(hit.count / agg.n, 1)} of slice ·
        ≈ ${Math.round(wx)}, ${Math.round(wy)} map units</span>`;
      const tx = Math.min(x + 14, rect.width - 190);
      const ty = Math.max(8, y - 46);
      tip.style.left = tx + "px";
      tip.style.top = ty + "px";
    });
    cv.addEventListener("mouseleave", () => {
      tip.hidden = true;
      if (hoverCell !== null) { hoverCell = null; if (lastRender) drawHeatmap(lastRender.agg); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* insight strip / stats / hotspots / notes                           */
  /* ------------------------------------------------------------------ */

  function renderInsights(agg) {
    const strip = $("#insightStrip");
    strip.innerHTML = "";
    const teamName = TEAM_NAMES[state.team] || state.team;
    const sideLabel = state.side === "attacker" ? "attack" : "defense";
    const agentLabel = state.agent === "any" ? "all agents" : state.agent;
    const abilityLabel = state.ability === "any" ? "all abilities" : state.ability;

    const pill = (html, kind) => {
      const d = document.createElement("div");
      d.className = "insight-pill" + (kind ? " " + kind : "");
      d.innerHTML = html;
      strip.appendChild(d);
    };

    if (!agg || agg.n === 0) {
      pill(`No utility casts for <b>${teamName}</b> on <b>${state.map}</b> (${sideLabel}) with ${agentLabel}.`, "warn");
    } else if (agg.top) {
      const b = mapBounds(state.map);
      const wx = b.minx + ((agg.top.cx + 0.5) / GRID) * (b.maxx - b.minx);
      const wy = b.miny + ((agg.top.cy + 0.5) / GRID) * (b.maxy - b.miny);
      const what = state.ability === "any" ? "utility casts" : `${abilityLabel} casts`;
      pill(`<b>${teamName}</b> sends ${fmtPct(agg.topShare)} of its ${what} (${agentLabel}, ${sideLabel}) through
        one cell — grid <b>${agg.top.cx + 1}·${agg.top.cy + 1}</b>, ≈ ${Math.round(wx)}, ${Math.round(wy)} map units.`);
      const preShare = agg.n ? agg.pre / agg.n : 0;
      if (preShare >= 0.5) {
        pill(`<b>${fmtPct(preShare)}</b> of these casts land in <b>freezetime</b> — this is a pre-planned setup, so it can be scouted from pistol-round VODs alone.`);
      } else {
        pill(`Only <b>${fmtPct(preShare)}</b> are freezetime casts — the rest are reactive, so prepare mid-round clears instead of a fixed setup read.`);
      }
      const top5 = agg.cells.slice(0, 5).reduce((s, c) => s + c.count, 0);
      pill(`Top <b>5 cells</b> hold <b>${fmtPct(top5 / agg.n)}</b> of the volume across <b>${agg.coverage}</b> occupied cells.`);
    }

    if (agg && agg.n > 0 && agg.n < 5) {
      pill("Low sample (" + agg.n + " casts) — treat as a lead, not a conclusion.", "warn");
    }
  }

  function renderStats(agg) {
    const row = $("#statsRow");
    row.innerHTML = "";
    const stat = (k, v, s) => {
      const d = document.createElement("div");
      d.className = "stat";
      d.innerHTML = `<div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ""}</div>`;
      row.appendChild(d);
    };
    if (!agg) return;
    stat("Casts in slice", fmtInt(agg.n), `${agg.slices} aggregated slice${agg.slices === 1 ? "" : "s"}`);
    stat("Freezetime share", agg.n ? fmtPct(agg.pre / agg.n) : "—", `${fmtInt(agg.pre)} pre-round · ${fmtInt(agg.live)} in-round`);
    stat("Mean time in round", agg.n ? agg.avgElapsed.toFixed(0) + "s" : "—", "from round start");
    stat("Cells occupied", fmtInt(agg.coverage), `of ${GRID * GRID} grid cells`);
    stat("Top-cell share", agg.top ? fmtPct(agg.topShare, 1) : "—", agg.top ? `grid ${agg.top.cx + 1}·${agg.top.cy + 1}` : "");
    stat("Mean aim", typeof agg.aim === "number" ? agg.aim.toFixed(0) + "°" : "—", "circular mean of view vector");
  }

  function renderHotspots(agg) {
    const list = $("#hotspotList");
    const empty = $("#hotspotEmpty");
    list.innerHTML = "";
    if (!agg || agg.n === 0) { empty.hidden = false; $("#sliceBreakdown").innerHTML = ""; return; }
    empty.hidden = true;
    agg.cells.slice(0, 10).forEach((c, i) => {
      const li = document.createElement("li");
      li.className = "hotspot-item";
      li.innerHTML = `<div class="rank">${i + 1}</div>
        <div><div class="coord">grid ${c.cx + 1}·${c.cy + 1}</div>
        <div class="sub">${fmtInt(c.count)} casts</div></div>
        <div class="pct"><b>${fmtPct(c.count / agg.n)}</b><span>of slice</span></div>`;
      list.appendChild(li);
    });

    const bd = $("#sliceBreakdown");
    const abilities = Array.from(agg.abilityCounts.entries()).sort((a, b2) => b2[1] - a[1]).slice(0, 6);
    const agents = Array.from(agg.agentCounts.entries()).sort((a, b2) => b2[1] - a[1]).slice(0, 6);
    bd.innerHTML = `<h4>Inside this slice</h4>` +
      abilities.map(([k, v]) => `<div class="bd-row"><span>${k}</span><b>${fmtInt(v)}</b></div>`).join("") +
      `<h4 style="margin-top:10px">Agents</h4>` +
      agents.map(([k, v]) => `<div class="bd-row"><span>${k}</span><b>${fmtInt(v)}</b></div>`).join("");
  }

  function renderNotes(agg, opposite) {
    const list = $("#noteList");
    list.innerHTML = "";
    const add = (html) => {
      const li = document.createElement("li");
      li.innerHTML = html;
      list.appendChild(li);
    };
    if (!agg || agg.n === 0) {
      add("No casts match the current slice — widen the filters (phase, agent or ability) to see a placement.");
      add("A missing slice can itself be informative: the team may not run this agent on this map at all.");
      return;
    }
    add(`Sample: <b>${fmtInt(agg.n)}</b> casts across <b>${agg.slices}</b> aggregate slice(s), ${agg.coverage} occupied cells.`);
    if (agg.topShare >= 0.25) {
      add(`Concentrated setup — <b>${fmtPct(agg.topShare)}</b> of casts hit grid <b>${agg.top.cx + 1}·${agg.top.cy + 1}</b>. A single blind/flash line into that cell denies the default setup.`);
    } else if (agg.topShare > 0 && agg.topShare < 0.12) {
      add(`Diffuse usage — no cell holds more than <b>${fmtPct(agg.topShare)}</b>. Pre-round reads will be unreliable; expect adaptation.`);
    }
    if (agg.n > 0) {
      const preShare = agg.pre / agg.n;
      if (preShare >= 0.5) add(`<b>${fmtPct(preShare)}</b> of casts occur in freezetime: the setup is scripted and worth memorising per map side.`);
      else if (preShare < 0.15) add(`Just <b>${fmtPct(preShare)}</b> are pre-round — utility is held for mid-round retakes and executes.`);
    }
    if (typeof agg.aim === "number") {
      add(`Mean aim at cast time is <b>${agg.aim.toFixed(0)}°</b> (0° = +Y axis, clockwise) — a hint at which angle the utility is thrown toward.`);
    }
    if (opposite && opposite.n >= 5) {
      const ratio = agg.n / opposite.n;
      if (ratio >= 1.5) add(`This side uses the ability <b>${ratio.toFixed(1)}×</b> more than the other side (${fmtInt(opposite.n)} casts) — the other side is the cheaper read if you only have time for one.`);
      else if (ratio <= 0.67) add(`The other side uses it <b>${(1 / ratio).toFixed(1)}×</b> more (${fmtInt(opposite.n)} casts); this side's read is the thinner one.`);
      else add(`Both sides use it at a similar rate (${fmtInt(opposite.n)} casts on the other side).`);
    }
    add(`Aggregates only — coordinates are GRID map units projected into the map's playable bounds, not the in-game minimap artwork.`);
  }

  /* ------------------------------------------------------------------ */
  /* render                                                             */
  /* ------------------------------------------------------------------ */

  function currentSlice() {
    return DATA.catalog.filter((e) => sliceMatches(e, state));
  }

  function render() {
    const slice = currentSlice();
    const agg = aggregate(slice);
    const oppositeState = Object.assign({}, state, { side: state.side === "attacker" ? "defender" : "attacker" });
    const opposite = aggregate(DATA.catalog.filter((e) => sliceMatches(e, oppositeState)));

    const teamName = TEAM_NAMES[state.team] || state.team;
    const agentLabel = state.agent === "any" ? "all agents" : state.agent;
    const abilityLabel = state.ability === "any" ? "all abilities" : state.ability;
    $("#heatTitle").textContent = `${teamName} · ${state.map} · ${state.side === "attacker" ? "Attack" : "Defense"}`;
    $("#heatSub").textContent = `${agentLabel} — ${abilityLabel} · ${state.phase === "all" ? "all phases" : state.phase === "pre" ? "freezetime only" : "in-round only"}`;

    const badge = $("#sampleBadge");
    badge.textContent = `n = ${fmtInt(agg.n)} casts`;
    badge.classList.toggle("low", agg.n < 5);

    canvasWrapHint();
    drawHeatmap(agg);
    renderInsights(agg);
    renderStats(agg);
    renderHotspots(agg);
    renderNotes(agg, opposite);
  }

  /* ------------------------------------------------------------------ */
  /* profiler                                                           */
  /* ------------------------------------------------------------------ */

  function renderProfiler() {
    const teamId = state.profileTeam;
    const team = DATA.teams[teamId];
    if (!team) return;

    const stats = $("#profileStats");
    stats.innerHTML = "";
    const totalPicks = Object.values(team.agents).reduce((s, a) => s + a.picks, 0);
    const totalCasts = Object.values(team.agents).reduce((s, a) => s + a.casts, 0);
    const mapsPlayed = Object.keys(team.rounds).length;
    const stat = (k, v, s) => {
      const d = document.createElement("div");
      d.className = "stat";
      d.innerHTML = `<div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ""}</div>`;
      stats.appendChild(d);
    };
    stat("Games", fmtInt(team.games), `${mapsPlayed} maps`);
    stat("Agent pool", fmtInt(Object.keys(team.agents).length), "distinct agents played");
    stat("Player-games", fmtInt(totalPicks), "agent picks across games");
    stat("Utility casts", fmtInt(totalCasts), "from the ability supplement");

    // agent pool table
    const tbody = $("#agentPoolTable tbody");
    tbody.innerHTML = "";
    const rows = Object.entries(team.agents).sort((a, b) => b[1].picks - a[1].picks);
    rows.forEach(([agent, info]) => {
      const share = totalPicks ? info.picks / totalPicks : 0;
      const abilities = Object.entries(info.abilities).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([k, v]) => `<span class="pill">${k} ${v}</span>`).join("");
      const tr = document.createElement("tr");
      tr.innerHTML = `<td><strong>${agent}</strong></td>
        <td class="num">${info.picks}</td>
        <td><div class="bar-track"><div class="bar-fill" style="width:${(share * 100).toFixed(1)}%"></div></div>
            <span style="font-size:11px;color:var(--text-faint)">${fmtPct(share)}</span></td>
        <td class="num">${fmtInt(info.casts)}</td>
        <td>${abilities}</td>`;
      tbody.appendChild(tr);
    });

    // player → agent, rebuilt from the per-agent player tallies
    const playerAgents = new Map();
    Object.entries(team.agents).forEach(([agent, info]) => {
      Object.entries(info.players || {}).forEach(([player, games]) => {
        if (!playerAgents.has(player)) playerAgents.set(player, []);
        playerAgents.get(player).push([agent, games]);
      });
    });
    const pbody = $("#playerTable tbody");
    pbody.innerHTML = "";
    Array.from(playerAgents.entries())
      .sort((a, b) => b[1].reduce((s, x) => s + x[1], 0) - a[1].reduce((s, x) => s + x[1], 0))
      .forEach(([player, agents]) => {
        agents.sort((a, b) => b[1] - a[1]);
        const pills = agents.slice(0, 8).map(([agent, games]) =>
          `<span class="pill ${agents[0][0] === agent ? "accent" : ""}">${agent} ${games}</span>`).join("");
        const tr = document.createElement("tr");
        tr.innerHTML = `<td><strong>${player}</strong></td><td>${pills}</td>`;
        pbody.appendChild(tr);
      });

    // signature cards
    const sig = $("#abilitySignature");
    sig.innerHTML = "";
    rows.slice(0, 12).forEach(([agent, info]) => {
      const entries = Object.entries(info.abilities).sort((a, b) => b[1] - a[1]);
      const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
      const card = document.createElement("div");
      card.className = "sig-card";
      card.innerHTML = `<h4>${agent}</h4>
        <div class="sig-meta">${info.picks} picks · ${fmtInt(total)} casts · ${(info.maps && Object.keys(info.maps).length) || 0} maps</div>` +
        entries.slice(0, 5).map(([ability, v]) => `
          <div class="sig-row"><span class="name">${ability}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${((v / total) * 100).toFixed(1)}%"></div></div>
          <span class="val">${fmtPct(v / total)}</span></div>`).join("");
      sig.appendChild(card);
    });
  }

  function initProfiler() {
    const teams = teamsInCorpus();
    state.profileTeam = state.team;
    fillSelect($("#pTeam"), teams, state.profileTeam, (id) => `${DATA.teams[id].name} (${DATA.teams[id].games} games)`);
    $("#pTeam").addEventListener("change", (ev) => {
      state.profileTeam = ev.target.value;
      renderProfiler();
    });
  }

  /* ------------------------------------------------------------------ */
  /* about + tabs                                                       */
  /* ------------------------------------------------------------------ */

  function renderAbout() {
    const c = DATA.corpus;
    const box = $("#aboutCorpus");
    const item = (k, v) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    box.innerHTML =
      item("Series", fmtInt(c.series)) +
      item("Games", fmtInt(c.games)) +
      item("Casts used", fmtInt(c.castsUsed)) +
      item("Casts total", fmtInt(c.castsTotal)) +
      item("Quality excluded", fmtInt(c.qualityExcluded)) +
      item("Heatmap slices", fmtInt(DATA.catalog.length));
  }

  function initTabs() {
    $$(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        $$(".tab").forEach((t) => {
          const on = t === tab;
          t.classList.toggle("active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
        });
        $$(".tab-panel").forEach((p) => p.classList.remove("active"));
        $("#tab-" + tab.dataset.tab).classList.add("active");
        if (tab.dataset.tab === "heatmap") render();
        if (tab.dataset.tab === "profiler") renderProfiler();
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                               */
  /* ------------------------------------------------------------------ */

  initTabs();
  initFilters();
  initProfiler();
  renderAbout();
  attachCanvasTools();
  render();
  renderProfiler();
  window.addEventListener("resize", () => { if ($("#tab-heatmap").classList.contains("active")) render(); });
})();
