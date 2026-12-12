import { createRoot } from 'react-dom/client';
import { Focus } from './Focus';
import { Chart, CHARTS, StatsView } from './Stats';
import './index.css';

// ?block=Deep%20Work names the block this timer logs; each Notion page embeds its own.
// ?view=stats shows the Extended Brain charts instead; ?show=habits,tasks picks which.
const params = new URLSearchParams(window.location.search);
const block = (params.get('block') || 'Deep Work').slice(0, 40);
const picked = (params.get('show') || '').split(',').map((s) => s.trim().toLowerCase())
  .filter((s): s is Chart => (CHARTS as readonly string[]).includes(s));

createRoot(document.getElementById('root')!).render(
  params.get('view') === 'stats' ? <StatsView show={picked.length ? picked : [...CHARTS]} /> : <Focus block={block} />,
);
