/* eslint-disable no-console */
// Test de bout en bout de l'API sur une base MongoDB en mémoire : npm run test:smoke
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri('ecommerce_fu_test');
process.env.JWT_SECRET = 'smoke-test-secret';
process.env.NODE_ENV = 'test';
process.env.PORT = '4199';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'Admin12345!';

const { seed } = await import('./seed.js');
const origLog = console.log;
console.log = () => {};
await seed({ disconnect: false });
console.log = origLog;
const { start } = await import('../src/server.js');
const server = await start();

const BASE = 'http://localhost:4199/api';
let passed = 0;
let failed = 0;

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data };
}

function check(name, cond, extra) {
  if (cond) { passed += 1; console.log(`  ✓ ${name}`); } else { failed += 1; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); }
}

try {
  console.log('\nCatalogue');
  let r = await call('GET', '/health');
  check('health ok', r.status === 200 && r.data.database === 'ok', r.data);
  r = await call('GET', '/categories');
  check('arbre des catégories', r.status === 200 && r.data.some((c) => c.slug === 'women' && c.children.length > 0), r.data?.length);
  r = await call('GET', '/categories/women-pyjama');
  check('catégorie + fil d’Ariane', r.data?.breadcrumb?.map((b) => b.slug).join('>') === 'women>women-sleepwear>women-pyjama', r.data?.breadcrumb);
  r = await call('GET', '/products?category=women&limit=5');
  check('produits d’une catégorie parente (descendantes incluses)', r.data?.total > 0 && r.data.items.length <= 5, r.data?.total);
  check('facettes taille/couleur/prix', r.data?.facets?.sizes?.length > 0 && r.data.facets.colors.length > 0 && r.data.facets.price.max > 0, r.data?.facets);
  const first = r.data.items[0];
  check('carte produit : id, images, variantes, swatches', first?.id && first.images.length && first.variants[0]?.id && Array.isArray(first.swatches), first);
  r = await call('GET', '/products?category=women&sizes=XS&sort=price-asc');
  check('filtre taille + tri prix croissant', r.data.items.every((p, i, a) => i === 0 || a[i - 1].price <= p.price), r.data.items.map((p) => p.price));
  r = await call('GET', '/products?q=thobe');
  check('recherche texte', r.data.total > 0 && r.data.items.every((p) => /thobe/i.test(p.name + p.colorName)), r.data.total);
  r = await call('GET', '/products?category=best-sellers');
  check('collection best-sellers', r.data.total > 0 && r.data.items.every((p) => p.isBestSeller));
  r = await call('GET', `/products/${first.slug}`);
  check('fiche produit complète', r.data?.siblings?.length >= 1 && r.data.rating && Array.isArray(r.data.related) && r.data.categories?.length >= 1, Object.keys(r.data || {}));
  const product = r.data;
  r = await call('GET', '/products/does-not-exist');
  check('produit inconnu → 404', r.status === 404);
  r = await call('GET', '/reviews/latest');
  check('derniers avis', r.data.count === 6 && r.data.items[0].product?.slug, r.data.count);
  r = await call('GET', '/banners');
  check('bannières', r.data.length === 4);

  console.log('\nPanier & commande invité');
  const variant = [...product.variants].sort((a, b) => b.stock - a.stock)[0];
  check('variante avec assez de stock pour le test', variant.stock >= 6, variant);
  r = await call('POST', '/cart/quote', { items: [{ variantId: variant.id, quantity: 2 }] });
  check('devis panier recalculé côté serveur', r.data?.subtotal === product.price * 2 && r.data.lines[0].stock === variant.stock, r.data);
  r = await call('POST', '/cart/quote', { items: [{ variantId: variant.id, quantity: 2 }], couponCode: 'WELCOME10' });
  check('coupon WELCOME10 = -10 %', Math.abs(r.data?.discount - product.price * 0.2) < 0.01, r.data);
  r = await call('POST', '/cart/quote', { items: [{ variantId: variant.id, quantity: 1 }], couponCode: 'FAUX' });
  check('coupon invalide refusé', r.status === 400, r.data);
  r = await call('POST', '/cart/quote', { items: [{ variantId: variant.id, quantity: 20 }] });
  check('stock insuffisant refusé', r.status === 400 && /Stock/.test(r.data.error), r.data);

  const shipping = { fullName: 'Guest Buyer', phone: '+971500000009', line1: 'Street 1, Building 2', city: 'Dubai', emirate: 'Dubai' };
  r = await call('POST', '/orders', { email: 'guest@example.com', items: [{ variantId: variant.id, quantity: 2 }], couponCode: 'WELCOME10', shipping });
  check('commande invité créée', r.status === 201 && r.data.number > 1000 && r.data.items.length === 1, r.data);
  const order = r.data;
  r = await call('GET', `/products/${product.slug}`);
  check('stock décrémenté de 2', r.data.variants.find((v) => v.id === variant.id).stock === variant.stock - 2);
  r = await call('GET', `/orders/track?number=${order.number}&email=guest@example.com`);
  check('suivi de commande invité', r.status === 200 && r.data.id === order.id);
  r = await call('GET', `/orders/track?number=${order.number}&email=autre@example.com`);
  check('suivi avec mauvais email → 404', r.status === 404);

  console.log('\nComptes clients');
  r = await call('POST', '/auth/register', { email: 'new@example.com', password: 'Password1!', firstName: 'New', lastName: 'Client' });
  check('inscription', r.status === 201 && r.data.token && !r.data.user.passwordHash, r.data);
  const token = r.data.token;
  r = await call('POST', '/auth/register', { email: 'new@example.com', password: 'Password1!', firstName: 'New', lastName: 'Client' });
  check('email déjà utilisé → 409', r.status === 409);
  r = await call('POST', '/auth/login', { email: 'new@example.com', password: 'mauvais' });
  check('mauvais mot de passe → 401', r.status === 401);
  r = await call('GET', '/auth/me', null, token);
  check('profil', r.data?.email === 'new@example.com' && r.data.id);
  r = await call('POST', '/account/addresses', { ...shipping, fullName: 'New Client' }, token);
  check('adresse (première = par défaut)', r.status === 201 && r.data.isDefault === true, r.data);
  r = await call('POST', `/wishlist/${product.id}`, null, token);
  r = await call('GET', '/wishlist', null, token);
  check('wishlist', r.data.length === 1 && r.data[0].id === product.id);
  r = await call('POST', '/orders', { email: 'new@example.com', items: [{ variantId: variant.id, quantity: 1 }], shipping }, token);
  r = await call('GET', '/account/orders', null, token);
  check('commandes du client', r.data.length === 1 && r.data[0].items.length === 1);
  r = await call('GET', '/admin/stats', null, token);
  check('client refusé sur l’admin → 403', r.status === 403);
  r = await call('POST', `/products/${product.slug}/reviews`, { rating: 5, body: 'Excellent produit, très doux.' }, token);
  check('avis client (en attente de modération)', r.status === 201);

  console.log('\nAdministration');
  r = await call('POST', '/auth/login', { email: 'admin@example.com', password: 'Admin12345!' });
  check('connexion admin', r.data?.user?.role === 'ADMIN', r.data);
  const admin = r.data.token;
  r = await call('GET', '/admin/stats', null, admin);
  check('tableau de bord', r.data?.orders === 3 && r.data.salesByDay.length === 30 && r.data.pendingReviews === 1 && Array.isArray(r.data.lowStock), r.data && { orders: r.data.orders, pendingReviews: r.data.pendingReviews });
  r = await call('GET', '/admin/products?limit=5', null, admin);
  check('liste produits admin', r.data.total > 0 && typeof r.data.items[0].totalStock === 'number' && r.data.items[0]._count);
  r = await call('GET', '/admin/categories', null, admin);
  const pyjama = r.data.flat.find((c) => c.slug === 'women-pyjama');
  check('catégories admin avec compteurs', pyjama?._count.products > 0 && r.data.tree.length > 0);

  const newProduct = {
    name: 'Test Lounge Set', colorName: 'Ocean', colorHex: '#336699', styleGroup: 'test-lounge', description: 'Test', price: 199,
    audience: 'WOMEN', status: 'ACTIVE', categoryIds: [pyjama.id], images: [{ url: 'http://x/y.jpg' }],
    variants: [{ size: 'S', sku: 'TEST-S', stock: 5 }, { size: 'M', sku: 'TEST-M', stock: 0 }],
  };
  r = await call('POST', '/admin/products', newProduct, admin);
  check('création produit', r.status === 201 && r.data.slug === 'test-lounge-set-ocean' && r.data.variants.length === 2, r.data);
  const created = r.data;
  r = await call('POST', '/admin/products', { ...newProduct, name: 'Autre' }, admin);
  check('SKU en double refusé', r.status === 400 && /SKU/.test(r.data.error), r.data);
  r = await call('PUT', `/admin/products/${created.id}`, {
    ...newProduct, price: 179, variants: [{ id: created.variants[0].id, size: 'S', sku: 'TEST-S', stock: 8 }, { size: 'L', sku: 'TEST-L', stock: 2 }],
  }, admin);
  check('mise à jour produit (id de variante conservé)', r.data?.price === 179 && r.data.variants[0].id === created.variants[0].id && r.data.variants.length === 2, r.data);
  r = await call('GET', '/products/test-lounge-set-ocean');
  check('nouveau produit visible en boutique', r.status === 200 && r.data.variants.length === 2);
  r = await call('POST', `/admin/products/${created.id}/duplicate`, null, admin);
  check('duplication en brouillon', r.status === 201 && r.data.status === 'DRAFT');
  r = await call('DELETE', `/admin/products/${r.data.id}`, null, admin);
  check('suppression produit', r.status === 204);

  r = await call('GET', '/admin/orders?status=PENDING', null, admin);
  check('liste commandes filtrée', r.data.total === 2 && r.data.items[0]._count.items === 1);
  r = await call('GET', `/admin/orders/${order.id}`, null, admin);
  check('détail commande', r.data.id === order.id && r.data.user === null);
  const stockBefore = (await call('GET', `/products/${product.slug}`)).data.variants.find((v) => v.id === variant.id).stock;
  r = await call('PATCH', `/admin/orders/${order.id}`, { status: 'CANCELLED' }, admin);
  const stockAfter = (await call('GET', `/products/${product.slug}`)).data.variants.find((v) => v.id === variant.id).stock;
  check('annulation → remise en stock', r.data.status === 'CANCELLED' && stockAfter === stockBefore + 2, { stockBefore, stockAfter });
  r = await call('PATCH', `/admin/orders/${order.id}`, { status: 'PROCESSING' }, admin);
  const stockAgain = (await call('GET', `/products/${product.slug}`)).data.variants.find((v) => v.id === variant.id).stock;
  check('réactivation → stock repris', r.data.status === 'PROCESSING' && stockAgain === stockBefore);
  r = await call('PATCH', `/admin/orders/${order.id}`, { status: 'DELIVERED' }, admin);
  check('livrée + COD → payée', r.data.paymentStatus === 'PAID');

  r = await call('GET', '/admin/customers?q=new', null, admin);
  check('recherche client + total dépensé', r.data.items[0]?._count.orders === 1 && r.data.items[0].totalSpent > 0, r.data.items[0]);
  r = await call('GET', `/admin/customers/${r.data.items[0].id}`, null, admin);
  check('fiche client', r.data.addresses.length === 1 && r.data.orders.length === 1);

  r = await call('GET', '/admin/reviews?status=PENDING', null, admin);
  r = await call('PATCH', `/admin/reviews/${r.data.items[0].id}`, { status: 'APPROVED' }, admin);
  r = await call('GET', `/products/${product.slug}`);
  check('avis approuvé → note visible', r.data.rating.count >= 1);

  r = await call('POST', '/admin/coupons', { code: 'once', type: 'FIXED', value: 50, maxUses: 1 }, admin);
  check('création coupon', r.status === 201 && r.data.code === 'ONCE');
  r = await call('POST', '/orders', { email: 'a@example.com', items: [{ variantId: variant.id, quantity: 1 }], couponCode: 'ONCE', shipping });
  check('coupon à usage unique utilisé', r.status === 201 && r.data.discount === 50, r.data);
  r = await call('POST', '/orders', { email: 'b@example.com', items: [{ variantId: variant.id, quantity: 1 }], couponCode: 'ONCE', shipping });
  check('coupon épuisé refusé', r.status === 400, r.data);

  r = await call('POST', '/admin/categories', { name: 'Test Cat', parentId: pyjama.id }, admin);
  check('création sous-catégorie', r.status === 201 && r.data.parentId === pyjama.id);
  const cat = r.data;
  r = await call('PUT', `/admin/categories/${pyjama.id}`, { name: 'Pyjama', parentId: cat.id }, admin);
  check('boucle dans l’arbre refusée', r.status === 400);
  r = await call('DELETE', `/admin/categories/${cat.id}`, null, admin);
  check('suppression catégorie', r.status === 204);

  r = await call('PUT', '/admin/settings', { storeName: 'My Store', shippingFee: 30 }, admin);
  check('réglages', r.data.storeName === 'My Store' && r.data.shippingFee === '30');
  r = await call('POST', '/newsletter', { email: 'news@example.com' });
  r = await call('POST', '/contact', { name: 'Ali', email: 'ali@example.com', message: 'Bonjour, une question.' });
  r = await call('GET', '/admin/messages', null, admin);
  const subs = await call('GET', '/admin/newsletter', null, admin);
  check('messages & newsletter', r.data.length === 1 && subs.data.length === 1);
  r = await call('GET', '/admin/orders/zzz', null, admin);
  check('identifiant invalide → 404', r.status === 404);
} catch (e) {
  failed += 1;
  console.error('Erreur inattendue :', e);
} finally {
  console.log(`\n${failed ? '❌' : '✅'} ${passed} réussis, ${failed} échoué(s)`);
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(failed ? 1 : 0);
}
