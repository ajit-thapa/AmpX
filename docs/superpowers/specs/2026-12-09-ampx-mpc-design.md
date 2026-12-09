# AmpX MPC — design spec (v4.1)

> Source: user-authored v4.1 spec, captured verbatim in §A below. This preamble
> records the repo baseline as of 2026-12-09 so the implementation plan accounts
> for foundations that the spec assumes but that do not yet exist here.

## Repo baseline (2026-12-09)

v4.1 is a **delta from v3/v4**, and **neither v3 nor v4 ever landed in this repo**. The MPC stack is therefore greenfield. Verified state:

| Spec assumes | In repo now |
|---|---|
| `planner.py` decides + costs (to become renderer-only) | **Exists** (185 lines) and currently **decides, costs and simulates** (`Plan`, `simulate`, `solar_shape`, `BatterySpec`, cost scoring). This is the live plan engine behind the Energy-tab plan card. |
| `autopilot.py` rule tree → `build_rows()` | **Exists** (271 lines); no `build_rows()` export yet. |
| `analysis.py` helpers/validators | **Exists** (126 lines); unit validators per spec not present. |
| `mpc_feature.py` (MILP via HiGHS) | **Missing.** |
| `battery.py` (battery model) | **Missing.** |
| `load_model.py` (degree-day) | **Missing.** |
| `readiness.py` + `sensor.ampx_mpc_readiness` | **Missing.** |
| `highspy` solver | **Not a dependency.** |
| backtest harness (v3 §7) writing readiness inputs | **Missing** (v3 never landed). |

**Consequences for planning**
- The v3/v4 foundations (`battery.py`, `load_model.py`, `ampx/load_seed`, the MILP core in `mpc_feature.py`, and the backtest harness) are **prerequisites** and must be built before the P2 planner dispatch can have an `mpc` branch to dispatch to.
- The **planner renderer refactor (§2)** can land first and alone: with no `mpc_feature`, `current_plan()` runs the rules path only (`source="rules"`, `degraded = not mpc_enabled`). This is §8 item 5 and the stated unblocker; it is **behaviour-preserving** and must keep the existing `overview.plan` output shape (frontend contract test).
- The **MPC MILP core itself is not specified in v4.1** (it lived in v3/v4). A design pass for the battery model, horizon, decision variables, objective and solver wiring is required before `mpc_feature.build_rows()` / the solver can be implemented. Flagged as its own planning milestone.
- Every control-touching change must respect the existing safety model (`observe_only`, `decision_engine`/`face()` — AmpX advises while the inverter is the engine). The promotion sequence (§3) formalises moving off that, gated by `readiness.py` + a mandatory 7-day soak.

**Suggested build order** (to be refined by writing-plans):
1. P0 renderer refactor (v4.1 §2) — no behaviour change, flag off, contract test. Unblocks everything.
2. P0 foundations — `analysis` validators, `battery.py`, `load_model.py` (degree-day), `ampx/load_seed` (v4.1 §5), each TDD.
3. **P0 "Your house's needs" surface** (v4.2 §2.1) — `consumption_analysis.py` + `ampx/consumption_report` WS + Energy-tab card. A read of existing history, so it ships first and gives the user the "check consumption in the past / hot-or-cold needs" feature on day one, before any MPC. Validates the load model while visible.
4. **MPC core design** (missing from v4.1/v4.2) → spec → `mpc_feature.py` MILP with HiGHS (v4.1 §1), `build_rows()` (v4.1 §2.2). v4.2 surfaces reference snapshot fields (`c_deg`, `E_nom`, `eta_to_target_min`, objective `J`) that live in the unspecified core — design it before P2.
5. P1 `readiness.py` + `sensor.ampx_mpc_readiness` (v4.1 §3.1–3.2) + backtest harness inputs.
6. P2 dispatch `mpc` branch + plan-card badge/button (v4.1 §2.3–2.4); charge-to-target **ETA** on the MPC card (v4.2 §2.2, frontend-only); **feed-in windows** strip (v4.2 §2.3, `snapshot.mpc.windows`); Home **deep-link** chip (v4.2 §2.5); readiness settings card (v4.1 §3.3).
7. P2.5 soak + promotion (v4.1 §3.4); **"Why this decision?"** counterfactual alternatives (v4.2 §2.4, `snapshot.mpc.alternatives`, gated `show_alternatives`) — after soak proves the base solve stable.
8. P3/P4 per v4.1 §6.

Δt and recorder-load decisions (v4.1 §4, §5) are locked implementation notes. `snapshot.mpc.next_export_window` stays (deprecated) for one release for backward-compat (v4.2 §3).

**v4.2 traceability** — the original user brief → surface:
- "check house consumption in the past" → v4.2 §2.1 card (P0)
- "how much is needed if temp is hot or cold" → v4.2 §2.1 sensitivity rows (P0)
- "forecast value for battery discharge between high feed-in rate" → v4.2 §2.3 windows strip with ✓/✗ (P2)
- "BYD charge % + time + energy amount" → v4.2 §2.2 progress + ETA + kWh-to-go (P2)
- "prefer 70–90 %" → already covered (λ-band / soc-band)
- "wise decision" → v4.2 §2.4 alternatives, auditable not asserted (P2.5)

---

# A. v4.1 spec (verbatim)

# v4.1 — Decisions closed, deltas applied

All five open decisions are resolved. Three are simple lock-ins; two (**planner ownership** and **engine promotion**) need real work, so those get full specs. Everything below is a **delta** from v4 — nothing in v4 is retracted.

---

## 0. Decisions, locked

| # | Decision | Resolution |
|---|---|---|
| 1 | Solver wheel | **x86_64 confirmed.** Mac mini 2017 (i7-7660U, 4 threads) + Proxmox + HAOS VM = x86_64 manylinux. `highspy` wheels install cleanly. No armv7 concern. |
| 2 | `planner.py` ownership | **Renderer only.** `autopilot` and `mpc_feature` both export `build_rows()`; `planner.build()` is the single dispatch point. Full spec §2. |
| 3 | Engine = inverter users | **Advice-only in P2**, with a **data-gated promotion** path (readiness sensor → manual or auto promote). Full spec §3. |
| 4 | Δt vs tariff resolution | **Locked:** `Δt_solve = min(control_tick_min, tariff.slot_min)`. Hourly tariffs held flat within each hour. Documented in settings help. |
| 5 | Recorder load | **Locked:** fetch 15-min grid, 90 d, via `recorder.get_statistics` (temp) + `get_significant_states` (load), ~17 k rows across 2 sensors. Trivial. |

---

## 1. Solver on Mac mini / Proxmox — deploy notes

**Host:** Mac mini 2017, i7-7660U (2C/4T), Proxmox VE, HAOS VM. x86_64, `highspy` manylinux wheel is the supported platform.

**VM sizing:** give HAOS VM **2 vCPU, 4 GB RAM**. A 96-step MILP with `z(t)` binaries solves in **50–150 ms** with HiGHS — well inside a 15 s poll budget and invisible to the user.

**`manifest.json`:**

```json
"requirements": ["highspy>=1.7.0"]
```

Prefer HiGHS over `pulp`+CBC: HiGHS is faster, has a warm-start API (cuts re-solve time 30–60 % on the steady state), and ships a single wheel.

**Pre-flight check in `__init__.py`** — runs once at setup:

```python
try:
    import highspy
    _LOGGER.info("AmpX: HiGHS %s available", highspy.__version__)
    SOLVER_OK = True
except ImportError:
    _LOGGER.warning("AmpX: HiGHS not available — MPC will run in fallback")
    SOLVER_OK = False
```

If `SOLVER_OK` is false, force `mpc_enabled = False` and emit `mpc_infeasible` with reason `solver_unavailable`. This guarantees the rule-tree path on any host, including future armv7 boxes.

**Deploy note (add to `CLAUDE.md`):** "MPC requires `highspy`. On x86_64 HAOS it installs from PyPI at integration setup. On armv7 it does not; integration detects this and runs the fallback plan. Do not attempt to compile."

---

## 2. `planner.py` ownership — the refactor

### 2.1 What planner becomes

Today `planner.py` does three things: **decides** rows, **costs** them, **computes savings**. After the refactor it does only the last two. Decisions move out entirely.

```python
# custom_components/ampx/planner.py
"""Plan rendering and costing. No decisions here.

Rows come from autopilot (P0/P1) or mpc_feature (P2).
This module never chooses *what* to do — only formats and prices it.
"""
from __future__ import annotations
from dataclasses import dataclass, asdict
from .analysis import now_iso

@dataclass
class PlanRow:
    t: str            # ISO timestamp, start of slot
    slot: str         # "self-use" | "export" | "top-up"   (existing vocabulary)
    soc: float        # %
    p_chg: float      # kW
    p_dis: float      # kW
    p_imp: float      # kW
    p_exp: float      # kW
    p_pv: float       # kW
    price_imp: float  # €/kWh
    price_exp: float  # €/kWh

@dataclass
class PlannerOutput:
    rows: list[PlanRow]
    cost_eur: float
    baseline_cost_eur: float
    savings_eur: float
    source: str       # "rules" | "mpc"   ← NEW
    degraded: bool    # ← NEW
    horizon_h: int
    updated_at: str

def build(rows, tariffs, baseline_rows, *, source, degraded=False) -> PlannerOutput:
    cost = cost_of(rows, tariffs)
    base = cost_of(baseline_rows, tariffs)
    return PlannerOutput(
        rows=rows, cost_eur=cost, baseline_cost_eur=base,
        savings_eur=base - cost,
        source=source, degraded=degraded,
        horizon_h=_horizon_h(rows, tariffs.slot_min),
        updated_at=now_iso(),
    )

def cost_of(rows, tariffs) -> float:
    """€. Import cost minus export revenue, summed over the slot width."""
    h = tariffs.slot_h
    return sum(
        (tariffs.import_at(r.t) * r.p_imp
         - tariffs.export_at(r.t) * r.p_exp) * h
        for r in rows
    )

def render_plan(out: PlannerOutput) -> dict:
    """Stable dict for the plan card. Shape unchanged except source/degraded."""
    return {**asdict(out), "rows": [asdict(r) for r in out.rows]}
```

### 2.2 Who produces rows

**`autopilot.py`** (P0/P1, and P2 fallback) gains one exported function — extracted from the current decision logic:

```python
def build_rows(inputs) -> list[PlanRow]:
    """The existing rule tree, returning PlanRow instead of ad-hoc dicts."""
```

**`mpc_feature.py`** (P2) gains the mirror:

```python
def build_rows(inputs, mpc_result) -> list[PlanRow]:
    """Map MpcResult.plan -> PlanRow, using existing slot vocabulary.

    action -> slot mapping:
      charge      -> "top-up"
      discharge   -> "self-use"
      export      -> "export"
      hold        -> "self-use"   (p_chg=p_dis=0)
    """
```

The slot vocabulary is **unchanged** — the plan card keeps its existing rendering, its existing row icons, its existing grouping. Only the *data source* flips.

### 2.3 The single dispatch point

One function, called by whichever module builds `overview`. This is the answer to "two plans on screen":

```python
# energy.py (or wherever the plan block is assembled)
def current_plan(opts, inputs) -> dict:
    mpc_res = mpc_feature.last_result()
    if opts.mpc_enabled and mpc_res is not None and mpc_res.ok:
        rows = mpc_feature.build_rows(inputs, mpc_res)
        return planner.render_plan(planner.build(
            rows, inputs.tariffs,
            baseline_rows=autopilot.build_rows(inputs),
            source="mpc", degraded=mpc_res.degraded,
        ))
    # Rules path — also the fallback when MPC is off or fails
    rows = autopilot.build_rows(inputs)
    return planner.render_plan(planner.build(
        rows, inputs.tariffs,
        baseline_rows=self_use_baseline(inputs),
        source="rules", degraded=not opts.mpc_enabled,
    ))
```

**One call site. One plan. No ambiguity.** If `mpc_enabled` is true but the solver failed, the output is `source="rules", degraded=True` — the plan card shows the `Rule` badge and the `Fallback` chip, and the Approve button uses `autopilot_export`/`manual_export` exactly as today.

### 2.4 Plan card delta (frontend)

The plan card reads `overview.plan.source` and `overview.plan.degraded`. Two changes:

| Field | Behaviour |
|---|---|
| `source: "mpc"` | badge `MPC` (accent colour) on the plan header; Approve → `mpc_apply` / `mpc_apply_advice` from `face()`/`observe()` |
| `source: "rules"`, `degraded: true` | badge `Rule` (muted) + `Fallback` chip; Approve → `autopilot_export` / `manual_export` (existing) |
| `source: "rules"`, `degraded: false` | badge `Rule` (muted, P0/P1); Approve unchanged |

No new card, no new component. The plan card gains a two-value badge and a two-branch button handler — **~30 lines of JS**, mirrored from the existing `manual_export`/`autopilot_export` split.

### 2.5 Tests that lock it

- `test_planner_cost.py` — `cost_of` against hand-computed fixtures; slot-width correctness.
- `test_planner_build.py` — savings math; `horizon_h`; `asdict` round-trip.
- `test_planner_dispatch.py` — `current_plan` under four states: `mpc_off`, `mpc_on_ok`, `mpc_on_timeout`, `mpc_on_degraded`. Asserts `source` and `degraded` in each.
- `test_planner_contract.py` — `render_plan` output keys **exactly** match the plan card fixture. This is the frontend contract test.

---

## 3. Engine promotion — inverter today, ampx when the data says so

Today `decision_engine = inverter`, `face()` true → MPC is advice. The user wants this to **automate when big data is available**. The right shape is a **readiness gate**, not a hard switch.

### 3.1 New pure module `readiness.py`

```python
def evaluate(*,
    days_telemetry, load_mape_7d, backtest_weeks,
    mpc_beats_rules_pct, soc_min_violations,
    need_days=90, need_mape=0.15, need_weeks=8,
    need_delta=0.10, need_violations=0) -> dict:

    blockers = []
    if days_telemetry        < need_days:        blockers.append("days_telemetry")
    if load_mape_7d          > need_mape:        blockers.append("load_mape_7d")
    if backtest_weeks        < need_weeks:       blockers.append("backtest_weeks")
    if mpc_beats_rules_pct   < need_delta:       blockers.append("mpc_beats_rules_pct")
    if soc_min_violations    > need_violations:  blockers.append("soc_min_violations")

    return {
        "ready": not blockers,
        "blockers": blockers,
        "days_telemetry": days_telemetry, "need_days": need_days,
        "load_mape_7d": load_mape_7d, "need_mape": need_mape,
        "backtest_weeks": backtest_weeks, "need_weeks": need_weeks,
        "mpc_beats_rules_pct": mpc_beats_rules_pct, "need_delta": need_delta,
        "soc_min_violations": soc_min_violations, "need_violations": need_violations,
    }
```

The backtest harness (v3 §7) writes `backtest_weeks`, `mpc_beats_rules_pct`, `soc_min_violations` to `memory` after each run. `days_telemetry` counts days with ≥90 % slot coverage. `load_mape_7d` comes from `load_model.mape_history`.

### 3.2 New sensor `sensor.ampx_mpc_readiness`

State: `ready` / `not_ready` / `soaking` / `promoted`.

Attributes = the full evaluate output + a `soak_days_elapsed` field.

### 3.3 Settings hub — "Engine readiness" card

Below `forecast_mpc`, a **read-only** card (no inputs except one toggle):

```
┌─ Engine readiness ──────────────────────── Not ready ─┐
│ Telemetry    ████████░░░░░░  42 / 90 d                │
│ Load MAPE    ████████████    12 % (need ≤ 15 %)  ✓    │
│ Backtest     ████░░░░░░░░░░   4 / 8 wk                │
│ MPC vs rules ████████████    18 % (need ≥ 10 %)  ✓    │
│ SoC-min      ████████████    0 violations        ✓    │
│                                                       │
│ When all green: 7-day soak in observe-only, then       │
│ [ Promote to engine ]                                 │
│ ☐ Auto-promote when ready                             │
└───────────────────────────────────────────────────────┘
```

Each bar reuses the existing meter component. The `✓` uses the existing status tokens. **No new visual vocabulary.**

`auto_promote_engine` (bool) is the one new option. Default `false`.

### 3.4 The promotion sequence

When `ready: true`:

1. **Soak (7 days, automatic).** Card shows `soaking`, `mpc_enabled` stays true, `observe_only` stays true, every MPC decision is journaled as advice. The plan card's Approve button **remains wired to `mpc_apply_advice`** during soak — so the user can manually accept and see the outcome. Journal logs `outcome` vs `advice` at the end of each slot.
2. **Promote (manual or auto).** On day 7, if `auto_promote_engine` is true (or the user taps the button), the feature:
   - Flips `decision_engine = ampx`
   - Flips `observe_only = False`
   - Journals `engine_promoted` with the readiness snapshot
   - Emits an info alert: **"AmpX is now the engine"** — "MPC controls the battery. Revert in Settings → Forecast & MPC."
3. **Revert** is always one tap in the same card — flips back to `inverter`, journals `engine_reverted`.

### 3.5 Why this is safe

- **Nothing promotes on a green flag alone** — the 7-day soak is mandatory and gives the user a real week of advice-vs-outcome data.
- **The user stays in control** — `auto_promote_engine` is off by default; the manual button is visible only when ready.
- **Revert is instant** and in the same place as promote.
- **The rule tree is always one flip away** — `engine = inverter` restores the exact current behaviour.

### 3.6 Tests

- `test_readiness.py` — every blocker independently; combinations; boundary values.
- `test_promotion.py` — soak timer starts on `ready`, promotes at 7 d, reverts cleanly, journals both events.
- `test_promotion_guard.py` — `auto_promote_engine=false` never auto-promotes; `observe_only=true` never promotes.

---

## 4. Δt vs tariff — lock-in (implementation note only)

```python
# const.py
CONTROL_TICK_MIN_DEFAULT = 15
# tariff.py exposes .slot_min (period resolution: 15 | 30 | 60)

# mpc_feature.start()
dt_solve_min = min(self._opts.control_tick_min, self._tariffs.slot_min)
dt_h = dt_solve_min / 60.0
```

If `control_tick_min = 5` but tariff resolution is hourly, the solve still runs every 5 min (poll-driven gate) but with `Δt_solve = 15 min` inside the horizon — prices held flat within each hour. State this in the settings help text:

> *"Solves on 15-min steps. Hourly tariffs are held flat within each hour. The tick controls how often the plan is re-solved, not the resolution of the plan."*

No code beyond the `min()`. Reserve math (`E_reserve`) is computed on the same `dt_solve` grid.

---

## 5. Recorder load — lock-in (implementation note only)

`ampx/load_seed` fetches:

| Sensor | Source | Resolution | Window |
|---|---|---|---|
| Outdoor temperature | `recorder.get_statistics` (`mean` period) | 15 min | 90 d |
| House load (kW) | `get_significant_states` → resample to 15 min | 15 min | 90 d |

≈ 8,640 rows per sensor, ~17,000 total. Fits `load_model.fit_degree_day` in <200 ms on the i7. No 500 k row case — the concern was about 15-second raw, which we don't need.

Store in `memory["load_model.seed_cache"]` keyed by `(sensor_id, start, end, resolution)` so re-runs don't re-query. Invalidate on sensor change.

---

## 6. Revised phase table (only deltas shown)

| Phase | New vs v4 |
|---|---|
| **P1** | `readiness.py` + tests; `sensor.ampx_mpc_readiness` added (state `not_ready`); backtest harness writes its three inputs to memory |
| **P2** | `planner.py` refactor (§2) ships **with the plan card badge + button branch** — the user sees `MPC` vs `Rule` on the plan card from day one of P2; readiness card in settings; `mpc_enabled=true` flag |
| **P2.5** (new) | **Soak + promotion.** Seven days after readiness flips green, the card shows `Promote`. This is the phase that closes "engine = inverter → ampx". |
| **P3** | CVaR; soak rules unchanged; flow overlay opt-in |
| **P4** | Auto-retrain; drift alerts; λ sweep report |

**P2.5 is the phase that matters for your user.** Ship it as a distinct phase with its own acceptance — 7-day soak completes, promote flips, revert works, journal entries present.

---

## 7. Files touched — delta from v4

**New**
- `readiness.py`, `test_readiness.py`
- `tests/test_planner_cost.py`, `test_planner_build.py`, `test_planner_dispatch.py`, `test_planner_contract.py`
- `tests/test_promotion.py`, `test_promotion_guard.py`

**Changed**
- `planner.py` — refactor (§2.1)
- `autopilot.py` — add `build_rows()` wrapper (§2.2)
- `mpc_feature.py` — add `build_rows()` (§2.2); soak/promotion logic (§3.4)
- `energy.py` — `current_plan()` dispatch (§2.3)
- `sensor.py` — `sensor.ampx_mpc_readiness`
- `alerts.py` — `engine_promoted`, `engine_reverted`, `solver_unavailable`
- `const.py` — `auto_promote_engine=False`, `CONTROL_TICK_MIN_DEFAULT=15`
- `config_flow.py` — `auto_promote_engine` toggle in `forecast_mpc`
- `__init__.py` — HiGHS pre-flight (§1); `FRONTEND_VERSION` bump
- `manifest.json` — `"requirements": ["highspy>=1.7.0"]`
- `frontend/ampx-home.js` — plan card badge + button branch (§2.4); settings readiness card (§3.3); MPC card (v4 §3.1, unchanged)

---

## 8. Next action

**P0, first PR** (unchanged from v4 §7, plus one item):

1. `analysis.py` unit validators + test
2. `battery.py` + test
3. `load_model.py` (degree-day) + test
4. `ampx/load_seed` (15-min, 90 d) + migration
5. **`planner.py` refactor to renderer-only + `current_plan()` dispatch + contract test** ← the piece that unblocks everything downstream
6. `readiness.py` + test + `sensor.ampx_mpc_readiness` stub (`not_ready`)

No user-visible behaviour changes. Flag stays `mpc_enabled=false`. The plan card shows the `Rule` badge for the first time — that's the only visible delta, and it tells the user honestly which engine is driving.

All five decisions are now implemented, not deferred. **v4.1 is the spec to code against.**

---

# B. v4.2 addendum (verbatim) — the five missing user-facing surfaces

> Honest audit of the original user brief vs v4.1: the math is all in v4.1, but five
> user-facing deliverables were buried. v4.2 restores them. Nothing in v4.1 is retracted;
> these are additive surfaces. §2.1 moves into P0.

## 1. Original brief — line by line

| # | User's words | v4.1 coverage | Gap |
|---|---|---|---|
| 1 | "add equation to check house consumption in past using database we have set up" | `load_model.fit_degree_day` fits on 90 d recorder history | No surface shows the historical check. Dev-only backtest. A feature was asked for, not a tool. |
| 2 | "use values such as temperature and usage relation calculate usage how much is needed to power house if temp is hot or cold" | Degree-day + `predict()` internal to MPC | "Hot or cold" is never shown as a number. |
| 3 | "calculate/forecast value for battery discharge between high feed-in rate" | `next_export_window` in snapshot | Only one next window, not a "when is discharging worth it?" view. |
| 4 | "use data from BYD charge percentage time required to charge + energy amount" | `eta_to_target_min` + `reserve_kwh` | Scalar, not a progress + ETA; kWh-to-target not displayed. |
| 5 | "I prefer to charge if battery is on 70–90 %" | `λ_band` + `soc_band` + band meter | Fully covered. |
| 6 | "use relevant factors to make wise decision" | MPC + `c_deg` + CVaR + `reason` string | No view of the alternatives considered. "Wise" claimed, not shown. |

Verdict: 1 of 6 fully covered, 5 partial / internal-only. Cause: during v3→v4→v4.1 the work optimised for solver correctness + AmpX fit and stopped re-checking that it still *shows* what the user asked.

## 2. The five missing surfaces (v4.2)

### 2.1 "Your house's needs" card (covers #1 + #2) — P0

Pure module `consumption_analysis.py`:

```python
def report(rows_by_temp_bucket, model, current_temp, last_month_rows) -> dict:
    """Returns the historical check + hot/cold needs, side by side."""
    return {
        "by_band": [                                   # #1 (past)
            {"band": "0–5 °C",   "days": 14, "kwh_day": 38.2},
            {"band": "5–10 °C",  "days": 21, "kwh_day": 31.5},
            {"band": "10–15 °C", "days": 30, "kwh_day": 22.1},
            {"band": "15–20 °C", "days": 18, "kwh_day": 14.6},
            {"band": "20–25 °C", "days": 5,  "kwh_day": 12.1},
            {"band": "25–30 °C", "days": 2,  "kwh_day": 18.4},   # cooling kicks in
        ],
        "now_temp": 22.0,
        "now_pred_kwh_day": 13.9,                      # #2 (what's needed now)
        "vs_last_month_pct": -8.2,
        "model_rmse": 2.1,
        "model_mape": 0.12,
        "sensitivity": {"heating_kwh_per_°C": 1.42, "cooling_kwh_per_°C": 1.18},
    }
```

WS `ampx/consumption_report` — returns this dict, cached in `memory` per calendar day.

UI — new collapsible card in the Energy tab, below the plan card:

```
┌─ Your house's needs ──────────────────────── −8% vs last month ─┐
│  What it takes, per day       At 22 °C you need 13.9 kWh/day     │
│  ▁▁▂▂▃▃▄▄▅▅▆▆▇▇       ───●──                                      │
│  0  10  20  30 °C        (the ● is now)                          │
│  Cold  +1.4 kWh/°C below 15 °C                                   │
│  Hot   +1.2 kWh/°C above 22 °C                                   │
│  Fit: ±2.1 kWh/day (MAPE 12%)      [ Show data table ]           │
└──────────────────────────────────────────────────────────────────┘
```

Reused components: `card`, `sparkline`, `muted`, `meter`, plus one tiny SVG temp/needs scatter. No new settings; sensitivity + fit come from `load_model`.

### 2.2 Charge-to-target ETA on the MPC card (covers #4) — P2, frontend-only

Replace plain `62% now · 85% target` with progress + ETA:

```
Charging to 85 %
████████████████████░░░░░░
62 %  →  85 %   ·   4.8 kWh to go   ·   ≈ 48 min   ·   done by 15:48
```

Numbers already in `snapshot.mpc`: `soc_now`, `soc_target`, `eta_to_target_min`; `kwh_to_go = (soc_target−soc_now)/100 · E_nom` and `done by = now + eta_to_target_min` are renderer-only. Progress bar reuses the band-meter. No backend change.

### 2.3 Feed-in forecast strip (covers #3) — P2

Replace the single `Next export` row with a 24 h strip showing when discharging is worth it:

```
┌─ Worth discharging? ─────────────────────────────────────┐
│ import  ╱╲___╱╲___╱╲___                                  │
│ export  ──┐  ┌───┐   ┌────     ← high feed-in band       │
│ 15:00   18:00    21:00    00:00                          │
│ 18:00–20:00  peak 28 c/kWh · net +€1.42  ✓ worth it     │
│ 00:00–02:00  peak 31 c/kWh · net +€0.40  ✗ not worth it │
│              (below c_deg + round-trip loss)              │
└───────────────────────────────────────────────────────────┘
```

Verdict from `V_export − V_charge − c_deg` (v3 §3.5). Backend delta: `snapshot.mpc.windows` (array, replaces single `next_export_window`):

```jsonc
"windows": [
  {"start":"…","end":"…","peak_price":0.28,"net_eur":1.42,"verdict":"worth_it"},
  {"start":"…","end":"…","peak_price":0.31,"net_eur":0.40,"verdict":"not_worth_it",
   "why":"below degradation + round-trip cost"}
]
```

Computed in `mpc.py` alongside the solve (cheap post-processing). Reuses `sparkline`, `meter`, status colours.

### 2.4 "Why this decision?" (covers #6) — P2.5

MPC card gains a `<details>` under the reason line:

```
▸ Why this decision?
expanded:
│ Charge now   +€0.00   ← chosen (cheapest import)      │
│ Wait for PV  +€0.38   (PV forecast unreliable)        │
│ Export now   −€0.14   (import price < export × η)     │
│ Hold         +€0.21   (won't reach 85 % before 18:00) │
```

Counterfactual evaluation of the objective `J` with each alternative held for the first N steps then released to the remaining optimum: 3–4 extra solves, ~400 ms total on the Mac mini i7. Gated behind `show_alternatives` (default true on desktop, off on phone). Backend delta: `snapshot.mpc.alternatives: [{"action","net_eur","why"}]`. Makes "wise" auditable, not asserted.

### 2.5 Recommendation surface on Home (closes the loop) — P2

The existing Home chip (shown when `action != hold`) deep-links to the MPC card scrolled to "Why this decision?". Home says "Charging to 85 % · tap to see why"; one tap gives the full recommendation with alternatives, feed-in windows, ETA. ~5 lines of JS; link target already exists.

## 3. Revised snapshot (deltas only)

```jsonc
"mpc": {
  /* everything from v4 §1 */
  "kwh_to_target": 4.8,                 // NEW (§2.2)
  "windows": [ /* array, replaces next_export_window */ ],   // NEW (§2.3)
  "alternatives": [                     // NEW (§2.4)
    {"action":"charge","net_eur":0.00,"why":"cheapest import","chosen":true},
    {"action":"hold",  "net_eur":0.21,"why":"won't reach 85% before 18:00"}
  ]
},
"consumption": {                        // NEW (§2.1)
  "by_band":  [ /* … */ ],
  "now_temp": 22.0, "now_pred_kwh_day": 13.9, "vs_last_month_pct": -8.2,
  "sensitivity": {"heating_kwh_per_C":1.42,"cooling_kwh_per_C":1.18},
  "model_mape": 0.12, "model_rmse": 2.1
}
```

`next_export_window` stays (deprecated) for one release so in-flight alerts/automations keep working.

## 4. Phase placement

| Item | Phase | Why |
|---|---|---|
| §2.1 `consumption_analysis.py` + WS + card | **P0** | A read of existing history. Ships before MPC — the "check in past" feature on day one; validates the load model. |
| §2.2 ETA on MPC card | P2 | Frontend only, ships with the MPC card |
| §2.3 windows array + strip | P2 | Small backend add to `mpc.py` |
| §2.4 alternatives + "Why" | P2.5 | Counterfactual solves — ship after soak proves base solve stable |
| §2.5 Home deep-link | P2 | One line |

P0 now includes §2.1 — the one change to v4.1's phasing. First user-visible deliverable is the historical consumption check, not a rule badge.

## 5. Next PR

P0 from v4.1 §8 **plus** `consumption_analysis.py`, `ampx/consumption_report`, and the "Your house's needs" card — the original "check past + hot/cold needs" requirement, shipped, user-visible, testable, before the MPC card exists.

---

# C. v4.3 — canonical implementation plan (reconciled)

Reconciles v4.1 + v4.2 into one build sequence, specifies the MPC MILP/window/readiness math, and fixes cross-phase/schema/safety contradictions. Naming resolved: **`mpc.py`** = the HiGHS MILP core (pure), **`mpc_feature.py`** = the HA feature wrapper (`build_rows()`, snapshot, soak/promotion).

## C.1 Phase schedule

- **P0 — Foundations & consumption read.** `analysis.py` validators; `battery.py` (energy/SoC, power limits, degradation); `load_model.py` (degree-day fit/predict/MAPE) + `ampx/load_seed` (15-min, 90 d) + migration; `consumption_analysis.py` + `ampx/consumption_report` + "Your house's needs" card; `planner.py` → pure renderer + `current_plan()` dispatch + contract tests (`mpc_enabled=false`). **Gate:** all P0 tests pass; historical consumption + temp-sensitivity verified on real data without touching live battery control.
- **P1 — Backtest harness & readiness.** Walk-forward backtest (90-day rolling train, 7-day OOS; baselines self-use/rules/oracle/ToU) writing `backtest_weeks`, `mpc_beats_rules_pct`, `soc_min_violations` to memory; `readiness.py` + `sensor.ampx_mpc_readiness` (`not_ready`). **Gate:** backtest runs on history; readiness blockers deterministic, full unit coverage.
- **P2 — Deterministic MPC + core UI.** HiGHS MILP in `mpc.py` + `mpc_feature.py` (`build_rows`, `snapshot.mpc`, `windows`, `kwh_to_target`, `eta_to_target_min`) + `__init__.py` pre-flight; plan card `MPC`/`Rule` badge + action split; MPC card (band meter, 24 h curve, ETA, windows strip) + Home deep-link + `forecast_mpc` settings (`mpc_enabled=true`, `observe_only=true`). **Gate:** golden regression + schema tests pass; solver inside `solver_time_limit_s` on target host; no unintended exports or SoC-floor breaches in observe runs.
- **P2.5 — Soak, promotion, alternatives.** 7-day `soaking` after `ready:true` (advice logged vs realised; manual/`auto_promote_engine` → `decision_engine=ampx`, `observe_only=False`, 1-tap revert); counterfactual `alternatives` ("Why this decision?") gated by `show_alternatives`. **Gate:** full 7-day soak, zero `soc_min` violations; promote/revert/journal verified.
- **P3 — Scenario MPC (CVaR) & flow overlay.** Scenario sampler + `CVaR_90` (`mpc_scenarios_enabled=false`); remaining alerts (`mpc_infeasible`, `mpc_degraded`, `soc_min_risk`, `load_model_drift`, `pv_curt_unexpected`) + optional `flow_mpc_overlay`. **Gate:** OOS backtest shows improved tail risk without degrading net savings.
- **P4 — Continuous tuning & drift ops.** Scheduled rolling retrain, drift alerts, `λ_band` sweep report / journal export.

## C.2 MPC MILP & valuation

- **Grid:** `Δt_h = min(control_tick_min, tariff.slot_min)/60`, horizon H, N = ceil(H/Δt_h) steps; hourly tariffs held flat across sub-hour steps.
- **State:** stored energy E(t) kWh, SoC = 100·E/E_nom, bounds E_min/E_max from `soc_hard_min`/`soc_hard_max`.
- **Dynamics:** `E(t+1) = E(t) + (η_chg·P_chg − P_dis/η_dis)·Δt_h`.
- **Balance:** `P_pv + P_imp + P_dis = load + P_exp + P_chg + P_curt`.
- **Mode exclusivity:** binary z(t): `P_chg ≤ P_chg,max·z`, `P_dis ≤ P_dis,max·(1−z)`.
- **Objective (min J):** `Σ[(c_imp·P_imp − c_exp·P_exp + c_deg·(P_chg+P_dis) + c_curt·P_curt)·Δt_h + λ_band·(max(0,SoC_lo−SoC)+max(0,SoC−SoC_hi))·Δt_h] + λ_term·max(0,SoC_term−SoC(N))`.
- **Derived:** `kwh_to_target = max(0, (soc_target−soc_now)/100·E_nom)`; `eta_to_target_min` from planned p_chg trajectory (null if not charging up).
- **Windows:** per high-export window w, `net_value_w = Σ_{t∈w}(c_exp·η_dis − c_imp,ref/η_chg − c_deg)·P_dis,cand·Δt_h`; `worth_it` if >0 else `not_worth_it` + `why`. `next_export_window` deprecated alias through P2–P2.5.
- **Alternatives:** ≤1/tick, only when `show_alternatives` and solver budget allows; fixed first-step action, warm-started tail; mark `chosen`.

## C.3 Data / schema / safety

- Recorder + TZ normalization (UTC/local bucket, DST-aware), bounded forward-fill, sparse-day flagging so `days_telemetry` is true coverage.
- Standardize `price_imp`/`price_exp` across rows + alerts; single currency UI helper; declare new keys in `DEFAULTS_FORECAST_MPC` (`show_alternatives` true desktop/false mobile, `flow_mpc_overlay:false`, `auto_promote_engine:false`, `mpc_enabled:false`, `mpc_scenarios_enabled:false`).
- Register `ampx/mpc_apply`, `ampx/mpc_apply_advice`, `ampx/mpc_ignore`, `ampx/load_seed` with schema/permission checks + structured errors.
- **Post-promotion outage:** if `decision_engine==ampx` and HiGHS times out / non-optimal, log `mpc_infeasible`/`mpc_degraded`, set `degraded=True`, route through deterministic `autopilot` fallback (`source="rules", degraded=True`) — never leave stale setpoints or bypass safety.

---

# D. Reviewer improvements to v4.3 (apply during writing-plans)

Senior-review pass. Each is a concrete change to fold into the task plan.

1. **Characterization test before the planner refactor.** Capture the *current* `overview.plan` output as a golden fixture and assert the refactored renderer reproduces it byte-for-byte except the new `source`/`degraded` keys. The Energy plan card depends on today's shape; this is the real safety net, ahead of `test_planner_contract.py`. (Severity: high — prevents a silent plan-card break.)
2. **Currency is AUD, not EUR.** AmpX tariffs are cents (c/kWh) and dollars. Drop `€`/`eur_per_kwh` naming; cost in the **tariff's currency**, displayed via the existing money helper. Rename the validator `eur_per_kwh()` → `rate()`. Planner `cost_of` must read `tariff.currency`, never hardcode €.
3. **Load forecast needs an intraday shape, not just a daily total.** Degree-day gives kWh/day; the MILP needs per-slot `P̂_load(t)`. Add a diurnal load profile (normalized hourly shape from history) × degree-day daily scale. Specify in `load_model.predict_profile()`. (Gap in v4.3 §2 — without it the balance constraint has no per-step load.)
4. **Reuse `solar.py` + existing `solar_shape` for per-slot PV** (`P_pv(t)`), already corrected by the self-tuning factor — don't invent a second PV path.
5. **Export can't pass through grid import.** Add `P_exp ≤ P_pv + P_dis` (home battery/PV only). And since AmpX can have FiT (28c) above import, add grid mode exclusivity (binary or rely on cost only when FiT<import) so the solver never books simultaneous import+export arbitrage that the meter won't pay.
6. **Define `c_imp,ref` precisely** in the window valuation: the cheapest import price over the charge-replenish horizon before the window (the price you'd otherwise charge at), not a global constant.
7. **`c_deg` double-count note.** Objective charges wear on both `P_chg` and `P_dis` (round-trip). State this is intentional (throughput wear) or halve it — pick one and document, so backtest savings aren't biased.
8. **`λ_band` / `λ_term` units + scaling.** They enter J as currency·Δt; document their magnitude relative to price terms (a soft nudge, not a hard constraint) and expose `λ_band` in settings so "prefer 70–90%" is tunable without dominating cost.
9. **Fallback writes a safe setpoint, not just a log.** On outage with engine=ampx, actively command the deterministic hold/rules setpoint; never leave the last MPC setpoint latched.
10. **Fix the broken markdown table** from the pasted v4.3 when it lands in any rendered doc (literal `<br>`); C.1 above is the clean version.

**Verdict:** v4.3 is codeable. With the ten fixes above — especially #1 (characterization test) and #3 (load shape) — P0/PR#1 is safe to start. Next step per the superpowers flow: **writing-plans** turns C.1's P0 into task-by-task steps (each TDD).
