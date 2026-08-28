# Changelog

Releases are dated: `YEAR.MONTH.DAY`, matching how Home Assistant itself
versions. A second release on the same day gets `.1`, a third `.2`, and the
suffix resets with the date.

## 2026.8.28

First release.

### Added

- **`custom:battery-monitor-card`** — a whole battery maintenance page in one
  card, with five sections that can be reordered or switched off individually:

  - **Summary**, one tile per band with the thresholds spelled out
  - **Needs attention**, everything at or below the low threshold plus anything
    that has stopped reporting, lowest percentage first
  - **Tablets**, a compact card per kiosk device with battery, charging state,
    screen, brightness and current page
  - **By area**, grouped from the area registry, most urgent area first, with
    arealess devices kept under `Unassigned` rather than dropped
  - **All batteries**, the full inventory in maintenance order

- **`custom:battery-monitor-mini-card`** — one summary tile on its own, for a
  main dashboard. `status:` picks the band, the whole tile navigates to the full
  page, and a tile with a count of zero removes itself along with its grid cell.

- **Registry-driven discovery.** Battery levels come from `hass.states` and the
  device, area and charging companions from Home Assistant's own registries.
  There is no entity list to maintain, no template sensors and no helpers.

- **Per-device deduplication.** A device exposing a percentage, a voltage, a
  `battery_low` boolean and a charging flag produces one row, with the extras
  attached as secondary detail.

- **Charging detection** from a `battery_charging` or `plug` binary sensor on
  the same device, or a `*_battery_state` sensor reading `charging`.
  Zigbee2MQTT's `high` / `medium` / `low` wording is a level descriptor and is
  never read as charging.

- **Configurable thresholds**, defaulting to `critical: 8`, `warn: 13`,
  `low: 18`, shared by both cards so their counts cannot disagree.

- **`exclude` and `exclude_platforms`** for house storage batteries and for
  whole integrations such as `mobile_app`.

- **Container-query layout** throughout: every breakpoint reads the card's own
  width, so the same card works in a 300px phone column and a 1400px desktop
  section, and a mini tile stays readable down to about 110px.

### Notes

- Stale detection is deliberately absent. Home Assistant does not expose
  `last_reported` to cards, and a Zigbee battery can legitimately sit at 100%
  for weeks, so `unavailable` is the only signal the card treats as a problem.
