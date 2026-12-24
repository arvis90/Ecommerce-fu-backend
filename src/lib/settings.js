import { Setting } from '../models/index.js';

export const DEFAULT_SETTINGS = {
  storeName: 'Kinara',
  tagline: 'Sustainable Sleepwear & Loungewear',
  currency: 'AED',
  shippingFee: '25',
  freeShippingThreshold: '300',
  whatsapp: '971500000000',
  supportEmail: 'support@example.com',
  supportPhone: '+971 50 000 0000',
  instagram: 'https://instagram.com',
  facebook: 'https://facebook.com',
  tiktok: 'https://tiktok.com',
  snapchat: 'https://snapchat.com',
  announcement: 'Free delivery on orders over 300 AED across the UAE',
};

export async function getSettings() {
  const rows = await Setting.find().lean();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

export async function setSettings(values) {
  const entries = Object.entries(values).filter(([k]) => k in DEFAULT_SETTINGS);
  if (entries.length) {
    await Setting.bulkWrite(entries.map(([key, value]) => ({
      updateOne: { filter: { key }, update: { $set: { value: String(value) } }, upsert: true },
    })));
  }
  return getSettings();
}
