# Battery Monitor Card

A battery maintenance page for Home Assistant that builds itself. Point it at a
dashboard and it finds every battery-powered device you own, one row per
physical device, sorted so the flat ones are at the top.

There is no entity list to write and none to keep up to date: anything with
`device_class: battery` appears on its own, and anything you remove disappears.

![Summary and needs attention](screenshots/summary-and-attention.png)

The bundle registers two cards:

| card | what it is |
| --- | --- |
| `custom:battery-monitor-card` | the full page — summary, needs attention, tablets, by area, full inventory |
| `custom:battery-monitor-mini-card` | one summary tile on its own, for a main dashboard |

Both share one discovery pass and one set of thresholds, so a tile on your home
view and the full page can never disagree about what counts as low.

## What it does

- **Discovers everything.** Battery levels are read from `hass.states`, and the
  device, area and charging companions from Home Assistant's own registries.
  No template sensors, no helpers, no polling.
- **One row per device.** A device that reports a percentage, a voltage, a
  `battery_low` flag and a charging state is one row, not four.
- **Sorts by urgency.** Lowest first, with anything that has stopped reporting
  after it — never mixed in among the live readings.
- **Colours only the problems.** Healthy batteries are deliberately neutral, so
  the page does not become a wall of green.
- **Groups by area**, straight from the area registry, including an
  `Unassigned` group so nothing is quietly dropped.
- **Understands charging.** A device at 12% that is plugged in does not look
  like one that is draining.

## Installation

### HACS

HACS → ⋮ → **Custom repositories** → add this repository with type
**Dashboard**, then install. HACS registers the resource for you.

### Manually

Copy `battery-monitor-card.js` into `config/www/` and add the resource under
**Settings → Dashboards → ⋮ → Resources**:

```
/local/battery-monitor-card.js
```

Type: **JavaScript module**.

## Usage

The card takes no required options:

```yaml
type: custom:battery-monitor-card
```

Everything below is optional.

```yaml
type: custom:battery-monitor-card

# Which sections to render, in order.
sections: [summary, attention, tablets, areas, all]

# The band edges, as inclusive upper bounds on the percentage.
thresholds:
  critical: 8    # red
  warn: 13       # orange — row accents only, not a separate count
  low: 18        # amber; anything above this is healthy and uncoloured

# Entity ids to leave out, as regular expressions. A house storage battery is
# the usual case: it reports a percentage but is not a cell you replace.
exclude:
  - '^sensor\.house_storage_level$'

# Whole integrations to leave out. Phones charge daily and are not equipment
# to be maintained.
exclude_platforms:
  - mobile_app

areas:
  include_tablets: false   # tablets have their own section

tablets:
  platform: fully_kiosk
```

### Sections

**Summary** — one tile per band, with the thresholds spelled out.

**Needs attention** — everything at or below the low threshold, plus anything
that has stopped reporting. Lowest percentage first.

**Tablets** — any device owned by a kiosk integration (Fully Kiosk by default)
gets a compact card with its battery, charging state, screen, brightness, and
current page.

![Tablets](screenshots/tablets.png)

The one thing the card cannot infer is which "stay on" helper drives which
tablet, since two tablets can share a room. Name them if you use them:

```yaml
tablets:
  overrides:
    - match: Hallway Tablet          # device name, entity id or device id
      stay_on: input_boolean.hallway_tablet_stay_on
```

**By area** — every non-tablet device grouped by its Home Assistant area, most
urgent area first, arealess devices last under `Unassigned`.

![By area](screenshots/by-area.png)

**All batteries** — the full inventory in maintenance order: anything not
reporting, then lowest percentage, then healthy. Tapping any row opens the
standard more-info dialog.

![All batteries](screenshots/all-batteries.png)

## The mini card

One summary tile, for a home view. It counts with the same function the full
page uses, so the numbers always agree.

![Mini cards](screenshots/mini-cards.png)

```yaml
type: custom:battery-monitor-mini-card
status: critical
```

```yaml
type: custom:battery-monitor-mini-card
status: low
navigation_path: /lovelace/batteries    # optional; makes the tile tappable
```

| option | default | meaning |
| --- | --- | --- |
| `status` | `critical` | `critical`, `low`, `charging`, `healthy` or `problems` |
| `navigation_path` | none | where tapping the tile goes, using in-app navigation; without it the tile is not tappable |
| `hide_when_zero` | `true` | a tile with nothing to report removes itself, grid cell and all |
| `label`, `icon` | from the band | override the tile's wording or glyph |
| `thresholds`, `exclude`, `exclude_platforms` | — | same shape as the full card; keep them identical or the counts can drift |

A tile with a count of zero takes itself off the dashboard rather than sitting
there as a permanent `0`. It stays visible while you are editing the dashboard,
and `hide_when_zero: false` keeps it on the view as a plain grey card.

Hovering a tile shows the count and the lowest device in that band.

## Sizing and layout

Every breakpoint is a container query on the card itself, so the layout follows
the column the card sits in rather than the browser window. The same card works
in a 300px phone column and a 1400px desktop section, and the mini tiles stay
readable down to about 110px wide.

![Mini card widths](screenshots/mini-cards-widths.png)

In a sections dashboard the full card is happiest at full width:

```yaml
type: custom:battery-monitor-card
grid_options:
  columns: full
  rows: auto
```

and a pair of mini tiles sits side by side at half width each:

```yaml
type: custom:battery-monitor-mini-card
status: critical
grid_options:
  columns: 6
  rows: auto
```

<p align="center">
  <img src="screenshots/mobile.png" width="330" alt="On a phone">
</p>

It follows your theme, light or dark.

![Light theme](screenshots/light-theme.png)

## Notes

- **Battery levels only.** A `sensor` with `device_class: battery` reporting a
  percentage. Battery voltages, stored-energy figures and `battery_low` booleans
  are folded in as secondary detail on the device's row, never counted as
  separate devices.
- **Charging detection** uses a `binary_sensor` with device class
  `battery_charging` or `plug` on the same device, or a `*_battery_state` sensor
  reading `charging`. Zigbee2MQTT's `high` / `medium` / `low` battery wording is
  a level descriptor and is deliberately never read as charging.
- **No stale detection.** Home Assistant does not expose `last_reported` to
  cards, and a Zigbee battery sitting at 100% can legitimately go weeks without
  an update, so a "stale" badge would mostly be wrong. `unavailable` is the
  signal the card trusts.
- **No build step.** One plain custom element per card, shadow DOM, no
  dependencies.

## License

MIT
