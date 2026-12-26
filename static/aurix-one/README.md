# Aurora Workspace for Aurix One

A presentation layer for Aurix One: graphite surfaces, teal actions, violet focus, readable system fonts, and rounded cards. Shared styles cover the navigation, ordinary panels, Home board cards, desktop sheets, pipeline cards, and Library surfaces. Errors retain a separate rose color.

## Preview

Open `preview.html` alongside `aurora.css`, or serve this directory with a local static server. The sample is read-only, uses clearly fictional data, and has no scripts, external fonts, or service connections. Its links navigate to real sections of the sample.

## Existing Aurix One installation

The desktop app's runtime files are managed separately from this repository. This package does not install or recreate the app. In an existing installation, back up the current app index, copy `aurora.css` beside its stylesheets, and add this link **after** its existing stylesheets (including desktop and cohesion styles):

```html
<link rel="stylesheet" href="aurora.css?v=20261201a">
```

Reload the app. To roll back, remove that link and reload. Keep all existing scripts, services, settings, and routes. Inline appearance settings retain precedence over default theme variables. Custom hardcoded colors in individual panels may still need a separate pass.

This stylesheet changes presentation only. It preserves layout ownership, board dragging, sheet stacking, connection notices, permissions, and action handlers. It does not add a backend, change approvals, validate earnings, or provide automatic deployment.

## Validation and limits

The development checks parse CSS, compile selectors, evaluate representative style cascades against existing runtime styles, check palette contrast, and verify that installation changes only the index stylesheet reference and theme metadata. These are structural checks, not screenshot or native visual acceptance. The sample is not a substitute for the real app's responsive layout. Runtime behavior and the core Python test suite are outside this additive stylesheet package.

The theme introduces no runtime dependencies, JavaScript, image assets, external requests, or saved preferences. System reduced-motion and forced-color preferences are respected.
