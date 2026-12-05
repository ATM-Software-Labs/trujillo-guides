/**
 * POST   /api/guides/publish   { slug, title, summary, content, kind, references } → publica/actualiza
 * DELETE /api/guides/publish?slug=<slug>                                          → despublica (borra)
 *
 * Requiere sesión (JWT en cookie o Bearer). Reglas:
 *  - Solo admins publican, salvo que env.ALLOW_AUTHOR_PUBLISH === '1'.
 *  - Un autor solo puede sobrescribir/borrar sus propios slugs; un admin, cualquiera.
 *  - El contenido se renderiza como Markdown→HTML en el visor, por eso NO se abre
 *    la publicación a cualquier usuario por defecto (riesgo de XSS almacenado).
 */
import { verifyJwt } from '../../lib/crypto-auth.js';
import { SLUG_RE, recordKey } from '../../lib/guides-store.js';

// Mismo fallback que el resto de funciones (functions/api/auth, admin, achievements).
// RECOMENDADO: definir JWT_SECRET en Cloudflare para que este fallback no se use nunca.
const DEFAULT_JWT_SECRET = 'trujillo_jwt_secret_2026';

const LIMITS = { title: 200, summary: 600, content: 200000, refs: 30 };
const KINDS = ['guide', 'post', 'opinion', 'analysis', 'brief', 'note', 'research', 'changelog'];

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function readToken(request) {
  const c = {};
  (request.headers.get('Cookie') || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) { try { c[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch (e) {} }
  });
  return c.session_token || c.atm_session || c.ta_session ||
    (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
}

async function sessionOf(request, env) {
  const raw = readToken(request);
  if (!raw) return null;
  let u = null;
  try { u = await verifyJwt(raw, env.JWT_SECRET || DEFAULT_JWT_SECRET); } catch (e) {}
  if (!u || (u.exp && u.exp < Math.floor(Date.now() / 1000))) return null;
  const handle = String(u.handle || (u.email ? u.email.split('@')[0] : ''))
    .replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!handle) return null;
  return { handle, admin: u.role === 'admin' };
}

function cleanRefs(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.refs).map((r) => {
    if (!r || typeof r !== 'object') return null;
    const url = String(r.url || '').trim().slice(0, 500);
    if (url && !/^https?:\/\//i.test(url)) return null; // sin javascript:, data:, etc.
    return { title: String(r.title || '').trim().slice(0, 200), url, type: String(r.type || '').slice(0, 40) };
  }).filter(Boolean);
}

async function load(kv, slug) {
  try { return JSON.parse((await kv.get(recordKey(slug))) || 'null'); } catch (e) { return null; }
}

export async function onRequestPost({ request, env }) {
  const kv = env && env.BOT_MEMORY;
  if (!kv) return json({ ok: false, error: 'storage' }, 500);

  const me = await sessionOf(request, env);
  if (!me) return json({ ok: false, error: 'auth' }, 401);
  if (!me.admin && env.ALLOW_AUTHOR_PUBLISH !== '1') return json({ ok: false, error: 'forbidden' }, 403);

  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400); }

  const slug = String(body.slug || '').toLowerCase().trim();
  const title = String(body.title || '').trim();
  const content = String(body.content || '');
  if (!SLUG_RE.test(slug)) return json({ ok: false, error: 'bad_slug' }, 400);
  if (!title || !content.trim()) return json({ ok: false, error: 'empty' }, 400);
  if (title.length > LIMITS.title || content.length > LIMITS.content) return json({ ok: false, error: 'too_large' }, 413);

  const prev = await load(kv, slug);
  if (prev && prev.owner && prev.owner !== me.handle && !me.admin) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }

  const kind = KINDS.indexOf(String(body.kind || '').toLowerCase()) !== -1 ? String(body.kind).toLowerCase() : 'guide';
  const now = Date.now();
  const record = {
    id: slug,
    slug,
    title,
    summary: String(body.summary || '').slice(0, LIMITS.summary),
    content,
    kind,
    type: kind,
    category: kind,
    references: cleanRefs(body.references),
    pinned: !!body.pinned,
    authorName: String(body.authorName || '').slice(0, 120),
    handle: (prev && prev.handle) || me.handle,
    date: String(body.date || '').slice(0, 40),
    readTime: String(body.readTime || '').slice(0, 40),
    status: 'published',
    owner: (prev && prev.owner) || me.handle, // el propietario original se conserva aunque edite un admin
    createdAt: (prev && prev.createdAt) || now,
    updatedAt: now
  };

  await kv.put(recordKey(slug), JSON.stringify(record));
  return json({ ok: true, slug, url: '/g.html?id=' + encodeURIComponent(slug) });
}

export async function onRequestDelete({ request, env }) {
  const kv = env && env.BOT_MEMORY;
  if (!kv) return json({ ok: false, error: 'storage' }, 500);

  const me = await sessionOf(request, env);
  if (!me) return json({ ok: false, error: 'auth' }, 401);

  const slug = String(new URL(request.url).searchParams.get('slug') || '').toLowerCase().trim();
  if (!SLUG_RE.test(slug)) return json({ ok: false, error: 'bad_slug' }, 400);

  const prev = await load(kv, slug);
  if (!prev) return json({ ok: true, deleted: false }); // idempotente
  if (prev.owner !== me.handle && !me.admin) return json({ ok: false, error: 'forbidden' }, 403);

  await kv.delete(recordKey(slug));
  return json({ ok: true, deleted: true });
}
