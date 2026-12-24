import mongoose from 'mongoose';

mongoose.set('strictQuery', true);

export async function connectDb(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}

export const isDbUp = () => mongoose.connection.readyState === 1;

/**
 * Convertit un document (lean) au format JSON de l'API :
 * _id → id, ObjectId → chaîne, suppression de __v. Récursif.
 */
export function clean(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(clean);
  if (value instanceof Date) return value;
  if (value._bsontype === 'ObjectId' || value instanceof mongoose.Types.ObjectId) return value.toString();
  if (typeof value.toObject === 'function') return clean(value.toObject());
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__v') continue;
      if (k === '_id') out.id = clean(v);
      else out[k] = clean(v);
    }
    return out;
  }
  return value;
}
