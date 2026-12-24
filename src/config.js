import 'dotenv/config';

export function loadConfig() {
  return {
    port: Number(process.env.PORT) || 4100,
    nodeEnv: process.env.NODE_ENV || 'development',
    mongoUri: process.env.MONGODB_URI,
    jwtSecret: process.env.JWT_SECRET,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000').split(',').map((s) => s.trim()).filter(Boolean),
    publicUrl: process.env.PUBLIC_URL || `http://localhost:${Number(process.env.PORT) || 4100}`,
    uploadDir: process.env.UPLOAD_DIR || 'uploads',
  };
}

// Objet partagé : relu au démarrage (le mode mémoire injecte MONGODB_URI avant)
export const config = loadConfig();

export function assertConfig() {
  Object.assign(config, loadConfig());
  const missing = [['MONGODB_URI', config.mongoUri], ['JWT_SECRET', config.jwtSecret]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`❌ Variable(s) d'environnement manquante(s) : ${missing.join(', ')} (voir .env.example)`);
    process.exit(1);
  }
}
