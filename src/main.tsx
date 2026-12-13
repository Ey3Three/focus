import { createRoot } from 'react-dom/client';
import { Focus } from './Focus';
import { Capture, Part, PARTS } from './Capture';
import { Chart, CHARTS, DEFAULT_CHARTS, StatsView } from './StatsView';
import './index.css';

// ?block=Deep%20Work names the block this timer logs; each Notion page embeds its own.
// ?view=stats shows the Extended Brain charts instead; ?show=habits,tasks picks which,
// ?show=all shows every card but money (money shows only when named).
const params = new URLSearchParams(window.location.search);
const block = (params.get('block') || 'Deep Work').slice(0, 40);
const asked = (params.get('show') || '').split(',').map((s) => s.trim().toLowerCase());
const picked = asked.includes('all')
  ? CHARTS.filter((c) => c !== 'money')
  : asked.filter((s): s is Chart => (CHARTS as readonly string[]).includes(s));

// ?view=capture is the tap-to-log embed; ?show=habits,shutdown picks its parts.
const parts = asked.filter((s): s is Part => (PARTS as readonly string[]).includes(s));
const view = params.get('view');

createRoot(document.getElementById('root')!).render(
  view === 'stats' ? <StatsView show={picked.length ? [...picked] : DEFAULT_CHARTS} />
    : view === 'capture' ? <Capture show={parts.length ? parts : [...PARTS]} />
      : <Focus block={block} />,
);
