import { Category, Product, toId } from '../models/index.js';
import { clean } from './db.js';

/** Ordre d'affichage des tailles */
export const SIZE_ORDER = [
  '0-3M', '3-6M', '6-12M', '12-18M', '18-24M',
  '2Y', '3-4Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y', '13-14Y',
  'XXS', 'XS', 'S', 'S/M', 'M', 'L', 'L/XL', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL', 'ONE SIZE',
];

export const compareSizes = (a, b) => {
  const ia = SIZE_ORDER.indexOf(a);
  const ib = SIZE_ORDER.indexOf(b);
  return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b);
};
export const sortSizes = (sizes) => [...sizes].sort(compareSizes);

/** Champs nécessaires pour une carte produit */
export const CARD_FIELDS = 'name slug colorName colorHex styleGroup price compareAtPrice audience isNewArrival isBestSeller images variants createdAt';

/** Met en forme une carte produit (2 images, variantes triées) */
export function toCard(p) {
  const c = clean(p);
  return {
    id: c.id, name: c.name, slug: c.slug, colorName: c.colorName, colorHex: c.colorHex, styleGroup: c.styleGroup,
    price: c.price, compareAtPrice: c.compareAtPrice, audience: c.audience,
    isNewArrival: c.isNewArrival, isBestSeller: c.isBestSeller,
    images: (c.images || []).sort((a, b) => a.position - b.position).slice(0, 2).map(({ url, alt }) => ({ url, alt })),
    variants: (c.variants || []).sort((a, b) => a.position - b.position).map(({ id, size, stock, price }) => ({ id, size, stock, price })),
  };
}

/** Ajoute les autres coloris (même styleGroup) à chaque carte */
export async function attachSwatches(cards) {
  const groups = [...new Set(cards.map((p) => p.styleGroup).filter(Boolean))];
  if (!groups.length) return cards.map((p) => ({ ...p, swatches: [] }));
  const siblings = await Product.find({ styleGroup: { $in: groups }, status: 'ACTIVE' })
    .select('slug colorName colorHex styleGroup').sort({ createdAt: 1 }).lean();
  return cards.map((p) => ({
    ...p,
    swatches: p.styleGroup
      ? siblings.filter((s) => s.styleGroup === p.styleGroup).map(({ slug, colorName, colorHex }) => ({ slug, colorName, colorHex }))
      : [],
  }));
}

/** Ids de la catégorie et de toutes ses descendantes */
export async function categoryWithDescendants(slug) {
  const all = await Category.find().select('slug parentId').lean();
  const root = all.find((c) => c.slug === slug);
  if (!root) return null;
  const ids = [String(root._id)];
  for (let i = 0; i < ids.length; i++) {
    for (const c of all) if (c.parentId && String(c.parentId) === ids[i]) ids.push(String(c._id));
  }
  return ids.map(toId);
}

/** Construit un arbre à partir d'une liste plate (déjà passée par clean) */
export function buildTree(categories) {
  const byId = new Map(categories.map((c) => [c.id, { ...c, children: [] }]));
  const roots = [];
  for (const c of byId.values()) {
    if (c.parentId && byId.has(c.parentId)) byId.get(c.parentId).children.push(c);
    else roots.push(c);
  }
  const sort = (list) => {
    list.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    list.forEach((c) => sort(c.children));
    return list;
  };
  return sort(roots);
}

export const SORTS = {
  newest: { createdAt: -1 },
  'price-asc': { price: 1, createdAt: -1 },
  'price-desc': { price: -1, createdAt: -1 },
  'name-asc': { name: 1 },
  best: { isBestSeller: -1, isFeatured: -1, createdAt: -1 },
};

/** Échappe une saisie utilisateur pour l'utiliser dans une RegExp */
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
