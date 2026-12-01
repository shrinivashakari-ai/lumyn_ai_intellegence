# Intelligence theme integration

## Existing theme architecture

- **Basic:** `variants/basic/screens/settings/theme/ThemeContext.jsx` bootstraps the Basic Redux theme, builds its MUI theme, and applies `--app-background`, `--app-content`, and `--app-button` to the document root. Its shared structural palette supplies the existing typography and surfaces.
- **Advanced:** `variants/advanced/screens/settings/theme/ThemeContext.jsx` bootstraps the Advanced Redux/MUI theme. `shared/theme/registry/applyAdvancedCssVariables.js` applies the selected preset or custom palette to root CSS variables, including adaptive page text, button contrast, and premium theme tokens.
- **Customized:** The legacy `variants/customized/screens/settings/theme/ThemeContext.jsx` is part of the old MUI shell, but the active Lumyn app is `variants/customized/lumyn/App.tsx` and uses its Tailwind/CSS-token design instead. `variants/customized/lumyn/lib/theme.ts` applies the saved background, accent, glass surface, and heatmap settings to `--lumyn-*`; `ThemePanel` updates those variables immediately.
- **Variant bootstrap:** `src/index.js` loads only the active variant stylesheet and store. Basic and Advanced mount their MUI provider; the active Customized Lumyn app does not create an additional MUI theme provider.

## Intelligence mapping

The shared Intelligence stylesheet reads the active variant's existing variables directly:

| Intelligence token | Customized Lumyn | Basic and Advanced |
| --- | --- | --- |
| Page background | `--lumyn-bg` | `--app-page-background` / `--app-background` |
| Surface and border | `--lumyn-glass-bg` / `--lumyn-glass-border` | `--dashboard-card-background` / `--app-content` / premium border |
| Text | `--lumyn-text` / `--lumyn-text-secondary` | `--app-page-text` / `--app-page-muted-text` (Basic's existing MUI text colors are the fallback) |
| Text on themed surfaces | `--lumyn-text` | `--dashboard-chart-header-text` for Advanced dark-gradient surfaces; otherwise the inherited page text |
| Primary action | `--lumyn-accent-button` / `--lumyn-accent` | `--app-button-background` / `--app-button` |
| Primary action text | `--lumyn-accent-text` | `--app-button-text` |

These are CSS variable references rather than a second theme state, so token updates are reflected without remounting Intelligence or clearing chat state. Customized Lumyn applies its saved theme draft at dashboard-layout mount before paint; its existing settings remain the source of truth. Accent button text is selected for contrast against both gradient stops. Customized currently exposes background and surface styles, not a separate dark-mode toggle.

## Responsive behavior

At narrow widths, Intelligence navigation becomes horizontally scrollable, the header and metrics wrap, record rows stack, and the local-document panel moves above the chat panel. Chat history is not shown or saved.
