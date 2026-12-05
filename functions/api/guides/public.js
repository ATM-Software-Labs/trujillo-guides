/**
 * GET /api/guides/public?slug=<slug>
 *
 * Lectura PÚBLICA (sin sesión) de una guía publicada desde /write.
 * - Solo devuelve registros con status === 'published'.
 * - Nunca expone el campo interno `owner` ni nada que no sea contenido público.
 * - Los borradores no pasan por aquí: viven solo en el navegador (atm_draft).
 */
import { recordKey, SLUG_RE } from '../../lib/guides-store.js';

function json(obj, status, cache) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache || 'no-store'
    }
  });
}

export async function onRequestGet({ request, env }) {
  const kv = env && env.BOT_MEMORY;
  if (!kv) return json({ error: 'storage' }, 500);

  const slug = String(new URL(request.url).searchParams.get('slug') || '').toLowerCase().trim();
  if (!SLUG_RE.test(slug)) return json({ error: 'bad_slug' }, 400);

  let rec = null;
  try { rec = JSON.parse((await kv.get(recordKey(slug))) || 'null'); } catch (e) {}

  // Misma respuesta para "no existe" y "existe pero no está publicada":
  // no se filtra la existencia de borradores.
  if (!rec || rec.status !== 'published') return json({ error: 'not_found' }, 404);

  const { owner, status, ...publicFields } = rec; // eslint-disable-line no-unused-vars
  return json({ guide: publicFields }, 200, 'public, max-age=60, s-maxage=60');
}
