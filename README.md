# Ecommerce-Fu: Backend (API)

API REST de la boutique : **Node.js + Express + MongoDB (Mongoose)**.

## Démarrage rapide

### Option A : tester tout de suite, sans installer MongoDB

```bash
npm install
npm run dev:memory     # base MongoDB en mémoire + données de démo, API sur http://localhost:4100/api
```

Les données sont perdues à l'arrêt. Le premier lancement télécharge MongoDB (environ 1 minute).

### Option B : avec une vraie base MongoDB

1. Créez une base, au choix :
   - **MongoDB Atlas** (gratuit) : https://www.mongodb.com/cloud/atlas, créez un cluster puis copiez l'URL `mongodb+srv://…`
   - **MongoDB local** : installez *MongoDB Community Server*, l'URL est alors `mongodb://127.0.0.1:27017/ecommerce_fu`
2. Configurez et lancez :

```bash
npm install
cp .env.example .env    # renseigner MONGODB_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm run db:seed         # catégories, produits, bannières, compte admin de démo
npm run dev             # API sur http://localhost:4100/api
```

Comptes créés par le seed :

| Rôle   | Email                    | Mot de passe               |
|--------|--------------------------|----------------------------|
| Admin  | `ADMIN_EMAIL` du `.env`  | `ADMIN_PASSWORD` du `.env` |
| Client | `client@example.com`     | `Client12345!`             |

> ⚠️ Le seed **efface** produits, catégories, commandes, avis, bannières et coupons avant de recréer les données de démo. Ne le lancez pas sur une base de production remplie.

## Scripts

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur avec rechargement automatique |
| `npm run dev:memory` | Serveur + base MongoDB temporaire en mémoire, avec données de démo |
| `npm start` | Serveur de production |
| `npm run db:seed` | Données de démonstration |
| `npm run test:smoke` | Test de bout en bout de l'API (58 vérifications) sur une base en mémoire |

## Base de données

Modèles : [`src/models/index.js`](src/models/index.js).

| Collection | Contenu |
|---|---|
| `users`, `addresses` | Clients et administrateurs (rôle `ADMIN`), adresses de livraison |
| `categories` | Arborescence illimitée (Women > Sleepwear > Pyjama…) qui alimente le méga-menu |
| `products` | Un produit = un coloris. Images et tailles (variantes : SKU, stock, prix spécifique) intégrées au document. Les coloris d'un même modèle partagent un `styleGroup` |
| `orders` | Instantané des articles, prix et adresse au moment de l'achat ; numéro lisible (#1001…) |
| `coupons` | Pourcentage ou montant fixe, minimum de commande, nombre d'utilisations, dates |
| `reviews` | Avis modérés (PENDING → APPROVED) |
| `wishlistitems`, `newslettersubscribers`, `contactmessages`, `banners`, `settings`, `counters` | |

Les index (slug unique, SKU unique, email unique, recherche par catégorie, statut, date) sont créés automatiquement au démarrage.

## Règles métier côté serveur

- Les prix, remises et frais de livraison sont **toujours recalculés par le serveur** (`src/lib/pricing.js`) ; le navigateur n'envoie que les variantes et les quantités.
- Le stock est décrémenté de façon **atomique** et conditionnelle : deux clients ne peuvent pas acheter la dernière pièce en même temps. Si une ligne échoue, les précédentes sont restaurées.
- Les coupons à usage limité sont réservés de façon atomique.
- Annuler ou rembourser une commande dans l'admin remet les articles en stock ; la réactiver les retire de nouveau.
- Mots de passe hachés (bcrypt), authentification JWT, limitation du débit sur la connexion et les commandes, en-têtes de sécurité (helmet), CORS restreint.

## Principales routes

Publiques : `GET /api/products`, `GET /api/products/:slug`, `GET /api/categories`, `GET /api/banners`, `GET /api/settings`, `GET /api/reviews/latest`, `POST /api/cart/quote`, `POST /api/orders`, `GET /api/orders/track`, `POST /api/newsletter`, `POST /api/contact`

Client connecté : `/api/auth/*`, `/api/account/orders`, `/api/account/addresses`, `/api/wishlist`

Admin (`role = ADMIN`) : `/api/admin/stats`, `/products`, `/categories`, `/orders`, `/customers`, `/coupons`, `/reviews`, `/banners`, `/messages`, `/newsletter`, `/settings`, `/uploads`

## Paiement par carte

Le paiement à la livraison est actif. Pour la carte, branchez un prestataire (Stripe, Checkout.com, Telr…) dans `POST /api/orders` (`src/routes/orders.js`) : créez la session de paiement, puis passez `paymentStatus` à `PAID` dans le webhook du prestataire.

## Images

Les images uploadées depuis l'admin sont stockées dans `uploads/` et servies sur `/uploads/...`. En production, utilisez un disque persistant, ou remplacez `src/middleware/upload.js` par un stockage S3 / Cloudinary. Les visuels SVG générés par le seed sont provisoires : remplacez-les par vos photos.
