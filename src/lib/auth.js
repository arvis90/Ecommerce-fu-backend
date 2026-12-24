import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { clean } from './db.js';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id || user.id), role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

/** Retire les champs sensibles d'un utilisateur */
export function publicUser(user) {
  if (!user) return null;
  // eslint-disable-next-line no-unused-vars
  const { passwordHash, ...rest } = clean(user);
  return rest;
}
