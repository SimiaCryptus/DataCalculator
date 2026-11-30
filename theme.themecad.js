export default {
  project: 'DataCalculator',

  output: {
    css: 'harness/tokens.css',
    manifest: 'harness/themes.js',
    prefix: 'color-',
    format: 'oklch',
    scope: ':root',
    switchMode: ['media', 'attribute'],
    defaultTheme: 'light',
    fallback: false,
  },

  pcad: `space oklab
units none deg
gamut srgb

# Structural lightness steps (overridden per theme)
var surfaceStep          =  0.032  locked
var surface2Step         = -0.018  locked
var editorStep           = -0.006  locked
var gutterStep           = -0.004  locked
var borderContrast       =  1.25   locked
var borderStrongContrast =  1.55   locked
var textContrast         = 12.0    locked
var mutedContrast        =  4.5    locked
var statusContrast       =  4.5    locked
var accentHueOffset      =  36     locked

# Anchors (fixed inputs per theme)
point canvas at oklch(96.5% 0.008 270) anchor
point brand  at #5a4ff3                anchor

# Orientation points (hue/chroma guides, not exported to CSS)
point surfaceTint at oklch(95% 0.010 270) orientation
point readingGray at oklch(45% 0.022 268) orientation
point statusGood  at oklch(56% 0.155 152) orientation
point statusBad   at oklch(56% 0.200 22)  orientation
point statusWarn  at oklch(58% 0.145 68)  orientation
point statusInfo  at oklch(54% 0.145 240) orientation

# Derived surfaces
point surface      at oklch(99.5% 0.002 270) derived
point surface2     at oklch(97.8% 0.006 270) derived
point editorBg     at oklch(99.0% 0.004 270) derived
point editorGutter at oklch(96.0% 0.008 270) derived

# Derived reading & chrome
point text         at oklch(24% 0.030 270) derived
point textMuted    at oklch(52% 0.030 268) derived
point border       at oklch(91% 0.014 270) derived
point borderStrong at oklch(85% 0.020 270) derived

# Derived brand & accents
point accent   at oklch(60% 0.21 305) derived
point onBrand  at oklch(99% 0.004 270) derived
point onStatus at oklch(99% 0.004 270) derived

# Derived semantic status
point good at oklch(52% 0.145 152) derived
point bad  at oklch(55% 0.195 22)  derived
point warn at oklch(54% 0.135 68)  derived
point info at oklch(52% 0.140 240) derived

# Surface ramp
dL canvas surface      = surfaceStep
dL surface surface2    = surface2Step
dL surface editorBg    = editorStep
dL canvas editorGutter = gutterStep
lock H surfaceTint surface surface2 editorBg editorGutter weight 0.3
lock C canvas surface2 editorGutter weight 0.5
C surface  <= 0.015
C editorBg <= 0.015

# Reading family (text & borders)
lock H readingGray text textMuted border borderStrong
lock C readingGray text textMuted border borderStrong weight 0.3
contrast text surface         >= textContrast
contrast text canvas          >= textContrast
contrast textMuted surface    >= mutedContrast
contrast textMuted canvas     >= mutedContrast
contrast border surface       >= borderContrast
contrast borderStrong surface >= borderStrongContrast
distance surface textMuted    -> min weight 0.05
distance surface border       -> min weight 0.05
distance surface borderStrong -> min weight 0.05

# Accent & foreground on solid fills
dH brand accent = accentHueOffset
lock L brand accent weight 0.5
lock C brand accent weight 0.3
contrast accent surface >= 3.5
contrast onBrand brand  >= 4.5
contrast onBrand accent >= 4.5
lock H readingGray onBrand weight 0.2
C onBrand <= 0.015

# Semantic status colours (accessible against surface, paired with onStatus)
lock H statusGood good
lock H statusBad  bad
lock H statusWarn warn
lock H statusInfo info
lock C statusGood good weight 0.4
lock C statusBad  bad  weight 0.4
lock C statusWarn warn weight 0.4
lock C statusInfo info weight 0.4
contrast good surface >= statusContrast
contrast bad  surface >= statusContrast
contrast warn surface >= statusContrast
contrast info surface >= statusContrast
contrast onStatus good >= 4.5
contrast onStatus bad  >= 4.5
contrast onStatus warn >= 4.5
contrast onStatus info >= 4.5
lock H readingGray onStatus weight 0.2
C onStatus <= 0.015

theme light {
  canvas at oklch(96.5% 0.008 270)
  brand  at #5a4ff3
}

theme warm {
  # Warm antique linen & kraft-paper canvas with pine-emerald & terracotta-plum
  canvas      at oklch(90.5% 0.040 76)
  brand       at oklch(45.5% 0.150 152)
  surfaceTint at oklch(84% 0.048 72)
  readingGray at oklch(38% 0.030 64)
  statusGood  at oklch(45% 0.130 152)
  statusBad   at oklch(47% 0.170 24)
  statusWarn  at oklch(49% 0.130 66)
  statusInfo  at oklch(45% 0.130 242)
  var surfaceStep          =  0.030
  var surface2Step         = -0.022
  var editorStep           = -0.008
  var gutterStep           = -0.012
  var borderContrast       =  1.30
  var borderStrongContrast =  1.65
  var accentHueOffset      =  170
  surface      at oklch(93.5% 0.014 72)
  surface2     at oklch(91.3% 0.024 72)
  editorBg     at oklch(92.7% 0.014 72)
  editorGutter at oklch(89.3% 0.032 72)
  text         at oklch(22% 0.030 64)
  textMuted    at oklch(44% 0.030 64)
  border       at oklch(81% 0.030 64)
  borderStrong at oklch(73% 0.030 64)
  accent       at oklch(45% 0.135 322)
  onBrand      at oklch(98% 0.006 152)
  onStatus     at oklch(98% 0.006 72)
  good         at oklch(44% 0.130 152)
  bad          at oklch(46% 0.165 24)
  warn         at oklch(47% 0.125 66)
  info         at oklch(44% 0.130 242)
}

theme sakura {
  # Cherry-blossom petal-pink canvas with crimson-cherry & matcha jade
  canvas      at oklch(89.5% 0.060 352)
  brand       at oklch(46.0% 0.190 356)
  surfaceTint at oklch(83% 0.070 350)
  readingGray at oklch(36% 0.034 346)
  statusGood  at oklch(43% 0.125 152)
  statusBad   at oklch(45% 0.165 24)
  statusWarn  at oklch(47% 0.125 66)
  statusInfo  at oklch(44% 0.125 242)
  var surfaceStep          =  0.030
  var surface2Step         = -0.022
  var editorStep           = -0.008
  var gutterStep           = -0.012
  var borderContrast       =  1.30
  var borderStrongContrast =  1.65
  var accentHueOffset      =  166
  surface      at oklch(92.5% 0.014 350)
  surface2     at oklch(90.3% 0.032 350)
  editorBg     at oklch(91.7% 0.014 350)
  editorGutter at oklch(88.3% 0.048 350)
  text         at oklch(21% 0.034 346)
  textMuted    at oklch(43% 0.034 346)
  border       at oklch(80% 0.034 346)
  borderStrong at oklch(72% 0.034 346)
  accent       at oklch(45% 0.130 162)
  onBrand      at oklch(98% 0.006 356)
  onStatus     at oklch(98% 0.006 350)
  good         at oklch(43% 0.125 152)
  bad          at oklch(45% 0.165 24)
  warn         at oklch(47% 0.125 66)
  info         at oklch(44% 0.125 242)
}

theme oceanic {
  # Luminous sea-glass & coastal lagoon canvas with deep cobalt & tangerine
  canvas      at oklch(89.0% 0.056 216)
  brand       at oklch(44.5% 0.175 252)
  surfaceTint at oklch(82% 0.068 220)
  readingGray at oklch(36% 0.032 232)
  statusGood  at oklch(43% 0.125 152)
  statusBad   at oklch(45% 0.165 24)
  statusWarn  at oklch(47% 0.125 66)
  statusInfo  at oklch(44% 0.125 242)
  var surfaceStep          =  0.030
  var surface2Step         = -0.022
  var editorStep           = -0.008
  var gutterStep           = -0.012
  var borderContrast       =  1.30
  var borderStrongContrast =  1.65
  var accentHueOffset      =  158
  surface      at oklch(92.0% 0.014 220)
  surface2     at oklch(89.8% 0.030 220)
  editorBg     at oklch(91.2% 0.014 220)
  editorGutter at oklch(87.8% 0.044 220)
  text         at oklch(21% 0.032 232)
  textMuted    at oklch(43% 0.032 232)
  border       at oklch(80% 0.032 232)
  borderStrong at oklch(72% 0.032 232)
  accent       at oklch(45% 0.130 50)
  onBrand      at oklch(98% 0.006 252)
  onStatus     at oklch(98% 0.006 220)
  good         at oklch(43% 0.125 152)
  bad          at oklch(45% 0.165 24)
  warn         at oklch(47% 0.125 66)
  info         at oklch(44% 0.125 242)
}

theme solarized {
  # Sunlit golden ochre parchment canvas with deep cyan-teal & magenta-rose
  canvas      at oklch(90.5% 0.068 92)
  brand       at oklch(44.0% 0.135 198)
  surfaceTint at oklch(83% 0.078 88)
  readingGray at oklch(38% 0.030 84)
  statusGood  at oklch(44% 0.125 152)
  statusBad   at oklch(46% 0.165 24)
  statusWarn  at oklch(48% 0.125 66)
  statusInfo  at oklch(44% 0.125 242)
  var surfaceStep          =  0.030
  var surface2Step         = -0.022
  var editorStep           = -0.008
  var gutterStep           = -0.012
  var borderContrast       =  1.30
  var borderStrongContrast =  1.65
  var accentHueOffset      =  152
  surface      at oklch(93.5% 0.014 88)
  surface2     at oklch(91.3% 0.034 88)
  editorBg     at oklch(92.7% 0.014 88)
  editorGutter at oklch(89.3% 0.052 88)
  text         at oklch(22% 0.030 84)
  textMuted    at oklch(44% 0.030 84)
  border       at oklch(81% 0.030 84)
  borderStrong at oklch(73% 0.030 84)
  accent       at oklch(45% 0.135 350)
  onBrand      at oklch(98% 0.006 198)
  onStatus     at oklch(98% 0.006 88)
  good         at oklch(44% 0.125 152)
  bad          at oklch(46% 0.165 24)
  warn         at oklch(48% 0.125 66)
  info         at oklch(44% 0.125 242)
}

theme lavender {
  # Dreamy wisteria-lilac canvas with royal amethyst & warm olive-gold
  canvas      at oklch(88.5% 0.062 294)
  brand       at oklch(44.0% 0.200 288)
  surfaceTint at oklch(82% 0.072 292)
  readingGray at oklch(36% 0.036 288)
  statusGood  at oklch(43% 0.125 152)
  statusBad   at oklch(45% 0.165 24)
  statusWarn  at oklch(47% 0.125 66)
  statusInfo  at oklch(44% 0.125 242)
  var surfaceStep          =  0.030
  var surface2Step         = -0.022
  var editorStep           = -0.008
  var gutterStep           = -0.012
  var borderContrast       =  1.30
  var borderStrongContrast =  1.65
  var accentHueOffset      =  164
  surface      at oklch(91.5% 0.014 292)
  surface2     at oklch(89.3% 0.032 292)
  editorBg     at oklch(90.7% 0.014 292)
  editorGutter at oklch(87.3% 0.048 292)
  text         at oklch(21% 0.036 288)
  textMuted    at oklch(43% 0.036 288)
  border       at oklch(79% 0.036 288)
  borderStrong at oklch(71% 0.036 288)
  accent       at oklch(44% 0.110 92)
  onBrand      at oklch(98% 0.006 288)
  onStatus     at oklch(98% 0.006 292)
  good         at oklch(43% 0.125 152)
  bad          at oklch(45% 0.165 24)
  warn         at oklch(47% 0.125 66)
  info         at oklch(44% 0.125 242)
}

theme dark {
  canvas      at oklch(16.5% 0.022 272)
  brand       at #8b83ff
  surfaceTint at oklch(24% 0.028 272)
  readingGray at oklch(82% 0.026 270)
  statusGood  at oklch(78% 0.165 152)
  statusBad   at oklch(72% 0.185 20)
  statusWarn  at oklch(79% 0.145 72)
  statusInfo  at oklch(78% 0.135 232)
  var surfaceStep          = 0.042
  var surface2Step         = 0.036
  var editorStep           = -0.022
  var gutterStep           = 0.016
  var borderContrast       = 1.35
  var borderStrongContrast = 1.75
  surface      at oklch(20.7% 0.014 272)
  surface2     at oklch(24.3% 0.022 272)
  editorBg     at oklch(18.5% 0.014 272)
  editorGutter at oklch(18.1% 0.022 272)
  text         at oklch(93% 0.016 272)
  textMuted    at oklch(68% 0.038 270)
  border       at oklch(30% 0.034 272)
  borderStrong at oklch(36% 0.040 272)
  accent       at oklch(73% 0.18 308)
  onBrand      at oklch(14% 0.010 272)
  onStatus     at oklch(14% 0.010 272)
  good         at oklch(78% 0.165 152)
  bad          at oklch(72% 0.185 20)
  warn         at oklch(79% 0.145 72)
  info         at oklch(78% 0.135 232)
}

theme synthwave {
  # Royal ultraviolet-plum canvas with neon magenta & electric cyan
  canvas      at oklch(22.0% 0.085 292)
  brand       at oklch(74.0% 0.230 348)
  surfaceTint at oklch(30% 0.095 288)
  readingGray at oklch(82% 0.032 295)
  statusGood  at oklch(82% 0.155 152)
  statusBad   at oklch(75% 0.175 20)
  statusWarn  at oklch(83% 0.145 76)
  statusInfo  at oklch(82% 0.130 232)
  var surfaceStep          =  0.042
  var surface2Step         =  0.036
  var editorStep           = -0.022
  var gutterStep           =  0.016
  var borderContrast       =  1.40
  var borderStrongContrast =  1.85
  var accentHueOffset      =  168
  surface      at oklch(26.2% 0.015 288)
  surface2     at oklch(29.8% 0.045 288)
  editorBg     at oklch(24.0% 0.015 288)
  editorGutter at oklch(23.6% 0.045 288)
  text         at oklch(95% 0.025 295)
  textMuted    at oklch(74% 0.032 295)
  border       at oklch(38% 0.032 295)
  borderStrong at oklch(45% 0.032 295)
  accent       at oklch(82% 0.135 156)
  onBrand      at oklch(15% 0.012 295)
  onStatus     at oklch(15% 0.012 295)
  good         at oklch(82% 0.155 152)
  bad          at oklch(75% 0.175 20)
  warn         at oklch(83% 0.145 76)
  info         at oklch(82% 0.130 232)
}

theme cyberAmber {
  # Roasted umber-bronze canvas with molten amber gold & cobalt
  canvas      at oklch(23.0% 0.062 48)
  brand       at oklch(82.5% 0.175 84)
  surfaceTint at oklch(31% 0.070 54)
  readingGray at oklch(82% 0.028 68)
  statusGood  at oklch(82% 0.155 152)
  statusBad   at oklch(75% 0.175 20)
  statusWarn  at oklch(84% 0.145 76)
  statusInfo  at oklch(82% 0.130 232)
  var surfaceStep          =  0.042
  var surface2Step         =  0.036
  var editorStep           = -0.022
  var gutterStep           =  0.016
  var borderContrast       =  1.40
  var borderStrongContrast =  1.85
  var accentHueOffset      =  160
  surface      at oklch(27.2% 0.015 54)
  surface2     at oklch(30.8% 0.038 54)
  editorBg     at oklch(25.0% 0.015 54)
  editorGutter at oklch(24.6% 0.038 54)
  text         at oklch(95% 0.024 68)
  textMuted    at oklch(74% 0.028 68)
  border       at oklch(39% 0.028 68)
  borderStrong at oklch(46% 0.028 68)
  accent       at oklch(78% 0.135 244)
  onBrand      at oklch(15% 0.012 68)
  onStatus     at oklch(15% 0.012 68)
  good         at oklch(82% 0.155 152)
  bad          at oklch(75% 0.175 20)
  warn         at oklch(84% 0.145 76)
  info         at oklch(82% 0.130 232)
}

theme nordic {
  # Deep twilight fjord blue canvas with glacial cyan & aurora coral
  canvas      at oklch(24.5% 0.068 244)
  brand       at oklch(84.0% 0.135 198)
  surfaceTint at oklch(32% 0.074 238)
  readingGray at oklch(82% 0.026 232)
  statusGood  at oklch(82% 0.155 152)
  statusBad   at oklch(76% 0.175 20)
  statusWarn  at oklch(84% 0.145 76)
  statusInfo  at oklch(82% 0.130 232)
  var surfaceStep          =  0.042
  var surface2Step         =  0.036
  var editorStep           = -0.022
  var gutterStep           =  0.016
  var borderContrast       =  1.40
  var borderStrongContrast =  1.85
  var accentHueOffset      =  178
  surface      at oklch(28.7% 0.015 238)
  surface2     at oklch(32.3% 0.040 238)
  editorBg     at oklch(26.5% 0.015 238)
  editorGutter at oklch(26.1% 0.040 238)
  text         at oklch(96% 0.022 232)
  textMuted    at oklch(75% 0.026 232)
  border       at oklch(40% 0.026 232)
  borderStrong at oklch(47% 0.026 232)
  accent       at oklch(80% 0.135 16)
  onBrand      at oklch(15% 0.012 232)
  onStatus     at oklch(15% 0.012 232)
  good         at oklch(82% 0.155 152)
  bad          at oklch(76% 0.175 20)
  warn         at oklch(84% 0.145 76)
  info         at oklch(82% 0.130 232)
}

theme emerald {
  # Lush botanical pine-malachite canvas with sunlit jade & wild orchid
  canvas      at oklch(23.5% 0.066 164)
  brand       at oklch(84.0% 0.165 142)
  surfaceTint at oklch(31% 0.072 160)
  readingGray at oklch(82% 0.026 158)
  statusGood  at oklch(82% 0.155 152)
  statusBad   at oklch(76% 0.175 20)
  statusWarn  at oklch(84% 0.145 76)
  statusInfo  at oklch(82% 0.130 232)
  var surfaceStep          =  0.042
  var surface2Step         =  0.036
  var editorStep           = -0.022
  var gutterStep           =  0.016
  var borderContrast       =  1.40
  var borderStrongContrast =  1.85
  var accentHueOffset      =  175
  surface      at oklch(27.7% 0.015 160)
  surface2     at oklch(31.3% 0.040 160)
  editorBg     at oklch(25.5% 0.015 160)
  editorGutter at oklch(25.1% 0.040 160)
  text         at oklch(95% 0.022 158)
  textMuted    at oklch(74% 0.026 158)
  border       at oklch(39% 0.026 158)
  borderStrong at oklch(46% 0.026 158)
  accent       at oklch(80% 0.135 317)
  onBrand      at oklch(15% 0.012 158)
  onStatus     at oklch(15% 0.012 158)
  good         at oklch(82% 0.155 152)
  bad          at oklch(76% 0.175 20)
  warn         at oklch(84% 0.145 76)
  info         at oklch(82% 0.130 232)
}

theme crimson {
  # Deep burgundy-garnet velvet canvas with molten tangerine & electric aqua
  canvas      at oklch(22.5% 0.080 16)
  brand       at oklch(78.0% 0.185 42)
  surfaceTint at oklch(30% 0.088 20)
  readingGray at oklch(82% 0.026 24)
  statusGood  at oklch(82% 0.155 152)
  statusBad   at oklch(76% 0.175 20)
  statusWarn  at oklch(84% 0.145 76)
  statusInfo  at oklch(82% 0.130 232)
  var surfaceStep          =  0.042
  var surface2Step         =  0.036
  var editorStep           = -0.022
  var gutterStep           =  0.016
  var borderContrast       =  1.40
  var borderStrongContrast =  1.85
  var accentHueOffset      =  158
  surface      at oklch(26.7% 0.015 20)
  surface2     at oklch(30.3% 0.044 20)
  editorBg     at oklch(24.5% 0.015 20)
  editorGutter at oklch(24.1% 0.044 20)
  text         at oklch(95% 0.022 24)
  textMuted    at oklch(74% 0.026 24)
  border       at oklch(38% 0.026 24)
  borderStrong at oklch(45% 0.026 24)
  accent       at oklch(82% 0.130 200)
  onBrand      at oklch(15% 0.012 24)
  onStatus     at oklch(15% 0.012 24)
  good         at oklch(82% 0.155 152)
  bad          at oklch(76% 0.175 20)
  warn         at oklch(84% 0.145 76)
  info         at oklch(82% 0.130 232)
}

theme highContrast {
  canvas      at oklch(10% 0.004 260)
  brand       at #ffd166
  surfaceTint at oklch(16% 0.004 260)
  readingGray at oklch(92% 0.004 260)
  statusGood  at oklch(84% 0.165 150)
  statusBad   at oklch(76% 0.195 22)
  statusWarn  at oklch(86% 0.155 82)
  statusInfo  at oklch(84% 0.135 222)
  var surfaceStep          = 0.045
  var surface2Step         = 0.040
  var editorStep           = -0.020
  var gutterStep           = 0.015
  var borderContrast       = 3.0
  var borderStrongContrast = 4.5
  var textContrast         = 16.0
  var mutedContrast        = 7.0
  var statusContrast       = 7.0
  var accentHueOffset      = 125
  surface      at oklch(14.5% 0.004 260)
  surface2     at oklch(18.5% 0.004 260)
  editorBg     at oklch(12.5% 0.004 260)
  editorGutter at oklch(11.5% 0.004 260)
  text         at oklch(98% 0.002 260)
  textMuted    at oklch(82% 0.004 260)
  border       at oklch(52% 0.004 260)
  borderStrong at oklch(66% 0.004 260)
  accent       at oklch(84% 0.14 210)
  onBrand      at oklch(10% 0.004 260)
  onStatus     at oklch(10% 0.004 260)
  good         at oklch(84% 0.165 150)
  bad          at oklch(76% 0.195 22)
  warn         at oklch(86% 0.155 82)
  info         at oklch(84% 0.135 222)
}

solver gauss-newton iterations 60 tolerance 1e-6`,

  preview: {
    html: `<div class="shell">
  <header><strong>DataCalculator</strong> <span class="badge">valid</span></header>
  <div class="card">
    <p>Primary text on <code>surface</code>. <span class="muted">Muted metadata.</span></p>
    <div class="pills">
      <span class="pill good">✓ valid</span>
      <span class="pill warn">! warning</span>
      <span class="pill bad">✕ error</span>
      <span class="pill info">i note</span>
    </div>
    <p><span class="btn">Primary action</span></p>
  </div>
</div>`,
    css: `body { margin: 0; padding: 20px; font: 14px/1.5 system-ui, sans-serif; background: var(--color-canvas); color: var(--color-text); }
.shell { display: grid; gap: 12px; }
header { display: flex; align-items: center; gap: 10px; }
.badge { padding: 2px 8px; border-radius: 999px; font-size: 12px; background: color-mix(in oklab, var(--color-good) 14%, transparent); color: var(--color-good); }
.card { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 12px; padding: 14px; }
code { background: var(--color-surface-2); padding: 2px 6px; border-radius: 4px; }
.muted { color: var(--color-text-muted); }
.pills { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0; }
.pill { padding: 3px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.pill.good { background: var(--color-good); color: var(--color-on-status); }
.pill.warn { background: var(--color-warn); color: var(--color-on-status); }
.pill.bad { background: var(--color-bad); color: var(--color-on-status); }
.pill.info { background: var(--color-info); color: var(--color-on-status); }
.btn { display: inline-block; background: linear-gradient(135deg, var(--color-brand), var(--color-accent)); color: var(--color-on-brand); border-radius: 8px; padding: 6px 12px; font-weight: 600; }`,
  },
};
