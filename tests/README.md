# Tests and harness

Everything here runs against `tests/fixtures.js` — a small fictional home built
in the shape of the frontend's `hass` object. No Home Assistant instance is
needed, and none of it describes a real one.

```bash
node tests/server.js 8231
```

| page | what it is |
| --- | --- |
| `http://localhost:8231/tests/harness.html` | the full card rendered at a stack of widths |
| `http://localhost:8231/tests/tests.html` | the behaviour suite |

## Harness parameters

| parameter | effect |
| --- | --- |
| `?w=304,768` | which card widths to render |
| `?mini=1` | render the Critical/Low mini pair instead; `w` is then one tile's width |
| `?sections=summary,attention` | limit the full card to these sections |
| `?theme=light` | light palette |
| `?zero=show` | keep zero mini tiles on screen instead of letting them hide |
| `?demo=2,7,11` | add synthetic devices at those percentages |
| `?shot=1` | strip the harness chrome, for screenshots |

The page also exposes `window.BM_OVERFLOW` (elements escaping their card) and
`window.BM_HEIGHTS`, which is where the capture heights in `shoot.ps1` come
from — measure first, then set the window size.

## Behaviour suite

`tests/tests.html` runs on load and leaves the result in `window.BM_TESTS` as
`{total, failed}`. It covers threshold edges, sort order, per-device dedup,
charging detection, stepped icons, exclusions, the mini card's zero and hidden
states, in-app navigation, and — the important one — every mini-card count
checked against the full card's own summary strip built from the same mocked
registry, so the two cannot drift apart unnoticed.

## Screenshots

```bash
powershell -File tests/shoot.ps1 -Docs   # the set the README links to
powershell -File tests/shoot.ps1         # full page at each review width
powershell -File tests/shoot.ps1 -Mini   # the mini tiles on their own
```

Headless Chrome does not lay out at `--window-size` reliably, so the page's own
`w` parameter sets the card width and the window is only a crop. A failed
capture leaves the previous PNG in place, which reads as success — the script
deletes each target first for that reason.

## Two traps worth knowing

- A document stylesheet does not reach a card's shadow root, so the stub
  `<ha-icon>` and `<ha-card>` in the harness style themselves through their own
  shadow roots. Styling them from `document.head` silently does nothing, and an
  unstyled `<svg>` then inflates to 300×150 and makes every measurement wrong.
- `requestAnimationFrame` never fires in a headless or hidden browser pane, so
  the harness measures with `setTimeout` instead.
