/* eslint-disable no-console */
// Démarre l'API avec une base MongoDB temporaire en mémoire, remplie avec les données de démo.
// Pratique pour tester sans installer MongoDB. Les données sont perdues à l'arrêt.
import 'dotenv/config';
import { MongoMemoryServer } from 'mongodb-memory-server';

console.log('⏳ Démarrage de MongoDB en mémoire (le premier lancement télécharge MongoDB, ~1 min)…');
const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri('ecommerce_fu');
process.env.JWT_SECRET ||= 'dev-memory-secret-change-me';

const { seed } = await import('./seed.js');
await seed({ disconnect: false });

const { start } = await import('../src/server.js');
await start();
console.log('ℹ️  Base en mémoire : les données seront perdues à l’arrêt du serveur.');

const stop = async () => { await mongod.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
