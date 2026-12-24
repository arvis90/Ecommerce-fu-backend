// Modèles MongoDB (Mongoose) de la boutique
import mongoose from 'mongoose';

const { Schema, model, Types } = mongoose;
const ObjectId = Schema.Types.ObjectId;

export const ROLES = ['CUSTOMER', 'ADMIN'];
export const AUDIENCES = ['WOMEN', 'MEN', 'KIDS', 'BABIES', 'UNISEX'];
export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'];
export const ORDER_STATUSES = ['PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'];
export const PAYMENT_METHODS = ['CASH_ON_DELIVERY', 'CARD'];
export const PAYMENT_STATUSES = ['UNPAID', 'PAID', 'REFUNDED'];
export const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

const opts = { timestamps: true };

// ─────────────────────────── Utilisateurs ───────────────────────────

const userSchema = new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  firstName: { type: String, required: true },
  lastName: { type: String, required: true },
  phone: { type: String, default: null },
  role: { type: String, enum: ROLES, default: 'CUSTOMER', index: true },
  isActive: { type: Boolean, default: true },
}, opts);

const addressSchema = new Schema({
  userId: { type: ObjectId, ref: 'User', required: true, index: true },
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  line1: { type: String, required: true },
  line2: { type: String, default: null },
  city: { type: String, required: true },
  emirate: { type: String, default: null },
  country: { type: String, default: 'United Arab Emirates' },
  isDefault: { type: Boolean, default: false },
}, opts);

// ─────────────────────────── Catalogue ───────────────────────────

/** Catégories hiérarchiques (ex. Women > Sleepwear > Pyjama) */
const categorySchema = new Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  description: { type: String, default: null },
  image: { type: String, default: null },
  audience: { type: String, enum: [...AUDIENCES, null], default: null },
  position: { type: Number, default: 0 },
  showInMenu: { type: Boolean, default: true },
  parentId: { type: ObjectId, ref: 'Category', default: null, index: true },
}, opts);

const imageSchema = new Schema({
  url: { type: String, required: true },
  alt: { type: String, default: null },
  position: { type: Number, default: 0 },
});

/** Une variante = une taille (le coloris est porté par le produit) */
const variantSchema = new Schema({
  size: { type: String, required: true },
  sku: { type: String, required: true },
  stock: { type: Number, default: 0, min: 0 },
  price: { type: Number, default: null },
  position: { type: Number, default: 0 },
});

const productSchema = new Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  /** Nom de la couleur affiché après le tiret (ex. "Warm Sand") */
  colorName: { type: String, default: null },
  colorHex: { type: String, default: null },
  /** Regroupe les coloris d'un même modèle */
  styleGroup: { type: String, default: null, index: true },
  description: { type: String, default: '' },
  fabric: { type: String, default: null },
  care: { type: String, default: null },
  price: { type: Number, required: true, min: 0 },
  compareAtPrice: { type: Number, default: null },
  audience: { type: String, enum: AUDIENCES, default: 'UNISEX', index: true },
  status: { type: String, enum: PRODUCT_STATUSES, default: 'ACTIVE', index: true },
  isFeatured: { type: Boolean, default: false },
  isBestSeller: { type: Boolean, default: false },
  isNewArrival: { type: Boolean, default: false },
  categoryIds: [{ type: ObjectId, ref: 'Category', index: true }],
  images: [imageSchema],
  variants: [variantSchema],
}, opts);
productSchema.index({ 'variants.sku': 1 }, { unique: true, sparse: true });
productSchema.index({ status: 1, createdAt: -1 });

// ─────────────────────────── Commandes ───────────────────────────

const orderItemSchema = new Schema({
  productId: { type: ObjectId, ref: 'Product', default: null },
  variantId: { type: ObjectId, default: null },
  // Instantané du produit au moment de l'achat
  name: { type: String, required: true },
  colorName: { type: String, default: null },
  size: { type: String, required: true },
  sku: { type: String, required: true },
  image: { type: String, default: null },
  unitPrice: { type: Number, required: true },
  quantity: { type: Number, required: true, min: 1 },
});

const orderSchema = new Schema({
  number: { type: Number, required: true, unique: true },
  userId: { type: ObjectId, ref: 'User', default: null, index: true },
  email: { type: String, required: true, lowercase: true, index: true },
  status: { type: String, enum: ORDER_STATUSES, default: 'PENDING', index: true },
  paymentMethod: { type: String, enum: PAYMENT_METHODS, default: 'CASH_ON_DELIVERY' },
  paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'UNPAID' },
  // Adresse de livraison copiée au moment de la commande
  shipFullName: { type: String, required: true },
  shipPhone: { type: String, required: true },
  shipLine1: { type: String, required: true },
  shipLine2: { type: String, default: null },
  shipCity: { type: String, required: true },
  shipEmirate: { type: String, default: null },
  shipCountry: { type: String, required: true },
  subtotal: { type: Number, required: true },
  discount: { type: Number, default: 0 },
  shipping: { type: Number, default: 0 },
  total: { type: Number, required: true },
  couponCode: { type: String, default: null },
  note: { type: String, default: null },
  trackingNumber: { type: String, default: null },
  items: [orderItemSchema],
}, opts);
orderSchema.index({ createdAt: -1 });

/** Compteur pour les numéros de commande lisibles (#1001, #1002…) */
const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 1000 } });

const couponSchema = new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  type: { type: String, enum: ['PERCENT', 'FIXED'], default: 'PERCENT' },
  value: { type: Number, required: true },
  minSubtotal: { type: Number, default: null },
  maxUses: { type: Number, default: null },
  usedCount: { type: Number, default: 0 },
  startsAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
}, opts);

// ─────────────────────────── Engagement ───────────────────────────

const reviewSchema = new Schema({
  productId: { type: ObjectId, ref: 'Product', required: true },
  userId: { type: ObjectId, ref: 'User', default: null },
  author: { type: String, required: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  title: { type: String, default: null },
  body: { type: String, required: true },
  status: { type: String, enum: REVIEW_STATUSES, default: 'PENDING' },
}, opts);
reviewSchema.index({ productId: 1, status: 1 });
reviewSchema.index({ status: 1, createdAt: -1 });

const wishlistSchema = new Schema({
  userId: { type: ObjectId, ref: 'User', required: true },
  productId: { type: ObjectId, ref: 'Product', required: true },
}, opts);
wishlistSchema.index({ userId: 1, productId: 1 }, { unique: true });

const newsletterSchema = new Schema({ email: { type: String, required: true, unique: true, lowercase: true } }, opts);

const contactSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true },
  phone: { type: String, default: null },
  message: { type: String, required: true },
  isRead: { type: Boolean, default: false },
}, opts);

/** Bannières du slideshow d'accueil */
const bannerSchema = new Schema({
  title: { type: String, required: true },
  subtitle: { type: String, default: null },
  image: { type: String, required: true },
  mobileImage: { type: String, default: null },
  ctaLabel: { type: String, default: 'SHOP COLLECTION' },
  ctaLink: { type: String, default: '/collections/all' },
  position: { type: Number, default: 0 },
  isActive: { type: Boolean, default: true },
}, opts);

/** Réglages clé/valeur (frais de livraison, WhatsApp…) */
const settingSchema = new Schema({ key: { type: String, required: true, unique: true }, value: { type: String, default: '' } });

export const User = model('User', userSchema);
export const Address = model('Address', addressSchema);
export const Category = model('Category', categorySchema);
export const Product = model('Product', productSchema);
export const Order = model('Order', orderSchema);
export const Counter = model('Counter', counterSchema);
export const Coupon = model('Coupon', couponSchema);
export const Review = model('Review', reviewSchema);
export const WishlistItem = model('WishlistItem', wishlistSchema);
export const NewsletterSubscriber = model('NewsletterSubscriber', newsletterSchema);
export const ContactMessage = model('ContactMessage', contactSchema);
export const Banner = model('Banner', bannerSchema);
export const Setting = model('Setting', settingSchema);

export const isId = (v) => Types.ObjectId.isValid(v) && String(new Types.ObjectId(v)) === String(v);
export const toId = (v) => new Types.ObjectId(String(v));

/** Prochain numéro de commande (atomique) */
export async function nextOrderNumber() {
  // Pipeline d'update : démarre à 1001 si le compteur n'existe pas encore
  const c = await Counter.findOneAndUpdate(
    { _id: 'order' },
    [{ $set: { seq: { $add: [{ $ifNull: ['$seq', 1000] }, 1] } } }],
    { new: true, upsert: true },
  ).lean();
  return c.seq;
}
