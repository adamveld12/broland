# Planet engine

## User interface

Hermes UI is the design system. All interface is built from it.

- `public/hermes.css` and the DM Mono font are exact copies of the design system. Never edit them here: change the design system, then copy it again.
- `public/style.css` only says where things go. Colours, type, borders and control styles come from `hermes.css`, through its variables (`--ink`, `--muted`, `--line`, `--panel`, `--signal`) and classes.
- Which component to use when: `.agents/skills/hermes-ui/SKILL.md`.
- Build with `card`, `fold`, `button` and `press` from `src/shell/dom.ts`, and with the rows of `src/studio/controls.ts` (text, number, slider, colour, switch, choice, select). They give the design system's markup. Add a missing control there, not in the place that needs it.
- One main action per card is `primary`; a button that stays down shows `primary` while it is on (`press`).
- Text on a card: `h-label` for names, DM Mono for values, plain `p` for explanations.
- Anything positioned must land on whole pixels, or its text blurs.
