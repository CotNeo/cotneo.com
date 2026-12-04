import Link from 'next/link';

const COLUMNS = ['ｱ7ｶ0ﾅ1ｻﾊ3ﾐ', '9ﾔｳ2ｹﾑ5ﾗ0ｼ', 'ﾂ4ﾍ8ｵ1ﾜﾋ6ｿ', '0ﾈ3ｺﾁ7ﾘｸ2ﾓ'];

/**
 * Doorway from the classic site into /matrix, the playable version of this CV.
 * The little code-rain tile is pure CSS (see .matrix-cta-* in globals.css).
 */
const MatrixCta = () => (
  <Link
    href="/matrix"
    className="matrix-cta group mt-8 flex max-w-xl items-center gap-4 rounded-xl border border-accent/30 bg-panel/70 p-3 pr-5 transition-all duration-300 hover:border-accent/70 hover:bg-panel"
    aria-label="Play the Matrix CV — explore this site as a 3D game"
  >
    <span className="matrix-cta-tile" aria-hidden>
      {COLUMNS.map((column, i) => (
        <span key={i} className="matrix-cta-col" style={{ animationDuration: `${3.2 + i * 0.9}s`, animationDelay: `${-i * 1.3}s` }}>
          {column}
          {column}
        </span>
      ))}
      <span className="matrix-cta-play">▶</span>
    </span>
    <span className="min-w-0">
      <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-accent">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
        new · playable cv
      </span>
      <span className="mt-1 block text-[15px] font-semibold text-white">Explore this site as a game</span>
      <span className="block text-sm text-mist">
        Walk a 3D Matrix map of my work — one node per section.
      </span>
    </span>
    <span
      className="ml-auto shrink-0 whitespace-nowrap font-mono text-sm text-accent transition-transform duration-300 group-hover:translate-x-1"
      aria-hidden
    >
      <span className="hidden sm:inline">/matrix </span>→
    </span>
  </Link>
);

export default MatrixCta;
