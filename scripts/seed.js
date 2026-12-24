/* eslint-disable no-console */
// Données de démonstration : npm run db:seed (efface catalogue, commandes, avis, bannières et coupons)
// Les images générées (SVG) sont des visuels provisoires à remplacer depuis l'admin.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import {
  Banner, Category, Counter, Coupon, Order, Product, Review, User, WishlistItem, nextOrderNumber,
} from '../src/models/index.js';
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 4100}`;
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ───────────── Visuels SVG provisoires ─────────────

function mix(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255; const g = (n >> 8) & 255; const b = n & 255;
  const m = (c) => Math.round(c + (255 - c) * amount);
  return `#${[m(r), m(g), m(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

const SHAPES = {
  shirt: 'M300 170 L380 140 Q400 175 420 140 L500 170 L560 260 L505 290 L480 250 L480 560 L320 560 L320 250 L295 290 L240 260 Z',
  set: 'M305 120 L375 95 Q400 125 425 95 L495 120 L545 200 L500 222 L480 192 L480 350 L320 350 L320 192 L300 222 L255 200 Z M325 370 L475 370 L490 640 L415 640 L400 470 L385 640 L310 640 Z',
  dress: 'M350 120 Q400 150 450 120 L470 210 L440 230 L540 620 L260 620 L360 230 L330 210 Z',
  robe: 'M330 120 L470 120 L520 200 L560 600 L430 600 L400 250 L370 600 L240 600 L280 200 Z',
  abaya: 'M360 110 Q400 135 440 110 L470 150 L590 300 L540 330 L500 270 L540 640 L260 640 L300 270 L260 330 L210 300 L330 150 Z',
  bra: 'M260 300 Q330 240 400 300 Q470 240 540 300 L540 360 Q470 390 400 350 Q330 390 260 360 Z M290 290 L320 200 M510 290 L480 200',
  brief: 'M260 300 L540 300 L520 380 Q460 400 430 470 L370 470 Q340 400 280 380 Z',
  baby: 'M330 220 L380 200 Q400 220 420 200 L470 220 L510 290 L475 305 L465 285 L465 470 Q400 500 335 470 L335 285 L325 305 L290 290 Z',
  mask: 'M240 360 Q300 300 400 330 Q500 300 560 360 Q500 420 400 390 Q300 420 240 360 Z',
};

function productSvg(file, hex, shape) {
  const bg = mix(hex, 0.82);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000" width="800" height="1000">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="${mix(hex, 0.7)}"/></linearGradient></defs>
<rect width="800" height="1000" fill="url(#g)"/>
<ellipse cx="400" cy="900" rx="260" ry="26" fill="${hex}" opacity="0.12"/>
<g transform="translate(0,120)"><path d="${SHAPES[shape]}" fill="${hex}" stroke="${mix(hex, 0.25)}" stroke-width="3" stroke-linejoin="round"/></g>
</svg>`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), svg);
  return `${PUBLIC_URL}/uploads/${file}`;
}

function bannerSvg(file, from, to, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 900" width="1920" height="900" preserveAspectRatio="xMidYMid slice">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="1920" height="900" fill="url(#g)"/>
<circle cx="1500" cy="420" r="320" fill="${accent}" opacity="0.18"/>
<circle cx="1650" cy="650" r="180" fill="#ffffff" opacity="0.25"/>
<rect x="1180" y="560" width="620" height="140" rx="70" fill="#ffffff" opacity="0.35"/>
<rect x="1240" y="470" width="500" height="120" rx="60" fill="${accent}" opacity="0.22"/>
</svg>`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), svg);
  return `${PUBLIC_URL}/uploads/${file}`;
}

function tileSvg(file, hex, shape) {
  return productSvg(file, hex, shape);
}

// ───────────── Catégories (même logique de menu : Shop > Women / Men / Kids…) ─────────────

const TREE = [
  { name: 'Women', audience: 'WOMEN', shape: 'set', hex: '#c9a98a', children: [
    { name: 'Sleepwear', children: [{ name: 'Women Pyjama' }, { name: 'Nightdress & Robes' }] },
    { name: 'Women Home Abaya' },
    { name: 'Women Plus-Sizes' },
    { name: 'Bras & Underwear' },
    { name: 'Women Accessories' },
    { name: 'Gift for Her' },
  ] },
  { name: 'Men', audience: 'MEN', shape: 'shirt', hex: '#6f7378', children: [
    { name: 'Men Sleepwear', children: [{ name: 'Men Pyjama' }] },
    { name: 'Men Home Thobe' },
    { name: 'Men Plus-Sizes' },
    { name: 'Men Underwear' },
    { name: 'Men Accessories' },
    { name: 'Gift for Him' },
  ] },
  { name: 'Kids', audience: 'KIDS', shape: 'set', hex: '#8fb3d9', children: [
    { name: 'Babies (1M-24M)', audience: 'BABIES', children: [{ name: 'Baby Pyjama' }, { name: 'Baby Accessories' }] },
    { name: 'Girls (2Y-14Y)', children: [{ name: 'Girls Pyjama' }, { name: 'Girls Abaya' }] },
    { name: 'Boys (2Y-14Y)', children: [{ name: 'Boys Pyjama' }, { name: 'Boys Thobe' }] },
  ] },
  { name: 'Underwear', children: [{ name: 'Underwear Women' }, { name: 'Underwear Men' }] },
  { name: 'Abaya / Thobe', children: [{ name: 'Home Abaya' }, { name: 'Home Thobe' }] },
  { name: 'Plus-Sizes', children: [{ name: 'Plus-Sizes Women' }, { name: 'Plus-Sizes Men' }] },
  { name: 'Family Collection', children: [{ name: 'Family Women' }, { name: 'Family Men' }, { name: 'Family Kids' }] },
];

// Slugs lisibles pour les catégories dont le nom est préfixé pour l'unicité
const SLUG_OVERRIDES = {
  'Women Pyjama': 'women-pyjama', 'Men Pyjama': 'men-pyjama', 'Men Sleepwear': 'men-sleepwear', Sleepwear: 'women-sleepwear',
  'Babies (1M-24M)': 'babies', 'Girls (2Y-14Y)': 'girls', 'Boys (2Y-14Y)': 'boys',
};
// Libellés affichés (les clés internes sont préfixées pour rester uniques)
const DISPLAY = {
  'Women Pyjama': 'Pyjama', 'Men Pyjama': 'Pyjama', 'Men Sleepwear': 'Sleepwear', 'Baby Pyjama': 'Pyjama',
  'Girls Pyjama': 'Pyjama', 'Boys Pyjama': 'Pyjama', 'Girls Abaya': 'Abaya', 'Boys Thobe': 'Thobe',
  'Women Home Abaya': 'Abaya', 'Men Home Thobe': 'Thobe', 'Women Plus-Sizes': 'Plus-Sizes', 'Men Plus-Sizes': 'Plus-Sizes',
  'Women Accessories': 'Accessories', 'Men Accessories': 'Accessories', 'Baby Accessories': 'Accessories',
  'Men Underwear': 'Underwear', 'Underwear Women': 'Women', 'Underwear Men': 'Men',
  'Plus-Sizes Women': 'Women', 'Plus-Sizes Men': 'Men', 'Family Women': 'Women', 'Family Men': 'Men', 'Family Kids': 'Kids',
};
const displayName = (n) => DISPLAY[n] || n;

const categoryIds = {};
async function createCategories(nodes, parentId = null, audience = null) {
  for (const [i, node] of nodes.entries()) {
    const aud = node.audience || audience;
    const slug = SLUG_OVERRIDES[node.name] || slugify(node.name);
    const image = !parentId && node.shape ? tileSvg(`seed-cat-${slug}.svg`, node.hex, node.shape) : null;
    const cat = await Category.create({ name: displayName(node.name), slug, audience: aud || null, position: i, parentId, image });
    categoryIds[node.name] = cat._id;
    if (node.children) await createCategories(node.children, cat._id, aud);
  }
}

// ───────────── Produits ─────────────

const COLORS = {
  'Warm Sand': '#c9a98a', 'Storm Grey': '#6f7378', 'Midnight Black': '#2b2b2e', 'Rose Petal': '#e3a9b4',
  'Sky Blue': '#8fb3d9', 'Mocha': '#8a6450', 'Deep Navy': '#2f3d5c', 'Sage Green': '#9caf88', 'Pearl White': '#ece6dc',
  'Lavender Haze': '#b7a6d1',
};

const WOMEN_SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const MEN_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];
const PLUS_SIZES = ['2XL', '3XL', '4XL', '5XL'];
const KID_SIZES = ['2Y', '3-4Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y'];
const BABY_SIZES = ['0-3M', '3-6M', '6-12M', '12-18M', '18-24M'];

const FABRIC = 'Made from our signature eucalyptus-based fibre blend: silky smooth, breathable and naturally temperature regulating. Twice as soft as regular cotton.';
const CARE = 'Machine wash cold on a gentle cycle. Do not tumble dry. Line dry in the shade. Cool iron if needed.';

const MODELS = [
  { line: 'Haven Shirt Set Women', group: 'haven-set-women', audience: 'WOMEN', shape: 'set', price: 249, sizes: WOMEN_SIZES,
    cats: ['Women Pyjama', 'Family Women'], colors: ['Warm Sand', 'Rose Petal', 'Midnight Black'], best: true, isNew: true,
    desc: 'A relaxed button-down shirt and pant set with a soft notch collar and piped edges. Designed for deep, uninterrupted sleep and lazy mornings alike.' },
  { line: 'Serene Short Sleeve Set Women', group: 'serene-short-women', audience: 'WOMEN', shape: 'set', price: 279, compare: 329, sizes: WOMEN_SIZES,
    cats: ['Women Pyjama'], colors: ['Mocha', 'Lavender Haze'], best: true,
    desc: 'Short sleeve top with matching full-length pants. Light, airy and perfect for warm nights.' },
  { line: 'Luna Nightdress Women', group: 'luna-nightdress', audience: 'WOMEN', shape: 'dress', price: 229, sizes: WOMEN_SIZES,
    cats: ['Nightdress & Robes'], colors: ['Pearl White', 'Rose Petal'], isNew: true,
    desc: 'A flowing midi nightdress with delicate straps and a gentle A-line silhouette.' },
  { line: 'Cocoon Robe Women', group: 'cocoon-robe', audience: 'WOMEN', shape: 'robe', price: 319, sizes: ['S/M', 'L/XL'],
    cats: ['Nightdress & Robes', 'Gift for Her'], colors: ['Warm Sand', 'Sage Green'],
    desc: 'A wrap robe with wide sleeves, deep pockets and a tie belt. Your everyday ritual of comfort.' },
  { line: 'Calm Home Abaya Women', group: 'calm-abaya', audience: 'WOMEN', shape: 'abaya', price: 399, sizes: ['S', 'M', 'L', 'XL'],
    cats: ['Women Home Abaya', 'Home Abaya'], colors: ['Rose Petal', 'Warm Sand', 'Deep Navy'], best: true,
    desc: 'An elegant, loose-fitting home abaya made for comfort at home and quick errands.' },
  { line: 'Cloud Bralette Women', group: 'cloud-bralette', audience: 'WOMEN', shape: 'bra', price: 189, sizes: ['XS', 'S', 'M', 'L'],
    cats: ['Bras & Underwear', 'Underwear Women'], colors: ['Midnight Black', 'Warm Sand'], best: true,
    desc: 'Wire-free, seamless bralette with removable pads for all-day comfort.' },
  { line: 'Haven Shirt Set Women Plus', group: 'haven-set-women-plus', audience: 'WOMEN', shape: 'set', price: 279, sizes: PLUS_SIZES,
    cats: ['Women Plus-Sizes', 'Plus-Sizes Women'], colors: ['Storm Grey', 'Mocha'],
    desc: 'Our best-selling Haven set, cut for a generous and flattering fit.' },
  { line: 'Silk Touch Eye Mask', group: 'eye-mask', audience: 'UNISEX', shape: 'mask', price: 79, sizes: ['ONE SIZE'],
    cats: ['Women Accessories', 'Men Accessories', 'Gift for Her', 'Gift for Him'], colors: ['Midnight Black', 'Rose Petal'],
    desc: 'An ultra-soft contoured eye mask that blocks light without pressure.' },

  { line: 'Drift Short Sleeve Shirt Men', group: 'drift-short-men', audience: 'MEN', shape: 'shirt', price: 279, sizes: MEN_SIZES,
    cats: ['Men Pyjama', 'Family Men'], colors: ['Storm Grey', 'Midnight Black', 'Deep Navy'], best: true, isNew: true,
    desc: 'A breezy short sleeve pyjama shirt with matching shorts. Effortless comfort after a long day.' },
  { line: 'Drift Long Sleeve Shirt Men', group: 'drift-long-men', audience: 'MEN', shape: 'set', price: 299, sizes: MEN_SIZES,
    cats: ['Men Pyjama'], colors: ['Storm Grey', 'Sage Green'], best: true,
    desc: 'Long sleeve shirt and pant set with a classic collar and contrast piping.' },
  { line: 'Calm Home Thobe Men', group: 'calm-thobe', audience: 'MEN', shape: 'abaya', price: 399, sizes: MEN_SIZES,
    cats: ['Men Home Thobe', 'Home Thobe'], colors: ['Storm Grey', 'Deep Navy', 'Pearl White'], best: true,
    desc: 'A relaxed home thobe in our signature soft fabric. Smart enough for guests, comfy enough for naps.' },
  { line: 'Essential Boxer Brief Men', group: 'boxer-men', audience: 'MEN', shape: 'brief', price: 119, sizes: MEN_SIZES,
    cats: ['Men Underwear', 'Underwear Men'], colors: ['Midnight Black', 'Deep Navy'],
    desc: 'Breathable boxer briefs with a soft waistband that never digs in.' },
  { line: 'Drift Shirt Set Men Plus', group: 'drift-men-plus', audience: 'MEN', shape: 'set', price: 309, sizes: PLUS_SIZES,
    cats: ['Men Plus-Sizes', 'Plus-Sizes Men'], colors: ['Deep Navy'],
    desc: 'The Drift set in extended sizes, with a roomy fit through the chest and shoulders.' },

  { line: 'Little Dreamer Set Girls', group: 'dreamer-girls', audience: 'KIDS', shape: 'set', price: 199, sizes: KID_SIZES,
    cats: ['Girls Pyjama', 'Family Kids'], colors: ['Rose Petal', 'Lavender Haze'], isNew: true,
    desc: 'A cosy shirt and pant set for little ones who love bedtime stories.' },
  { line: 'Little Dreamer Set Boys', group: 'dreamer-boys', audience: 'KIDS', shape: 'set', price: 199, sizes: KID_SIZES,
    cats: ['Boys Pyjama', 'Family Kids'], colors: ['Sky Blue', 'Storm Grey'], best: true,
    desc: 'Soft, breathable and made to keep up with every adventure, even the dreamy ones.' },
  { line: 'Mini Home Abaya Girls', group: 'mini-abaya', audience: 'KIDS', shape: 'abaya', price: 249, sizes: KID_SIZES,
    cats: ['Girls Abaya'], colors: ['Rose Petal'],
    desc: 'A mini version of our Calm abaya, made for twinning.' },
  { line: 'Mini Home Thobe Boys', group: 'mini-thobe', audience: 'KIDS', shape: 'abaya', price: 249, sizes: KID_SIZES,
    cats: ['Boys Thobe'], colors: ['Pearl White'],
    desc: 'A mini version of our Calm thobe for little gentlemen.' },
  { line: 'Snuggle Tee Set Baby', group: 'snuggle-baby', audience: 'BABIES', shape: 'baby', price: 159, sizes: BABY_SIZES,
    cats: ['Baby Pyjama', 'Family Kids'], colors: ['Rose Petal', 'Sky Blue', 'Pearl White'], isNew: true,
    desc: 'Gentle on delicate skin: a soft tee and pant set with nickel-free snaps.' },
  { line: 'Snuggle Swaddle Baby', group: 'swaddle-baby', audience: 'BABIES', shape: 'mask', price: 129, sizes: ['ONE SIZE'],
    cats: ['Baby Accessories'], colors: ['Sage Green'],
    desc: 'A lightweight, breathable swaddle blanket for calm naps.' },
];

async function createProducts() {
  let count = 0;
  const docs = [];
  for (const m of MODELS) {
    for (const [ci, colorName] of m.colors.entries()) {
      const hex = COLORS[colorName];
      const slug = slugify(`${m.line} ${colorName}`);
      const img1 = productSvg(`seed-${slug}-1.svg`, hex, m.shape);
      const img2 = productSvg(`seed-${slug}-2.svg`, mix(hex, 0.15), m.shape);
      const skuBase = `${m.group.toUpperCase().replace(/-/g, '').slice(0, 10)}-${colorName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8)}`;
      const created = new Date(Date.now() - (count * 3600 * 1000));
      docs.push({
        name: m.line,
        slug,
        colorName,
        colorHex: hex,
        styleGroup: m.group,
        description: m.desc,
        fabric: FABRIC,
        care: CARE,
        price: m.price,
        compareAtPrice: m.compare ?? null,
        audience: m.audience,
        isBestSeller: Boolean(m.best) && ci === 0,
        isNewArrival: Boolean(m.isNew),
        isFeatured: ci === 0,
        createdAt: created,
        updatedAt: created,
        images: [{ url: img1, alt: `${m.line} – ${colorName}`, position: 0 }, { url: img2, alt: `${m.line} – ${colorName} detail`, position: 1 }],
        variants: m.sizes.map((size, i) => ({
          size,
          sku: `${skuBase}-${size.replace(/[^A-Z0-9]/gi, '')}`,
          stock: (i * 7 + ci * 3 + count) % 4 === 0 ? 3 : 10 + ((i + ci + count) % 15),
          position: i,
        })),
        categoryIds: m.cats.filter((c) => categoryIds[c]).map((c) => categoryIds[c]),
      });
      count += 1;
    }
  }
  // timestamps: false pour conserver les dates de création échelonnées
  await Product.insertMany(docs, { timestamps: false });
  return count;
}

// ───────────── Exécution ─────────────

export async function seed({ disconnect = true } = {}) {
  if (mongoose.connection.readyState !== 1) {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI manquant (voir .env.example)');
    await mongoose.connect(process.env.MONGODB_URI);
  }
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

  console.log('🧹 Nettoyage…');
  await Promise.all([
    Order.deleteMany({}), Counter.deleteMany({}), Review.deleteMany({}), WishlistItem.deleteMany({}),
    Product.deleteMany({}), Category.deleteMany({}), Banner.deleteMany({}), Coupon.deleteMany({}),
  ]);
  for (const f of fs.readdirSync(UPLOAD_DIR)) if (f.startsWith('seed-')) fs.unlinkSync(path.join(UPLOAD_DIR, f));
  for (const k of Object.keys(categoryIds)) delete categoryIds[k];

  console.log('👤 Administrateur…');
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin12345!';
  const existingAdmin = await User.findOne({ email: adminEmail });
  if (existingAdmin) {
    await User.updateOne({ _id: existingAdmin._id }, { role: 'ADMIN', isActive: true });
  } else {
    await User.create({ email: adminEmail, passwordHash: await bcrypt.hash(adminPassword, 10), firstName: 'Store', lastName: 'Admin', role: 'ADMIN' });
  }
  const demo = (await User.findOne({ email: 'client@example.com' }))
    || await User.create({ email: 'client@example.com', passwordHash: await bcrypt.hash('Client12345!', 10), firstName: 'Sara', lastName: 'Demo', phone: '+971500000001' });

  console.log('🗂️  Catégories…');
  await createCategories(TREE);

  console.log('👕 Produits…');
  const n = await createProducts();

  console.log('🖼️  Bannières…');
  const banners = [
    { title: 'Sleepwear & Loungewear', subtitle: 'Discover our softest collection yet', from: '#efe6db', to: '#d9c4ad', accent: '#b08a68', link: '/collections/women-sleepwear' },
    { title: 'Home Abaya & Thobe', subtitle: 'Comfort that feels like home', from: '#e9ecef', to: '#c7ccd3', accent: '#5f6b7a', link: '/collections/abaya-thobe' },
    { title: 'Matching Family Pyjamas', subtitle: 'Made for moments together', from: '#f4e4e7', to: '#e2bfc6', accent: '#c07d8b', link: '/collections/family-collection' },
    { title: 'Plus-Sizes', subtitle: 'Every body deserves softness', from: '#e7ece3', to: '#c7d2bd', accent: '#7f9670', link: '/collections/plus-sizes' },
  ];
  await Banner.insertMany(banners.map((b, i) => ({
    title: b.title, subtitle: b.subtitle, image: bannerSvg(`seed-banner-${i + 1}.svg`, b.from, b.to, b.accent), ctaLink: b.link, position: i,
  })));

  console.log('⭐ Avis de démonstration…');
  const products = await Product.find().select('_id').sort({ createdAt: -1 }).limit(12).lean();
  const sample = [
    ['Layla K.', 5, 'Softest pyjamas I own', 'The fabric is unbelievably soft and stays cool all night. Ordering a second set.'],
    ['Omar S.', 5, 'Great quality', 'Fits perfectly and the material feels premium. Delivery was quick.'],
    ['Nadia R.', 4, 'Love the colour', 'Beautiful colour and very comfortable. Runs slightly large, consider sizing down.'],
    ['Hessa A.', 5, 'Perfect gift', 'Bought it as a gift and she loved it. Lovely packaging too.'],
    ['Karim M.', 5, 'Sleeping better', 'I used to wake up hot at night, not anymore. Highly recommend.'],
    ['Maya T.', 4, 'Very comfy', 'Super comfy for lounging at home. Would love more colours.'],
  ];
  await Review.insertMany(sample.map(([author, rating, title, body], i) => {
    const d = new Date(Date.now() - i * 86400000 * 3);
    return { productId: products[i % products.length]._id, author, rating, title, body, status: 'APPROVED', createdAt: d, updatedAt: d };
  }), { timestamps: false });

  console.log('🏷️  Coupon WELCOME10…');
  await Coupon.create({ code: 'WELCOME10', type: 'PERCENT', value: 10, isActive: true });

  console.log('📦 Commande de démonstration…');
  const p = await Product.findOne({ 'variants.stock': { $gte: 2 } }).lean();
  if (p) {
    const v = p.variants.find((x) => x.stock >= 2);
    await Order.create({
      number: await nextOrderNumber(),
      userId: demo._id, email: demo.email, status: 'DELIVERED', paymentStatus: 'PAID',
      shipFullName: 'Sara Demo', shipPhone: '+971500000001', shipLine1: 'Marina Walk, Tower 3, Apt 1204', shipCity: 'Dubai', shipEmirate: 'Dubai', shipCountry: 'United Arab Emirates',
      subtotal: p.price * 2, shipping: 0, total: p.price * 2,
      items: [{ productId: p._id, variantId: v._id, name: p.name, colorName: p.colorName, size: v.size, sku: v.sku, image: p.images[0]?.url, unitPrice: p.price, quantity: 2 }],
    });
  }

  console.log(`\n✅ Seed terminé : ${n} produits.`);
  console.log(`   Admin  : ${adminEmail} / ${process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD du .env)' : adminPassword}`);
  console.log('   Client : client@example.com / Client12345!');
  if (disconnect) await mongoose.disconnect();
}

// Lancement direct : npm run db:seed
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  seed().catch(async (e) => { console.error(e); await mongoose.disconnect(); process.exit(1); });
}
