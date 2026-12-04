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
- **One asset**: the figure model. The city, the cars, the textures and the sound are all
  procedural (instanced and extruded geometry, GLSL, canvas-drawn road and sign textures,
  Web Audio rain, thunder and gunfire).
- **People**: the player and the agents are one rigged, motion-captured figure
  (`public/matrix/figure.glb`), dressed in code — clothing is painted in the fragment
  shader from each vertex's bind-pose position, and hair, glasses, the coat's skirt and the
  weapon are small meshes on the bones. Aiming, striking and dodging are layered over the
  mocap by turning individual bones. Everything is at one scale: a figure is 1.8 units tall,
  a storey 2.9, a car 4.4 long.
- **Agents**: programs in dark suits patrol the ring road. One that sees you gives chase,
  fires bursts at range (a laser shows where they will go) and strikes up close. Agents on
  the move slip most bullets; they are exposed while they stand to aim, wind up a punch or
  reel from a hit. Plazas are safe ground, agents freeze while a panel is open, running out
  of health only puts you back at the spawn plaza, and `P` switches the hunt off entirely.
- **The gun**: a compact machine pistol, 30 rounds. The mouse aims and fires (`J` fires at
  the nearest agent in sight), `R` reloads. Rounds are simulated, not hit-scanned: they
  leave tracers, brass and sparks, and stop at walls and parked cars.
- **Focus**: one charge, three uses. Hold `Q` to slow time to a fifth — rounds leave rings
  in the air and can be walked around. Hold `C` to stop incoming bullets where they are;
  let go and they fall. `Space` is a dodge, bent back out of the line of fire, untouchable
  while it lasts. The charge refills on its own and faster when you land hits.
- **The city**: buildings have interior-mapped windows (each lit window is a little room
  with depth), shop fronts with signs, brick and concrete walls and detailed roofs; parked
  cars are extruded saloon bodies with clear-coat paint; shadows and lamp light are baked
  into the floor; wet asphalt carries streaks of reflected light.
- **Controls**: WASD / arrows, Shift to sprint, E to open a node, 1–7 to jump to a section,
  V for code view, F or right-click to strike. With agents off, a click walks you there.
  On touch screens a stick and five buttons (fire, strike, dodge, slow, stop) appear.
- **Adaptive quality**: bloom and pixel ratio step down automatically when the frame rate
  drops; `?q=0…3` forces a tier.
- Progress (visited nodes, collected shards, sound) is kept in `localStorage`.

`public/matrix/figure.glb` is the "X Bot" character with its idle, walk and run cycles
from [Mixamo](https://www.mixamo.com) (Adobe), as distributed with the three.js examples.
Everything else in `/matrix` is generated in code.
