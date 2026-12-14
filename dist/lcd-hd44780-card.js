/*
 * LCD 20x4 Virtual Card for Home Assistant
 * https://github.com/MarekJavurek/ha-dashboard-lcd-20x4-virtual
 *
 * Renders the text of an entity as a retro HD44780 character LCD module
 * (2004A style): 5x8 dot cells, backlit glass, black bezel and an optional PCB.
 *
 * The entity state holds the display lines separated by "|" (configurable),
 * e.g. "LINE 1|LINE 2|LINE 3|LINE 4".
 *
 * Geometry follows the 2004A datasheet: dot 0.55 mm, dot pitch 0.60 mm,
 * character 5x8 dots (2.95 x 4.75 mm), character pitch 3.55 mm, row pitch 5.35 mm.
 * Other sizes are derived from the same geometry.
 *
 * Font: HD44780-style 5x8 character set, codes 0x20-0x7F (0x7F = degree ring),
 * taken from LCD_FONT of the luma.core project (MIT License, Copyright (c) 2017-2026
 * Richard Hull and contributors; originally from an AVR Freaks 5x7 font, transposed
 * by JLCArchibald). Five columns per glyph, bit 0 = top row.
 *
 * MIT License - see LICENSE and THIRD_PARTY_NOTICES.md.
 */

const CARD_VERSION = "1.0.0";
const CARD_TYPE = "lcd-hd44780-card";

const FONT_HEX = "000000000000005f00000003000300147f147f14242a7f2a12231308646236495522500005030000001c2241000041221c0014083e081408083e080800503000000808080808006060000020100804023e5149453e00427f400042615149462141454b311814127f1027454545393c4a49493001710905033649494936064949291e003636000000563600000814224100141414141400412214080201510906324979413e7e1111117e7f494949363e414141227f4141221c7f494949417f090909013e4149497a7f0808087f00417f41002040413f017f081422417f404040407f020c027f7f0408107f3e4141413e7f090909063e4151215e7f09192946464949493101017f01013f4040403f1f2040201f3f4038403f631408146307087008076151494543007f41410002040810200041417f0004020102044040404040000102040020545454787f484444383844444420384444487f3854545418087e0901020c5252523e7f0804047800447d40002040443d007f1028440000417f40007c041804787c0804047838444444387c14141408081414187c7c080404084854545420043f4440203c4040207c1c2040201c3c4030403c44281028440c5050503c4464544c44000836410000007f0000004136080010080810080000020502";

const FONT = (() => {
  const f = {};
  for (let i = 0; i < FONT_HEX.length / 10; i++) {
    const cols = [];
    for (let c = 0; c < 5; c++) cols.push(parseInt(FONT_HEX.substr((i * 5 + c) * 2, 2), 16));
    f[32 + i] = cols;
  }
  return f;
})();

const DOT = 0.55;
const PITCH = 0.6;
const CHAR_W = 3.55;
const ROW_H = 5.35;

const THEMES = {
  // White dots on a blue backlight (negative STN) - the classic.
  blue: { glassIn: "#2b4bff", glassOut: "#1832c8", off: "#0d1748", lit: "#f0f5ff", unlit: "rgba(255,255,255,0.085)", glow: true },
  // Dark dots on a yellow-green backlight (positive STN).
  green: { glassIn: "#a8cc34", glassOut: "#86a722", off: "#56691f", lit: "#1a260a", unlit: "rgba(0,0,0,0.075)", glow: false },
  // Amber dots on black glass (negative).
  amber: { glassIn: "#1d1407", glassOut: "#0e0a04", off: "#0a0805", lit: "#ffb21a", unlit: "rgba(255,178,26,0.07)", glow: true },
  // Black dots on a white/grey backlight (FSTN).
  white: { glassIn: "#eef2f2", glassOut: "#cfd6d6", off: "#8f9898", lit: "#1b2124", unlit: "rgba(0,0,0,0.05)", glow: false },
};

const n = (v) => +v.toFixed(3);
const clamp = (v, lo, hi, def) => {
  const x = parseInt(v, 10);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def;
};

// Map a character to a glyph code: strip accents, degree sign to the ring glyph,
// anything else outside the font to "?".
function glyphCode(ch) {
  if (ch === "°" || ch === "ß") return 0x7f;
  let c = ch.charCodeAt(0);
  if (c >= 0x20 && c <= 0x7e) return c;
  const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
  c = base.charCodeAt(0);
  return c >= 0x20 && c <= 0x7e ? c : 0x3f;
}

// Split the entity text into display lines, padded / cut to the display width.
function parseLines(raw, cols, rows, separator) {
  const parts = String(raw).split(separator || "|");
  const lines = [];
  for (let r = 0; r < rows; r++) {
    const chars = Array.from(parts[r] || "");
    while (chars.length < cols) chars.push(" ");
    lines.push(chars.slice(0, cols));
  }
  return lines;
}

// Module geometry in mm. For 20x4 this matches the 2004A datasheet exactly.
function layout(cols, rows, pcb) {
  const tw = cols * CHAR_W - PITCH;
  const th = rows * ROW_H - PITCH;
  const vw = tw + 5.6;
  const vh = th + 4.4;
  if (pcb) {
    const bw = vw + 21;
    const bh = vh + 14.8;
    return {
      w: n(bw + 1), h: n(bh + 20),
      bezel: [0.5, 10, n(bw), n(bh)],
      view: [11, 17.4, n(vw), n(vh)],
      text: [13.8, 19.6],
    };
  }
  return {
    w: n(vw + 8), h: n(vh + 8),
    bezel: [0, 0, n(vw + 8), n(vh + 8)],
    view: [4, 4, n(vw), n(vh)],
    text: [6.8, 6.2],
  };
}

// One path of small squares instead of thousands of <rect> elements.
function dotPath(lines, cols, rows, tx, ty, all) {
  let d = "";
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const glyph = all ? null : FONT[glyphCode(lines[r][c])] || FONT[0x3f];
      const x0 = tx + c * CHAR_W;
      const y0 = ty + r * ROW_H;
      for (let col = 0; col < 5; col++) {
        const bits = all ? 0xff : glyph[col];
        if (!bits) continue;
        for (let row = 0; row < 8; row++) {
          if (bits & (1 << row)) {
            d += "M" + n(x0 + col * PITCH) + " " + n(y0 + row * PITCH) + "h" + DOT + "v" + DOT + "h-" + DOT + "z";
          }
        }
      }
    }
  }
  return d;
}

function buildSvg(lines, opts) {
  const { cols, rows, theme, on, pcb } = opts;
  const th = THEMES[theme] || THEMES.blue;
  const L = layout(cols, rows, pcb);
  const [bx, by, bw, bh] = L.bezel;
  const [vx, vy, vw, vh] = L.view;
  const [tx, ty] = L.text;

  let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + L.w + " " + L.h + '" role="img" aria-label="LCD ' + cols + "x" + rows + '">';
  s += "<defs>";
  s += '<radialGradient id="bl" cx="50%" cy="50%" r="65%"><stop offset="0%" stop-color="' + th.glassIn + '"/><stop offset="100%" stop-color="' + th.glassOut + '"/></radialGradient>';
  s += '<filter id="glow" x="-2%" y="-5%" width="104%" height="110%"><feGaussianBlur stdDeviation="0.22" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>';
  s += "</defs>";

  if (pcb) {
    // PCB with mounting holes and the 16-pin header pads.
    s += '<rect x="0" y="0" width="' + L.w + '" height="' + L.h + '" rx="1.2" fill="#121821" stroke="#26303d" stroke-width="0.3"/>';
    for (const [hx, hy] of [[2.5, 2.5], [L.w - 2.5, 2.5], [2.5, L.h - 2.5], [L.w - 2.5, L.h - 2.5]]) {
      s += '<circle cx="' + n(hx) + '" cy="' + n(hy) + '" r="1.75" fill="#b8b8ae"/>';
      s += '<circle cx="' + n(hx) + '" cy="' + n(hy) + '" r="1.2" class="hole"/>';
    }
    for (let i = 0; i < 16; i++) {
      const px = n(8 + i * 2.54);
      s += '<circle cx="' + px + '" cy="2.7" r="0.85" fill="#c9c9bf"/>';
      s += '<circle cx="' + px + '" cy="2.7" r="0.42" fill="#0b0d10"/>';
    }
    s += '<text x="8" y="5.9" font-size="1.4" fill="#8f99a6" font-family="monospace" text-anchor="middle">1</text>';
    s += '<text x="46.1" y="5.9" font-size="1.4" fill="#8f99a6" font-family="monospace" text-anchor="middle">16</text>';
  }

  // Black plastic bezel and the backlit glass.
  s += '<rect x="' + bx + '" y="' + by + '" width="' + bw + '" height="' + bh + '" rx="0.6" fill="#06070a"/>';
  s += '<rect x="' + n(bx + 0.6) + '" y="' + n(by + 0.6) + '" width="' + n(bw - 1.2) + '" height="' + n(bh - 1.2) + '" rx="0.4" fill="none" stroke="#1b1f26" stroke-width="0.35"/>';
  s += '<rect x="' + vx + '" y="' + vy + '" width="' + vw + '" height="' + vh + '" fill="' + (on ? "url(#bl)" : th.off) + '"/>';
  s += '<rect x="' + vx + '" y="' + vy + '" width="' + vw + '" height="' + vh + '" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="0.4"/>';

  // Unlit dot grid of every cell, then the lit dots of the text.
  s += '<path d="' + dotPath(null, cols, rows, tx, ty, true) + '" fill="' + th.unlit + '"/>';
  if (on) {
    s += '<path d="' + dotPath(lines, cols, rows, tx, ty, false) + '" fill="' + th.lit + '"' + (th.glow ? ' filter="url(#glow)"' : "") + "/>";
  }
  s += "</svg>";
  return s;
}

if (typeof HTMLElement !== "undefined") {
  class LcdHd44780Card extends HTMLElement {
    setConfig(config) {
      if (!config || !config.entity) throw new Error("Please define an entity (a sensor holding the display text).");
      this._config = {
        theme: "blue",
        pcb: true,
        separator: "|",
        ...config,
        columns: clamp(config.columns, 8, 40, 20),
        rows: clamp(config.rows, 1, 4, 4),
      };
      this._key = null;
      if (!this.shadowRoot) {
        this.attachShadow({ mode: "open" });
        this.shadowRoot.innerHTML =
          "<style>" +
          "ha-card{padding:12px;cursor:pointer;overflow:hidden}" +
          ".title{font-size:16px;font-weight:500;margin:0 4px 8px}" +
          ".lcd svg{display:block;width:100%;height:auto}" +
          ".hole{fill:var(--card-background-color,var(--ha-card-background,#1c1c1c))}" +
          ".note{font-size:12px;color:var(--secondary-text-color);margin:6px 4px 0}" +
          "</style>" +
          '<ha-card><div class="title" hidden></div><div class="lcd"></div><div class="note" hidden></div></ha-card>';
        this.shadowRoot.querySelector("ha-card").addEventListener("click", () => {
          this.dispatchEvent(new CustomEvent("hass-more-info", {
            bubbles: true, composed: true, detail: { entityId: this._config.entity },
          }));
        });
      }
      const title = this.shadowRoot.querySelector(".title");
      title.textContent = this._config.title || "";
      title.hidden = !this._config.title;
      if (this._hass) this.hass = this._hass;
    }

    set hass(hass) {
      this._hass = hass;
      if (!this._config) return;
      const cfg = this._config;
      const st = hass.states[cfg.entity];
      const raw = st ? st.state : "unavailable";
      const on = !!st && raw !== "unavailable" && raw !== "unknown";
      const key = [raw, on, cfg.theme, cfg.pcb, cfg.columns, cfg.rows, cfg.separator].join("\u0000");
      if (key === this._key) return;
      this._key = key;
      const lines = parseLines(on ? raw : "", cfg.columns, cfg.rows, cfg.separator);
      this.shadowRoot.querySelector(".lcd").innerHTML = buildSvg(lines, {
        cols: cfg.columns, rows: cfg.rows, theme: cfg.theme, on, pcb: cfg.pcb !== false,
      });
      const note = this.shadowRoot.querySelector(".note");
      note.textContent = on ? "" : (st ? "Display is unavailable." : "Entity " + cfg.entity + " not found.");
      note.hidden = on;
    }

    getCardSize() {
      if (!this._config) return 4;
      return this._config.pcb === false ? Math.max(2, this._config.rows) : this._config.rows + 2;
    }

    getGridOptions() {
      return { columns: 12, min_columns: 6 };
    }

    static getStubConfig(hass) {
      const ent = hass ? Object.keys(hass.states).find((e) => e.startsWith("sensor.") && e.endsWith("_lcd")) : undefined;
      return { entity: ent || "", theme: "blue", pcb: true };
    }

    static getConfigForm() {
      return {
        schema: [
          { name: "entity", required: true, selector: { entity: {} } },
          { name: "title", selector: { text: {} } },
          {
            type: "grid", name: "", schema: [
              { name: "theme", selector: { select: { mode: "dropdown", options: [
                { value: "blue", label: "Blue (white on blue)" },
                { value: "green", label: "Green (dark on yellow-green)" },
                { value: "amber", label: "Amber (amber on black)" },
                { value: "white", label: "White (black on white)" },
              ] } } },
              { name: "pcb", selector: { boolean: {} } },
              { name: "columns", selector: { number: { min: 8, max: 40, mode: "box" } } },
              { name: "rows", selector: { number: { min: 1, max: 4, mode: "box" } } },
              { name: "separator", selector: { text: {} } },
            ],
          },
        ],
      };
    }
  }

  if (!customElements.get(CARD_TYPE)) {
    customElements.define(CARD_TYPE, LcdHd44780Card);
    console.info("%c LCD-HD44780-CARD %c v" + CARD_VERSION + " ", "color:#f0f5ff;background:#1832c8;font-weight:700", "color:#1832c8;background:#f0f5ff");
  }
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === CARD_TYPE)) {
    window.customCards.push({
      type: CARD_TYPE,
      name: "LCD 20x4 Virtual Card",
      description: "Retro HD44780 character LCD showing the text of a sensor (lines separated by |).",
      preview: true,
      documentationURL: "https://github.com/MarekJavurek/ha-dashboard-lcd-20x4-virtual",
    });
  }
}

export { buildSvg, parseLines, layout, THEMES, CARD_VERSION };
