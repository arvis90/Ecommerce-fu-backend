import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { Coupon, Order, nextOrderNumber, toId } from '../models/index.js';
import { clean } from '../lib/db.js';
import { asyncHandler, badRequest, notFound } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { priceCart, evaluateCoupon, reserveStock, releaseStock } from '../lib/pricing.js';
import { optionalAuth } from '../middleware/auth.js';

const router = Router();

const orderLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

const cartItems = z.array(z.object({
  variantId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
})).min(1).max(50);

/** Aperçu du panier : prix, livraison, remise, stock (panier et checkout) */
router.post('/cart/quote', asyncHandler(async (req, res) => {
  const { items, couponCode } = parse(z.object({ items: cartItems, couponCode: z.string().trim().max(40).optional() }), req.body);
  const q = await priceCart(items, couponCode || undefined);
  res.json({
    lines: q.lines,
    subtotal: q.subtotal,
    discount: q.discount,
    shipping: q.shipping,
    total: q.total,
    couponCode: q.coupon?.code ?? null,
  });
}));

router.post('/coupons/validate', asyncHandler(async (req, res) => {
  const { code, subtotal } = parse(z.object({ code: z.string().trim().min(1), subtotal: z.number().min(0) }), req.body);
  const { coupon, discount } = await evaluateCoupon(code, subtotal);
  res.json({ code: coupon.code, type: coupon.type, value: coupon.value, discount });
}));

const orderBody = z.object({
  email: z.string().trim().toLowerCase().email('Email invalide'),
  items: cartItems,
  couponCode: z.string().trim().max(40).optional().nullable(),
  paymentMethod: z.enum(['CASH_ON_DELIVERY', 'CARD']).default('CASH_ON_DELIVERY'),
  note: z.string().trim().max(1000).optional().nullable(),
  shipping: z.object({
    fullName: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(5).max(30),
    line1: z.string().trim().min(3).max(200),
    line2: z.string().trim().max(200).optional().nullable(),
    city: z.string().trim().min(2).max(80),
    emirate: z.string().trim().max(80).optional().nullable(),
    country: z.string().trim().max(80).default('United Arab Emirates'),
  }),
});

router.post('/orders', orderLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const data = parse(orderBody, req.body);
  if (data.paymentMethod === 'CARD') {
    // Point d'intégration d'un prestataire de paiement (Stripe, Checkout.com, Telr…)
    throw badRequest('Le paiement par carte n’est pas encore activé. Choisissez le paiement à la livraison.');
  }

  const q = await priceCart(data.items, data.couponCode || undefined);

  // Coupon à usage limité : on réserve une utilisation de façon atomique
  if (q.coupon) {
    const filter = { _id: q.coupon._id, ...(q.coupon.maxUses != null ? { usedCount: { $lt: q.coupon.maxUses } } : {}) };
    const r = await Coupon.updateOne(filter, { $inc: { usedCount: 1 } });
    if (!r.modifiedCount) throw badRequest('Ce code promo a atteint sa limite d’utilisation');
  }

  try {
    await reserveStock(q.lines);
  } catch (e) {
    if (q.coupon) await Coupon.updateOne({ _id: q.coupon._id }, { $inc: { usedCount: -1 } });
    throw e;
  }

  try {
    const s = data.shipping;
    const order = await Order.create({
      number: await nextOrderNumber(),
      userId: req.user?._id ?? null,
      email: data.email,
      paymentMethod: data.paymentMethod,
      shipFullName: s.fullName,
      shipPhone: s.phone,
      shipLine1: s.line1,
      shipLine2: s.line2 ?? null,
      shipCity: s.city,
      shipEmirate: s.emirate ?? null,
      shipCountry: s.country,
      subtotal: q.subtotal,
      discount: q.discount,
      shipping: q.shipping,
      total: q.total,
      couponCode: q.coupon?.code ?? null,
      note: data.note ?? null,
      items: q.lines.map((l) => ({
        productId: toId(l.productId),
        variantId: toId(l.variantId),
        name: l.name,
        colorName: l.colorName,
        size: l.size,
        sku: l.sku,
        image: l.image,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
      })),
    });
    res.status(201).json(clean(order.toObject()));
  } catch (e) {
    // La commande n'a pas pu être enregistrée : on annule la réservation
    await releaseStock(q.lines);
    if (q.coupon) await Coupon.updateOne({ _id: q.coupon._id }, { $inc: { usedCount: -1 } });
    throw e;
  }
}));

/** Suivi de commande pour les invités : numéro + email */
router.get('/orders/track', asyncHandler(async (req, res) => {
  const { number, email } = parse(z.object({
    number: z.coerce.number().int().positive(),
    email: z.string().trim().toLowerCase().email(),
  }), req.query);
  const order = await Order.findOne({ number, email }).lean();
  if (!order) throw notFound('Aucune commande ne correspond');
  res.json(clean(order));
}));

export default router;
