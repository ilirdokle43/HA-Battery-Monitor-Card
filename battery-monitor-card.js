/**
 * HA Battery Monitor Card
 * -----------------------
 * Two Lovelace cards in one bundle, sharing one discovery engine:
 *
 *   custom:battery-monitor-card       the full battery-maintenance page -
 *                                     a summary strip, a "needs attention"
 *                                     list, a tablet fleet section, an
 *                                     area-grouped breakdown, a full inventory
 *   custom:battery-monitor-mini-card  one of those summary tiles on its own,
 *                                     for a main dashboard
 *
 * Both go through `discoverShared()` and `summarise()`, so a mini tile and the
 * full dashboard cannot disagree about what counts as critical or low.
 *
 * Everything is discovered at render time from Home Assistant's own
 * registries, which the frontend already keeps in memory:
 *
 *   hass.states    -> which entities report a battery percentage
 *   hass.entities  -> which device each entity belongs to, and its area override
 *   hass.devices   -> the physical device, its name and its area
 *   hass.areas     -> the area name
 *
 * There is no entity list to maintain: any new sensor with
 * `device_class: battery` shows up on its own. Nothing in this file names a
 * specific device, entity or room - the only per-install knobs (exclusions,
 * tablet stay-on helpers) come from the card's YAML config.
 *
 * Layout is CSS-driven. The host is a container-query context, so every
 * section reflows off the width the card is actually given rather than the
 * viewport: the same card works in a 300px phone column and a 1400px desktop
 * section.
 *
 * No build step. Plain custom element + Shadow DOM.
 *
 * @version 2026.8.28
 * @license MIT
 */

(function () {
  'use strict';

  const CARD_VERSION = '2026.8.28';

  /* ------------------------------------------------------------------ *
   * Thresholds
   *
   * The only place these numbers live. Bands are inclusive upper bounds on
   * the battery percentage:
   *
   *   <= critical  red      "replace this now"
   *   <= warn      orange   "replace this soon"
   *   <= low       amber    "keep an eye on it"
   *   >  low       neutral  healthy, deliberately not coloured
   *
   * A card config can override any of them:  thresholds: {critical: 15}
   * ------------------------------------------------------------------ */
  const DEFAULT_THRESHOLDS = { critical: 8, warn: 13, low: 18 };

  const DEFAULT_SECTIONS = ['summary', 'attention', 'tablets', 'areas', 'all'];

  // A mini tile navigates somewhere only when the config says where: there is
  // no dashboard path that is right for every install.
  const DEFAULT_MINI_PATH = null;

  // States that mean "no usable reading".
  const NO_READING = new Set(['unavailable', 'unknown', 'none', '']);

  // Companion states that genuinely mean "power is going in". Deliberately
  // narrow: Zigbee2MQTT's `*_battery_state` reports high/medium/low, which is a
  // level descriptor and must never be read as charging.
  const CHARGING_STATES = new Set(['charging', 'full', 'plugged', 'plugged_in']);

  /* ------------------------------------------------------------------ *
   * Icons
   *
   * Mirrors Home Assistant's own battery icon logic (frontend
   * `battery_icon.ts`) rather than re-inventing a ladder of thresholds, so
   * the glyphs match what the rest of the dashboard shows.
   * ------------------------------------------------------------------ */
  function batteryIcon(level, charging) {
    if (level === null || !isFinite(level)) {
      return charging ? 'mdi:battery-charging' : 'mdi:battery-unknown';
    }
    const rounded = Math.round(Math.max(0, Math.min(100, level)) / 10) * 10;
    if (charging) {
      return level >= 10 ? 'mdi:battery-charging-' + rounded : 'mdi:battery-charging-outline';
    }
    if (level <= 5) return 'mdi:battery-alert-variant-outline';
    if (rounded >= 100) return 'mdi:battery';
    return 'mdi:battery-' + rounded;
  }

  /* ------------------------------------------------------------------ *
   * Discovery
   * ------------------------------------------------------------------ */

  /** A battery device is anything reporting a percentage with device_class battery. */
  function isBatteryEntity(stateObj) {
    if (!stateObj || !stateObj.entity_id.startsWith('sensor.')) return false;
    const a = stateObj.attributes || {};
    if (a.device_class !== 'battery') return false;
    // A battery *level*, not a battery voltage or a stored-energy figure.
    return a.unit_of_measurement === '%' || a.unit_of_measurement === undefined;
  }

  function toRegex(list) {
    return (list || []).map((p) => (p instanceof RegExp ? p : new RegExp(p)));
  }

  function numeric(state) {
    const n = parseFloat(state);
    return isFinite(n) ? n : null;
  }

  /**
   * Reduces the whole install to one row per physical device.
   *
   * Several entities can describe the same battery (percentage, voltage, a
   * `battery_low` boolean, a charging flag). They are joined through the
   * device registry: one device -> one row, with the extras attached as
   * secondary information.
   */
  function deviceIndex(entities) {
    // Every entity of a device, indexed once so companion lookups are O(1).
    const byDevice = new Map();
    for (const id in entities) {
      const did = entities[id].device_id;
      if (!did) continue;
      if (!byDevice.has(did)) byDevice.set(did, []);
      byDevice.get(did).push(id);
    }
    return byDevice;
  }

  function discover(hass, cfg) {
    const entities = hass.entities || {};
    const devices = hass.devices || {};
    const areas = hass.areas || {};
    const excludes = toRegex(cfg.exclude);
    // Whole integrations can be dropped: `mobile_app` is every phone that has
    // the companion app installed, which is not equipment to be maintained.
    const skipPlatforms = new Set(cfg.exclude_platforms || []);
    const byDevice = deviceIndex(entities);

    const rows = new Map(); // device_id (or entity_id when device-less) -> row

    for (const entityId in hass.states) {
      const st = hass.states[entityId];
      if (!isBatteryEntity(st)) continue;
      if (excludes.some((re) => re.test(entityId))) continue;

      const reg = entities[entityId] || {};
      if (reg.hidden || reg.hidden_by || reg.disabled_by) continue;
      if (skipPlatforms.has(reg.platform)) continue;

      const deviceId = reg.device_id || null;
      const device = deviceId ? devices[deviceId] : null;
      const key = deviceId || entityId;

      // Effective area: an entity-level override wins over the device's area,
      // which is exactly how Home Assistant resolves it.
      const areaId = reg.area_id || (device ? device.area_id : null) || null;
      const area = areaId && areas[areaId] ? areas[areaId].name : null;

      const level = numeric(st.state);
      const available = !NO_READING.has(String(st.state).toLowerCase()) && level !== null;

      const name =
        (device && (device.name_by_user || device.name)) ||
        stripBatterySuffix(st.attributes.friendly_name || entityId);

      const row = {
        key,
        deviceId,
        entityId,
        name,
        areaId,
        area,
        level,
        available,
        rawState: st.state,
        platform: reg.platform || null,
        charging: null, // null = no charging information exists for this device
        plugged: null,
        batteryLow: null,
        voltage: null,
        companions: [],
      };

      // Fold in the rest of the device's entities.
      const siblings = deviceId ? byDevice.get(deviceId) || [] : [];
      for (const sib of siblings) {
        if (sib === entityId) continue;
        const sst = hass.states[sib];
        if (!sst) continue;
        const dc = (sst.attributes || {}).device_class;
        const val = String(sst.state).toLowerCase();

        if (sib.startsWith('binary_sensor.')) {
          if (dc === 'battery_charging') {
            row.charging = val === 'on';
            row.companions.push(sib);
          } else if (dc === 'plug') {
            row.plugged = val === 'on';
            if (row.charging === null) row.charging = val === 'on';
            row.companions.push(sib);
          } else if (dc === 'battery') {
            row.batteryLow = val === 'on';
            row.companions.push(sib);
          }
        } else if (sib.startsWith('sensor.')) {
          if (/_battery_state$|_charging_state$/.test(sib)) {
            if (CHARGING_STATES.has(val)) {
              row.charging = true;
              row.companions.push(sib);
            } else if (val === 'discharging' || val === 'not_charging') {
              if (row.charging === null) row.charging = false;
              row.companions.push(sib);
            }
          } else if (dc === 'voltage' && /batt/.test(sib)) {
            row.voltage = numeric(sst.state);
          }
        }
      }
      if (row.voltage === null && isFinite(st.attributes.battery_voltage)) {
        row.voltage = st.attributes.battery_voltage || null;
      }

      // One row per device. If a device somehow exposes two battery
      // percentages, keep the one that is actually reporting.
      const existing = rows.get(key);
      if (!existing || (!existing.available && row.available)) rows.set(key, row);
    }

    const list = [...rows.values()];
    decorateTablets(hass, list, cfg, byDevice);
    return list;
  }

  function stripBatterySuffix(name) {
    return String(name).replace(/\s+battery(\s+level)?$/i, '');
  }

  /**
   * Tablets are found the same way: any device that an integration owns
   * (Fully Kiosk by default) and that reports a battery. The per-tablet
   * details are matched off the integration's stable entity naming, and the
   * only thing the card cannot infer - which "stay on" helper drives which
   * tablet - comes from config.
   */
  function decorateTablets(hass, rows, cfg, byDevice) {
    const platform = (cfg.tablets && cfg.tablets.platform) || 'fully_kiosk';
    const overrides = (cfg.tablets && cfg.tablets.overrides) || [];
    const entities = hass.entities || {};

    for (const row of rows) {
      if (!row.deviceId) continue;
      if ((entities[row.entityId] || {}).platform !== platform) continue;
      const owned = (byDevice.get(row.deviceId) || []).filter((id) => entities[id].platform === platform);
      if (!owned.length) continue;

      row.isTablet = true;
      row.tablet = {
        screen: pick(owned, hass, 'switch.', /_screen$/, 'screen_on'),
        brightness: pick(owned, hass, 'number.', /_screen_brightness$/, 'screen_brightness'),
        page: pick(owned, hass, 'sensor.', /_current_page$/, 'current_page'),
        stayOn: null,
      };

      const match = overrides.find(
        (o) => o.match === row.name || o.match === row.entityId || o.match === row.deviceId
      );
      if (match && match.stay_on && hass.states[match.stay_on]) row.tablet.stayOn = match.stay_on;
    }
  }

  /** Finds one of a device's entities by translation key, falling back to the id suffix. */
  function pick(ids, hass, domain, suffixRe, translationKey) {
    const reg = hass.entities || {};
    const byKey = ids.find((id) => id.startsWith(domain) && (reg[id] || {}).translation_key === translationKey);
    if (byKey) return byKey;
    return ids.find((id) => id.startsWith(domain) && suffixRe.test(id)) || null;
  }

  /* ------------------------------------------------------------------ *
   * Classification
   * ------------------------------------------------------------------ */

  function band(row, t) {
    if (!row.available) return 'problem';
    if (row.level <= t.critical) return 'critical';
    if (row.level <= t.warn) return 'warn';
    if (row.level <= t.low) return 'low';
    return 'ok';
  }

  /**
   * Which summary bucket one device falls in - the single definition of
   * "critical" and "low" for every card in this file. Charging is deliberately
   * not one of these: it is orthogonal, a device can be charging *and* low.
   * Anything without a usable reading is a problem, never a low battery.
   */
  function summaryKey(row, t) {
    if (!row.available) return 'problems';
    if (row.level <= t.critical) return 'critical';
    if (row.level <= t.low) return 'low';
    return 'healthy';
  }

  /** Rows counted by one summary tile, for tooltips and tests. */
  function rowsInBucket(rows, key, t) {
    if (key === 'charging') return rows.filter((r) => r.charging === true);
    return rows.filter((r) => summaryKey(r, t) === key);
  }

  function summarise(rows, t) {
    const s = { critical: 0, low: 0, charging: 0, healthy: 0, problems: 0 };
    for (const row of rows) {
      s[summaryKey(row, t)]++;
      if (row.charging === true) s.charging++;
    }
    return s;
  }

  /** Lowest first; anything without a reading sinks to the bottom. */
  function byLevel(a, b) {
    if (a.available !== b.available) return a.available ? -1 : 1;
    if (a.available) return a.level - b.level || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  }

  /* ------------------------------------------------------------------ *
   * Shared discovery
   *
   * Every card in this file goes through here, so the full dashboard and the
   * mini tiles can never disagree about what a battery device is.
   *
   * Home Assistant hands every card the same `hass` object per update cycle
   * and replaces `hass.states` whenever anything changes, so that object's
   * identity is an exact "same tick" key: the first card on a view pays for
   * the walk and the rest read the cached rows. Configs that affect discovery
   * are part of the key, because two cards may legitimately exclude different
   * things.
   * ------------------------------------------------------------------ */
  let discoveryCache = null;
  let discoveryPasses = 0; // exposed as BatteryCardBase.discoveryPasses for the tests

  function discoveryKey(cfg) {
    return JSON.stringify([cfg.exclude || null, cfg.exclude_platforms || null, cfg.tablets || null]);
  }

  function discoverShared(hass, cfg) {
    const key = discoveryKey(cfg);
    const c = discoveryCache;
    if (
      c &&
      c.key === key &&
      c.states === hass.states &&
      c.entities === hass.entities &&
      c.devices === hass.devices &&
      c.areas === hass.areas
    ) {
      return c.rows;
    }
    discoveryPasses++;
    const rows = discover(hass, cfg);
    discoveryCache = {
      key,
      states: hass.states,
      entities: hass.entities,
      devices: hass.devices,
      areas: hass.areas,
      rows,
    };
    return rows;
  }

  /** Every entity whose state can change what is on screen. */
  function watchList(rows) {
    const ids = [];
    for (const row of rows) {
      ids.push(row.entityId, ...row.companions);
      if (row.tablet) {
        for (const k of ['screen', 'brightness', 'page', 'stayOn']) {
          if (row.tablet[k]) ids.push(row.tablet[k]);
        }
      }
    }
    return ids;
  }

  /** Inventory order: problems first, then lowest percentage, then healthy. */
  function byMaintenance(a, b) {
    if (a.available !== b.available) return a.available ? 1 : -1;
    if (!a.available) return a.name.localeCompare(b.name);
    return a.level - b.level || a.name.localeCompare(b.name);
  }

  /* ------------------------------------------------------------------ *
   * Rendering helpers
   * ------------------------------------------------------------------ */

  const esc = (s) =>
    String(s === null || s === undefined ? '' : s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

  function valueText(row) {
    if (row.available) return Math.round(row.level) + '%';
    return row.rawState === 'unavailable' ? 'Unavailable' : 'Unknown';
  }

  function chargeText(row) {
    if (row.charging !== true) return '';
    return row.plugged === true && row.level !== null && row.level >= 99 ? 'Plugged in' : 'Charging';
  }

  function rowHtml(row, t, opts) {
    const b = band(row, t);
    const charging = row.charging === true;
    const bits = [];
    if (opts && opts.area) bits.push(esc(row.area || 'Unassigned'));
    if (charging) bits.push(esc(chargeText(row)));
    if (row.batteryLow === true) bits.push('Low-battery flag');

    return (
      '<button class="row band-' +
      b +
      (charging ? ' is-charging' : '') +
      '" data-entity="' +
      esc(row.entityId) +
      '" type="button">' +
      '<ha-icon class="ricon" icon="' +
      esc(batteryIcon(row.level, charging)) +
      '"></ha-icon>' +
      '<span class="rtext"><span class="rname">' +
      esc(row.name) +
      '</span>' +
      (bits.length ? '<span class="rsub">' + bits.join(' &middot; ') + '</span>' : '') +
      '</span>' +
      '<span class="rval">' +
      esc(valueText(row)) +
      (charging ? '<ha-icon class="bolt" icon="mdi:flash"></ha-icon>' : '') +
      '</span></button>'
    );
  }

  function sectionHtml(title, subtitle, body, extraClass) {
    return (
      '<ha-card class="sec ' +
      (extraClass || '') +
      '"><div class="sechead"><span class="sectitle">' +
      esc(title) +
      '</span>' +
      (subtitle ? '<span class="secsub">' + esc(subtitle) + '</span>' : '') +
      '</div>' +
      body +
      '</ha-card>'
    );
  }

  /* ------------------------------------------------------------------ *
   * Sections
   * ------------------------------------------------------------------ */

  /* The summary tiles. The mini card renders one of these on its own, so the
     definitions, the range wording and the markup all live here - there is no
     second copy that could drift out of step with the full dashboard. */
  const PILLS = [
    { key: 'critical', label: 'Critical', icon: 'mdi:battery-alert-variant-outline', cls: 'critical' },
    { key: 'low', label: 'Low', icon: 'mdi:battery-30', cls: 'low' },
    { key: 'charging', label: 'Charging', icon: 'mdi:battery-charging', cls: 'charging' },
    { key: 'healthy', label: 'Healthy', icon: 'mdi:battery', cls: 'ok' },
    { key: 'problems', label: 'Problems', icon: 'mdi:help-circle-outline', cls: 'problem' },
  ];

  const pillDef = (key) => PILLS.find((p) => p.key === key) || null;

  function pillRange(key, t) {
    return {
      critical: '0-' + t.critical + '%',
      low: t.critical + 1 + '-' + t.low + '%',
      charging: 'now',
      healthy: 'over ' + t.low + '%',
      problems: 'no reading',
    }[key];
  }

  /** One summary tile. `tag` lets the mini card make it a button. */
  function pillHtml(def, count, t, opts) {
    opts = opts || {};
    const tag = opts.tag || 'div';
    return (
      '<' + tag + ' class="pill band-' + def.cls + (count ? '' : ' is-zero') +
      (opts.extraClass ? ' ' + opts.extraClass : '') + '"' +
      (tag === 'button' ? ' type="button"' : '') + '>' +
      '<ha-icon icon="' + esc(opts.icon || def.icon) + '"></ha-icon>' +
      '<span class="pnum">' + count + '</span>' +
      '<span class="plabel">' + esc(opts.label || def.label) + '</span>' +
      '<span class="prange">' + esc(pillRange(def.key, t)) + '</span>' +
      '</' + tag + '>'
    );
  }

  function summarySection(rows, t) {
    const s = summarise(rows, t);
    const pills = PILLS.map((p) => pillHtml(p, s[p.key], t)).join('');
    return sectionHtml(
      'Summary',
      rows.length + ' battery devices',
      '<div class="pills">' + pills + '</div>',
      'sec-summary'
    );
  }

  function attentionSection(rows, t) {
    const needs = rows.filter((r) => !r.available || r.level <= t.low).sort(byLevel);
    const body = needs.length
      ? '<div class="list">' + needs.map((r) => rowHtml(r, t, { area: true })).join('') + '</div>'
      : '<div class="empty"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>Nothing below ' +
        t.low +
        '% and everything is reporting.</span></div>';
    return sectionHtml('Needs attention', needs.length ? needs.length + ' devices' : '', body, 'sec-attention');
  }

  function tabletsSection(rows, t, hass) {
    const tablets = rows.filter((r) => r.isTablet).sort(byLevel);
    if (!tablets.length) return '';
    const cards = tablets
      .map((row) => {
        const charging = row.charging === true;
        const b = band(row, t);
        const tb = row.tablet || {};
        const facts = [];

        const screen = tb.screen && hass.states[tb.screen];
        if (screen) {
          facts.push(fact('mdi:monitor', 'Screen', screen.state === 'on' ? 'ON' : screen.state === 'off' ? 'OFF' : '?', screen.state === 'on' ? 'on' : ''));
        }
        const bright = tb.brightness && hass.states[tb.brightness];
        if (bright && numeric(bright.state) !== null) {
          const raw = Math.round(numeric(bright.state));
          facts.push(fact('mdi:brightness-6', 'Brightness', raw + ' <small>(' + Math.round((raw / 255) * 100) + '%)</small>', ''));
        }
        const stay = tb.stayOn && hass.states[tb.stayOn];
        if (stay) {
          facts.push(fact('mdi:lock-clock', 'Stay On', stay.state === 'on' ? 'ON' : 'OFF', stay.state === 'on' ? 'on' : ''));
        }
        const page = tb.page && hass.states[tb.page];
        if (page && page.state && !NO_READING.has(String(page.state).toLowerCase())) {
          facts.push(fact('mdi:web', 'Page', esc(shortPage(page.state)), 'dim'));
        }

        return (
          '<button class="tab band-' +
          b +
          (charging ? ' is-charging' : '') +
          (row.available ? '' : ' is-offline') +
          '" data-entity="' +
          esc(row.entityId) +
          '" type="button">' +
          '<div class="tabhead"><span class="tabname">' +
          esc(row.name) +
          '</span><span class="tabarea">' +
          esc(row.area || 'Unassigned') +
          '</span></div>' +
          '<div class="tabbatt"><ha-icon icon="' +
          esc(batteryIcon(row.level, charging)) +
          '"></ha-icon><span class="tabval">' +
          esc(valueText(row)) +
          '</span>' +
          (charging ? '<span class="tabchg"><ha-icon icon="mdi:flash"></ha-icon>' + esc(chargeText(row)) + '</span>' : '') +
          '</div><div class="facts">' +
          facts.join('') +
          '</div></button>'
        );
      })
      .join('');
    return sectionHtml('Tablets', tablets.length + ' kiosk tablets', '<div class="tabs">' + cards + '</div>', 'sec-tablets');
  }

  function fact(icon, label, value, cls) {
    return (
      '<span class="fact ' +
      (cls || '') +
      '"><ha-icon icon="' +
      icon +
      '"></ha-icon><span class="flabel">' +
      esc(label) +
      '</span><span class="fval">' +
      value +
      '</span></span>'
    );
  }

  function shortPage(url) {
    try {
      const u = new URL(url);
      return (u.pathname + u.search).replace(/^\//, '') || u.host;
    } catch (e) {
      return String(url).slice(0, 40);
    }
  }

  function areasSection(rows, t, cfg) {
    const excludeTablets = !(cfg.areas && cfg.areas.include_tablets);
    const pool = rows.filter((r) => !(excludeTablets && r.isTablet));
    if (!pool.length) return '';

    const groups = new Map();
    for (const r of pool) {
      const label = r.area || 'Unassigned';
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(r);
    }
    // Areas with the most urgent battery first, then alphabetically; the
    // arealess bucket is always last so it never hides at the top.
    const ordered = [...groups.entries()].sort((a, b) => {
      const aU = a[0] === 'Unassigned';
      const bU = b[0] === 'Unassigned';
      if (aU !== bU) return aU ? 1 : -1;
      return worst(a[1]) - worst(b[1]) || a[0].localeCompare(b[0]);
    });

    const blocks = ordered
      .map(([label, list]) => {
        list.sort(byLevel);
        return (
          '<div class="area"><div class="areahead"><span class="areaname">' +
          esc(label) +
          '</span><span class="areacount">' +
          list.length +
          '</span></div><div class="list">' +
          list.map((r) => rowHtml(r, t, { area: false })).join('') +
          '</div></div>'
        );
      })
      .join('');

    return sectionHtml('By area', ordered.length + ' areas', '<div class="areas">' + blocks + '</div>', 'sec-areas');
  }

  function worst(list) {
    let w = 999;
    for (const r of list) if (r.available) w = Math.min(w, r.level);
    return w;
  }

  function allSection(rows, t) {
    const list = rows.slice().sort(byMaintenance);
    return sectionHtml(
      'All batteries',
      list.length + ' devices',
      '<div class="list list-all">' + list.map((r) => rowHtml(r, t, { area: true })).join('') + '</div>',
      'sec-all'
    );
  }

  /* ------------------------------------------------------------------ *
   * Styles
   * ------------------------------------------------------------------ */

  /* Shared by both cards: the colour bands and the summary tile itself. The
     mini card is one of these tiles on its own, so keeping the rules in one
     string is what makes the two look identical rather than merely similar.

     Two named containers. bmcard drives the section layouts off the width the
     card is given; bmpill lets a summary tile scale its own contents, because
     how much room "Charging" has depends on the tile, not on the card. Naming
     them is not optional: an unnamed query inside a tile would bind to the
     tile instead of the card. */
  const TILE_STYLES = `
:host { display: block; container: bmcard / inline-size; }
* { box-sizing: border-box; }

/* ---- colour bands. Healthy is deliberately neutral. ---- */
.band-critical { --bm-accent: var(--error-color, #db4437); }
.band-warn     { --bm-accent: #e8710a; }
.band-low      { --bm-accent: var(--warning-color, #ffa600); }
.band-ok       { --bm-accent: var(--secondary-text-color); }
.band-problem  { --bm-accent: var(--disabled-text-color, #8a8a8a); }
.band-charging { --bm-accent: var(--success-color, #43a047); }

.pill {
  container: bmpill / inline-size;
  display: grid; grid-template-columns: auto minmax(0, 1fr);
  align-items: center; gap: 0 5px; padding: 8px 7px; border-radius: 12px;
  background: transparent;
  background: color-mix(in srgb, var(--bm-accent) 12%, transparent);
  border: 1px solid var(--divider-color);
  border-color: color-mix(in srgb, var(--bm-accent) 30%, transparent);
  min-width: 0;
}
/* A zero tile drops its warning tint for a plain card background, so it reads
   as an ordinary Home Assistant card rather than a stood-down alarm. Inside the
   summary strip that is the colour it is already sitting on, so the full card
   is unchanged; standing alone as a mini card it is what makes the tile grey. */
.pill.is-zero { background: var(--ha-card-background, var(--card-background-color)); border-color: var(--divider-color); }
.pill.is-zero .pnum { color: var(--secondary-text-color); }
.pill ha-icon { grid-column: 1; grid-row: 1 / span 2; color: var(--bm-accent); --mdc-icon-size: 22px; }
.pill.is-zero ha-icon { color: var(--disabled-text-color, #8a8a8a); }
.pnum { grid-column: 2; grid-row: 1; font-size: 1.35rem; font-weight: 700; line-height: 1.05; color: var(--bm-accent); }
.plabel { grid-column: 2; grid-row: 2; font-size: 0.72rem; font-weight: 600;
  color: var(--primary-text-color); line-height: 1.1;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prange { display: none; grid-column: 1 / -1; grid-row: 3;
  font-size: 0.62rem; color: var(--secondary-text-color);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* A tile narrower than its label is the one thing that clips on this page:
   "Charging" and "Problems" are long words in a track that can be 84px. Give
   the icon and the type back a few pixels instead of dropping a column. */
@container bmpill (max-width: 128px) {
  .pill ha-icon { --mdc-icon-size: 18px; }
  .pnum { font-size: 1.2rem; }
  .plabel { font-size: 0.68rem; }
}
@container bmpill (max-width: 100px) {
  .pill ha-icon { --mdc-icon-size: 16px; }
  .pnum { font-size: 1.1rem; }
  .plabel { font-size: 0.63rem; }
  .prange { font-size: 0.58rem; }
}
`;

  const STYLES = TILE_STYLES + `
.wrap { display: flex; flex-direction: column; gap: 12px; }

ha-card.sec { padding: 10px 12px 12px; overflow: hidden; }
.sechead { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; }
.sectitle {
  font-size: 0.95rem; font-weight: 600; letter-spacing: 0.02em;
  color: var(--primary-text-color); text-transform: uppercase;
}
.secsub { font-size: 0.75rem; color: var(--secondary-text-color); margin-left: auto; white-space: nowrap; }

/* ---- summary ---- */
/* 1fr tracks so auto-fit counts columns off the 84px minimum, with the strip
   capped so five tiles on a wide dashboard stay compact instead of stretching
   into a banner. */
.pills { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 6px; max-width: 1040px; }

/* ---- generic rows ----
   The list is a block, not a flex column, so a wide card can split it with
   CSS multi-column. That flows column-major, which keeps a list sorted by
   percentage readable top-to-bottom instead of zig-zagging across rows. */
.list { display: block; column-gap: 22px; }
.row {
  display: grid; grid-template-columns: 26px minmax(0, 1fr) auto;
  align-items: center; gap: 8px; width: 100%;
  padding: 4px; border: 0; border-radius: 8px; background: none;
  font: inherit; color: inherit; text-align: left; cursor: pointer;
  border-bottom: 1px solid var(--divider-color);
  break-inside: avoid;
}
.list .row:last-child { border-bottom: 0; }
.row:hover { background: color-mix(in srgb, var(--bm-accent) 10%, transparent); }
.ricon { color: var(--bm-accent); --mdc-icon-size: 20px; }
.rtext { min-width: 0; display: flex; flex-direction: column; }
.rname { font-size: 0.86rem; line-height: 1.25; color: var(--primary-text-color);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rsub { font-size: 0.7rem; line-height: 1.2; color: var(--secondary-text-color);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rval {
  display: flex; align-items: center; gap: 2px; white-space: nowrap;
  font-size: 0.86rem; font-weight: 700; color: var(--bm-accent); font-variant-numeric: tabular-nums;
}
.row.band-ok .rval { font-weight: 600; }
.row.is-charging .rval { color: var(--success-color, #43a047); }
.row.is-charging .ricon { color: var(--success-color, #43a047); }
.bolt { --mdc-icon-size: 14px; color: var(--success-color, #43a047); }
.row.band-problem .rval { font-size: 0.75rem; font-weight: 600; }

.empty { display: flex; align-items: center; gap: 8px; padding: 6px 2px;
  color: var(--secondary-text-color); font-size: 0.82rem; }
.empty ha-icon { --mdc-icon-size: 20px; color: var(--success-color, #43a047); }

/* ---- tablets ---- */
.tabs { display: grid; grid-template-columns: 1fr; gap: 8px; }
.tab {
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
  padding: 8px 10px; border-radius: 12px; text-align: left; cursor: pointer;
  font: inherit; color: inherit;
  background: none;
  background: color-mix(in srgb, var(--bm-accent) 7%, transparent);
  border: 1px solid var(--divider-color);
  border-color: color-mix(in srgb, var(--bm-accent) 26%, transparent);
}
.tab.band-ok { background: none; border-color: var(--divider-color); }
.tab:hover { border-color: var(--bm-accent); }
.tab.is-offline { opacity: 0.75; }
.tabhead { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.tabname { font-size: 0.85rem; font-weight: 600; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tabarea { font-size: 0.68rem; color: var(--secondary-text-color); margin-left: auto;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; }
.tabbatt { display: flex; align-items: center; gap: 5px; }
.tabbatt > ha-icon { color: var(--bm-accent); --mdc-icon-size: 22px; }
.tab.is-charging .tabbatt > ha-icon { color: var(--success-color, #43a047); }
.tabval { font-size: 1.05rem; font-weight: 700; color: var(--bm-accent); font-variant-numeric: tabular-nums; }
.tab.band-problem .tabval { font-size: 0.8rem; }
.tabchg { display: inline-flex; align-items: center; gap: 2px; margin-left: auto;
  font-size: 0.7rem; font-weight: 600; color: var(--success-color, #43a047); white-space: nowrap; }
.tabchg ha-icon { --mdc-icon-size: 14px; }
.facts { display: grid; grid-template-columns: 1fr; gap: 2px; }
.fact { display: grid; grid-template-columns: 16px auto 1fr; align-items: center; gap: 5px;
  font-size: 0.72rem; color: var(--secondary-text-color); min-width: 0; }
.fact ha-icon { --mdc-icon-size: 14px; }
.flabel { white-space: nowrap; }
.fval { font-weight: 600; color: var(--primary-text-color); text-align: right;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fact.on .fval { color: var(--success-color, #43a047); }
.fact.dim .fval { font-weight: 400; color: var(--secondary-text-color); }
.fval small { font-weight: 400; color: var(--secondary-text-color); }

/* ---- areas ---- */
/* Multi-column, not grid: area blocks differ wildly in length (one room has
   twenty sensors, another has one) and grid rows would align them all to the
   tallest, leaving a screenful of white space. */
.areas { columns: 1; column-gap: 18px; }
.area { min-width: 0; break-inside: avoid; padding-bottom: 6px; }
.areahead { display: flex; align-items: center; gap: 6px; padding: 6px 2px 2px; }
.areaname { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.03em;
  text-transform: uppercase; color: var(--primary-text-color);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.areacount { font-size: 0.68rem; font-weight: 600; color: var(--secondary-text-color);
  background: var(--divider-color); border-radius: 999px; padding: 1px 6px; margin-left: auto; }

/* ------------------------------------------------------------------ *
 * Responsive behaviour. Every breakpoint is a container query on the
 * card, so the layout follows the column it sits in, not the viewport.
 * ------------------------------------------------------------------ */
/* Five tiles across a card narrower than this leaves no room for a third line. */
@container bmcard (min-width: 340px) {
  .prange { display: block; }
}
@container bmcard (min-width: 420px) {
  ha-card.sec { padding: 12px 14px 14px; }
  .tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .fact { grid-template-columns: 16px auto 1fr; }
}
@container bmcard (min-width: 560px) {
  .areas { columns: 2; }
  .row { padding: 5px 6px; }
  .rname { font-size: 0.9rem; }
}
@container bmcard (min-width: 720px) {
  .tabs { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .sec-attention .list, .sec-all .list { columns: 2; }
}
@container bmcard (min-width: 900px) {
  .areas { columns: 3; }
}
@container bmcard (min-width: 1240px) {
  .areas { columns: 4; }
  .sec-attention .list, .sec-all .list { columns: 3; }
}
`;

  /* ------------------------------------------------------------------ *
   * Common card plumbing
   *
   * Both cards want the same thing: discover once, then re-render only when a
   * state that is actually on screen has moved. Subclasses supply the markup
   * (`_render`) and, if they display less, a narrower watch list.
   * ------------------------------------------------------------------ */

  class BatteryCardBase extends HTMLElement {
    /** How many times the registry walk has actually run. Test hook. */
    static get discoveryPasses() {
      return discoveryPasses;
    }

    setConfig(config) {
      this._config = Object.assign({}, config || {});
      this._thresholds = Object.assign({}, DEFAULT_THRESHOLDS, this._config.thresholds || {});
      this._watched = null;
      this._signature = null;
      this._stamp = null;
      if (this._hass) this._update();
    }

    set hass(hass) {
      this._hass = hass;
      this._update();
    }

    /**
     * Discovery walks the registries, which only change when a device is
     * added or renamed, so it is skipped unless those objects change or a
     * watched state moves. Re-rendering is gated on a signature of just the
     * battery-related states - a few dozen entities - rather than the whole
     * state machine. No polling: this runs off Home Assistant's own updates.
     */
    _update() {
      const hass = this._hass;
      if (!hass || !this._config) return;

      // A device added, renamed or moved replaces the registry object, which
      // is the only thing that can change *which* entities matter.
      const stamp = [hass.entities, hass.devices, hass.areas];
      if (!this._stamp || stamp.some((o, i) => o !== this._stamp[i])) {
        this._stamp = stamp;
        this._watched = null;
        this._signature = null;
      }

      if (this._watched && this._sigOf(hass, this._watched) === this._signature) return;

      const rows = discoverShared(hass, this._config);
      this._watched = this._watchIds(rows);
      this._signature = this._sigOf(hass, this._watched);
      this._render(rows);
    }

    /** Everything the full card can show. Narrower cards override this. */
    _watchIds(rows) {
      return watchList(rows);
    }

    _sigOf(hass, ids) {
      let sig = String(Object.keys(hass.states).length);
      for (const id of ids) {
        const st = hass.states[id];
        sig += '|' + (st ? st.state : '∅');
      }
      return sig;
    }

    /** Home Assistant's in-app navigation - no full page load. */
    _navigate(path) {
      history.pushState(null, '', path);
      this.dispatchEvent(
        new CustomEvent('location-changed', { detail: { replace: false }, bubbles: true, composed: true })
      );
    }
  }

  /* ------------------------------------------------------------------ *
   * The full card
   * ------------------------------------------------------------------ */

  class BatteryMonitorCard extends BatteryCardBase {
    static getStubConfig() {
      return { type: 'custom:battery-monitor-card' };
    }

    setConfig(config) {
      super.setConfig(Object.assign({ sections: DEFAULT_SECTIONS }, config || {}));
    }

    /* Sections views: 'auto' rows or the card gets clipped. */
    getGridOptions() {
      return { rows: 'auto', columns: 'full', min_columns: 6 };
    }

    getCardSize() {
      return 12;
    }

    _render(rows) {
      const root = this._ensureRoot();
      const t = this._thresholds;
      const hass = this._hass;
      const want = this._config.sections || DEFAULT_SECTIONS;

      if (!rows.length) {
        root.querySelector('.wrap').innerHTML =
          '<ha-card class="sec"><div class="sechead"><span class="sectitle">Batteries</span></div>' +
          '<div class="empty"><ha-icon icon="mdi:battery-off-outline"></ha-icon>' +
          '<span>No entities with <code>device_class: battery</code> were found.</span></div></ha-card>';
        return;
      }

      const parts = [];
      for (const name of want) {
        if (name === 'summary') parts.push(summarySection(rows, t));
        else if (name === 'attention') parts.push(attentionSection(rows, t));
        else if (name === 'tablets') parts.push(tabletsSection(rows, t, hass));
        else if (name === 'areas') parts.push(areasSection(rows, t, this._config));
        else if (name === 'all') parts.push(allSection(rows, t));
      }
      root.querySelector('.wrap').innerHTML = parts.join('');
    }

    _ensureRoot() {
      if (this.shadowRoot && this._built) return this.shadowRoot;
      const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = STYLES;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      root.replaceChildren(style, wrap);
      wrap.addEventListener('click', (ev) => {
        const target = ev.target.closest('[data-entity]');
        if (!target) return;
        this.dispatchEvent(
          new CustomEvent('hass-more-info', {
            detail: { entityId: target.dataset.entity },
            bubbles: true,
            composed: true,
          })
        );
      });
      this._built = true;
      return root;
    }
  }

  /* ------------------------------------------------------------------ *
   * The mini card
   *
   * One summary tile, lifted out of the full dashboard and made placeable on
   * its own. It counts with `summarise()` - the same function the full card's
   * summary strip uses - so the two can only ever agree, provided they are
   * given the same discovery config (`exclude` / `tablets`).
   * ------------------------------------------------------------------ */

  const MINI_STYLES = TILE_STYLES + `
:host { height: 100%; }
/* Home Assistant collapses its own wrapper too; this covers the masonry
   layout and the dev harness, where nothing else is watching the attribute. */
:host([hidden]) { display: none !important; }
ha-card {
  /* The tile carries the border and the radius, exactly as it does inside the
     summary strip; the host card would otherwise draw a second frame round it. */
  background: none; border: none; box-shadow: none; height: 100%;
}
.pill {
  width: 100%; height: 100%; font: inherit; color: inherit; text-align: left;
  cursor: default; -webkit-tap-highlight-color: transparent;
  align-content: center;
}
.pill.is-link { cursor: pointer; }
.pill.is-link:hover { border-color: var(--bm-accent); }
.pill:focus-visible { outline: 2px solid var(--bm-accent); outline-offset: 1px; }
/* Unlike the five-across strip, a mini tile always has room for the range. */
.prange { display: block; }
@container bmpill (max-width: 84px) { .prange { display: none; } }
`;

  class BatteryMonitorMiniCard extends BatteryCardBase {
    /**
     * Keep the element in the DOM while it is hiding itself, so it goes on
     * receiving `hass` and can come back when the count rises. Read by
     * `hui-card._setElementVisibility()`.
     */
    connectedWhileHidden = true;

    static getStubConfig() {
      return { type: 'custom:battery-monitor-mini-card', status: 'critical' };
    }

    setConfig(config) {
      const cfg = Object.assign(
        { status: 'critical', navigation_path: DEFAULT_MINI_PATH, hide_when_zero: true },
        config || {}
      );
      if (!pillDef(cfg.status)) {
        throw new Error(
          'battery-monitor-mini-card: unknown status "' + cfg.status + '". Use one of: ' +
            PILLS.map((p) => p.key).join(', ')
        );
      }
      super.setConfig(cfg);
    }

    getGridOptions() {
      return { rows: 'auto', columns: 6, min_columns: 3, min_rows: 1 };
    }

    getCardSize() {
      return 1;
    }

    /** Only the battery levels and charging flags can change this count. */
    _watchIds(rows) {
      const ids = [];
      for (const row of rows) ids.push(row.entityId, ...row.companions);
      return ids;
    }

    _render(rows) {
      const root = this._ensureRoot();
      const t = this._thresholds;
      const def = pillDef(this._config.status);
      const count = summarise(rows, t)[def.key];

      // Nothing to report is not worth a tile. Hiding is the default; it is
      // suspended in the dashboard editor so the card can still be selected
      // and configured, and `hide_when_zero: false` keeps the grey zero tile.
      this._setHidden(count === 0 && this._config.hide_when_zero !== false && !this._inEditor());

      root.querySelector('.wrap').innerHTML =
        '<ha-card>' +
        pillHtml(def, count, t, {
          tag: 'button',
          label: this._config.label,
          icon: this._config.icon,
          extraClass: this._config.navigation_path ? 'is-link' : '',
        }) +
        '</ha-card>';
      root.querySelector('ha-card').title = this._tooltip(rows, def, count, t);
    }

    /**
     * `hidden` on the card element is what `hui-card._updateVisibility()`
     * reads, and it collapses the whole grid cell - no empty half-row left
     * behind. It is re-read on every `hass` update, and because that happens
     * immediately after `element.hass` is assigned, a tile that goes from 0 to
     * 1 reappears in the same tick.
     *
     * `connectedWhileHidden` below is not optional: without it Home Assistant
     * detaches a hidden card and stops feeding it `hass`, so a tile that hid
     * itself at zero could never come back. Verified against the live
     * dashboard, where the detached element sat at a stale count.
     */
    _setHidden(hide) {
      this.hidden = hide;
    }

    /** Home Assistant sets both while the dashboard is being edited. */
    _inEditor() {
      return this.preview === true || this.editMode === true;
    }

    /** Hover text only - the device list belongs on the full dashboard. */
    _tooltip(rows, def, count, t) {
      const word = (this._config.label || def.label).toLowerCase();
      const head = count + ' ' + word + ' ' + (count === 1 ? 'battery' : 'batteries');
      const matching = rowsInBucket(rows, def.key, t).filter((r) => r.available);
      if (!matching.length) return head;
      const lowest = matching.reduce((a, b) => (a.level <= b.level ? a : b));
      return head + ' · lowest: ' + lowest.name + ' ' + Math.round(lowest.level) + '%';
    }

    _ensureRoot() {
      if (this.shadowRoot && this._built) return this.shadowRoot;
      const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = MINI_STYLES;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      root.replaceChildren(style, wrap);
      wrap.addEventListener('click', () => {
        const path = this._config.navigation_path;
        if (path) this._navigate(path);
      });
      this._built = true;
      return root;
    }
  }

  if (!customElements.get('battery-monitor-card')) {
    customElements.define('battery-monitor-card', BatteryMonitorCard);
  }
  if (!customElements.get('battery-monitor-mini-card')) {
    customElements.define('battery-monitor-mini-card', BatteryMonitorMiniCard);
  }

  window.customCards = window.customCards || [];
  window.customCards.push(
    {
      type: 'battery-monitor-card',
      name: 'Battery Monitor Card',
      description: 'Auto-discovering battery overview: summary, needs-attention, tablets, areas and full inventory.',
      preview: false,
    },
    {
      type: 'battery-monitor-mini-card',
      name: 'Battery Monitor Mini Card',
      description: 'One Battery Monitor summary tile - a compact count that links to the full battery view.',
      preview: false,
    }
  );

  console.info(
    '%c BATTERY-MONITOR-CARD %c v' + CARD_VERSION + ' ',
    'color: #fff; background: #43a047; font-weight: 700;',
    'color: #43a047; background: #fff; font-weight: 700;'
  );
})();
