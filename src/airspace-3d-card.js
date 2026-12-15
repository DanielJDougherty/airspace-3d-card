import { createScene, HTML, CSS } from './scene.js';
import { loadDEM, flatDEM, DEFAULT_TERRAIN_URL } from './terrain.js';

const VERSION = '0.1.4';
const UNIT = { mi: 1609.344, km: 1000, nm: 1852 };
const AREA_KEY = 'airspace-3d-card.area';
const RING_STYLE = [{ c: '#ffb547', o: 0.55 }, { c: '#5fe3cf', o: 0.35 }, { c: '#5fe3cf', o: 0.28 }];

class Airspace3DCard extends HTMLElement {
  static getStubConfig() { return { entity: 'sensor.flightradar24_current_in_area' }; }
  static getConfigElement() { return undefined; }

  setConfig(c) {
    if (!c) throw new Error('Invalid configuration');
    const unit = c.ring_unit || 'mi';
    if (!UNIT[unit]) throw new Error('ring_unit must be mi, km or nm');
    const cfg = {
      entity: c.entity || 'sensor.flightradar24_current_in_area',
      title: c.title ?? 'Airspace',
      latitude: c.latitude, longitude: c.longitude,
      radius_km: Math.min(80, Math.max(5, +c.radius_km || 24)),
      radius_wide_km: c.radius_wide_km === false || c.radius_wide_km === 0 ? 0 : Math.min(80, Math.max(5, +c.radius_wide_km || 40)),
      grid_m: Math.min(1000, Math.max(50, +c.grid_m || 200)),
      height: c.height,
      rings: Array.isArray(c.rings) ? c.rings.map(Number).filter(x => x > 0) : [3, 5, 10],
      ring_unit: unit,
      places: Array.isArray(c.places) ? c.places.filter(p => p && p.name && isFinite(+p.lat) && isFinite(+p.lon)) : [],
      home_label: c.home_label ?? 'Home',
      exaggeration: [1, 2, 3].includes(+c.exaggeration) ? +c.exaggeration : 0,
      terrain_style: c.terrain_style === 'grid' ? 'grid' : 'contour',
      view: ['orbit', 'top', 'house'].includes(c.view) ? c.view : 'orbit',
      auto_rotate: c.auto_rotate !== false,
      eye_height_ft: +c.eye_height_ft || 400,
      contour_interval_ft: +c.contour_interval_ft || 0,
      contour_index_every: Math.max(0, +c.contour_index_every || 0),
      terrain_url: c.terrain_url || DEFAULT_TERRAIN_URL,
      terrain_zoom: +c.terrain_zoom || undefined,
      ticker: c.ticker === false ? 0 : Math.min(20, Math.max(0, c.ticker === undefined || c.ticker === true ? 5 : +c.ticker || 0)),
      demo: !!c.demo
    };
    const old = this._cfg; this._cfg = cfg;
    if (old && JSON.stringify(old) !== JSON.stringify(cfg)) this._rebuild();
    else this._applyHeight();
  }

  set hass(h) {
    this._hass = h;
    if (this._sc) return this._feed();
    if (this._building) return;
    const k = `${h?.config?.latitude},${h?.config?.longitude}`;
    if (this._failed && this._failed === k) return;
    this._build();
  }
  get hass() { return this._hass; }
  set isPanel(v) { this._panel = !!v; this._applyHeight(); }
  set layout(v) { if (v === 'panel') this._panel = true; this._grid = v === 'grid'; this.toggleAttribute('grid', this._grid); this._applyHeight(); }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: 'full', rows: 8, min_rows: 5 }; }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' }).innerHTML = `<style>${CSS}</style><ha-card class="wrap">${HTML}</ha-card>`;
      this._wrap = this.shadowRoot.querySelector('.wrap');
    }
    this._applyHeight();
    this._ro ||= new ResizeObserver(() => this._sc?.resize());
    this._ro.observe(this._wrap);
    this._io ||= new IntersectionObserver(es => { this._visible = es.some(e => e.isIntersecting); this._run(); });
    this._io.observe(this);
    this._vis ||= () => this._run();
    document.addEventListener('visibilitychange', this._vis);
    this._connected = true; clearTimeout(this._kill);
    for (let n = this; n; n = n.parentNode || n.host) if (n.localName === 'hui-panel-view') { this._panel = true; break; }
    this._applyHeight();
    if (this._hass && !this._sc && !this._building) this._build();
    this._run();
  }
  disconnectedCallback() {
    this._connected = false;
    this._ro?.disconnect(); this._io?.disconnect();
    document.removeEventListener('visibilitychange', this._vis);
    this._sc?.stop();
    this._kill = setTimeout(() => { if (!this._connected) this._teardown(); }, 3000);
  }
  _teardown() { this._failed = null; this._gen = (this._gen || 0) + 1; this._sc?.dispose(); this._sc = null; this._building = false; this._stamp = ''; }

  _hasArea() { const c = this._cfg; return !!c && c.radius_wide_km > c.radius_km; }
  _area() {
    if (!this._hasArea()) return 'small';
    let v = null; try { v = localStorage.getItem(AREA_KEY); } catch { }
    if (v === 'small' || v === 'wide') return v;
    return window.innerWidth >= 800 ? 'wide' : 'small';
  }
  _setArea(v) {
    try { localStorage.setItem(AREA_KEY, v); } catch { }
    this._keep = this._sc?.getState?.() || null;
    this._rebuild();
  }

  _run() { if (!this._sc || window.__A3D_TEST) return; (this._connected && this._visible !== false && !document.hidden) ? this._sc.start() : this._sc.stop(); }

  _applyHeight() {
    if (!this._wrap || !this._cfg) return;
    const h = this._cfg.height || (this._grid ? '100%' : this._panel ? 'calc(100vh - var(--header-height, 56px) - env(safe-area-inset-top, 0px))' : '');
    if (h) this._wrap.style.setProperty('--a3d-height', h); else this._wrap.style.removeProperty('--a3d-height');
    this._wrap.classList.toggle('panel', !!this._panel);
  }

  _status(s, t) { const el = this.shadowRoot?.querySelector('.status'); if (!el) return; el.dataset.state = s; el.querySelector('.status-text').textContent = t; }

  async _build() {
    if (!this._cfg || !this._hass || !this.shadowRoot) return;
    this._building = true;
    const c = this._cfg, gen = (this._gen = (this._gen || 0) + 1);
    const hc = this._hass.config || {}, hk = `${hc.latitude},${hc.longitude}`;
    const own = c.latitude !== undefined && c.longitude !== undefined && c.latitude !== null && c.longitude !== null && isFinite(+c.latitude) && isFinite(+c.longitude);
    const lat0 = own ? +c.latitude : +hc.latitude, lon0 = own ? +c.longitude : +hc.longitude;
    this._wrap.innerHTML = HTML;
    this.shadowRoot.querySelector('h1').textContent = c.title;
    const unset = !own && (hc.latitude === undefined || hc.latitude === null || hc.longitude === undefined || hc.longitude === null || (lat0 === 0 && lon0 === 0));
    if (unset || !isFinite(lat0) || !isFinite(lon0) || Math.abs(lat0) > 85 || Math.abs(lon0) > 180) {
      this._status('error', unset ? 'Home location is not set in Home Assistant. Set it in Settings > System > General, or add latitude and longitude to the card.' : 'Location is not valid. Check latitude and longitude in the card.');
      this._failed = hk; this._building = false; return;
    }
    this._failed = null;
    const area = this._area(), half = (area === 'wide' ? c.radius_wide_km : c.radius_km) * 1000;
    const keep = this._keep || {}; this._keep = null;
    let t, note = '';
    this._status('wait', 'Loading terrain');
    try {
      t = await loadDEM({ lat0, lon0, half, step: c.grid_m, url: c.terrain_url, zoom: c.terrain_zoom, onProgress: (d, n) => this._status('wait', `Loading terrain ${d}/${n}`) });
    } catch (e) {
      t = flatDEM(half, c.grid_m); note = 'Terrain download failed (' + (e.message || e) + ') · flat terrain';
    }
    if (gen !== this._gen) return;
    const UM = UNIT[c.ring_unit];
    const rings = c.rings.slice(0, 6).map((r, k) => ({ r: r * UM, t: `${r} ${c.ring_unit.toUpperCase()}`, ...RING_STYLE[Math.min(k, 2)] }));
    try {
      this._sc = createScene(this._wrap, {
        ...t, lat0, lon0, title: c.title, rings, places: c.places, homeLabel: c.home_label, exaggeration: keep.exaggeration || c.exaggeration,
        terrainStyle: keep.terrainStyle || c.terrain_style, view: keep.view || c.view, autoRotate: c.auto_rotate, rotate: keep.rotating, eyeHeightM: c.eye_height_ft * 0.3048,
        showTags: keep.showTags, selectId: keep.selectId, viewHalf: c.radius_km * 1000,
        area: this._hasArea() ? { small: c.radius_km * 1000, wide: c.radius_wide_km * 1000, current: area, onChange: v => this._setArea(v) } : null,
        contourIntervalFt: c.contour_interval_ft, contourIndexEvery: c.contour_index_every, distUnit: c.ring_unit, ticker: c.ticker, preserve: !!window.__A3D_TEST
      });
    } catch (e) {
      this._status('error', 'WebGL failed: ' + (e.message || e)); this._failed = hk; this._building = false; return;
    }
    this._building = false; this._stamp = '';
    this._note = note;
    const cr = this.shadowRoot.querySelector('.credit'); if (cr) cr.hidden = !!t.flat || c.terrain_url !== DEFAULT_TERRAIN_URL;
    this._feed();
    this._run();
  }

  _rebuild() { this._teardown(); if (this._hass && this.shadowRoot) this._build(); }

  _feed() {
    const sc = this._sc; if (!sc) return;
    const c = this._cfg;
    if (c.demo) { if (sc.source !== 'demo') sc.startDemo(this._note || 'Demo traffic'); return; }
    const st = this._hass?.states?.[c.entity];
    const flights = st?.attributes?.flights;
    if (!st || !Array.isArray(flights)) {
      if (sc.source !== 'live') sc.startDemo((this._note ? this._note + ' · ' : '') + (st ? `${c.entity} has no flights attribute` : `${c.entity} not found`) + ' · demo traffic');
      else sc.setStatus('stale', 'Sensor unavailable · showing last fix');
      return;
    }
    if (st.last_updated === this._stamp) return;
    this._stamp = st.last_updated;
    sc.live(flights, Date.parse(st.last_updated) || Date.now(), 'Home Assistant');
    if (this._note) sc.setStatus('error', this._note + ' · traffic is live');
  }
}

if (!customElements.get('airspace-3d-card')) {
  customElements.define('airspace-3d-card', Airspace3DCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'airspace-3d-card', name: 'Airspace 3D Card', description: 'Live aircraft over 3D vector terrain around your home', preview: false, documentationURL: 'https://github.com/Eastyuk/airspace-3d-card' });
  console.info(`%c AIRSPACE-3D-CARD %c ${VERSION} `, 'color:#071012;background:#5fe3cf;font-weight:700', 'color:#5fe3cf;background:#071012');
}
