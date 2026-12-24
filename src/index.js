import { start } from './server.js';

start().catch((e) => {
  console.error('❌ Démarrage impossible :', e.message);
  process.exit(1);
});
