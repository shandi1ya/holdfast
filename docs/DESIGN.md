# Holdfast design plan (v2)

## What the research said, and what we do about it

| Principle (source) | Applied in Holdfast |
|---|---|
| **The 5-second rule:** a screen should answer its main question at a glance (dashboard UX research) | The dashboard opens with "Your turn": the actions waiting on you. Stats shrink to one summary line. |
| **One primary action above the fold** (fintech UX) | Each contract has a "Next step" panel with exactly one main button for your current turn. |
| **Progressive disclosure:** summary first, detail on demand | Paid and future milestones collapse into one-line rows; only live milestones open fully. Records sit in tabs. |
| **Radical transparency:** surface every fee and risk up front | The escrow strip shows where every rupee is. Terms are written as plain consequences, and fees appear in each confirm dialog. |
| **Calm design** for stressful money moments | A cool, quiet palette. Colour is reserved for state. Confirmations state exactly what will move where. |
| **Micro-interactions confirm success** | The strip segment changes state on screen after you act, and the toast uses the same verb as the button. |
| **Never colour alone** (accessibility; about 1 in 12 men are colour-blind) | Money states are encoded by **pattern + icon + words**: hatched = locked, solid = released, dashed outline = not funded. |
| **Empty states are onboarding:** one clear action | Every empty screen says what to do and offers one button. |
| **Bento / modular layouts, purposeful motion** (2026 trends) | A sidebar app shell with a modular contract page. One orchestrated animation on the landing page; everything else moves only when you act. |
| **Respect "stop"** (2026 trend: user control over motion) | `prefers-reduced-motion` turns animation off. |

## Tokens

**Theme (v6, "Klein blue")**

Chosen from three complete theme samples (Editorial, Playful, Klein blue) and four typefaces, all rendered on the real site. v3 used the default bright blue that most generated sites share; v4 (green) and v5 (stone and saffron) didn't land. v6 is a bright, neutral product look with a light sidebar and a single deep ultramarine, International Klein Blue, which is much darker and inkier than the usual UI blue.

| Role | Light | Dark | Why |
|---|---|---|---|
| Page | `#F5F5F3` | `#111114` | Bright neutral grey. Dark mode is neutral graphite, not navy-black |
| Cards | `#FFFFFF` | `#1A1A1F` | |
| Text | `#0D0D12` | `#EDEDF0` | |
| Sidebar | white with a hairline border | `#16161A` | A light frame keeps the whole app bright |
| Actions + money locked in escrow | Klein blue `#002FA7` | `#7C9BFF` | The one strong colour. White text on it in light mode |
| Paid / success | green `#1C7A49` | `#5FC48A` | Money that has been released |
| Waiting on someone | burnt orange `#B4560A` | `#F0A35E` | Kept away from blue so "waiting" never looks like "locked" |
| Dispute / danger | red `#B42318` | `#F07A6E` | Standard error colour |

**Type:** Onest for headlines and text. A friendly, rounded grotesk with a Cyrillic heritage, less common than Inter or Geist. Headlines are set heavy (750) and tight (-0.04em).

Escrow strip states: striped marigold = locked, solid green = paid, dashed outline = not funded yet, striped red = frozen in dispute, blue underline = waiting for review. Pattern + icon + words, never colour alone. Locked (marigold) and paid (green) also differ strongly in lightness, so they stay distinct for red-green colour-blind users.

One signature detail: fine interlaced lines, like the background printing on stamp paper and banknotes (`public/guilloche.svg`). They appear behind the hero preview, on the closing panel and on the link-preview image, and nowhere else.

Every text/background pairing was checked against WCAG AA: 4.5:1 for body text, 3:1 for form borders and icons, in both themes.

Theme: Light, Dark, or Match device (follows the phone/computer setting). Switch from the sidebar or Profile > Appearance.

**Type**
- Bricolage Grotesque (display): characterful, slightly condensed, for headings and money amounts
- IBM Plex Sans (body/UI): engineered and calm, with tabular figures for amounts
- No all-caps labels, no monospace except for real hashes

**Layout**
```
┌─────────┬──────────────────────────────────────────┐
│ Logo    │ Contracts / Portfolio site      [status] │
│ Home    │ ┌ escrow strip ───────────────┐┌ next ─┐ │
│ Wallet  │ │▨▨▨▨▨▨│▨▨▨▨▨▨▨▨▨▨▨│┄┄┄┄┄┄┄┄┄│ │ CTA   │ │
│ New     │ └─────────────────────────────┘└───────┘ │
│         │ milestones (live expanded)   │ people    │
│ clock   │ records tabs                 │ timers    │
│ me ▾    │                              │ terms     │
└─────────┴──────────────────────────────────────────┘
```
Left-aligned throughout. Large panels get a 14px radius, controls 8px, chips are pills. Hierarchy comes from size, not identical cards.

**The one bold element:** the escrow strip. A milestone-by-milestone bar, sized by amount, showing locked, released and unfunded money as a physical object. It appears big on the contract page, small on every list row, and animated in the landing hero.

## Checked against generic defaults (and changed)
- v1 used a warm cream background + serif headings + middle-dot meta lines + uppercase labels + "→" links. All are common AI-design tells → replaced with a cool palette, a grotesque display face, sentence-case labels, real layout instead of dot-joined strings, and no arrow glyphs.
- v1 chopped everything into identical white cards → now lists and rows, with panels only where grouping means something.
