// The live relay: a Cloudflare Worker that holds the Notion token, so the
// capture and chart embeds can read and write the Extended Brain the moment
// you tap. Every request needs the capture key you chose (X-Capture-Key).
// Each night just after midnight New York time it makes the day's daily log.
// Deployed by .github/workflows/deploy-worker.yml.
import {
  addNote, addTask, LOG_FIELDS, LogField, logState, notionClient, NotionError, readSection, Section, SECTIONS, setLogField,
  setTaskDone, todayLog, todayTasks,
} from '../src/eb';
import { nyDay } from '../src/stats';

export interface Env { NOTION_TOKEN: string; CAPTURE_KEY: string }

const ORIGINS = ['https://ey3three.github.io', 'http://localhost:5173', 'http://localhost:4173'];

function cors(req: Request) {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Capture-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** Same length and same characters, compared without stopping early. */
function sameKey(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

export async function handle(req: Request, env: Env): Promise<Response> {
  const headers = { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (!env.NOTION_TOKEN || !env.CAPTURE_KEY) return reply({ error: 'The relay is missing its NOTION_TOKEN or CAPTURE_KEY secret.' }, 500);
  if (!sameKey(req.headers.get('X-Capture-Key') || '', env.CAPTURE_KEY)) return reply({ error: 'Wrong capture key.' }, 401);

  const n = notionClient(env.NOTION_TOKEN);
  const day = nyDay(new Date().toISOString());
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
  const body: any = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

  try {
    if (req.method === 'GET' && path === '/today') {
      const [log, tasks] = await Promise.all([todayLog(n, day, false), todayTasks(n, day)]);
      return reply({ day, log: log ? logState(log, day) : null, tasks });
    }
    if (req.method === 'POST' && path === '/log') {
      if (!(body.field in LOG_FIELDS)) return reply({ error: 'Unknown field.' }, 400);
      return reply(await setLogField(n, day, body.field as LogField, body.value));
    }
    if (req.method === 'POST' && path === '/task') {
      const name = cleanName(body.name);
      if (!name) return reply({ error: 'Type the task first.' }, 400);
      return reply(await addTask(n, name));
    }
    if (req.method === 'POST' && path === '/task/done') {
      if (typeof body.id !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(body.id)) return reply({ error: 'Unknown task.' }, 400);
      await setTaskDone(n, body.id, body.done === true);
      return reply({ ok: true });
    }
    if (req.method === 'POST' && path === '/note') {
      const name = cleanName(body.name);
      if (!name) return reply({ error: 'Type the note first.' }, 400);
      return reply(await addNote(n, name));
    }
    const section = path.match(/^\/section\/([a-z]+)$/)?.[1];
    if (req.method === 'GET' && section) {
      if (!(SECTIONS as readonly string[]).includes(section)) return reply({ error: 'Unknown section.' }, 404);
      return reply(await readSection(n, section as Section, day));
    }
    return reply({ error: 'Not found.' }, 404);
  } catch (err) {
    const status = err instanceof NotionError && err.status < 500 ? (err.status === 400 ? 400 : 502) : 502;
    return reply({ error: err instanceof Error ? err.message : 'Notion did not answer.' }, status);
  }
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
  // Just after midnight New York time: make the day's daily log so the habit boxes have a row to land on.
  async scheduled(_event: unknown, env: Env) {
    await todayLog(notionClient(env.NOTION_TOKEN), nyDay(new Date().toISOString()), true);
  },
};
