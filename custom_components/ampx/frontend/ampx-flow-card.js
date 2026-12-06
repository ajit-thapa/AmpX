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
    leaf: "M5 20c-.6-8.8 4.6-15 15-16 .3 10.2-5.6 15.8-15 16Zm0 0 8-8",
    plug: "M9 2v5M15 2v5M6.5 7h11v4a5.5 5.5 0 0 1-11 0V7ZM12 16.5V22",
    car: "M3 16v-3l2-5a2 2 0 0 1 1.9-1.3h10.2A2 2 0 0 1 19 8l2 5v3M3 16h18v2a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H6v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2ZM6.5 13h.01M17.5 13h.01",
  };
  const COL = { solar: "#E9A23B", grid: "#8C93A0", imp: "#E0675A", exp: "#4FA36B", home: "#5B8DEF", batt: "#3FA77A", car: "#9B6BD6" };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = kw => (Math.abs(kw) >= 1 ? `${Math.abs(kw).toFixed(Math.abs(kw) >= 10 ? 0 : 1)} kW` : `${Math.round(Math.abs(kw) * 1000)} W`);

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
      else if (this._map && !this._loading && Date.now() - (this._mapAt || 0) > 90000) this._loadMap(); // refresh rates + day counters
      const now = Date.now();
      if (this._last && now - this._last < 1000) { clearTimeout(this._t); this._t = setTimeout(() => this._paint(), 1000); return; }
      this._last = now;
      this._paint();
    }

    async _loadMap() {
      this._loading = true;
      try {
        const d = await this._hass.callWS({ type: "ampx/overview" });
        const s = d.studio || {}, p = d.profile || {}, day = p.day || {}, en = d.energy || {};
        this._map = { pv: s.pv, grid: s.grid, battery: s.battery, load: p.load, soc: s.soc, ev_soc: s.ev_soc,
          ev_power: [s.ev, (p.charger || {}).power].find(id => id && !/placeholder/.test(id)) || null, // power only, never the kWh counter
          grid_invert: !!s.grid_invert, battery_invert: !!s.battery_invert,
          names: p.names || {}, pv_today: day.pv, solar_fc: (p.solar || {}).today,
          d_pv: day.pv, d_load: day.load, d_import: day.import, d_export: day.export,
          import_rate: en.import_rate, feed_in_rate: en.feed_in_rate, period: en.period,
          battery_kwh: (p.battery || {}).capacity, ev_kwh: (p.ev || {}).capacity };
      } catch (e) {
        this._map = {}; // AmpX not installed: config must name the entities
      }
      this._loading = false;
      this._mapAt = Date.now();
      this._paint();
    }

    /* self-sufficiency (autarky) and self-consumption from today's energy counters */
    _energy() {
      const n = id => this._num(this._opt(id));
      const load = n("d_load"), imp = n("d_import"), pv = n("d_pv"), exp = n("d_export");
      const cl = v => Math.max(0, Math.min(100, v));
      return {
        autarky: load && load > 0 ? cl((load - (imp || 0)) / load * 100) : null,
        selfc: pv && pv > 0 ? cl((pv - (exp || 0)) / pv * 100) : null,
      };
    }
    _rate() { const r = (this._map || {}).import_rate; return Number.isFinite(r) ? r : null; }

    _opt(k) { return this._cfg[k] !== undefined ? this._cfg[k] : (this._map || {})[k]; }
    _kw(id, inv) {
      const st = id && this._hass.states[id];
      if (!st) return null;
      let v = parseFloat(st.state);
      if (!Number.isFinite(v)) return null;
      const u = String(st.attributes.unit_of_measurement || "kW");
      if (/h$/i.test(u)) return null; // energy counter, not power
      if (u === "W") v /= 1000; else if (u === "MW") v *= 1000;
      return inv ? -v : v;
    }
    /** One-line energy status for an at-a-glance chip: what is running the house right now. */
    status() {
      const f = this._flows(), soc = this._num(this._opt("soc")), use = f.home + f.ev;
      const period = (this._hass.states["sensor.ampx_tariff_period"] || {}).state, rate = this._num("sensor.ampx_import_rate");
      if (f.grid > 0.15) {
        const cheap = period === "shoulder";
        return { icon: "plug", color: cheap ? "#C9932B" : COL.imp, kind: cheap ? "grid-cheap" : "grid",
          text: `Grid ${fmt(f.grid)}${rate !== null ? ` · ${Math.round(rate)}c${cheap ? " cheap" : ""}` : ""}` };
      }
      if (f.pv > 0.05 && f.pv >= use - 0.05)
        return { icon: "leaf", color: COL.batt, kind: "solar", text: f.grid < -0.15 ? `Solar · exporting ${fmt(f.grid)}` : "Solar powered" };
      if (f.batt < -0.05)
        return { icon: "batt", color: "#2F9C8F", kind: "battery", text: `On battery${soc !== null ? ` · ${Math.round(soc)}%` : ""}` };
      return { icon: "leaf", color: COL.batt, kind: "self", text: "Self-powered" };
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

      // powerloop look: a dense disc of dots coloured by the dominant source, the
      // whole-home draw in the middle, four curved corner readouts, saved / grid cost.
      const W = 560, H = 470, C = [280, 215];
      const use = f.home + f.ev, en = this._energy(), rate = this._rate();
      const bName = this._cfg.battery_name || names.battery || "Battery", eName = this._cfg.ev_name || names.ev || "Car";
      const dom = f.grid > 0.15 ? "grid" : (f.pv > 0.05 && f.pv >= use - 0.05) ? "pv" : f.batt < -0.05 ? "batt" : "home";
      const dcol = { grid: COL.imp, pv: COL.solar, batt: COL.batt, home: COL.home }[dom];
      let cloudDots = "";
      for (let ring = 0, r = 30; r <= 150; r += 12.4, ring++) {
        const cnt = Math.max(1, Math.round(2 * Math.PI * r / 13));
        for (let i = 0; i < cnt; i++) {
          const a = i / cnt * 2 * Math.PI + ring * 0.35, x = (C[0] + r * Math.cos(a)).toFixed(1), y = (C[1] + r * Math.sin(a)).toFixed(1);
          const dl = ((r - 30) / 120 * 1.6 + (i % 3) * 0.12).toFixed(2);
          cloudDots += `<circle class="pdot" cx="${x}" cy="${y}" r="3" fill="${dcol}" style="animation-delay:${dl}s"/>`;
        }
      }
      const arcD = (r, a0, a1) => { const R = d => d * Math.PI / 180, X = d => (C[0] + r * Math.cos(R(d))).toFixed(1), Y = d => (C[1] + r * Math.sin(R(d))).toFixed(1); const big = Math.abs(a1 - a0) > 180 ? 1 : 0, sw = a1 > a0 ? 1 : 0; return `M${X(a0)},${Y(a0)} A${r},${r} 0 ${big} ${sw} ${X(a1)},${Y(a1)}`; };
      const atext = (id, a0, a1, text, color) => `<path id="${id}" class="parc" d="${arcD(196, a0, a1)}"/><text class="plab" style="fill:${color}"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(text)}</textPath></text>`;
      const n1 = v => Math.abs(v) >= 10 ? Math.round(Math.abs(v)).toString() : Math.abs(v).toFixed(1);
      const pctT = v => v == null ? "—" : Math.round(v) + "%";
      const ssCol = en.autarky == null ? COL.grid : en.autarky > 50 ? COL.exp : COL.imp;
      const scCol = en.selfc == null ? COL.grid : en.selfc > 50 ? COL.exp : COL.imp;
      const money = v => v == null ? "—" : "$" + v.toFixed(2) + "/h";
      const gridCostH = rate != null ? money(Math.max(0, f.grid) * rate / 100) : "—";
      const savedH = rate != null ? money(Math.max(0, use - Math.max(0, f.grid)) * rate / 100) : "—";
      const cloud = `
        <defs><radialGradient id="afc-core"><stop offset="0%" stop-color="var(--bg)" stop-opacity=".92"/><stop offset="62%" stop-color="var(--bg)" stop-opacity=".75"/><stop offset="100%" stop-color="var(--bg)" stop-opacity="0"/></radialGradient></defs>
        ${cloudDots}
        <circle cx="${C[0]}" cy="${C[1]}" r="94" fill="url(#afc-core)"/>
        <text class="pbase" x="${C[0]}" y="${C[1] - 54}">${esc(fmt(f.home))}</text>
        <text class="pbasel" x="${C[0]}" y="${C[1] - 38}">House</text>
        <text class="pbig" x="${C[0]}" y="${C[1] + 8}">${n1(use)}</text>
        <text class="punit" x="${C[0]}" y="${C[1] + 32}">kilowatt</text>
        ${atext("afc-pv", 210, 255, `PV  ${fmt(f.pv)}`, COL.solar)}
        ${atext("afc-bat", -75, -30, `Battery  ${soc !== null ? Math.round(soc) + "%" : fmt(f.batt)}`, COL.batt)}
        ${atext("afc-ss", 165, 120, `Self-sufficiency  ${pctT(en.autarky)}`, ssCol)}
        ${atext("afc-sc", 15, 60, `Self-consumption  ${pctT(en.selfc)}`, scCol)}
        <text class="plab" x="8" y="${C[1] - 4}">Saved</text><text class="psidev" x="8" y="${C[1] + 13}" style="fill:var(--tx)">${savedH}</text>
        <text class="plab" x="552" y="${C[1] - 4}" text-anchor="end">Grid cost</text><text class="psidev" x="552" y="${C[1] + 13}" text-anchor="end" style="fill:${COL.imp}">${gridCostH}</text>
        <g transform="translate(${C[0] - 9},${C[1] + 148})"><path d="M9 0 0 8h2v8h14V8h2z" fill="none" stroke="${COL.home}" stroke-width="1.6"/></g>
        <text class="pbasel" x="${C[0]}" y="${C[1] + 184}">${esc(fmt(use))}${f.ev >= 0.05 ? " · car " + fmt(f.ev) : ""}</text>`;

      // side panel: charge of the home battery and the car, each in its own colour
      const gauge = (name, pct, kwh, color, status) => {
        const p = pct === null ? 0 : Math.max(0, Math.min(pct, 100));
        return `<div class="soc" style="--sc:${color}"><div class="soch"><span class="dot"></span><span class="socn">${esc(name)}</span><span class="socs">${esc(status)}</span></div>
          <div class="socv">${pct === null ? "—" : Math.round(pct)}<small>%</small>${kwh ? `<em>${(p / 100 * kwh).toFixed(1)} / ${Math.round(kwh)} kWh</em>` : ""}</div>
          <div class="cell"><b style="width:${p}%"></b>${[25, 50, 75].map(t => `<i style="left:${t}%"></i>`).join("")}</div></div>`;
      };
      const bStatus = f.batt > 0.05 ? `charging ${fmt(f.batt)}` : f.batt < -0.05 ? `supplying ${fmt(f.batt)}` : "standby";
      const eStatus = f.ev >= 0.05 ? `charging ${fmt(f.ev)}` : "not charging";
      const side = this._cfg.side === false ? "" : `<div class="side">${gauge(bName, soc, this._opt("battery_kwh"), COL.batt, bStatus)}${gauge(eName, evSoc, this._opt("ev_kwh"), COL.car, eStatus)}</div>`;
      const emb = !!this._cfg.embedded;
      this.shadowRoot.innerHTML = `<style>${CSS}</style>
        <ha-card class="${emb ? "emb" : dark ? "dark" : "light"}">
          ${this._cfg.title && !emb ? `<div class="hd"><span>${esc(this._cfg.title)}</span><span class="live"><i></i>Live</span></div>` : ""}
          <div class="wrap${this._cfg.side === false ? (this._cfg.slot ? " slotted" : " solo") : ""}"><svg class="fl" viewBox="0 0 ${W} ${H}" role="img" aria-label="Live energy flow">${cloud}</svg>${side}${this._cfg.slot ? '<slot name="side"></slot>' : ""}</div>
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
ha-card.emb .fl{max-height:470px;margin:0 auto}
.pdot{animation:pdot 2.4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
@keyframes pdot{0%,100%{opacity:.28}50%{opacity:1}}
@media(prefers-reduced-motion:reduce){.pdot{animation:none;opacity:.7}}
.pbig{font-size:46px;font-weight:300;fill:var(--tx);text-anchor:middle;letter-spacing:-.02em}
.punit{font-size:11px;letter-spacing:.2em;fill:var(--mu);text-anchor:middle;text-transform:uppercase}
.pbase{font-size:19px;font-weight:650;fill:var(--home,#5B8DEF);text-anchor:middle}
.pbasel{font-size:11px;fill:var(--mu);text-anchor:middle}
.plab{font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;fill:var(--mu)}
.psidev{font-size:13px;font-weight:700}
.parc{fill:none;stroke:color-mix(in srgb,var(--mu) 28%,transparent);stroke-width:2}
.ln{fill:none;stroke:var(--track);stroke-width:4;stroke-linecap:round}
.ln.on{stroke:color-mix(in srgb,var(--lc) 45%,var(--track))}
.disc{fill:var(--surf);filter:drop-shadow(5px 5px 9px var(--lo)) drop-shadow(-5px -5px 9px var(--hi))}
.ring{fill:none;stroke:color-mix(in srgb,var(--nc) 70%,transparent);stroke-width:2.2}
.ic{fill:none;stroke:var(--nc);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.val{font-size:16px;font-weight:650;fill:var(--tx);text-anchor:middle;letter-spacing:-.02em}
.sub{font-size:10px;fill:var(--mu);text-anchor:middle}
.lab{font-size:12.5px;font-weight:600;fill:var(--mu);text-anchor:middle}
ha-card{container-type:inline-size}
.wrap{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(210px,1fr);gap:18px;align-items:center}
.wrap.solo{grid-template-columns:1fr}
.wrap.slotted{grid-template-columns:minmax(0,1.35fr) minmax(260px,1fr);align-items:stretch;gap:8px}
@container (max-width:720px){.wrap.slotted{grid-template-columns:1fr}}
.side{display:flex;flex-direction:column;gap:14px}
.soc{padding:14px 16px;border-radius:20px;background:var(--surf);box-shadow:4px 4px 10px var(--lo),-4px -4px 10px var(--hi)}
.soch{display:flex;align-items:center;gap:8px;font-size:12.5px}
.dot{width:9px;height:9px;border-radius:50%;background:var(--sc);flex:none}
.socn{font-weight:600;color:var(--tx)}.socs{margin-left:auto;color:var(--mu);font-size:11.5px;white-space:nowrap}
.socv{font-size:34px;font-weight:600;letter-spacing:-.03em;line-height:1.1;margin:6px 0 10px;color:var(--tx)}
.socv small{font-size:16px;color:var(--mu);margin-left:2px}.socv em{display:block;font-style:normal;font-size:11.5px;font-weight:400;letter-spacing:0;color:var(--mu)}
.cell{position:relative;height:14px;border-radius:8px;background:var(--track);overflow:hidden;box-shadow:inset 2px 2px 5px var(--lo)}
.cell b{display:block;height:100%;border-radius:8px;background:linear-gradient(90deg,color-mix(in srgb,var(--sc) 75%,#000 0%),color-mix(in srgb,var(--sc) 55%,#fff));transition:width .8s}
.cell i{position:absolute;top:3px;bottom:3px;width:1px;background:color-mix(in srgb,var(--tx) 14%,transparent)}
@container (max-width:640px){.wrap{grid-template-columns:1fr}.side{flex-direction:row}.soc{flex:1;min-width:0;padding:12px}.socv{font-size:28px}.soch{flex-wrap:wrap}.socs{margin-left:0;width:100%;white-space:normal}}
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
      card.setConfig({ embedded: true });
      slot.appendChild(card);
      body.parentNode.insertBefore(slot, body);
    }
    /* per-house overrides from the gear (AmpX ui prefs, tile "flow") win over the card config and AmpX defaults */
    const evkw = typeof aura.tcfg === "function" ? (aura.tcfg("charge") || {}).ev_kw : null;
    const saved = Object.assign({}, (aura.uiPrefs || {}).flow || {});
    delete saved.hide;
    ["grid_invert", "battery_invert"].forEach(k => { if (k in saved) saved[k] = !!Number(saved[k]); });
    const cfg = { ...(evkw ? { ev_power: evkw } : {}), ...(flow && typeof flow === "object" ? flow : {}), ...saved, embedded: true, ...(aura.localName === "ampx-home" ? { side: false, slot: true } : {}) };
    const sig = JSON.stringify(cfg), card = slot.querySelector("ampx-flow-card");
    if (slot.__cfg !== sig) { card.setConfig(cfg); slot.__cfg = sig; }
    card.hass = aura._hass;
    if (typeof aura.placeNow === "function") aura.placeNow();
  };
  /* Home screen: one energy chip in front of aura's own chips (leaf = solar or self-powered,
   * battery = running on the battery, plug = importing; amber in the cheap window, orange otherwise).
   * Turn off with `energy_page: {status: false}`. */
  const statusChip = aura => {
    const ep = aura.config && (aura.config.energy_page || aura.config.energy) || {};
    const summary = aura.shadowRoot && aura.shadowRoot.querySelector("#summary");
    if (ep.status === false || !summary || !aura._hass) return;
    const old = summary.querySelector(".ampx-eco");
    if (!summary.querySelector(".state-chip:not(.ampx-eco)")) { if (old) old.remove(); return; } // an event text is showing
    if (!aura.__ampxProbe) {
      aura.__ampxProbe = document.createElement("ampx-flow-card");
      aura.__ampxProbe.setConfig({ ...(ep.flow && typeof ep.flow === "object" ? ep.flow : {}), embedded: true });
    }
    const probe = aura.__ampxProbe;
    probe.hass = aura._hass;
    if (!probe._map) return; // AmpX mapping still loading
    const st = probe.status(), chip = old || document.createElement("span");
    chip.className = "state-chip ampx-eco";
    chip.title = "Home energy (AmpX)";
    chip.dataset.kind = st.kind;
    chip.style.cssText = `color:${st.color};box-shadow:inset 0 0 0 1px color-mix(in srgb,${st.color} 45%,transparent),var(--raised-xs,none);font-weight:600`;
    chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="${st.color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:${st.color}"><path d="${ICON[st.icon]}"/></svg>${esc(st.text)}`;
    if (!old) summary.insertBefore(chip, summary.firstChild);
  };
  const wrap = (proto, name, after) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    proto[name] = function (...args) {
      const out = original.apply(this, args);
      try { after(this); } catch (err) { console.warn(`AmpX in aura-domu (${name}):`, err); }
      return out;
    };
  };
  for (const tag of ["aura-domu", "ampx-home"]) // the original card and AmpX's own version of it
    customElements.whenDefined(tag).then(() => {
      const proto = customElements.get(tag).prototype;
      if (proto.__ampxFlow) return;
      proto.__ampxFlow = true;
      wrap(proto, "renderEnergy", mountInAura);
      wrap(proto, "renderStage", statusChip);
    });
  window.customCards = window.customCards || [];
  window.customCards.push({ type: "ampx-flow-card", name: "AmpX energy flow", description: "Live solar, grid, battery and car flow around the home (works with AmpX or any power sensors).", preview: true });
})();
