import { Router } from 'express';
import { z } from 'zod';
import {
  Banner, Category, ContactMessage, NewsletterSubscriber, Product, Review, WishlistItem, AUDIENCES,
} from '../models/index.js';
import { clean } from '../lib/db.js';
import { asyncHandler, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { getSettings } from '../lib/settings.js';
import { optionalAuth } from '../middleware/auth.js';
import {
  CARD_FIELDS, toCard, attachSwatches, categoryWithDescendants, buildTree, SORTS, sortSizes, compareSizes, escapeRegex,
} from '../lib/catalog.js';

const router = Router();

const list = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const round1 = (n) => Math.round(n * 10) / 10;

// ───────────── Réglages publics & bannières ─────────────

router.get('/settings', asyncHandler(async (_req, res) => {
  res.json(await getSettings());
}));

router.get('/banners', asyncHandler(async (_req, res) => {
  res.json(clean(await Banner.find({ isActive: true }).sort({ position: 1 }).lean()));
}));

// ───────────── Catégories ─────────────

router.get('/categories', asyncHandler(async (_req, res) => {
  const cats = await Category.find().select('name slug image audience position parentId showInMenu').lean();
  res.json(buildTree(clean(cats)));
}));

router.get('/categories/:slug', asyncHandler(async (req, res) => {
  const all = clean(await Category.find().select('name slug description image audience position parentId').lean());
  const cat = all.find((c) => c.slug === req.params.slug);
  if (!cat) throw notFound('Collection introuvable');
  const breadcrumb = [];
  let cur = cat;
  while (cur) {
    breadcrumb.unshift({ name: cur.name, slug: cur.slug });
    cur = cur.parentId ? all.find((c) => c.id === cur.parentId) : null;
  }
  const children = all.filter((c) => c.parentId === cat.id).sort((a, b) => a.position - b.position);
  res.json({ ...cat, breadcrumb, children });
}));

// ───────────── Produits ─────────────

const listQuery = z.object({
  category: z.string().optional(),
  audience: z.enum(AUDIENCES).optional(),
  q: z.string().max(100).optional(),
  sort: z.enum(Object.keys(SORTS)).default('best'),
  sizes: z.string().optional(),
  colors: z.string().optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  featured: z.enum(['true', 'false']).optional(),
  bestSeller: z.enum(['true', 'false']).optional(),
  newArrival: z.enum(['true', 'false']).optional(),
  onSale: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});

router.get('/products', asyncHandler(async (req, res) => {
  const q = parse(listQuery, req.query);
  const base = { status: 'ACTIVE' };

  if (q.category && q.category !== 'all') {
    const special = { 'best-sellers': 'isBestSeller', 'new-arrivals': 'isNewArrival', featured: 'isFeatured' };
    if (special[q.category]) {
      base[special[q.category]] = true;
    } else {
      const ids = await categoryWithDescendants(q.category);
      if (!ids) throw notFound('Collection introuvable');
      base.categoryIds = { $in: ids };
    }
  }
  if (q.audience) base.audience = q.audience;
  if (q.featured === 'true') base.isFeatured = true;
  if (q.bestSeller === 'true') base.isBestSeller = true;
  if (q.newArrival === 'true') base.isNewArrival = true;
  if (q.onSale === 'true') base.compareAtPrice = { $ne: null };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q.trim()), 'i');
    base.$or = [{ name: rx }, { colorName: rx }, { description: rx }];
  }

  // Filtres « facettes » appliqués après le calcul des options disponibles
  const and = [];
  const sizes = list(q.sizes);
  const colors = list(q.colors);
  if (sizes.length) and.push({ variants: { $elemMatch: { size: { $in: sizes }, stock: { $gt: 0 } } } });
  if (colors.length) and.push({ colorName: { $in: colors } });
  if (q.minPrice != null) and.push({ price: { $gte: q.minPrice } });
  if (q.maxPrice != null) and.push({ price: { $lte: q.maxPrice } });
  const where = and.length ? { ...base, $and: and } : base;

  const [total, items, facetSource] = await Promise.all([
    Product.countDocuments(where),
    Product.find(where).select(CARD_FIELDS).sort(SORTS[q.sort]).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Product.find(base).select('colorName colorHex price variants.size').lean(),
  ]);

  const colorMap = new Map();
  const sizeSet = new Set();
  let min = Infinity;
  let max = 0;
  for (const p of facetSource) {
    if (p.colorName) colorMap.set(p.colorName, p.colorHex);
    (p.variants || []).forEach((v) => sizeSet.add(v.size));
    min = Math.min(min, p.price);
    max = Math.max(max, p.price);
  }

  res.json({
    items: await attachSwatches(items.map(toCard)),
    total,
    page: q.page,
    pages: Math.max(1, Math.ceil(total / q.limit)),
    facets: {
      colors: [...colorMap].map(([name, hex]) => ({ name, hex })).sort((a, b) => a.name.localeCompare(b.name)),
      sizes: sortSizes([...sizeSet]),
      price: { min: Number.isFinite(min) ? Math.floor(min) : 0, max: Math.ceil(max) },
    },
  });
}));

async function ratingFor(productId) {
  const [agg] = await Review.aggregate([
    { $match: { productId, status: 'APPROVED' } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  return { average: agg ? round1(agg.average) : 0, count: agg?.count || 0 };
}

router.get('/products/:slug', optionalAuth, asyncHandler(async (req, res) => {
  const product = await Product.findOne({ slug: req.params.slug, status: 'ACTIVE' })
    .populate('categoryIds', 'name slug').lean();
  if (!product) throw notFound('Produit introuvable');

  const [siblings, rating, related, wish] = await Promise.all([
    product.styleGroup
      ? Product.find({ styleGroup: product.styleGroup, status: 'ACTIVE' }).select('slug colorName colorHex').sort({ createdAt: 1 }).lean()
      : [],
    ratingFor(product._id),
    Product.find({
      status: 'ACTIVE',
      _id: { $ne: product._id },
      audience: product.audience,
      ...(product.styleGroup ? { styleGroup: { $ne: product.styleGroup } } : {}),
    }).select(CARD_FIELDS).sort({ isBestSeller: -1, createdAt: -1 }).limit(8).lean(),
    req.user ? WishlistItem.exists({ userId: req.user._id, productId: product._id }) : null,
  ]);

  const out = clean(product);
  res.json({
    ...out,
    categories: (out.categoryIds || []).map((c) => ({ name: c.name, slug: c.slug })),
    categoryIds: undefined,
    images: out.images.sort((a, b) => a.position - b.position),
    variants: out.variants.sort((a, b) => compareSizes(a.size, b.size)),
    siblings: siblings.map(({ slug, colorName, colorHex }) => ({ slug, colorName, colorHex })),
    rating,
    related: await attachSwatches(related.map(toCard)),
    inWishlist: Boolean(wish),
  });
}));

// ───────────── Avis ─────────────

router.get('/products/:slug/reviews', asyncHandler(async (req, res) => {
  const product = await Product.findOne({ slug: req.params.slug }).select('_id').lean();
  if (!product) throw notFound('Produit introuvable');
  const reviews = await Review.find({ productId: product._id, status: 'APPROVED' })
    .select('author rating title body createdAt').sort({ createdAt: -1 }).limit(50).lean();
  res.json(clean(reviews));
}));

const reviewBody = z.object({
  author: z.string().trim().min(2).max(60).optional(),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(5).max(2000),
});

router.post('/products/:slug/reviews', optionalAuth, asyncHandler(async (req, res) => {
  const data = parse(reviewBody, req.body);
  const product = await Product.findOne({ slug: req.params.slug }).select('_id').lean();
  if (!product) throw notFound('Produit introuvable');
  const author = req.user ? `${req.user.firstName} ${req.user.lastName.charAt(0)}.` : data.author || 'Anonymous';
  const review = await Review.create({
    productId: product._id, userId: req.user?._id ?? null, author, rating: data.rating, title: data.title ?? null, body: data.body,
  });
  res.status(201).json({ id: String(review._id), message: 'Merci ! Votre avis sera publié après modération.' });
}));

router.get('/reviews/latest', asyncHandler(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 12, 30);
  const [items, stats] = await Promise.all([
    Review.find({ status: 'APPROVED' }).sort({ createdAt: -1 }).limit(limit)
      .select('author rating title body createdAt productId').populate('productId', 'name slug colorName').lean(),
    Review.aggregate([{ $match: { status: 'APPROVED' } }, { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } }]),
  ]);
  res.json({
    items: clean(items).map(({ productId, ...r }) => ({ ...r, product: productId ? { name: productId.name, slug: productId.slug, colorName: productId.colorName } : null })),
    count: stats[0]?.count || 0,
    average: stats[0] ? round1(stats[0].average) : 0,
  });
}));

// ───────────── Newsletter & contact ─────────────

router.post('/newsletter', asyncHandler(async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  await NewsletterSubscriber.updateOne({ email }, { $setOnInsert: { email } }, { upsert: true });
  res.status(201).json({ message: 'Merci pour votre inscription !' });
}));

router.post('/contact', asyncHandler(async (req, res) => {
  const data = parse(z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email(),
    phone: z.string().trim().max(30).optional(),
    message: z.string().trim().min(5).max(5000),
  }), req.body);
  await ContactMessage.create(data);
  res.status(201).json({ message: 'Message envoyé, nous vous répondrons rapidement.' });
}));

export default router;
