import { User, isId } from '../models/index.js';
import { verifyToken } from '../lib/auth.js';
import { unauthorized, forbidden } from '../lib/errors.js';

async function loadUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  try {
    const payload = verifyToken(token);
    if (!isId(payload.sub)) return null;
    const user = await User.findById(payload.sub).lean();
    if (!user || !user.isActive) return null;
    user.id = String(user._id);
    return user;
  } catch {
    return null;
  }
}

/** Charge l'utilisateur s'il y a un token valide, sans l'exiger */
export async function optionalAuth(req, _res, next) {
  try { req.user = await loadUser(req); next(); } catch (e) { next(e); }
}

export async function requireAuth(req, _res, next) {
  try {
    req.user = await loadUser(req);
    if (!req.user) return next(unauthorized());
    next();
  } catch (e) { next(e); }
}

export async function requireAdmin(req, _res, next) {
  try {
    req.user = await loadUser(req);
    if (!req.user) return next(unauthorized());
    if (req.user.role !== 'ADMIN') return next(forbidden('Réservé aux administrateurs'));
    next();
  } catch (e) { next(e); }
}
