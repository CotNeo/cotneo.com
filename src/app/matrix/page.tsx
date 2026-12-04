import type { Metadata, Viewport } from 'next';
import MatrixLoader from '@/components/matrix/MatrixLoader';

const description =
  "A playable CV: walk a 3D map of Furkan Akar's portfolio — about, experience, projects, skills, GitHub, contact — and open each section by stepping on it.";

export const metadata: Metadata = {
  title: 'Matrix CV — a playable portfolio',
  description,
  alternates: { canonical: '/matrix' },
  openGraph: {
    title: 'Matrix CV — a playable portfolio | Furkan Akar',
    description,
    url: 'https://www.cotneo.com/matrix',
    siteName: 'Furkan Akar',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: '#020807',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function MatrixPage() {
  return <MatrixLoader />;
}
