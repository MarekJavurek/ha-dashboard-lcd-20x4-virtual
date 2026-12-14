# LCD 20x4 Virtual Card

A retro HD44780 character LCD for your Home Assistant dashboard.

The card shows the text of a sensor the way a real 20×4 module (2004A) shows it: 5×8 dot cells, backlit glass with visible unlit dots, the black plastic bezel and, optionally, the PCB with mounting holes and the 16-pin header. Dot size, dot pitch, character pitch and the bezel and PCB outline follow the 2004A datasheet.

The typical use is to mirror the physical LCD of an ESPHome device on your dashboard, so you can see exactly what the display in the technical room shows.

![Blue 20x4 with PCB](docs/blue-pcb.png)

## Installation

### Home Assistant Marketplace (2026.11 and newer)

1. Open **Settings → Marketplace**.
2. Choose **Add from link** and paste `https://github.com/MarekJavurek/ha-dashboard-lcd-20x4-virtual`.
3. Install it. The Marketplace registers the dashboard resource for you.
4. Reload the browser (Ctrl+Shift+R).

### HACS (Home Assistant 2026.10 and older)

Add `https://github.com/MarekJavurek/ha-dashboard-lcd-20x4-virtual` as a custom repository of type **Dashboard**, install it and reload the browser.

### Manual

1. Copy `dist/lcd-hd44780-card.js` to `/config/www/`.
2. Add a dashboard resource `/local/lcd-hd44780-card.js` of type **JavaScript module** (Settings → Dashboards → ⋮ → Resources).
3. Reload the browser.

## Configuration

```yaml
type: custom:lcd-hd44780-card
entity: sensor.my_device_lcd
```

| Option      | Default | Description                                                        |
|-------------|---------|--------------------------------------------------------------------|
| `entity`    | –       | **Required.** Sensor whose state holds the display text.           |
| `title`     | –       | Optional card title above the display.                             |
| `theme`     | `blue`  | `blue`, `green`, `amber` or `white` (see below).                   |
| `pcb`       | `true`  | Draw the whole module with the PCB, holes and header pads.         |
| `columns`   | `20`    | Characters per line, 8–40.                                         |
| `rows`      | `4`     | Number of lines, 1–4.                                              |
| `separator` | `\|`    | String that separates the lines in the entity state.               |

The card can also be set up from the visual card editor.

### Text format

The entity state holds the lines separated by `|`, for example:

```
HEATING        HA OK|Zones:12345678901|  ##.####.### 9/11|WiFi -58  up 3d04h
```

- Each line is padded with spaces or cut to the display width, missing lines stay empty.
- The font covers ASCII 0x20–0x7E like the HD44780 ROM. Accented letters are shown without the accent (`č` → `c`), `°` is shown as the degree ring and anything else as `?`.
- When the entity is `unavailable` or `unknown`, the backlight goes dark and a note appears under the display.
- A tap on the card opens the entity's more-info dialog.

A Home Assistant state can hold at most 255 characters, which is enough for 4 lines of 40 characters.

## Themes

| `blue` | `green` |
|---|---|
| ![blue](docs/blue.png) | ![green](docs/green.png) |
| **`amber`** | **`white`** |
| ![amber](docs/amber.png) | ![white](docs/white.png) |

Other sizes, here 16×2 with `pcb: true`:

![16x2](docs/16x2.png)

Entity unavailable (backlight off):

![off](docs/off.png)

## Feeding it from ESPHome

Let the display lambda build the lines once, print them on the real LCD and publish the same text to Home Assistant through a template text sensor. It is sent only when the content changes.

```yaml
sensor:
  - platform: uptime
    id: uptime_s
    internal: true

text_sensor:
  - platform: template
    id: lcd_text
    name: "LCD"
    icon: "mdi:card-text-outline"
    entity_category: diagnostic
    update_interval: never

i2c:
  sda: GPIO21
  scl: GPIO22

display:
  - platform: lcd_pcf8574
    dimensions: 20x4
    address: 0x27
    update_interval: 1s
    lambda: |-
      // Build the lines first (max. 20 characters each, nothing spills over).
      char l[4][21] = {"", "", "", ""};
      snprintf(l[0], sizeof(l[0]), "HEATING        HA OK");
      snprintf(l[1], sizeof(l[1]), "Uptime %10.0f s", id(uptime_s).state);
      // ... fill l[2] and l[3] ...

      // Print them on the LCD and send them to Home Assistant, separated by '|'.
      std::string all;
      for (int r = 0; r < 4; r++) {
        it.print(0, r, l[r]);
        char p[21];
        snprintf(p, sizeof(p), "%-20s", l[r]);
        if (r > 0) all += '|';
        all += p;
      }
      if (id(lcd_text).state != all) id(lcd_text).publish_state(all);
```

### Keep the recorder clean

If the display content changes every few seconds (rotating pages, a clock), there is no point in storing its history. Exclude the LCD sensors from the recorder in `configuration.yaml` and restart Home Assistant:

```yaml
recorder:
  exclude:
    entity_globs:
      - sensor.*_lcd
```

### Without ESPHome

Any sensor will do. A template sensor (Settings → Devices & services → Helpers → Template) with a state like this shows live values on the virtual display:

```jinja
{{ 'Outside %5.1f C' | format(states('sensor.outside_temperature') | float(0)) }}|{{ now().strftime('%H:%M:%S') }}
```

## Credits and license

MIT License, see [LICENSE](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The 5×8 font bit patterns come from `LCD_FONT` of [luma.core](https://github.com/rm-hull/luma.core) (MIT License, © Richard Hull and contributors).
