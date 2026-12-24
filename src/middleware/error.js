import mongoose from 'mongoose';
import multer from 'multer';
import { HttpError } from '../lib/errors.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route introuvable : ${req.method} ${req.originalUrl}` });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: `Upload refusé : ${err.message}` });
  if (err?.code === 11000) {
    const fields = Object.keys(err.keyValue || err.keyPattern || {}).join(', ');
    return res.status(409).json({ error: `Valeur déjà utilisée : ${fields}` });
  }
  if (err instanceof mongoose.Error.CastError) return res.status(404).json({ error: 'Ressource introuvable' });
  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({
      error: 'Données invalides',
      details: Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })),
    });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
  if (err?.message?.startsWith('Origine non autorisée')) return res.status(403).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Erreur interne du serveur' });
}
