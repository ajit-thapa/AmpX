"""Consumption feature: keep the seeded daily load history, fit the house-needs model on demand."""

from __future__ import annotations

from typing import Any

from . import consumption_analysis, load_model
from .feature import Feature

KEEP_DAYS = 180
MIN_DAYS = 14


class Consumption(Feature):
    name = "consumption"

    def __init__(self, brain) -> None:
        super().__init__(brain)
        self.days: dict[str, dict[str, float]] = {}  # YYYY-MM-DD -> {temp_c, kwh}
        self.hour_shape: list[float] = [0.0] * 24

    def load(self, data) -> None:
        data = data or {}
        self.days = data.get("days", {}) or {}
        self.hour_shape = data.get("hour_shape") or [0.0] * 24

    def dump(self) -> dict[str, Any]:
        keys = sorted(self.days)[-KEEP_DAYS:]
        return {"days": {k: self.days[k] for k in keys}, "hour_shape": self.hour_shape}

    def seed(self, temp_rows: list[dict], load_rows: list[dict], *, slot_h: float) -> int:
        """Merge recorder rows ({t, v}) into the history. Returns the number of days held."""
        days, shape = load_model.bucket_days(temp_rows, load_rows, slot_h=slot_h)
        for d in days:
            self.days[d["d"]] = {"temp_c": round(d["temp_c"], 2), "kwh": round(d["kwh"], 2)}
        if any(shape):
            self.hour_shape = [round(x, 4) for x in shape]
        return len(self.days)

    def _series(self) -> list[dict[str, float]]:
        return [self.days[k] for k in sorted(self.days)]

    def model(self) -> load_model.Model | None:
        series = self._series()
        if len(series) < MIN_DAYS:
            return None
        try:
            return load_model.fit_degree_day(series)
        except ValueError:
            return None

    def report(self, now_temp: float) -> dict[str, Any] | None:
        model = self.model()
        if model is None:
            return None
        series = self._series()
        recent = series[-30:]
        last_month = sum(d["kwh"] for d in recent) / len(recent)
        out = consumption_analysis.report(series, model, now_temp, last_month)
        out["days"] = len(series)
        return out
