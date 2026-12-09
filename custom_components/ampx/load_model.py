"""Degree-day house-load model and intraday profile. Pure Python, no HA imports."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

BALANCE_LO, BALANCE_HI = 15.0, 22.0


@dataclass
class Model:
    base_kwh: float
    heating_slope: float  # kWh/day per degree C below balance_lo
    cooling_slope: float  # kWh/day per degree C above balance_hi
    balance_lo: float = BALANCE_LO
    balance_hi: float = BALANCE_HI
    rmse: float = 0.0
    mape: float = 0.0


def _features(t: float) -> tuple[float, float, float]:
    return 1.0, max(0.0, BALANCE_LO - t), max(0.0, t - BALANCE_HI)


def _solve3(a: list[list[float]], b: list[float]) -> tuple[float, float, float]:
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for i in range(3):
        piv = max(range(i, 3), key=lambda r: abs(m[r][i]))
        m[i], m[piv] = m[piv], m[i]
        if abs(m[i][i]) < 1e-9:
            raise ValueError("degenerate load fit: need a spread of temperatures")
        for r in range(3):
            if r != i:
                f = m[r][i] / m[i][i]
                m[r] = [m[r][c] - f * m[i][c] for c in range(4)]
    return m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]


def fit_degree_day(days: list[dict]) -> Model:
    """Least squares: kwh = base + heating*max(0, lo-T) + cooling*max(0, T-hi)."""
    x = [_features(d["temp_c"]) for d in days]
    y = [d["kwh"] for d in days]
    a = [[sum(r[i] * r[j] for r in x) for j in range(3)] for i in range(3)]
    b = [sum(r[i] * yy for r, yy in zip(x, y)) for i in range(3)]
    base, hs, cs = _solve3(a, b)
    m = Model(base, hs, cs)
    m.rmse = (sum((predict(m, d["temp_c"]) - d["kwh"]) ** 2 for d in days) / len(days)) ** 0.5
    m.mape = mape(m, days)
    return m


def predict(m: Model, temp_c: float) -> float:
    _, h, c = _features(temp_c)
    return max(0.0, m.base_kwh + m.heating_slope * h + m.cooling_slope * c)


def mape(m: Model, days: list[dict]) -> float:
    errs = [abs(predict(m, d["temp_c"]) - d["kwh"]) / d["kwh"] for d in days if d["kwh"] > 0]
    return sum(errs) / len(errs) if errs else 0.0


def predict_profile(m: Model, temp_c: float, hour_shape: list[float]) -> list[float]:
    """Spread the predicted daily kWh over 24 hours using the historical hour shape (kW per hour)."""
    daily = predict(m, temp_c)
    s = sum(hour_shape) or 1.0
    return [daily * w / s for w in hour_shape]


def bucket_days(temp_rows: list[dict], load_rows: list[dict], *, slot_h: float) -> tuple[list[dict], list[float]]:
    """Rows are {t: 'YYYY-MM-DDTHH:MM...', v: number}; load v is mean kW over the slot.
    Returns per-day {d, temp_c, kwh} (days with both signals) and the mean kW by hour of day."""
    day_kwh: dict[str, float] = defaultdict(float)
    day_temp: dict[str, list[float]] = defaultdict(list)
    hsum, hn = [0.0] * 24, [0] * 24
    for r in load_rows:
        day_kwh[r["t"][:10]] += r["v"] * slot_h
        hh = int(r["t"][11:13])
        hsum[hh] += r["v"]
        hn[hh] += 1
    for r in temp_rows:
        day_temp[r["t"][:10]].append(r["v"])
    days = [{"d": d, "temp_c": sum(day_temp[d]) / len(day_temp[d]), "kwh": day_kwh[d]}
            for d in sorted(day_kwh) if day_temp.get(d)]
    return days, [hsum[h] / hn[h] if hn[h] else 0.0 for h in range(24)]
