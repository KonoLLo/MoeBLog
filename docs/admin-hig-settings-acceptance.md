# Admin HIG settings tabs acceptance

Base: main f4f9830cef9ced14fc7ec08753b5378cec0ca973.

Scope: SiteSettingsPanel's ten sections only; keep its existing ARIA, roving tabindex and key navigation logic. Raise tab targets from 36px/34px to the shared 44px minimum, provide focus-ring spacing inside horizontal scrolling, and make tab reveal immediate when the system requests reduced motion. No change to configuration values, save/validation, maintenance, custom code, source behavior, authentication or permissions.

The existing HIG synthetic-browser acceptance retains the previous 80 tests and adds a separate backend matrix: 13 admin navigation pages and 10 settings sections, both desktop (1440×900) and touch phone (375×812), in light/dark; trusted keyboard ArrowRight/ArrowLeft/Home/End, active tab visibility and focus styles, semantic relationships, 44px target rect, reduced-motion reveal and document width. Existing local fixture returns only synthetic empty/safe configuration objects. Mutation guard blocks and detects all non-GET/HEAD requests other than local mock authentication; no real backend or credentials are used, and no save/cache/connection/test actions are clicked.

Local baseline and modified Vite build (reported rounded metrics):
- Shared homepage index JS 278.86→278.86 kB (gzip 97.47→97.47 kB); index CSS 121.28→121.28 kB (gzip 24.27→24.27 kB).
- Lazy admin JS 181.08→181.19 kB (gzip 55.27→55.31 kB); admin CSS 33.62→33.67 kB (gzip 6.72→6.73 kB). No dependency or resource changes.

CI browser coverage represents synthetic frontend layout and navigation, not real-admin actions, every source dialog, actual third-party configuration, or Safari/iOS native behavior. No external network, production changes, or extra runner.
