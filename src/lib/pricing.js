import { Coupon, Product, isId, toId } from '../models/index.js';
import { badRequest } from './errors.js';
import { getSettings } from './settings.js';

const round = (n) => Math.round(n * 100) / 100;

/** Vérifie un coupon et retourne la remise applicable */
export async function evaluateCoupon(code, subtotal) {
  if (!code) return { coupon: null, discount: 0 };
  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() }).lean();
  const now = new Date();
  if (!coupon || !coupon.isActive) throw badRequest('Code promo invalide');
  if (coupon.startsAt && coupon.startsAt > now) throw badRequest('Ce code promo n’est pas encore actif');
  if (coupon.expiresAt && coupon.expiresAt < now) throw badRequest('Ce code promo a expiré');
  if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) throw badRequest('Ce code promo a atteint sa limite d’utilisation');
  if (coupon.minSubtotal != null && subtotal < coupon.minSubtotal) {
    throw badRequest(`Montant minimum de ${coupon.minSubtotal} requis pour ce code`);
  }
  const discount = coupon.type === 'PERCENT' ? (subtotal * coupon.value) / 100 : coupon.value;
  return { coupon, discount: round(Math.min(discount, subtotal)) };
}

/**
 * Calcule le panier à partir des produits en base (jamais des prix envoyés par le client).
 * @param {{variantId: string, quantity: number}[]} items
 */
export async function priceCart(items, couponCode) {
  if (!items.length) throw badRequest('Le panier est vide');
  const merged = new Map();
  for (const it of items) {
    if (!isId(it.variantId)) throw badRequest('Un article du panier n’est plus disponible');
    merged.set(it.variantId, (merged.get(it.variantId) || 0) + it.quantity);
  }

  const products = await Product.find({ 'variants._id': { $in: [...merged.keys()].map(toId) } }).lean();

  const lines = [];
  for (const [variantId, quantity] of merged) {
    const product = products.find((p) => p.variants.some((v) => String(v._id) === variantId));
    const v = product?.variants.find((x) => String(x._id) === variantId);
    if (!v || product.status !== 'ACTIVE') throw badRequest('Un article du panier n’est plus disponible');
    if (v.stock < quantity) throw badRequest(`Stock insuffisant pour ${product.name} (${v.size}) : ${v.stock} restant(s)`);
    const unitPrice = v.price ?? product.price;
    const image = [...product.images].sort((a, b) => a.position - b.position)[0]?.url ?? null;
    lines.push({
      productId: String(product._id),
      variantId,
      slug: product.slug,
      name: product.name,
      colorName: product.colorName,
      size: v.size,
      sku: v.sku,
      image,
      unitPrice,
      quantity,
      stock: v.stock,
      lineTotal: round(unitPrice * quantity),
    });
  }

  const subtotal = round(lines.reduce((s, l) => s + l.lineTotal, 0));
  const { coupon, discount } = await evaluateCoupon(couponCode, subtotal);
  const settings = await getSettings();
  const threshold = Number(settings.freeShippingThreshold) || 0;
  const fee = Number(settings.shippingFee) || 0;
  const shipping = threshold && subtotal - discount >= threshold ? 0 : fee;
  const total = round(subtotal - discount + shipping);

  return { lines, subtotal, discount, shipping, total, coupon };
}

/**
 * Décrémente le stock de façon atomique, variante par variante.
 * Si une ligne échoue (stock pris entre-temps), les lignes déjà décrémentées sont restaurées.
 */
export async function reserveStock(lines) {
  const done = [];
  for (const l of lines) {
    const r = await Product.updateOne(
      { _id: toId(l.productId), variants: { $elemMatch: { _id: toId(l.variantId), stock: { $gte: l.quantity } } } },
      { $inc: { 'variants.$.stock': -l.quantity } },
    );
    if (!r.modifiedCount) {
      await releaseStock(done);
      throw badRequest(`Stock insuffisant pour ${l.name} (${l.size})`);
    }
    done.push(l);
  }
}

/** Remet en stock (annulation, remboursement, échec de commande) */
export async function releaseStock(lines) {
  for (const l of lines) {
    if (!l.productId || !l.variantId) continue;
    await Product.updateOne(
      { _id: toId(l.productId), 'variants._id': toId(l.variantId) },
      { $inc: { 'variants.$.stock': l.quantity } },
    );
  }
}
