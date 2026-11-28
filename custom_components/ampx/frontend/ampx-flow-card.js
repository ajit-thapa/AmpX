/* AmpX energy flow card — live solar / grid / battery / car flow around the home.
 *
 *   type: custom:ampx-flow-card
 *   # everything below is optional; by default it reads AmpX's own sensor mapping
 *   title: Energy flow
 *   ev_power: sensor.tesla_wall_connector_total_power
 *   pv: sensor.x  grid: sensor.x  battery: sensor.x  load: sensor.x  soc: sensor.x  ev_soc: sensor.x
 *   grid_invert: false   battery_invert: true     # battery +charging, grid +import after inversion
 *   theme: auto | light | dark
 *
 * Built to sit next to the aura-domu card: soft surfaces, Inter Tight, no frame of its own.
 */
(() => {
  if (customElements.get("ampx-flow-card")) return;

  const ICON = {
    sun: "M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z",
    grid: "M8 2 5 22M16 2l3 20M6.5 9h11M5.6 15h12.8M8 2h8M12 2v20",
    home: "M3 11 12 3l9 8M5 10v10h14V10M10 20v-6h4v6",
    batt: "M7 4h10a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM10 2h4M13 8l-3 5h4l-3 5",
    car: "M3 16v-3l2-5a2 2 0 0 1 1.9-1.3h10.2A2 2 0 0 1 19 8l2 5v3M3 16h18v2a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H6v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2ZM6.5 13h.01M17.5 13h.01",
  };
  const COL = { solar: "#E9A23B", grid: "#8C93A0", imp: "#E0675A", exp: "#4FA36B", home: "#5B8DEF", batt: "#3FA77A", car: "#9B6BD6" };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = kw => (Math.abs(kw) >= 1 ? `${Math.abs(kw).toFixed(2)} kW` : `${Math.round(Math.abs(kw) * 1000)} W`);

  class AmpxFlowCard extends HTMLElement {
    setConfig(config) {
      this._cfg = { title: "Energy flow", theme: "auto", ...(config || {}) };
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this._sig = null;
    }
    static getStubConfig() { return { title: "Energy flow" }; }
    getCardSize() { return 6; }
    getGridOptions() { return { columns: 12, rows: 6, min_rows: 5 }; }

    set hass(hass) {
      this._hass = hass;
      if (!this._map && !this._loading) this._loadMap();
      const now = Date.now();
      if (this._last && now - this._last < 1000) { clearTimeout(this._t); this._t = setTimeout(() => this._paint(), 1000); return; }
      this._last = now;
      this._paint();
    }

    async _loadMap() {
      this._loading = true;
      try {
        const d = await this._hass.callWS({ type: "ampx/overview" });
        const s = d.studio || {}, p = d.profile || {};
        this._map = { pv: s.pv, grid: s.grid, battery: s.battery, load: p.load, soc: s.soc, ev_soc: s.ev_soc,
          ev_power: s.ev && !/placeholder/.test(s.ev) ? s.ev : (p.charger || {}).energy,
          grid_invert: !!s.grid_invert, battery_invert: !!s.battery_invert,
          names: p.names || {}, pv_today: (p.day || {}).pv, solar_fc: (p.solar || {}).today };
      } catch (e) {
        this._map = {}; // AmpX not installed: config must name the entities
      }
      this._loading = false;
      this._paint();
    }

    _opt(k) { return this._cfg[k] !== undefined ? this._cfg[k] : (this._map || {})[k]; }
    _kw(id, inv) {
      const st = id && this._hass.states[id];
      if (!st) return null;
      let v = parseFloat(st.state);
      if (!Number.isFinite(v)) return null;
      const u = String(st.attributes.unit_of_measurement || "kW");
      if (u === "W") v /= 1000; else if (u === "MW") v *= 1000;
      return inv ? -v : v;
    }
    _num(id) { const st = id && this._hass.states[id]; const v = st ? parseFloat(st.state) : NaN; return Number.isFinite(v) ? v : null; }

    _flows() {
      const pv = Math.max(this._kw(this._opt("pv")) ?? 0, 0);
      const grid = this._kw(this._opt("grid"), this._opt("grid_invert")) ?? 0;   // + import
      const batt = this._kw(this._opt("battery"), this._opt("battery_invert")) ?? 0; // + charging
      const ev = Math.max(this._kw(this._opt("ev_power")) ?? 0, 0);
      const loadSensor = this._kw(this._opt("load"));
      const load = Math.max(loadSensor ?? (pv + grid - batt), 0);
      return { pv, grid, batt, ev, home: Math.max(load - ev, 0) };
    }

    _dark() {
      const t = this._cfg.theme;
      if (t === "dark") return true;
      if (t === "light") return false;
      return !!(this._hass.themes && this._hass.themes.darkMode);
    }

    _paint() {
      if (!this._hass || !this.shadowRoot) return;
      const f = this._flows(), soc = this._num(this._opt("soc")), evSoc = this._num(this._opt("ev_soc"));
      const pvToday = this._num(this._opt("pv_today"));
      const names = (this._map || {}).names || {};
      const dark = this._dark();
      const sig = JSON.stringify([f, soc, evSoc, pvToday, dark, !!this._cfg.embedded]);
      if (sig === this._sig) return;
      this._sig = sig;

      // star layout around the home; dots travel in the direction energy moves
      const W = 600, H = 440, C = [300, 222], P = { solar: [300, 80], grid: [84, 222], batt: [516, 222], car: [300, 364] };
      const link = (from, to, kw, color, key) => {
        const on = Math.abs(kw) >= 0.05, [x1, y1] = from, [x2, y2] = to;
        const d = `M${x1} ${y1} L${x2} ${y2}`, dur = Math.max(0.6, 3.2 - Math.min(Math.abs(kw), 8) * 0.32).toFixed(2);
        const dots = on ? [0, 1, 2].map(i => `<circle r="4.5" fill="${color}"><animateMotion dur="${dur}s" begin="-${(i * dur / 3).toFixed(2)}s" repeatCount="indefinite" path="${d}"/></circle>`).join("") : "";
        return `<path d="${d}" class="ln ${on ? "on" : ""}" style="--lc:${color}"/>${dots}<title>${esc(key)}</title>`;
      };
      const node = ([x, y], ic, color, label, value, sub, big, labelAt = "below") => {
        const r = big ? 58 : 48, ly = labelAt === "above" ? y - r - 9 : y + r + 18;
        return `<g class="nd" style="--nc:${color}"><circle cx="${x}" cy="${y}" r="${r}" class="disc"/>
          <circle cx="${x}" cy="${y}" r="${r}" class="ring"/>
          <svg x="${x - 11}" y="${y - r + 12}" width="22" height="22" viewBox="0 0 24 24" class="ic"><path d="${ICON[ic]}"/></svg>
          <text x="${x}" y="${y + 6}" class="val">${esc(value)}</text>
          <text x="${x}" y="${y + 22}" class="sub">${esc(sub)}</text>
          ${label ? `<text x="${x}" y="${ly}" class="lab">${esc(label)}</text>` : ""}</g>`;
      };

      const gridCol = f.grid > 0.05 ? COL.imp : f.grid < -0.05 ? COL.exp : COL.grid;
      const lines =
        link(P.solar, C, f.pv, COL.solar, "solar") +
        (f.grid >= 0 ? link(P.grid, C, f.grid, gridCol, "grid") : link(C, P.grid, -f.grid, gridCol, "grid")) +
        (f.batt <= 0 ? link(P.batt, C, -f.batt, COL.batt, "battery") : link(C, P.batt, f.batt, COL.batt, "battery")) +
        link(C, P.car, f.ev, COL.car, "car");
      const nodes =
        node(P.solar, "sun", COL.solar, "Solar", fmt(f.pv), pvToday !== null ? `${pvToday.toFixed(1)} kWh today` : "", false, "above") +
        node(P.grid, "grid", gridCol, "Grid", fmt(f.grid), f.grid > 0.05 ? "importing" : f.grid < -0.05 ? "exporting" : "idle", false) +
        node(P.batt, "batt", COL.batt, names.battery || "Battery", soc !== null ? `${Math.round(soc)}%` : fmt(f.batt),
          f.batt > 0.05 ? `charging ${fmt(f.batt)}` : f.batt < -0.05 ? `giving ${fmt(f.batt)}` : "standby", false) +
        node(P.car, "car", COL.car, names.ev || "Car", f.ev >= 0.05 ? fmt(f.ev) : evSoc !== null ? `${Math.round(evSoc)}%` : "—",
          f.ev >= 0.05 ? (evSoc !== null ? `charging · ${Math.round(evSoc)}%` : "charging") : "not charging", false) +
        node(C, "home", COL.home, "", fmt(f.home), f.pv > 0.05 ? `${Math.min(100, Math.round((f.pv / Math.max(f.home + f.ev, 0.01)) * 100))}% solar` : "", true);

      const socBar = soc !== null ? `<div class="bar"><span>Battery</span><i><b style="width:${Math.max(0, Math.min(soc, 100))}%"></b></i><span>${Math.round(soc)}%</span></div>` : "";
      const emb = !!this._cfg.embedded;
      this.shadowRoot.innerHTML = `<style>${CSS}</style>
        <ha-card class="${emb ? "emb" : dark ? "dark" : "light"}">
          ${this._cfg.title && !emb ? `<div class="hd"><span>${esc(this._cfg.title)}</span><span class="live"><i></i>Live</span></div>` : ""}
          <svg class="fl" viewBox="0 0 ${W} ${H}" role="img" aria-label="Live energy flow">${lines}${nodes}</svg>
          ${socBar}
        </ha-card>`;
    }
  }

  const CSS = `
:host{display:block}
ha-card{display:block}
ha-card{--bg:#E9ECF1;--surf:#EEF1F5;--hi:#FFFFFF;--lo:#C9CED8;--tx:#1E2229;--mu:#6B7280;--track:#D6DAE2;
  background:var(--bg);color:var(--tx);border:none;border-radius:28px;padding:20px 22px 18px;
  box-shadow:9px 9px 22px var(--lo),-9px -9px 22px var(--hi);font-family:"Inter Tight","Inter",system-ui,sans-serif;overflow:hidden}
ha-card.dark{--bg:#1C1F26;--surf:#20242C;--hi:#262B34;--lo:#121419;--tx:#ECEEF2;--mu:#99A0AD;--track:#2C313B}
/* inside aura-domu: its own palette and light reach us as inherited custom properties */
ha-card.emb{--bg:transparent;--surf:var(--high,#EEF1F5);--hi:var(--lift,#fff);--lo:var(--drop,#C9CED8);--tx:var(--ink,#1E2229);--mu:var(--muted,#6B7280);--track:var(--low,#D6DAE2);
  background:var(--convex,#E9ECF1);border:1px solid var(--edge,transparent);box-shadow:var(--raised,none);border-radius:26px;padding:12px 18px 16px}
.hd{display:flex;justify-content:space-between;align-items:center;font-size:17px;font-weight:600;letter-spacing:-.01em;margin-bottom:4px}
.live{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--mu)}
.live i{width:7px;height:7px;border-radius:50%;background:#3FA77A;animation:bl 1.6s ease-in-out infinite}
@keyframes bl{50%{opacity:.3}}
.fl{width:100%;height:auto;display:block}
ha-card.emb .fl{max-height:440px;margin:0 auto}
.ln{fill:none;stroke:var(--track);stroke-width:4;stroke-linecap:round}
.ln.on{stroke:color-mix(in srgb,var(--lc) 45%,var(--track))}
.disc{fill:var(--surf);filter:drop-shadow(5px 5px 9px var(--lo)) drop-shadow(-5px -5px 9px var(--hi))}
.ring{fill:none;stroke:color-mix(in srgb,var(--nc) 70%,transparent);stroke-width:2.2}
.ic{fill:none;stroke:var(--nc);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.val{font-size:16px;font-weight:650;fill:var(--tx);text-anchor:middle;letter-spacing:-.02em}
.sub{font-size:10px;fill:var(--mu);text-anchor:middle}
.lab{font-size:12.5px;font-weight:600;fill:var(--mu);text-anchor:middle}
.bar{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center;font-size:12.5px;color:var(--mu);margin-top:4px}
.bar i{display:block;height:8px;border-radius:5px;background:var(--track);overflow:hidden;box-shadow:inset 2px 2px 4px var(--lo)}
.bar b{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,#3FA77A,#7CCB9C);transition:width .8s}
@media (prefers-reduced-motion:reduce){animateMotion{display:none}}`;

  customElements.define("ampx-flow-card", AmpxFlowCard);

  /* aura-domu bridge: put the flow at the top of aura's Energy tab.
   * aura draws #energy-body with setHTML on each refresh; the flow lives in its own slot just above it,
   * so aura never overwrites it. Turn off with `energy_page: {flow: false}`; entity overrides go in
   * `energy_page.flow: {...}` with the same keys as the card. */
  const mountInAura = aura => {
    const flow = (aura.config && (aura.config.energy_page || aura.config.energy) || {}).flow;
    const root = aura.shadowRoot, body = root && root.querySelector("#energy-body");
    if (flow === false || !body || !aura._hass) return;
    let slot = root.querySelector("#ampx-flow-slot");
    if (!slot) {
      slot = document.createElement("section");
      slot.id = "ampx-flow-slot";
      slot.className = "block";
      slot.innerHTML = `<div class="block-head"><h2><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>Energy flow</h2><span class="count">live</span></div>`;
      const card = document.createElement("ampx-flow-card");
      card.setConfig({ ...(flow && typeof flow === "object" ? flow : {}), embedded: true });
      slot.appendChild(card);
      body.parentNode.insertBefore(slot, body);
    }
    slot.querySelector("ampx-flow-card").hass = aura._hass;
  };
  customElements.whenDefined("aura-domu").then(() => {
    const proto = customElements.get("aura-domu").prototype;
    if (proto.__ampxFlow || typeof proto.renderEnergy !== "function") return;
    proto.__ampxFlow = true;
    const original = proto.renderEnergy;
    proto.renderEnergy = function (...args) {
      const out = original.apply(this, args);
      try { mountInAura(this); } catch (err) { console.warn("AmpX flow in aura-domu:", err); }
      return out;
    };
  });
  window.customCards = window.customCards || [];
  window.customCards.push({ type: "ampx-flow-card", name: "AmpX energy flow", description: "Live solar, grid, battery and car flow around the home (works with AmpX or any power sensors).", preview: true });
})();
