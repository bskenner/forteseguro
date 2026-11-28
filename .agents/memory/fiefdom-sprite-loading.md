---
name: Fiefdom — sprite loading performance
description: Why sprite preparation belongs in the build rather than thousands of per-browser image decodes.
---

Preserve the original sprite artwork, dimensions and frame identifiers while
moving distribution-only atlas preparation to the build.

**Why:** Grouping the original PNG bytes into a single download removed thousands
of network requests but did not improve startup in local headless Chromium:
thousands of individual image decodes remained costly. Pre-rendering a lossless
atlas during the build addressed both costs without changing game rules or art.

**How to apply:** Measure the complete path from starting a map to the loading
overlay disappearing, not only download completion or the debug game handle
becoming available. Graphics warm-up happens after assets and still costs time.
Compare cold and cached runs in the same environment; do not promise those
timings for physical Macs or the public internet.

CPU-side upload/compile timers do not measure GPU completion or presentation.
In software rendering, queued GPU work and redundant draws during the overlay
fade can consume several seconds after the preparation callback resolves.

**Why:** Local A/B measurements showed that reducing preparation time alone
could leave the complete opening time nearly unchanged.

**How to apply:** Include presentation/compositing in startup comparisons;
record the actual renderer and distinguish a physical GPU from SwiftShader.
