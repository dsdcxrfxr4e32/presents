# UX/UI guidelines

The founder's own text, 24 Dec 2026. They apply to every screen. Where they differ from `docs/spec.md` section 6, these win.
He asked for a prioritised plan first and said "Wait for my go-ahead before editing": work that applies these guidelines to existing screens starts only once he has said yes to it.

Before changing code, scan the app's components and give me a prioritized plan of where each guideline has the highest impact. Skip any that don't fit a screen or would slow down frequent work. Keep performance high, avoid gimmicky or distracting motion, and respect prefers-reduced-motion everywhere. Wait for my go-ahead before editing.

## 1. Ten UX principles

1. Pulse to confirm success. Replace static "Saved" / success states with a brief, tactile confirmation (an animated checkmark draw and a subtle scale pulse), so users immediately feel that an action succeeded.
2. Expand the same element. When opening a card, row or preview into a detail view, expand the same element with shared-layout transitions instead of hard-swapping to a disconnected view, so the eye keeps spatial continuity.
3. Crossfade icons with a subtle blur. When an icon changes state (copy to check, filter/sort toggle, status icon), use a quick crossfade and light blur rather than an abrupt snap that feels like a glitch.
4. Rubber-band past the edge. On scrollable lists, drawers and panels, allow natural elastic overscroll and spring-back instead of harsh dead stops, especially on touch.
5. Reveal with masks, not just fades. For primary content entrances (headers, cards, imagery, key sections), use clean masked clip/wipe reveals rather than generic opacity fades.
6. Stage the focus. Whenever a modal, dialog, drawer or popover opens, dim and visually push back the background (darkening or subtle blur), so nothing behind it competes for attention.
7. Respect frequency of use. The more often a control is used (search bars, command menus, quick filters, daily logging), the less it should animate. High-frequency menus and actions appear instantly, with zero unnecessary motion.
8. Fitts's Law (big, close targets). Replace tiny, hard-to-hit corner close icons and cramped controls with generous, well-placed primary actions: clear bottom/center buttons and comfortable hit areas, especially on mobile.
9. Hick's Law (fewer choices, faster decisions). Trim bloated dropdowns, action menus and toolbars down to the essential choices, so users don't stall scanning long lists. Trim and regroup toolbars, but never fold menus: see the menu rule in section 5.
10. Doherty Threshold (under 400ms perceived response). Every interactive action (toggles, checks, status updates, saves, quick edits) must feel instant. Use optimistic UI updates with graceful rollback on error instead of making the user wait on the server.

## 2. Ten motion transitions

1. Dark-mode wipe. If there is a dark mode, expand a circular mask outward from the toggle button (View Transitions API / clip-path), so the new theme spreads across the page like ink.
2. Number odometer. For live KPIs, totals, hours and financial counters, roll each digit vertically into place instead of abruptly swapping the text.
3. Text decode (use sparingly). For hero headers, welcome banners or key view titles, briefly scramble characters before locking them into the final headline. Never on dense data or frequent tables.
4. Drag lift. On drag-and-drop lists and cards, slightly scale up the dragged item, deepen its shadow so it lifts off the surface, and smoothly part the neighboring rows as it moves.
5. Avatar fan-out. Where avatars overlap in a stack, fan them apart on hover/focus so every face is visible.
6. Toast stack. When several notifications are active, stack them into a compact layered 3D pile (back cards scaled down and slightly offset), and expand them into a full readable list on hover/tap.
7. Swipe actions (touch lists). Slide the row horizontally to reveal colored action buttons underneath (such as Archive / Delete), whose backgrounds stretch elastically as the user pulls further.
8. Checkmark draw. For completion and confirmation, animate an SVG stroke so the outer circle draws closed first, then the checkmark draws itself from left to right.
9. Carousel depth. Keep the active center card full-sized, opaque and sharp while the side cards subtly shrink, fade and blur, smoothly focusing the incoming card as the user drags.
10. Delete collapse. When deleting or dismissing a row, animate its height to zero while fading its content, so the rows underneath slide up instead of jumping.

## 3. Nested rounded corners

Never give a nested child the same border-radius as its parent when padding is tight. It makes the diagonal corner gap wider than the straight-edge gap, and the UI feels off.

- R_outer = the outer container's border-radius
- d = border_width + padding (always include the border, even if it's 1px)
- R_own = the inner element's natural standalone radius

Calculate R_inner from d:

1. Tight (0 <= d <= 0.5 * R_outer): R_inner = R_outer - border_width - padding. Example: 12px card, 1px border, 4px padding gives 7px.
2. Medium (0.5 * R_outer < d <= R_outer): R_inner = 0.5 * R_outer. Never let subtraction crush an inner element to sharp 0px corners.
3. Roomy (R_outer < d < 2 * R_outer), ease back toward the child's own radius: t = (d - R_outer) / R_outer; R_inner = (0.5 * R_outer) + t * (R_own - 0.5 * R_outer)
4. Far apart (d >= 2 * R_outer): R_inner = R_own

Build it as reusable CSS custom properties (--outer-radius, --outer-border, --outer-padding, --own-radius), so the corners stay right whenever padding or radius changes.

## 4. Buttons lit from above

Primary and key buttons should feel tactile and lit from above instead of flat, using the brand's own button colors.

1. Gentle top-to-bottom gradient: a slightly lighter tint at the top, the base brand color at the bottom.
2. Four-layer shadow: a top edge light, a bottom edge shade, a tight contact shadow, and a soft ambient glow in the button's own color (about 60% opacity).
3. Pressed state: remove the top highlight and outer lift, nudge the button down 1px, and flip to an inner recessed shadow.

```css
.btn-primary {
  background: linear-gradient(var(--btn-top), var(--btn-base));
  box-shadow:
    inset 0 1px 0 #ffffff59,
    inset 0 -2px 0 #0003,
    0 1px 2px #0006,
    0 8px 24px -6px var(--btn-glow);
}

.btn-primary:active {
  translate: 0 1px;
  box-shadow: inset 0 2px 4px #0004;
}
```

## 5. Look and consistency rules

- The top left of every page (logo, name, three dots) sits in exactly the same position.
- Every module has the same overall feel when it first opens.
- The feel is polished, simple, sleek and really smart, as if it came out of Architectural Digest. That is the feel, not something to copy.
- Never wrap text in tables. Notes go inline beside the value.
- Pills in the same row all have the same dimensions.
- Every three-dots menu opens right at the pointer, downward, with everything expanded.
- Greek text in capitals never carries accent marks.
- On the phone, project lists always sort descending, newest first.
- People lists show Greek names first in Greek order, then English names A to Z.

## 6. How to work with me on design

- Offer three visibly different design options for every new screen or visual change, as zoomed-in pictures or short animations where every word is readable.
- When I type ddd or δδδ, I want design options. The number of letters is the number of options.
- Bring me one idea and one question at a time, each with its benefits and possible downsides.
- My sketches show what a screen does, not how it should look. Match the look of the rest of the app.
- Once I pick an option, build it and put it live without asking again. If the build adds anything beyond the picture I picked, show me first.
- After it goes live, tell me where to look, and wait for my OK before the next step.
