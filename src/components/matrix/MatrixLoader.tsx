'use client';

import dynamic from 'next/dynamic';

/**
 * three.js and the whole game are loaded only on /matrix, and only in the
 * browser — the classic site's bundle stays exactly as light as before.
 */
const MatrixGame = dynamic(() => import('./MatrixGame'), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 flex items-center justify-center bg-[#020604] font-mono text-xs tracking-[0.2em] text-[#3dff8b]">
      <span className="animate-pulse">LOADING CONSTRUCT…</span>
    </div>
  ),
});

const MatrixLoader = () => <MatrixGame />;

export default MatrixLoader;
