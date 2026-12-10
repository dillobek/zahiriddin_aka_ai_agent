# AI Agent — Node.js versiyasi

Python loyihaning JavaScript'dagi to'liq nusxasi: bitta jarayonda Telegram bot, boshqaruv paneli,
Instagram webhook va kontent joylovchi ishlaydi.

## Nimalar bor

| Qism | Vazifasi |
|---|---|
| **Telegram bot** (grammY) | 4 ta Claude agent: Maslahatchi, Ssenarist, Yozuvchi, Montajchi. Javob ostidagi tugmalar natijani keyingi agentga uzatadi |
| **Video** | Ssenariy → «🎥 Kadrlar bilan montaj» (ffmpeg) yoki «✨ Animatsion video». Animatsiya brend ranglari, logo, kinetik yozuvlar, ro'yxatlar, raqamlar, subtitr, o'tishlar va fon musiqasi bilan yig'iladi (OpenAI'siz ham). Diktor: «🎤 O'zim o'qiyman» (ovozli xabar), «🤖 O'zing qil» (AI ovoz) yoki «🎵 Diktorsiz». Tayyor video ostida: joylash → Telegram / Instagram / ikkalasi |
| **Brend** | Panelda: nom, faoliyat turi, tavsif, auditoriya, CTA, aloqa, 4 rang, logo, fon musiqasi, shrift, harakat uslubi. Jonli ko'rinish va namuna video. Agentlar ham shu ma'lumotga tayanadi |
| **Mavzu scriptlari** | Kalit so'z → tayyor javob (OpenAI'siz) yoki AI uchun ko'rsatma. Kanallar bo'yicha |
| **Telegram akkaunt** | Shaxsiy akkaunt sessiyasi (telefon → kod → 2FA): shaxsiy chatlarga avto-javob, guruhlarda kalit so'zga javob, ish vaqti va pauza |
| **Avto-xabarlar** | Telegram akkauntdan bir martalik, har kungi yoki hafta kunlaridagi xabarlar; suhbatlardan tanlash |
| **Sekretar** (OpenAI) | Instagram direct va kommentlar, Telegram Business direct va guruhlarga avtomatik javob beradi |
| **Kontent joylovchi** | Telegram kanal va Instagramga darhol yoki rejalashtirib joylaydi |
| **Boshqaruv paneli** | Statistika va grafiklar, kontent navbati, sekretar sozlamalari va sinov chati, agentlar, foydalanuvchilar va ruxsatlar, barcha ulanishlar. Yorug' va qorong'i rejim, telefonda ham qulay |

Claude ikki usulda ulanadi:

- **Claude akkaunti** (Pro/Max obuna): Claude Code orqali. Serverda token bilan ishlaydi.
- **API kaliti**: standart model `claude-opus-5-5`. Rad javobi kelsa, avtomatik zaxira model ishlatiladi.

## Ishga tushirish (lokal)

Node.js 22.13 yoki undan yangi versiya kerak.

```bash
cd js
npm install
cp .env.example .env      # ADMIN_IDS va ADMIN_PANEL_PASSWORD ni to'ldiring
npm start                 # panel: http://localhost:8000
```

Qolgan barcha sozlamalar panelning **Ulanishlar** bo'limidan kiritiladi: bot tokeni, Claude, OpenAI, Instagram va kanal.

Tekshiruv: `npm run check`

## Tuzilishi

```
src/
  index.js            kirish nuqtasi
  config.js db.js     .env, SQLite (node:sqlite — kompilyatsiya kerak emas)
  settings.js users.js
  ai/                 Claude (SDK + Claude Code CLI), OpenAI
  agents/             prompt'lar, agentlar, montaj (ffmpeg)
  bot/                grammY bot, handler'lar, BotManager
  secretary/          sekretar, Instagram webhook
  publisher/          navbat va joylash
  integrations/       Instagram Graph API
  web/                Express panel: app.js, views/ (EJS), public/ (CSS/JS)
```

Ma'lumotlar `data/` papkasida saqlanadi. Bu papka gitga qo'shilmaydi.

Serverga o'rnatish: [DEPLOY.md](DEPLOY.md).
