# Application Aesthetic Guidelines

The look and feel of the app. Follow it when generating, refactoring or polishing UI; the `polish-ui` agent skill grades against this file.

## Style: modern flat

Solid, flat surfaces by default, with a little glass where something floats.

1. Flat first: solid colors and 1px `var(--border-subtle)` borders over 3D effects and heavy gradients. Keep shadows small, e.g. `box-shadow: 0 1px 3px rgba(0,0,0,0.1)` or the `--shadow-sm` / `--shadow-soft` tokens.
2. Glass only for floating layers (sticky headers, modals, overlapping panels): `backdrop-filter: blur(...)` with a semi-transparent background such as `rgba(255,255,255,0.7)`. Panels stay solid.
3. Dense admin and power-user views (inline forms, compact toggles) to save scrolling and clicks. Consumer-facing views get more padding.
4. Soft hover states (a slight background shift or a 1px `translateY`), not dramatic transforms.
5. Terse, actionable labels in the app's playful voice (see [PERSONALITY_GUIDE.md](../PERSONALITY_GUIDE.md)); muted colors for secondary text, bold for primary data.

## Building blocks

- Layers: `body` is `var(--bg-secondary)`; panels and containers are a solid `var(--bg-primary)`, never transparent.
- Buttons: `.btn-premium` (gradient-filled) or `.btn-secondary`, with `-sm` / `-lg` modifiers (`.btn-premium-sm`, `.btn-secondary-lg`). Do not write custom button CSS. Modal and dialog actions use `.btn-primary` / `.btn-danger`.
- Cards: `.card-premium` or `.glass-panel`. `.glass-panel` is a legacy name: it is solid (`var(--bg-primary)`, 1px `var(--border-subtle)` border, `var(--transition-smooth)`) and has no blur, so do not add blur back to it.
- Tokens: colors, fonts (`var(--font-heading)`, `var(--font-body)`), spacing and borders come from `var(--...)` in `frontend/src/assets/css/variables.css` (`var(--text-muted)` etc.), not literal values. The shared classes are in `frontend/src/index.css`. `cssContract.test.js` fails on a raw hex or `white` value in a non-admin stylesheet.
- Status colors: `--success-color` and `--warning-color` are for fills, borders and dots. Text and icons use `--success-text` / `--warning-text`.
- Class names: do not define one class in two page stylesheets. Scope it under the page root, e.g. `:where(.activity-page) .status-pill`. The same test enforces this.
- Responsive: CSS Grid and Flexbox; no fixed pixel containers unless necessary.
