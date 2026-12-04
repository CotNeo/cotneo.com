# cotneo.com — Personal Portfolio

Personal portfolio of **Furkan Akar — Full-Stack & Mobile Software Developer**.
Live at [cotneo.com](https://cotneo.com).

## Tech stack

- **Framework**: Next.js 15 (App Router), React 19, TypeScript
- **Styling**: Tailwind CSS v4 with custom design tokens (dark "engineering blueprint" theme)
- **Fonts**: Inter + JetBrains Mono via `next/font`
- **AI assistant**: OpenAI API with language detection (TR/EN) and fallback responses
- **Data**: Vercel KV for chat rate limiting and caching; GitHub API for live repo stats
- **Deployment**: Vercel

## Architecture

All site content (experience, projects, skills, education) lives in a single typed data
file — updating the site means editing one file:

```
src/
├── data/profile.ts          # single source of truth for all content
├── app/
│   ├── layout.tsx           # SEO metadata + JSON-LD Person schema
│   ├── page.tsx             # section composition
│   ├── matrix/page.tsx      # /matrix — the playable CV (see below)
│   └── api/
│       ├── chat/            # AI assistant (OpenAI + fallbacks + rate limiting)
│       └── github/          # live GitHub stats
└── components/
    ├── ui/                  # Reveal (scroll animation), SectionHeading
    ├── Hero.tsx             # terminal-card hero
    ├── Experience.tsx       # timeline
    ├── Skills.tsx           # skill groups with honest proficiency levels
    ├── matrix/              # /matrix interface: HUD, minimap, joystick, section panels
    └── ...                  # About, Projects, Certificates, Contact, Footer
game/                        # /matrix world: three.js engine, shaders, map layout, audio
```

Sections animate with a lightweight IntersectionObserver + CSS transition
(`prefers-reduced-motion` respected) — no animation library on the main page,
no WebGL. First Load JS ≈ 171 kB.

## /matrix — the playable CV

[cotneo.com/matrix](https://www.cotneo.com/matrix) is the same portfolio as a small
three.js game: a rain-soaked city at night, seen from above, with one landmark per site
section (About, Experience, Projects, Skills, GitHub, Contact, CV). Walk onto a
landmark's glowing pad — or pick it from the top bar — and that section opens in a side
panel.

- **Two looks, one world**: every surface can be drawn as the real city (wet asphalt,
  lit windows, street lamps, rain) or as the code underneath it (green glyphs on black).
  The game boots as code; "jacking in" lets reality spread out from the player, and `V`
  flips between the two at any time.
- **Core stack up front**: `coreStack` in `src/data/profile.ts` is written on the
  billboards around the spawn plaza, painted in a ring on the road, and leads the About
  and Skills panels.
- **One source of truth**: every panel renders from `src/data/profile.ts`, and the GitHub
  node calls the same `/api/github/stats` route as the classic site.
- **Isolated bundle**: three.js is loaded with `next/dynamic` on `/matrix` only, so the
  main page stays WebGL-free.
- **No assets**: the city, the figures and the sound are all procedural (instanced
  geometry, GLSL, canvas-drawn road and sign textures, Web Audio rain, thunder and
  gunfire).
- **Agents**: programs in dark suits patrol the ring road. One that sees you gives chase,
  fires at range (a laser shows where the shot will go) and strikes up close. Break its
  line of sight, outrun it, or reach a plaza — agents cannot step onto one. `F` strikes
  (every third blow is a kick), `Space` is focus: a dash that nothing can touch while the
  world drops to quarter speed. Running out of health only puts you back at the spawn
  plaza, agents freeze while a panel is open, and `P` switches the hunt off entirely.
- **Controls**: WASD / arrows, Shift to sprint, E to open a node, click or tap to walk,
  1–7 to jump to a section, V for code view; on touch screens a stick and two fight
  buttons appear.
- **Adaptive quality**: bloom and pixel ratio step down automatically when the frame rate
  drops; `?q=0…3` forces a tier.
- Progress (visited nodes, collected shards, sound) is kept in `localStorage`.
