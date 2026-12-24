import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  Address, Banner, Category, ContactMessage, Coupon, NewsletterSubscriber, Order, Product, Review, User, WishlistItem,
  AUDIENCES, ORDER_STATUSES, isId, toId,
} from '../models/index.js';
import { clean } from '../lib/db.js';
import { asyncHandler, badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { uniqueSlug } from '../lib/slug.js';
import { buildTree, escapeRegex } from '../lib/catalog.js';
import { releaseStock, reserveStock } from '../lib/pricing.js';
import { getSettings, setSettings } from '../lib/settings.js';
import { requireAdmin } from '../middleware/auth.js';
import { upload, uploadDir } from '../middleware/upload.js';
import { config } from '../config.js';

const router = Router();
router.use(requireAdmin);

// Un identifiant invalide dans l'URL renvoie 404 plutôt qu'une erreur
router.param('id', (req, _res, next, id) => (isId(id) ? next() : next(notFound())));

const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});
const paginated = (items, total, page, limit) => ({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
const rx = (s) => new RegExp(escapeRegex(s), 'i');
const VALID_ORDER = { status: { $nin: ['CANCELLED', 'REFUNDED'] } };
const orderCount = (o) => ({ ...o, _count: { items: o.items?.length || 0 } });

// ───────────── Tableau de bord ─────────────

router.get('/stats', asyncHandler(async (_req, res) => {
  const since = new Date();
  since.setDate(since.getDate() - 29);
  since.setHours(0, 0, 0, 0);

  const [revenueAgg, ordersCount, customers, products, pendingOrders, pendingReviews, unreadMessages,
    recentOrders, lowStock, recent30, topItems] = await Promise.all([
    Order.aggregate([{ $match: VALID_ORDER }, { $group: { _id: null, total: { $sum: '$total' } } }]),
    Order.countDocuments(),
    User.countDocuments({ role: 'CUSTOMER' }),
    Product.countDocuments({ status: 'ACTIVE' }),
    Order.countDocuments({ status: { $in: ['PENDING', 'PAID', 'PROCESSING'] } }),
    Review.countDocuments({ status: 'PENDING' }),
    ContactMessage.countDocuments({ isRead: false }),
    Order.find().sort({ createdAt: -1 }).limit(8).lean(),
    Product.aggregate([
      { $match: { status: 'ACTIVE' } },
      { $unwind: '$variants' },
      { $match: { 'variants.stock': { $lte: 5 } } },
      { $sort: { 'variants.stock': 1 } },
      { $limit: 10 },
      { $project: { name: 1, colorName: 1, variant: '$variants' } },
    ]),
    Order.find({ ...VALID_ORDER, createdAt: { $gte: since } }).select('total createdAt').lean(),
    Order.aggregate([
      { $match: VALID_ORDER },
      { $unwind: '$items' },
      { $group: { _id: { name: '$items.name', colorName: '$items.colorName' }, quantity: { $sum: '$items.quantity' } } },
      { $sort: { quantity: -1 } },
      { $limit: 5 },
    ]),
  ]);

  // Chiffre d'affaires par jour sur 30 jours
  const days = [];
  for (let i = 0; i < 30; i++) {
    const d = new Date(since);
    d.setDate(since.getDate() + i);
    days.push({ date: d.toISOString().slice(0, 10), revenue: 0, orders: 0 });
  }
  for (const o of recent30) {
    const day = days.find((d) => d.date === o.createdAt.toISOString().slice(0, 10));
    if (day) { day.revenue += o.total; day.orders += 1; }
  }
  days.forEach((d) => { d.revenue = Math.round(d.revenue * 100) / 100; });

  res.json({
    revenue: revenueAgg[0]?.total || 0,
    revenue30: Math.round(days.reduce((s, d) => s + d.revenue, 0) * 100) / 100,
    orders: ordersCount,
    customers,
    products,
    pendingOrders,
    pendingReviews,
    unreadMessages,
    salesByDay: days,
    recentOrders: clean(recentOrders).map(orderCount),
    lowStock: lowStock.map((r) => ({
      id: String(r.variant._id), size: r.variant.size, stock: r.variant.stock,
      product: { id: String(r._id), name: r.name, colorName: r.colorName },
    })),
    topProducts: topItems.map((t) => ({ name: t._id.name, colorName: t._id.colorName, quantity: t.quantity })),
  });
}));

// ───────────── Upload d'images ─────────────

router.post('/uploads', upload.array('files', 12), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw badRequest('Aucun fichier reçu');
  res.status(201).json(req.files.map((f) => ({ url: `${config.publicUrl}/uploads/${f.filename}`, name: f.originalname })));
}));

router.delete('/uploads/:filename', asyncHandler(async (req, res) => {
  await fs.unlink(path.join(uploadDir, path.basename(req.params.filename))).catch(() => {});
  res.status(204).end();
}));

// ───────────── Produits ─────────────

const productBody = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z.string().trim().max(140).optional().nullable(),
  colorName: z.string().trim().max(60).optional().nullable(),
  colorHex: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Couleur hex invalide (#RRGGBB)').optional().nullable().or(z.literal('')),
  styleGroup: z.string().trim().max(120).optional().nullable(),
  description: z.string().max(10000).default(''),
  fabric: z.string().max(2000).optional().nullable(),
  care: z.string().max(2000).optional().nullable(),
  price: z.coerce.number().min(0),
  compareAtPrice: z.coerce.number().min(0).optional().nullable(),
  audience: z.enum(AUDIENCES).default('UNISEX'),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).default('ACTIVE'),
  isFeatured: z.boolean().default(false),
  isBestSeller: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  categoryIds: z.array(z.string().refine(isId, 'Catégorie invalide')).default([]),
  images: z.array(z.object({ url: z.string().min(1), alt: z.string().optional().nullable() })).default([]),
  variants: z.array(z.object({
    id: z.string().optional(),
    size: z.string().trim().min(1).max(20),
    sku: z.string().trim().min(1).max(60),
    stock: z.coerce.number().int().min(0),
    price: z.coerce.number().min(0).optional().nullable(),
  })).min(1, 'Ajoutez au moins une taille'),
});

function productData(d) {
  return {
    name: d.name,
    colorName: d.colorName || null,
    colorHex: d.colorHex || null,
    styleGroup: d.styleGroup || null,
    description: d.description,
    fabric: d.fabric || null,
    care: d.care || null,
    price: d.price,
    compareAtPrice: d.compareAtPrice || null,
    audience: d.audience,
    status: d.status,
    isFeatured: d.isFeatured,
    isBestSeller: d.isBestSeller,
    isNewArrival: d.isNewArrival,
    categoryIds: d.categoryIds.map(toId),
    images: d.images.map((img, i) => ({ url: img.url, alt: img.alt || d.name, position: i })),
  };
}

async function checkVariants(variants, productId) {
  const sizes = new Set();
  const skus = new Set();
  for (const v of variants) {
    if (sizes.has(v.size)) throw badRequest(`Taille en double : ${v.size}`);
    if (skus.has(v.sku)) throw badRequest(`SKU en double : ${v.sku}`);
    sizes.add(v.size);
    skus.add(v.sku);
  }
  const clash = await Product.findOne({ 'variants.sku': { $in: [...skus] }, ...(productId ? { _id: { $ne: productId } } : {}) }).select('name variants.sku').lean();
  if (clash) {
    const sku = clash.variants.find((v) => skus.has(v.sku))?.sku;
    throw badRequest(`Le SKU ${sku} est déjà utilisé par « ${clash.name} »`);
  }
}

const shapeProduct = (p) => {
  const c = clean(p);
  return {
    ...c,
    images: c.images.sort((a, b) => a.position - b.position),
    variants: c.variants.sort((a, b) => a.position - b.position),
  };
};

router.get('/products', asyncHandler(async (req, res) => {
  const q = parse(pageQuery.extend({
    status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional().or(z.literal('')),
    audience: z.enum(AUDIENCES).optional().or(z.literal('')),
    category: z.string().optional(),
  }), req.query);
  const where = {};
  if (q.status) where.status = q.status;
  if (q.audience) where.audience = q.audience;
  if (q.category && isId(q.category)) where.categoryIds = toId(q.category);
  if (q.q) where.$or = [{ name: rx(q.q) }, { colorName: rx(q.q) }, { 'variants.sku': rx(q.q) }];

  const [total, items] = await Promise.all([
    Product.countDocuments(where),
    Product.find(where).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
  ]);
  const sold = await Order.aggregate([
    { $unwind: '$items' },
    { $match: { 'items.productId': { $in: items.map((p) => p._id) } } },
    { $group: { _id: '$items.productId', count: { $sum: 1 } } },
  ]);
  const soldMap = new Map(sold.map((s) => [String(s._id), s.count]));

  res.json(paginated(items.map((p) => {
    const c = clean(p);
    return {
      ...c,
      images: c.images.sort((a, b) => a.position - b.position).slice(0, 1),
      variants: undefined,
      totalStock: c.variants.reduce((s, v) => s + v.stock, 0),
      _count: { orderItems: soldMap.get(c.id) || 0 },
    };
  }), total, q.page, q.limit));
}));

router.get('/products/:id', asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id).lean();
  if (!p) throw notFound('Produit introuvable');
  res.json(shapeProduct(p));
}));

router.post('/products', asyncHandler(async (req, res) => {
  const d = parse(productBody, req.body);
  await checkVariants(d.variants);
  const p = await Product.create({
    ...productData(d),
    slug: await uniqueSlug(Product, d.slug || `${d.name} ${d.colorName || ''}`),
    variants: d.variants.map((v, i) => ({ size: v.size, sku: v.sku, stock: v.stock, price: v.price ?? null, position: i })),
  });
  res.status(201).json(shapeProduct(p.toObject()));
}));

router.put('/products/:id', asyncHandler(async (req, res) => {
  const d = parse(productBody, req.body);
  const existing = await Product.findById(req.params.id).lean();
  if (!existing) throw notFound('Produit introuvable');
  await checkVariants(d.variants, existing._id);
  const slug = d.slug ? await uniqueSlug(Product, d.slug, existing._id) : existing.slug;

  // On garde l'identifiant des variantes existantes (paniers et commandes y font référence)
  const existingIds = new Set(existing.variants.map((v) => String(v._id)));
  const variants = d.variants.map((v, i) => ({
    ...(v.id && existingIds.has(v.id) ? { _id: toId(v.id) } : {}),
    size: v.size, sku: v.sku, stock: v.stock, price: v.price ?? null, position: i,
  }));

  const p = await Product.findByIdAndUpdate(existing._id, { ...productData(d), slug, variants }, { new: true, runValidators: true }).lean();
  res.json(shapeProduct(p));
}));

router.post('/products/:id/duplicate', asyncHandler(async (req, res) => {
  const src = await Product.findById(req.params.id).lean();
  if (!src) throw notFound('Produit introuvable');
  const suffix = Date.now().toString(36).slice(-4).toUpperCase();
  // eslint-disable-next-line no-unused-vars
  const { _id, createdAt, updatedAt, __v, ...rest } = src;
  const p = await Product.create({
    ...rest,
    name: `${src.name} (copie)`,
    status: 'DRAFT',
    slug: await uniqueSlug(Product, `${src.slug}-copie`),
    images: src.images.map(({ url, alt, position }) => ({ url, alt, position })),
    variants: src.variants.map((v) => ({ size: v.size, sku: `${v.sku}-${suffix}`, stock: 0, price: v.price, position: v.position })),
  });
  res.status(201).json(shapeProduct(p.toObject()));
}));

router.delete('/products/:id', asyncHandler(async (req, res) => {
  const r = await Product.deleteOne({ _id: req.params.id });
  if (!r.deletedCount) throw notFound('Produit introuvable');
  await Promise.all([Review.deleteMany({ productId: req.params.id }), WishlistItem.deleteMany({ productId: req.params.id })]);
  res.status(204).end();
}));

// ───────────── Catégories ─────────────

const categoryBody = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().max(120).optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
  image: z.string().max(500).optional().nullable(),
  audience: z.enum(AUDIENCES).optional().nullable(),
  position: z.coerce.number().int().default(0),
  showInMenu: z.boolean().default(true),
  parentId: z.string().refine(isId, 'Parent invalide').optional().nullable().or(z.literal('')),
});

router.get('/categories', asyncHandler(async (_req, res) => {
  const [cats, counts] = await Promise.all([
    Category.find().lean(),
    Product.aggregate([{ $unwind: '$categoryIds' }, { $group: { _id: '$categoryIds', n: { $sum: 1 } } }]),
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.n]));
  const flat = clean(cats).map((c) => ({ ...c, _count: { products: countMap.get(c.id) || 0 } }));
  res.json({ flat, tree: buildTree(flat) });
}));

router.post('/categories', asyncHandler(async (req, res) => {
  const d = parse(categoryBody, req.body);
  const slug = await uniqueSlug(Category, d.slug || d.name);
  const cat = await Category.create({ ...d, slug, parentId: d.parentId || null, audience: d.audience || null });
  res.status(201).json(clean(cat.toObject()));
}));

router.put('/categories/:id', asyncHandler(async (req, res) => {
  const d = parse(categoryBody, req.body);
  const existing = await Category.findById(req.params.id).lean();
  if (!existing) throw notFound('Catégorie introuvable');
  if (d.parentId && d.parentId === String(existing._id)) throw badRequest('Une catégorie ne peut pas être son propre parent');
  // Empêche de créer une boucle dans l'arbre
  if (d.parentId) {
    const all = await Category.find().select('parentId').lean();
    let cur = all.find((c) => String(c._id) === d.parentId);
    while (cur) {
      if (String(cur._id) === String(existing._id)) throw badRequest('Ce parent créerait une boucle');
      cur = cur.parentId ? all.find((c) => String(c._id) === String(cur.parentId)) : null;
    }
  }
  const slug = d.slug ? await uniqueSlug(Category, d.slug, existing._id) : existing.slug;
  const cat = await Category.findByIdAndUpdate(existing._id, { ...d, slug, parentId: d.parentId || null, audience: d.audience || null }, { new: true }).lean();
  res.json(clean(cat));
}));

router.delete('/categories/:id', asyncHandler(async (req, res) => {
  const r = await Category.deleteOne({ _id: req.params.id });
  if (!r.deletedCount) throw notFound('Catégorie introuvable');
  // Les sous-catégories remontent au premier niveau, les produits sont conservés
  await Promise.all([
    Category.updateMany({ parentId: req.params.id }, { parentId: null }),
    Product.updateMany({ categoryIds: req.params.id }, { $pull: { categoryIds: toId(req.params.id) } }),
  ]);
  res.status(204).end();
}));

// ───────────── Commandes ─────────────

router.get('/orders', asyncHandler(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(ORDER_STATUSES).optional().or(z.literal('')) }), req.query);
  const where = {};
  if (q.status) where.status = q.status;
  if (q.q) {
    const n = Number(q.q.replace('#', ''));
    where.$or = [
      { email: rx(q.q) }, { shipFullName: rx(q.q) }, { shipPhone: rx(q.q) },
      ...(Number.isInteger(n) && n > 0 ? [{ number: n }] : []),
    ];
  }
  const [total, items] = await Promise.all([
    Order.countDocuments(where),
    Order.find(where).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
  ]);
  res.json(paginated(clean(items).map(orderCount), total, q.page, q.limit));
}));

router.get('/orders/:id', asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate('userId', 'firstName lastName email phone').lean();
  if (!order) throw notFound('Commande introuvable');
  const c = clean(order);
  res.json({ ...c, user: c.userId && typeof c.userId === 'object' ? c.userId : null, userId: c.userId?.id ?? c.userId ?? null });
}));

router.patch('/orders/:id', asyncHandler(async (req, res) => {
  const d = parse(z.object({
    status: z.enum(ORDER_STATUSES).optional(),
    paymentStatus: z.enum(['UNPAID', 'PAID', 'REFUNDED']).optional(),
    trackingNumber: z.string().trim().max(100).optional().nullable(),
  }), req.body);
  const existing = await Order.findById(req.params.id).lean();
  if (!existing) throw notFound('Commande introuvable');

  // Remise en stock à l'annulation, retrait du stock si on « ré-ouvre » la commande
  const VOID = ['CANCELLED', 'REFUNDED'];
  const wasVoid = VOID.includes(existing.status);
  const isVoid = d.status ? VOID.includes(d.status) : wasVoid;
  const lines = existing.items.map((it) => ({
    productId: it.productId && String(it.productId), variantId: it.variantId && String(it.variantId),
    quantity: it.quantity, name: it.name, size: it.size,
  })).filter((l) => l.productId && l.variantId);
  if (!wasVoid && isVoid) await releaseStock(lines);
  else if (wasVoid && !isVoid) await reserveStock(lines);

  const data = { ...d };
  if (d.status === 'PAID' && !d.paymentStatus) data.paymentStatus = 'PAID';
  if (d.status === 'DELIVERED' && existing.paymentMethod === 'CASH_ON_DELIVERY' && !d.paymentStatus) data.paymentStatus = 'PAID';
  if (d.status === 'REFUNDED' && !d.paymentStatus) data.paymentStatus = 'REFUNDED';
  const order = await Order.findByIdAndUpdate(existing._id, data, { new: true }).lean();
  res.json(clean(order));
}));

// ───────────── Clients ─────────────

const USER_FIELDS = 'email firstName lastName phone role isActive createdAt';

router.get('/customers', asyncHandler(async (req, res) => {
  const q = parse(pageQuery.extend({ role: z.enum(['CUSTOMER', 'ADMIN']).optional().or(z.literal('')) }), req.query);
  const where = {};
  if (q.role) where.role = q.role;
  if (q.q) where.$or = [{ email: rx(q.q) }, { firstName: rx(q.q) }, { lastName: rx(q.q) }, { phone: rx(q.q) }];
  const [total, users] = await Promise.all([
    User.countDocuments(where),
    User.find(where).select(USER_FIELDS).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
  ]);
  const stats = await Order.aggregate([
    { $match: { userId: { $in: users.map((u) => u._id) } } },
    { $group: {
      _id: '$userId',
      orders: { $sum: 1 },
      spent: { $sum: { $cond: [{ $in: ['$status', ['CANCELLED', 'REFUNDED']] }, 0, '$total'] } },
    } },
  ]);
  const map = new Map(stats.map((s) => [String(s._id), s]));
  const items = clean(users).map((u) => ({
    ...u, _count: { orders: map.get(u.id)?.orders || 0 }, totalSpent: map.get(u.id)?.spent || 0,
  }));
  res.json(paginated(items, total, q.page, q.limit));
}));

router.get('/customers/:id', asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).select(USER_FIELDS).lean();
  if (!user) throw notFound('Client introuvable');
  const [addresses, orders] = await Promise.all([
    Address.find({ userId: user._id }).sort({ isDefault: -1 }).lean(),
    Order.find({ userId: user._id }).sort({ createdAt: -1 }).lean(),
  ]);
  res.json({ ...clean(user), addresses: clean(addresses), orders: clean(orders).map(orderCount) });
}));

router.patch('/customers/:id', asyncHandler(async (req, res) => {
  const d = parse(z.object({ role: z.enum(['CUSTOMER', 'ADMIN']).optional(), isActive: z.boolean().optional() }), req.body);
  if (req.params.id === req.user.id && (d.role === 'CUSTOMER' || d.isActive === false)) {
    throw badRequest('Vous ne pouvez pas retirer vos propres droits administrateur');
  }
  const user = await User.findByIdAndUpdate(req.params.id, d, { new: true }).select('email role isActive').lean();
  if (!user) throw notFound('Client introuvable');
  res.json(clean(user));
}));

// ───────────── Coupons ─────────────

const couponBody = z.object({
  code: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  type: z.enum(['PERCENT', 'FIXED']),
  value: z.coerce.number().positive(),
  minSubtotal: z.coerce.number().min(0).optional().nullable(),
  maxUses: z.coerce.number().int().positive().optional().nullable(),
  startsAt: z.coerce.date().optional().nullable(),
  expiresAt: z.coerce.date().optional().nullable(),
  isActive: z.boolean().default(true),
}).refine((c) => c.type !== 'PERCENT' || c.value <= 100, { message: 'Un pourcentage ne peut dépasser 100', path: ['value'] });

router.get('/coupons', asyncHandler(async (_req, res) => {
  res.json(clean(await Coupon.find().sort({ createdAt: -1 }).lean()));
}));
router.post('/coupons', asyncHandler(async (req, res) => {
  const c = await Coupon.create(parse(couponBody, req.body));
  res.status(201).json(clean(c.toObject()));
}));
router.put('/coupons/:id', asyncHandler(async (req, res) => {
  const c = await Coupon.findByIdAndUpdate(req.params.id, parse(couponBody, req.body), { new: true }).lean();
  if (!c) throw notFound('Coupon introuvable');
  res.json(clean(c));
}));
router.delete('/coupons/:id', asyncHandler(async (req, res) => {
  await Coupon.deleteOne({ _id: req.params.id });
  res.status(204).end();
}));

// ───────────── Avis ─────────────

router.get('/reviews', asyncHandler(async (req, res) => {
  const q = parse(pageQuery.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().or(z.literal('')) }), req.query);
  const where = q.status ? { status: q.status } : {};
  const [total, items] = await Promise.all([
    Review.countDocuments(where),
    Review.find(where).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit)
      .populate('productId', 'name slug colorName').lean(),
  ]);
  res.json(paginated(clean(items).map(({ productId, ...r }) => ({
    ...r, product: productId && typeof productId === 'object' ? productId : { name: '(deleted product)', slug: '', colorName: null },
  })), total, q.page, q.limit));
}));
router.patch('/reviews/:id', asyncHandler(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']) }), req.body);
  const r = await Review.findByIdAndUpdate(req.params.id, { status }, { new: true }).lean();
  if (!r) throw notFound('Avis introuvable');
  res.json(clean(r));
}));
router.delete('/reviews/:id', asyncHandler(async (req, res) => {
  await Review.deleteOne({ _id: req.params.id });
  res.status(204).end();
}));

// ───────────── Bannières ─────────────

const bannerBody = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional().nullable(),
  image: z.string().min(1).max(500),
  mobileImage: z.string().max(500).optional().nullable(),
  ctaLabel: z.string().trim().max(40).default('SHOP COLLECTION'),
  ctaLink: z.string().trim().max(300).default('/collections/all'),
  position: z.coerce.number().int().default(0),
  isActive: z.boolean().default(true),
});

router.get('/banners', asyncHandler(async (_req, res) => {
  res.json(clean(await Banner.find().sort({ position: 1 }).lean()));
}));
router.post('/banners', asyncHandler(async (req, res) => {
  const b = await Banner.create(parse(bannerBody, req.body));
  res.status(201).json(clean(b.toObject()));
}));
router.put('/banners/:id', asyncHandler(async (req, res) => {
  const b = await Banner.findByIdAndUpdate(req.params.id, parse(bannerBody, req.body), { new: true }).lean();
  if (!b) throw notFound('Bannière introuvable');
  res.json(clean(b));
}));
router.delete('/banners/:id', asyncHandler(async (req, res) => {
  await Banner.deleteOne({ _id: req.params.id });
  res.status(204).end();
}));

// ───────────── Newsletter & messages ─────────────

router.get('/newsletter', asyncHandler(async (_req, res) => {
  res.json(clean(await NewsletterSubscriber.find().sort({ createdAt: -1 }).lean()));
}));
router.delete('/newsletter/:id', asyncHandler(async (req, res) => {
  await NewsletterSubscriber.deleteOne({ _id: req.params.id });
  res.status(204).end();
}));

router.get('/messages', asyncHandler(async (_req, res) => {
  res.json(clean(await ContactMessage.find().sort({ createdAt: -1 }).lean()));
}));
router.patch('/messages/:id', asyncHandler(async (req, res) => {
  const { isRead } = parse(z.object({ isRead: z.boolean() }), req.body);
  const m = await ContactMessage.findByIdAndUpdate(req.params.id, { isRead }, { new: true }).lean();
  if (!m) throw notFound('Message introuvable');
  res.json(clean(m));
}));
router.delete('/messages/:id', asyncHandler(async (req, res) => {
  await ContactMessage.deleteOne({ _id: req.params.id });
  res.status(204).end();
}));

// ───────────── Réglages ─────────────

router.get('/settings', asyncHandler(async (_req, res) => {
  res.json(await getSettings());
}));
router.put('/settings', asyncHandler(async (req, res) => {
  const values = parse(z.record(z.string(), z.union([z.string(), z.number()])), req.body);
  res.json(await setSettings(values));
}));

export default router;
