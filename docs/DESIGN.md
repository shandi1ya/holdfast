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

**Colour (v4, "stamp paper")**

The earlier palette (blue buttons, cool grey page, navy-black dark mode) is the combination most generated sites and most fintech products share, so it said nothing about Holdfast. This one is drawn from the object the product replaces: the stamp paper an agreement is signed on, and the security printing on it. Pale green paper, dark green ink, a treasury-green frame, and marigold for money that is being held.

| Role | Light | Dark | Why |
|---|---|---|---|
| Page (paper) | `#EEF1EA` | `#0F1E18` | Pale green-grey paper. Dark mode is deep green, like a ledger cover, not navy or black |
| Cards | `#FAFBF7` | `#16281F` | A lighter sheet on the paper |
| Text (ink) | `#142019` | `#E8EEE7` | Green-black ink |
| Frame: sidebar, banner, closing panel | treasury green `#163A2C` | `#0B1712` | Gives the app a firm frame and keeps the content area quiet |
| Actions + money locked in escrow | marigold `#EFA00B` | `#F2B232` | The one bright colour. It marks the thing only Holdfast has: money that is locked. Used for fills only, with dark text on top |
| Brand text and outlines | bronze `#7E4A00` | `#F6C866` | Marigold is too light to read as text on paper, so links, step numbers and selected outlines use this darker shade |
| Paid / success | green `#1C7C45` | `#55C283` | Money that has been released |
| Waiting on someone | ink blue `#2F5D8C` | `#7FB0E0` | Was amber; moved to blue so it can't be confused with the marigold of locked money |
| Dispute / danger | red `#B42318` | `#F07A6E` | Standard error colour |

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
