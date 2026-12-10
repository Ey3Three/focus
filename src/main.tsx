import { createRoot } from 'react-dom/client';
import { Focus } from './Focus';
import './index.css';

// ?block=Deep%20Work names the block this timer logs; each Notion page embeds its own.
const block = (new URLSearchParams(window.location.search).get('block') || 'Deep Work').slice(0, 40);

createRoot(document.getElementById('root')!).render(<Focus block={block} />);
