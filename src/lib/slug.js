export function slugify(input) {
  return String(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

/** Génère un slug unique pour un modèle Mongoose donné */
export async function uniqueSlug(Model, base, excludeId) {
  const root = slugify(base) || 'item';
  let candidate = root;
  let n = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const existing = await Model.findOne({ slug: candidate }).select('_id').lean();
    if (!existing || (excludeId && String(existing._id) === String(excludeId))) return candidate;
    n += 1;
    candidate = `${root}-${n}`;
  }
}
