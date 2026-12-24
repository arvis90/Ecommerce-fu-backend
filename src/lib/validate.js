import { badRequest } from './errors.js';

/** Valide req.body (ou une autre source) avec un schéma zod */
export function parse(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.'),
      message: i.message,
    }));
    throw badRequest('Données invalides', details);
  }
  return result.data;
}
