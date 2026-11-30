import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import Downloads from './Downloads';

export const metadata = { title: 'Downloads | Flixhome' };
export const dynamic = 'force-dynamic';

export default function DownloadsPage() {
  if (!process.env.FLIXHOME_DOWNLOADS_KEY || headers().get('host') !== '127.0.0.1:3000') {
    notFound();
  }
  return <Downloads />;
}
