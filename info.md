# Battery Monitor Card

A battery maintenance page that builds itself: every battery-powered device you
own, one row per physical device, flat ones at the top.

![Summary and needs attention](screenshots/summary-and-attention.png)

- No entity list to write or maintain — anything with `device_class: battery`
  appears on its own
- One row per physical device: percentage, voltage, `battery_low` and charging
  state are folded together, not listed four times
- Sorted by urgency, with devices that have stopped reporting kept separate
- Grouped by Home Assistant area, arealess devices included under `Unassigned`
- A tablets section for Fully Kiosk devices: battery, charging, screen,
  brightness and current page
- Understands charging, so 12% on a charger does not look like 12% draining
- Colours only the problems; healthy batteries stay neutral
- A second card, `custom:battery-monitor-mini-card`, puts one summary tile on
  your main dashboard and hides itself when there is nothing to report
- Container-query layout: the same card works in a phone column and a wide
  desktop section
- No dependencies, no build step, no helpers or template sensors

```yaml
type: custom:battery-monitor-card
```

```yaml
type: custom:battery-monitor-mini-card
status: critical
```

![Mini cards](screenshots/mini-cards.png)

Full options, sections and screenshots in the
[README](https://github.com/ilirdokle43/HA-Battery-Monitor-Card).
