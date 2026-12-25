# YuktiOps: dashboard icon, favicon and themes

## 1. Brand mark

Two linked hexagons form an infinity loop, crossed by a gold ribbon. A suggested reading for brand copy:

- **Loop:** continuous operations
- **Navy:** stability and trust
- **Green:** healthy systems and growth
- **Gold:** *yukti* (a clever method or solution), the idea that connects the two

`logo-mark.svg` is a vector redraw of the mark in your logo. It leaves out the soft fold shadows of the original.

## 2. Dashboard icon

A rounded square tile with the mark centred, about 80% of the tile width.

| File | Use |
|---|---|
| `dashboard-icon-light.svg` / `-512.png` | Default: app launcher and light interfaces |
| `dashboard-icon-dark.svg` / `-512.png` | Dark interfaces; the navy half is lightened so it stays visible |

## 3. Favicon

The mark has heavier strokes and fills more of a white tile, so it holds up better at small sizes and on dark browser tabs.

| File | Size | Use |
|---|---|---|
| `favicon.svg` | Scalable | Modern browsers |
| `favicon.ico` | 16, 32, 48 px | Older browsers |
| `apple-touch-icon.png` | 180 px | iPhone and iPad home screen |

```html
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
```

## 4. Themes

### Yukti Light (default)

A clean, bright theme for daily work and reports. Navy carries text and navigation, green marks success, and gold is kept for highlights.

### Yukti Dark

A deep navy theme for monitoring screens and long or night shifts. Accents are lighter so they read clearly on dark surfaces.

| Role | Token | Light | Dark |
|---|---|---|---|
| Page background | `--bg` | `#F6F8FB` | `#0B1426` |
| Card surface | `--surface` | `#FFFFFF` | `#131F36` |
| Border | `--border` | `#DCE3EE` | `#263653` |
| Main text | `--text` | `#0F172A` | `#E8EEF9` |
| Secondary text | `--text-muted` | `#52607A` | `#9FB0CC` |
| Primary | `--primary` | `#013277` | `#6EA8FF` |
| Text on primary | `--on-primary` | `#FFFFFF` | `#0B1426` |
| Success | `--success` | `#067A40` | `#2FCB7A` |
| Warning (text, icons) | `--warning` | `#8A5300` | `#FFC21A` |
| Danger | `--danger` | `#B42318` | `#FF8A80` |
| Highlight (decorative) | `--highlight` | `#FFC21A` | `#FFC21A` |

```css
:root {
  --bg:#F6F8FB; --surface:#FFFFFF; --border:#DCE3EE;
  --text:#0F172A; --text-muted:#52607A;
  --primary:#013277; --on-primary:#FFFFFF;
  --success:#067A40; --warning:#8A5300; --danger:#B42318;
  --highlight:#FFC21A;
}
[data-theme="dark"] {
  --bg:#0B1426; --surface:#131F36; --border:#263653;
  --text:#E8EEF9; --text-muted:#9FB0CC;
  --primary:#6EA8FF; --on-primary:#0B1426;
  --success:#2FCB7A; --warning:#FFC21A; --danger:#FF8A80;
  --highlight:#FFC21A;
}
```

### As used in the dashboard

The app adjusts the table above to sit closer to the logo: main buttons are solid navy `#05286F` with white text, links and highlights use a brighter blue, there are no gradients, and the font is Plus Jakarta Sans. The exact values are in `frontend/src/index.css`.

### Usage rules

- Do not use gold or bright green for small text on white.
- Pair status colours with an icon or label, never colour alone.
- Keep clear space around the mark of at least one stroke width.
