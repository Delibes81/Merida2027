// Notificaciones de los avisos.
// GET  /api/avisar            → { key }  la clave pública con la que cada celular se suscribe.
// POST /api/avisar { post }   → { sent } manda ese aviso a los celulares de los demás.
//
// Necesita la variable de entorno VAPID_PRIVATE_KEY en Vercel; sin ella responde 501
// y la página simplemente no ofrece las notificaciones.
// Quién puede avisar y a quién lo decide la base (push_targets en supabase/schema.sql).
import { createECDH } from 'node:crypto';
import webpush from 'web-push';

const SITE = 'https://merida2027.vercel.app';
const SUPABASE_URL = 'https://tpjudpjeapxsaywyjclx.supabase.co';
// Clave pública (anon), la misma de assets/config.js.
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRwanVkcGplYXB4c2F5d3lqY2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ3OTU3OTgsImV4cCI6MjExMDM3MTc5OH0.5f4gePkwcWHhXPRt9LUm9Jlw9hlRgXZH_KvItgMmaek';
// Solo se manda a los servicios de notificaciones de los navegadores.
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function vapid() {
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!privateKey) return null;
  try {
    const raw = Buffer.from(privateKey, 'base64url');
    if (raw.length !== 32) return null;  // se pegó incompleta o con algo de más
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(raw);
    return { subject: SITE, privateKey, publicKey: ecdh.getPublicKey('base64url') };
  } catch {
    return null;
  }
}

const pushable = (endpoint) => {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const keys = vapid();
  if (!keys) return res.status(501).json({ error: 'not_configured' });
  if (req.method === 'GET') return res.status(200).json({ key: keys.publicKey });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  const authorization = req.headers.authorization || '';
  const post = req.body && req.body.post;
  if (!authorization.startsWith('Bearer ')) return res.status(401).json({ error: 'not_member' });
  if (!UUID.test(post || '')) return res.status(400).json({ error: 'bad_post' });

  // Con la sesión de quien publicó, no con una clave de administrador.
  const rpc = (name, args) => fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const r = await rpc('push_targets', { p_post: post }).catch(() => null);
  if (!r || !r.ok) return res.status(r && r.status === 401 ? 401 : 502).json({ error: 'db' });
  const out = await r.json();
  if (!out) return res.status(403).json({ error: 'not_allowed' });

  const payload = JSON.stringify({ id: post, title: out.reply ? `${out.name} respondió` : `Aviso de ${out.name}`, body: String(out.body).slice(0, 400) });
  const results = await Promise.all((out.subs || []).filter((s) => pushable(s.endpoint)).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { vapidDetails: keys, TTL: 86400, urgency: 'high', timeout: 8000 },
      );
      return true;
    } catch (err) {
      // 404 y 410: ese celular ya no recibe (desinstaló o quitó el permiso).
      if (err.statusCode === 404 || err.statusCode === 410) await rpc('push_off', { p_endpoint: s.endpoint }).catch(() => {});
      else console.error('push', err.statusCode || err.message);
      return false;
    }
  }));
  return res.status(200).json({ sent: results.filter(Boolean).length });
}
