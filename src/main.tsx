import React from 'react';
import { createRoot } from 'react-dom/client';
import { Focus } from './Focus';
import { Chart, CHARTS, DEFAULT_CHARTS, StatsView } from './StatsView';
import './index.css';

// ?block=Deep%20Work names the block this timer logs; each Notion page embeds its own.
// ?view=stats shows the Extended Brain charts instead; ?show=today,macros,habits,tasks picks which,
// ?show=all shows every card but money (money shows only when named, e.g. ?show=all,money).
const params = new URLSearchParams(window.location.search);
const block = (params.get('block') || 'Deep Work').slice(0, 40);
const asked = (params.get('show') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const rawPicked: Chart[] = asked.includes('all')
  ? [...CHARTS.filter((c) => c !== 'money'), ...(asked.includes('money') ? (['money'] as const) : [])]
  : asked.filter((s): s is Chart => (CHARTS as readonly string[]).includes(s));
const picked = [...new Set(rawPicked)];

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {params.get('view') === 'stats' ? <StatsView show={picked.length ? picked : DEFAULT_CHARTS} /> : <Focus block={block} />}
  </React.StrictMode>,
);
