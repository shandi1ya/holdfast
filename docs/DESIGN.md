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

**Colour (v3, research-based)**

| Role | Light | Dark | Why |
|---|---|---|---|
| Background (60%) | `#F5F7FB` | `#0E1220` | Calm, cool neutral. Dark mode uses dark grey, never pure black, to avoid eye strain |
| Sidebar / structure (30%) | navy `#0E1630` | `#0A0E19` | Gives the app a firm frame and keeps the content area quiet |
| Brand + actions + money in escrow (10%) | blue `#2647D9` | `#7D93F6` | Blue reads as trust and security, and red-green colour-blind users can still see it |
| Paid / success | green `#15803D` | `#4CC27C` | Green is the colour of money and approval |
| Waiting on someone | amber `#F59E0B` | `#F2B84B` | Standard caution colour |
| Dispute / danger | red `#C8202A` | `#F07178` | Standard error colour |

Escrow strip states: striped blue = locked, solid green = paid, dashed outline = not funded yet, striped red = frozen in dispute, amber underline = waiting for review. Pattern + icon + words, never colour alone.

Every text/background pairing was checked against WCAG AA: 4.5:1 for body text, 3:1 for form borders and icons. The two pairs that failed at first (faint input borders, light text on amber) were fixed before shipping.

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
