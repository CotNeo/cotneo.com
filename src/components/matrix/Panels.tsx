'use client';

import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { FaEnvelope, FaExternalLinkAlt, FaGithub, FaLinkedin } from 'react-icons/fa';
import {
  certificates,
  coreStack,
  currentFocus,
  education,
  experience,
  languages,
  projects,
  site,
  skillGroups,
  skillLevels,
  socials,
  type SkillLevel,
} from '@/data/profile';
import type { NodeId } from '@/game/config';

/**
 * What each node shows once you step on its pad. All copy comes from
 * src/data/profile.ts, so the game and the classic site never drift apart.
 */

const Heading = ({ children }: { children: React.ReactNode }) => (
  <h3 className="mt-8 mb-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mist">{children}</h3>
);

const Chips = ({ items }: { items: readonly string[] }) => (
  <div className="flex flex-wrap gap-1.5">
    {items.map((item) => (
      <span key={item} className="chip">
        {item}
      </span>
    ))}
  </div>
);

/** The stack to lead with — the same six names that are on the billboards outside. */
const CoreStack = () => (
  <div className="mb-7 grid grid-cols-1 gap-2 sm:grid-cols-2">
    {coreStack.map((skill, i) => (
      <div key={skill.name} className="rounded-md border border-accent/40 bg-accent/[0.06] px-3.5 py-3">
        <p className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-lg font-bold uppercase tracking-[0.06em] text-white [text-shadow:0_0_16px_rgba(61,255,139,0.55)]">
            {skill.name}
          </span>
          <span className="font-mono text-[10px] text-accent">0{i + 1}</span>
        </p>
        <p className="mt-0.5 text-[13px] leading-snug text-mist">{skill.detail}</p>
      </div>
    ))}
  </div>
);

const AboutPanel = () => (
  <div>
    <div className="flex items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/profile.png"
        alt="Furkan Akar"
        width={88}
        height={88}
        className="h-[88px] w-[88px] rounded-lg border border-edge object-cover"
      />
      <div>
        <p className="text-xl font-bold text-white">{site.name}</p>
        <p className="text-sm font-semibold text-accent">{site.title}</p>
        <p className="mt-1 font-mono text-xs text-mist">
          {site.location} · {site.timezone}
        </p>
      </div>
    </div>
    <p className="mt-5 text-[15px] leading-relaxed text-fog">{site.tagline}</p>
    <p className="mt-3 text-[15px] leading-relaxed text-mist">{site.intro}</p>
    <p className="mt-4 inline-flex items-center gap-2 rounded-md border border-accent/30 bg-accent/5 px-3 py-2 font-mono text-xs text-accent">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
      {site.availability}
    </p>

    <Heading>Core stack</Heading>
    <CoreStack />

    <Heading>Currently focused on</Heading>
    <ul className="space-y-1.5 text-sm text-fog">
      {currentFocus.map((item) => (
        <li key={item} className="flex gap-2">
          <span className="text-accent">▸</span>
          {item}
        </li>
      ))}
    </ul>

    <Heading>Education</Heading>
    <ul className="space-y-2 text-sm">
      {education.map((item) => (
        <li key={item.school}>
          <span className="text-fog">{item.program}</span>
          <span className="text-mist"> — {item.school}</span>
          <span className="block font-mono text-[11px] text-mist">{item.status}</span>
        </li>
      ))}
    </ul>

    <Heading>Languages</Heading>
    <ul className="space-y-1.5 text-sm">
      {languages.map((item) => (
        <li key={item.name}>
          <span className="text-fog">{item.name}</span>
          <span className="text-mist"> — {item.level}</span>
        </li>
      ))}
    </ul>
  </div>
);

const ExperiencePanel = () => (
  <ol className="relative space-y-8 border-l border-edge pl-5">
    {experience.map((job) => (
      <li key={job.role} className="relative">
        <span className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-signal bg-ink" />
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-signal">{job.period}</p>
        <p className="mt-1 text-base font-semibold text-white">{job.role}</p>
        <p className="text-sm text-mist">{job.org}</p>
        <p className="mt-3 text-sm leading-relaxed text-fog">{job.summary}</p>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-mist">
          {job.points.map((point) => (
            <li key={point} className="flex gap-2">
              <span className="mt-[2px] text-signal">▸</span>
              <span>{point}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <Chips items={job.stack} />
        </div>
      </li>
    ))}
  </ol>
);

const ProjectsPanel = () => (
  <div className="space-y-4">
    {projects.map((project) => (
      <article key={project.name} className="panel p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-white">{project.name}</p>
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-mist">{project.kind}</p>
          </div>
          {project.featured && (
            <span className="shrink-0 rounded-full border border-sky-400/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-sky-300">
              featured
            </span>
          )}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-fog">{project.description}</p>
        <ul className="mt-2 space-y-1 text-sm text-mist">
          {project.highlights.map((h) => (
            <li key={h} className="flex gap-2">
              <span className="text-sky-300">▸</span>
              {h}
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <Chips items={project.stack} />
        </div>
        {(project.repo || project.demo) && (
          <div className="mt-3 flex gap-4 font-mono text-xs">
            {project.repo && (
              <a href={project.repo} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                source ↗
              </a>
            )}
            {project.demo && (
              <a href={project.demo} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                live ↗
              </a>
            )}
          </div>
        )}
      </article>
    ))}
  </div>
);

const levelStyle: Record<SkillLevel, string> = {
  Production: 'border-emerald-400/50 text-emerald-200 bg-emerald-400/10',
  Project: 'border-edge text-fog bg-white/[0.03]',
  Familiar: 'border-edge text-mist bg-transparent',
  Learning: 'border-dashed border-signal/50 text-signal bg-transparent',
};

const SkillsPanel = () => (
  <div>
    <CoreStack />
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[11px] text-mist">
      {(Object.keys(skillLevels) as SkillLevel[]).map((level) => (
        <span key={level} className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-full border ${levelStyle[level]}`} />
          {level} — {skillLevels[level].toLowerCase()}
        </span>
      ))}
    </div>
    {skillGroups.map((group) => (
      <section key={group.title}>
        <Heading>{group.title}</Heading>
        <p className="-mt-2 mb-2.5 text-sm text-mist">{group.blurb}</p>
        <div className="flex flex-wrap gap-1.5">
          {group.skills.map((skill) => (
            <span
              key={skill.name}
              title={skillLevels[skill.level]}
              className={`rounded-full border px-2.5 py-1 font-mono text-[11.5px] leading-none ${levelStyle[skill.level]}`}
            >
              {skill.name}
            </span>
          ))}
        </div>
      </section>
    ))}
  </div>
);

interface GithubStats {
  user: { publicRepos: number; followers: number; following: number; createdAt: string };
  repositories: { total: number; totalStars: number; totalForks: number };
  languages: { name: string; percentage: number }[];
  _cached?: boolean;
}

const GithubPanel = () => {
  const [stats, setStats] = useState<GithubStats | null>(null);
  const [failed, setFailed] = useState(false);
  const [chartOk, setChartOk] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch('/api/github/stats')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: GithubStats) => {
        if (alive) setStats(data);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const github = socials.find((s) => s.id === 'github')?.href ?? 'https://github.com/CotNeo';
  const tiles = stats
    ? [
        ['public repos', stats.user.publicRepos],
        ['stars', stats.repositories.totalStars],
        ['forks', stats.repositories.totalForks],
        ['followers', stats.user.followers],
      ]
    : [];

  return (
    <div>
      <a
        href={github}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-violet-300/40 px-4 py-2.5 text-sm font-semibold text-violet-100 transition-colors hover:bg-violet-300/10"
      >
        <FaGithub className="h-4 w-4" />
        github.com/CotNeo
        <FaExternalLinkAlt className="h-3 w-3 opacity-70" />
      </a>

      <Heading>Live numbers</Heading>
      {!stats && !failed && <p className="font-mono text-xs text-mist">querying api.github.com…</p>}
      {failed && <p className="font-mono text-xs text-mist">GitHub did not answer — open the profile instead.</p>}
      {stats && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map(([label, value]) => (
              <div key={label} className="panel px-3 py-3">
                <p className="text-2xl font-bold tabular-nums text-white">{value}</p>
                <p className="font-mono text-[10.5px] uppercase tracking-widest text-mist">{label}</p>
              </div>
            ))}
          </div>
          {stats._cached && <p className="mt-2 font-mono text-[11px] text-mist">showing cached numbers</p>}

          <Heading>Languages across repositories</Heading>
          <ul className="space-y-2">
            {stats.languages.slice(0, 8).map((lang) => (
              <li key={lang.name} className="grid grid-cols-[110px_1fr_48px] items-center gap-3 text-sm">
                <span className="truncate text-fog">{lang.name}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-edge">
                  <span className="block h-full rounded-full bg-violet-300" style={{ width: `${Math.max(2, lang.percentage)}%` }} />
                </span>
                <span className="text-right font-mono text-xs tabular-nums text-mist">{lang.percentage.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {chartOk && (
        <>
          <Heading>Contributions, last year</Heading>
          <div className="panel overflow-x-auto p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="https://ghchart.rshah.org/2dd4bf/cotneo"
              alt="GitHub contribution chart for CotNeo"
              className="min-w-[560px] w-full opacity-90 [filter:invert(1)_hue-rotate(180deg)]"
              loading="lazy"
              onError={() => setChartOk(false)}
            />
          </div>
        </>
      )}
    </div>
  );
};

const ContactPanel = () => (
  <div>
    <p className="text-[15px] leading-relaxed text-fog">
      I&apos;m open to full-stack, backend and mobile roles with international teams — remote or
      relocation-supported. If my mix of modern web and enterprise systems experience fits what
      you&apos;re building, I&apos;d like to hear about it.
    </p>
    <a
      href={`mailto:${site.email}`}
      className="mt-6 inline-flex items-center gap-2 rounded-md bg-accent px-5 py-3 text-sm font-semibold text-ink transition-colors hover:bg-accent-deep"
    >
      <FaEnvelope className="h-4 w-4" />
      {site.email}
    </a>
    <Heading>Other channels</Heading>
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {socials
        .filter((s) => s.id !== 'email')
        .map((s) => (
          <li key={s.id}>
            <a
              href={s.href}
              target="_blank"
              rel="noopener noreferrer"
              className="panel panel-hover flex items-center justify-between px-4 py-3 text-sm text-fog hover:text-white"
            >
              <span className="inline-flex items-center gap-2">
                {s.id === 'github' && <FaGithub className="h-4 w-4" />}
                {s.id === 'linkedin' && <FaLinkedin className="h-4 w-4" />}
                {s.name}
              </span>
              <span className="font-mono text-xs text-mist">↗</span>
            </a>
          </li>
        ))}
    </ul>
    <p className="mt-6 font-mono text-xs text-mist">
      {site.location} · {site.timezone} · usually replies within a day
    </p>
  </div>
);

const CvPanel = () => (
  <div>
    <p className="text-[15px] leading-relaxed text-fog">
      Everything on this map as a single PDF. Download it, or scan the code to open it on your
      phone.
    </p>
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <a
        href="/cv.pdf"
        download="furkan_akar_cv.pdf"
        className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-3 text-sm font-semibold text-ink transition-colors hover:bg-accent-deep"
      >
        Download CV (PDF) ↓
      </a>
      <a
        href="/cv.pdf"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-edge px-5 py-3 text-sm font-semibold text-fog transition-colors hover:border-accent/50 hover:text-white"
      >
        Open in a new tab ↗
      </a>
    </div>
    <div className="mt-6 inline-block rounded-lg bg-white p-3">
      <QRCodeSVG value={`${site.url}/cv.pdf`} size={148} level="M" />
    </div>
    <p className="mt-2 font-mono text-[11px] text-mist">cotneo.com/cv.pdf</p>

    <Heading>Certificates</Heading>
    <ul className="space-y-2 text-sm">
      {certificates.map((cert) => (
        <li key={cert.name}>
          <a href={cert.href} target="_blank" rel="noopener noreferrer" className="text-fog hover:text-accent">
            {cert.name} <span className="font-mono text-xs text-mist">↗</span>
          </a>
          <span className="block font-mono text-[11px] text-mist">{cert.issuer}</span>
        </li>
      ))}
    </ul>
  </div>
);

export const PANEL_TITLES: Record<NodeId, string> = {
  about: 'Software that has to work on the warehouse floor',
  experience: 'Where the work has shipped',
  projects: 'Things I built and run',
  skills: 'The stack, by how I actually use it',
  github: 'Code in the open',
  contact: "Let's talk",
  cv: 'Take it with you',
};

export const PanelContent = ({ id }: { id: NodeId }) => {
  switch (id) {
    case 'about':
      return <AboutPanel />;
    case 'experience':
      return <ExperiencePanel />;
    case 'projects':
      return <ProjectsPanel />;
    case 'skills':
      return <SkillsPanel />;
    case 'github':
      return <GithubPanel />;
    case 'contact':
      return <ContactPanel />;
    case 'cv':
      return <CvPanel />;
  }
};
