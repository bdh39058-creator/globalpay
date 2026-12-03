import crypto from 'node:crypto';
import { db, now } from './db.js';
import { sha256, newToken } from './password.js';

export const COOKIE_NAME = 'gp_session';

function ttlMs() {
  const days = Number(process.env.SESSION_TTL_DAYS || 7);
  return (Number.isFinite(days) && days > 0 ? days : 7) * 86400 * 1000;
}

export function createSession(userId, req) {
  const token = newToken();
  const created = new Date();
  const expires = new Date(created.getTime() + ttlMs());
  db.prepare(`INSERT INTO sessions (id,user_id,token_hash,created_at,expires_at,ip,user_agent)
              VALUES (?,?,?,?,?,?,?)`)
    .run(crypto.randomUUID(), userId, sha256(token), created.toISOString(), expires.toISOString(),
      req.ip || null, String(req.get('user-agent') || '').slice(0, 200));
  return { token, expires };
}

export function cookieFor(token, expires, secure) {
  const parts = [
    COOKIE_NAME + '=' + token,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Expires=' + expires.toUTCString()
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(secure) {
  const parts = [COOKIE_NAME + '=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(function (chunk) {
    const i = chunk.indexOf('=');
    if (i < 0) return;
    const k = chunk.slice(0, i).trim();
    const v = chunk.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

export function sessionUser(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.id AS sid, s.expires_at, u.id, u.email, u.name, u.role, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(sha256(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid);
    return null;
  }
  if (row.disabled) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, sessionId: row.sid };
}

export function destroySession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
}

export function requireAuth(req, res, next) {
  const user = sessionUser(req);
  if (!user) return res.status(401).json({ error: 'unauthorized', message: 'يجب تسجيل الدخول' });
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden', message: 'هذه العملية للمدير فقط' });
  }
  next();
}
