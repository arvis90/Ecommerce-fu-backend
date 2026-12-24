import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { Address, Order, Product, User, WishlistItem, isId } from '../models/index.js';
import { clean } from '../lib/db.js';
import { asyncHandler, badRequest, conflict, notFound, unauthorized } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { signToken, publicUser } from '../lib/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { CARD_FIELDS, toCard, attachSwatches } from '../lib/catalog.js';

const router = Router();

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const password = z.string().min(8, 'Le mot de passe doit contenir au moins 8 caractères').max(100);

// ───────────── Authentification ─────────────

router.post('/auth/register', authLimiter, asyncHandler(async (req, res) => {
  const data = parse(z.object({
    email: z.string().trim().toLowerCase().email('Email invalide'),
    password,
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    phone: z.string().trim().max(30).optional(),
  }), req.body);

  if (await User.exists({ email: data.email })) throw conflict('Un compte existe déjà avec cet email');
  const user = await User.create({
    email: data.email,
    passwordHash: await bcrypt.hash(data.password, 10),
    firstName: data.firstName,
    lastName: data.lastName,
    phone: data.phone ?? null,
  });
  res.status(201).json({ token: signToken(user), user: publicUser(user.toObject()) });
}));

router.post('/auth/login', authLimiter, asyncHandler(async (req, res) => {
  const { email, password: pwd } = parse(z.object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(1),
  }), req.body);
  const user = await User.findOne({ email }).lean();
  if (!user || !(await bcrypt.compare(pwd, user.passwordHash))) throw unauthorized('Email ou mot de passe incorrect');
  if (!user.isActive) throw unauthorized('Ce compte est désactivé');
  res.json({ token: signToken(user), user: publicUser(user) });
}));

router.get('/auth/me', requireAuth, (req, res) => {
  res.json(publicUser(req.user));
});

router.put('/auth/me', requireAuth, asyncHandler(async (req, res) => {
  const data = parse(z.object({
    firstName: z.string().trim().min(1).max(60).optional(),
    lastName: z.string().trim().min(1).max(60).optional(),
    phone: z.string().trim().max(30).nullable().optional(),
  }), req.body);
  const user = await User.findByIdAndUpdate(req.user._id, data, { new: true }).lean();
  res.json(publicUser(user));
}));

router.put('/auth/password', requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = parse(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  if (!(await bcrypt.compare(currentPassword, req.user.passwordHash))) throw badRequest('Mot de passe actuel incorrect');
  await User.updateOne({ _id: req.user._id }, { passwordHash: await bcrypt.hash(newPassword, 10) });
  res.json({ message: 'Mot de passe mis à jour' });
}));

// ───────────── Adresses ─────────────

const addressBody = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(5).max(30),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().min(2).max(80),
  emirate: z.string().trim().max(80).optional().nullable(),
  country: z.string().trim().max(80).default('United Arab Emirates'),
  isDefault: z.boolean().default(false),
});

router.get('/account/addresses', requireAuth, asyncHandler(async (req, res) => {
  res.json(clean(await Address.find({ userId: req.user._id }).sort({ isDefault: -1, createdAt: -1 }).lean()));
}));

router.post('/account/addresses', requireAuth, asyncHandler(async (req, res) => {
  const data = parse(addressBody, req.body);
  const count = await Address.countDocuments({ userId: req.user._id });
  const isDefault = data.isDefault || count === 0;
  if (isDefault) await Address.updateMany({ userId: req.user._id }, { isDefault: false });
  const address = await Address.create({ ...data, isDefault, userId: req.user._id });
  res.status(201).json(clean(address.toObject()));
}));

router.put('/account/addresses/:id', requireAuth, asyncHandler(async (req, res) => {
  const data = parse(addressBody.partial(), req.body);
  if (!isId(req.params.id)) throw notFound('Adresse introuvable');
  const existing = await Address.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!existing) throw notFound('Adresse introuvable');
  if (data.isDefault) await Address.updateMany({ userId: req.user._id }, { isDefault: false });
  const address = await Address.findByIdAndUpdate(existing._id, data, { new: true }).lean();
  res.json(clean(address));
}));

router.delete('/account/addresses/:id', requireAuth, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw notFound('Adresse introuvable');
  const r = await Address.deleteOne({ _id: req.params.id, userId: req.user._id });
  if (!r.deletedCount) throw notFound('Adresse introuvable');
  res.status(204).end();
}));

// ───────────── Commandes du client ─────────────

router.get('/account/orders', requireAuth, asyncHandler(async (req, res) => {
  res.json(clean(await Order.find({ userId: req.user._id }).sort({ createdAt: -1 }).lean()));
}));

router.get('/account/orders/:id', requireAuth, asyncHandler(async (req, res) => {
  if (!isId(req.params.id)) throw notFound('Commande introuvable');
  const order = await Order.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!order) throw notFound('Commande introuvable');
  res.json(clean(order));
}));

// ───────────── Wishlist ─────────────

router.get('/wishlist', requireAuth, asyncHandler(async (req, res) => {
  const items = await WishlistItem.find({ userId: req.user._id }).sort({ createdAt: -1 }).lean();
  const products = await Product.find({ _id: { $in: items.map((i) => i.productId) }, status: 'ACTIVE' }).select(CARD_FIELDS).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const ordered = items.map((i) => byId.get(String(i.productId))).filter(Boolean);
  res.json(await attachSwatches(ordered.map(toCard)));
}));

router.post('/wishlist/:productId', requireAuth, asyncHandler(async (req, res) => {
  if (!isId(req.params.productId) || !(await Product.exists({ _id: req.params.productId }))) throw notFound('Produit introuvable');
  await WishlistItem.updateOne(
    { userId: req.user._id, productId: req.params.productId },
    { $setOnInsert: { userId: req.user._id, productId: req.params.productId } },
    { upsert: true },
  );
  res.status(201).json({ ok: true });
}));

router.delete('/wishlist/:productId', requireAuth, asyncHandler(async (req, res) => {
  if (isId(req.params.productId)) await WishlistItem.deleteOne({ userId: req.user._id, productId: req.params.productId });
  res.status(204).end();
}));

export default router;
