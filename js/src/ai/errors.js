/** Sozlama yetishmasligi (kalit kiritilmagan va h.k.) — foydalanuvchiga tushunarli matn bilan ko'rsatiladi. */
export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}
