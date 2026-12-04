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
three.js game: a near top-down map of a city made of code, with one landmark per site
section (About, Experience, Projects, Skills, GitHub, Contact, CV). Walk onto a
landmark's glowing pad — or pick it from the top bar — and that section opens in a side
panel.

- **One source of truth**: every panel renders from `src/data/profile.ts`, and the GitHub
  node calls the same `/api/github/stats` route as the classic site.
- **Isolated bundle**: three.js is loaded with `next/dynamic` on `/matrix` only, so the
  main page stays WebGL-free.
- **No assets**: the city, the avatar and the sound are all procedural (instanced
  geometry, GLSL "code rain", Web Audio).
- **Controls**: WASD / arrows, Shift to sprint, E to open a node, click or tap to walk,
  1–7 to jump to a section; on touch screens an on-screen stick appears.
- **Adaptive quality**: bloom and pixel ratio step down automatically when the frame rate
  drops; `?q=0…3` forces a tier.
- Progress (visited nodes, collected shards, sound) is kept in `localStorage`.

The `docs/` folder contains career content sources (CV, LinkedIn, GitHub README,
case-study drafts, SEO notes) that this site's content is derived from.

## Getting started

```bash
npm install
npm run dev
```

Create a `.env.local` with:

```env
OPENAI_API_KEY=...            # chatbot (works with fallbacks if unset)
KV_REST_API_URL=...           # Vercel KV (optional; disables rate limiting if unset)
KV_REST_API_TOKEN=...
GITHUB_TOKEN=...              # raises GitHub API limit from 60 to 5000 req/h
```

## Deployment

Deployed on Vercel; pushes to `main` deploy automatically. Set the environment
variables above in the Vercel dashboard.

## Contact

- Website: [cotneo.com](https://cotneo.com)
- GitHub: [@CotNeo](https://github.com/CotNeo)
- LinkedIn: [furkanaliakar](https://linkedin.com/in/furkanaliakar)

## License

MIT
