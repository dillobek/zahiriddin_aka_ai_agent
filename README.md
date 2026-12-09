# AI Agent — agentlar jamoasi va boshqaruvi

Asosiy boshqaruv **Telegram bot** orqali. HTML **admin panel** faqat ulanishlar (API kalitlar, tokenlar) uchun.

## Agentlar

| Agent | Kim bajaradi | Vazifasi |
|---|---|---|
| 🎬 Ssenarist | Claude | Reels/Shorts/YouTube ssenariylari (hook, sahnalar, CTA) |
| ✍️ Yozuvchi | Claude | Post, caption, maqola, reklama matni |
| 💡 Maslahatchi | Claude | SMM strategiya, kontent-reja, g'oyalar |
| 🎞 Montajchi | Claude + ffmpeg | Montaj rejasi; videolar yuborilsa — avtomatik montaj |
| 🤖 Sekretar | OpenAI | Instagram direct + komment, Telegram guruh + direct avto-javoblari |
| 📤 Kontent joylovchi | AI siz | Postlarni Telegram kanal va Instagramga vaqtida joylaydi |

## Algoritm

```
Maslahatchi ──► Ssenarist ──► Yozuvchi ──► 📤 Kontent joylovchi ──► Telegram kanal / Instagram
                     │                          (navbat + vaqt)
                     └──────► Montajchi ──► (tayyor video) ──┘

Mijoz xabari (IG direct / IG komment / TG guruh / TG direct) ──► Sekretar (OpenAI) ──► avto-javob
```

1. Botda agentni tanlaysiz va u bilan suhbatlashasiz (har agent o'z suhbat tarixini eslab qoladi).
2. Har javob ostida **uzatish tugmalari** bor: masalan Ssenarist javobi → «➡️ ✍️ Yozuvchiga» → Yozuvchi ssenariydan caption yozadi → «📤 Navbatga qo'shish».
3. Kontent joylovchi: rasm/video qo'shasiz, manzil (Telegram/Instagram) va vaqtni tanlaysiz. Har 20 soniyada navbat tekshiriladi, vaqti kelgan post AI siz joylanadi va sizga natija yuboriladi.
4. Sekretar fon rejimida ishlaydi. Botdagi «🤖 Sekretar» bo'limida har kanalni yoqish/o'chirish, biznes ma'lumotini yozish va sinab ko'rish mumkin.

## O'rnatish (Windows)

1. **Python 3.11+** o'rnating: https://www.python.org/downloads/ («Add python.exe to PATH» belgisini qo'ying).
2. (Avto-montaj uchun) **ffmpeg** o'rnating: `winget install Gyan.FFmpeg` yoki .env da `FFMPEG_PATH` / `FFPROBE_PATH`.
3. Papkada:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

4. `.env` ni to'ldiring: `ADMIN_IDS`, `ADMIN_PANEL_PASSWORD`, `SECRET_KEY`.
5. Ishga tushirish:

```powershell
python run.py
```

6. Admin panel: http://localhost:8000 → avval **Telegram bot tokeni**ni kiriting (saqlanganda tekshiriladi va bot darhol ishga tushadi), so'ng Claude, OpenAI, Instagram, Telegram kanal ulanishlarini kiriting va «Tekshirish» bosing.
7. Telegram botga `/start` yozing.

## Claude'ni Pro/Max obuna orqali ulash

API kalit o'rniga Claude obunangizdan foydalanish mumkin (standart rejim). Bunda rasmiy **Claude Code CLI** ishlatiladi:

1. Dastur ishlaydigan kompyuterga Claude Code'ni rasmiy o'rnatuvchi bilan o'rnating (Node.js shart emas):
   ```powershell
   irm https://claude.ai/install.ps1 | iex          # Windows
   ```
   ```bash
   curl -fsSL https://claude.ai/install.sh | bash   # Linux server
   ```
2. Admin panel → «Claude (agentlar)» → ulanish usuli: **Pro/Max obuna**, so'ng akkauntga kiring:
   - **Server (ekransiz) uchun — token:** o'z kompyuteringizda `claude setup-token` ni bajaring, brauzerda
     akkauntingiz bilan kiring va chiqqan `sk-ant-oat01-...` tokenni **«Claude token»** maydoniga kiritib saqlang.
   - **Dastur shu kompyuterda ishlasa:** **«Claude bilan kirish»** ni bosing — brauzerda claude.ai kirish sahifasi ochiladi.
3. «Tekshirish» bosing.

Serverga to'liq o'rnatish: [DEPLOY.md](DEPLOY.md).

Eslatmalar:
- Javoblar obunangiz limitidan sarflanadi (claude.ai dagi bilan umumiy).
- Obuna — shaxsiy foydalanish uchun. Botdan boshqa odamlar foydalansa, Anthropic shartlariga ko'ra **API rejimi**ni tanlang.

## Foydalanuvchilar va ruxsatlar

- `.env` dagi `ADMIN_IDS` — asosiy adminlar, har doim to'liq ruxsatga ega.
- Admin panel → **Foydalanuvchilar**: Telegram ID bo'yicha ruxsat berish, ruxsatni olish, rolni o'zgartirish, o'chirish.
- Ruxsati yo'q odam botga yozsa, so'rovi panelda paydo bo'ladi va adminlarga botda «✅ Ruxsat berish / 🚫 Rad etish» tugmalari bilan xabar keladi.
- Rollar: **Admin** — hamma narsa (sekretar boshqaruvi, so'rovlarni tasdiqlash); **Foydalanuvchi** — agentlar va kontent joylash.
- Ruxsat berilganda yoki olinganda foydalanuvchiga bot orqali xabar boradi.

## Bot tokenini almashtirish

Admin panel → «Telegram bot» → yangi tokenni kiritib saqlang. Token Telegram orqali tekshiriladi, noto'g'ri bo'lsa saqlanmaydi. To'g'ri bo'lsa, eski bot to'xtatiladi va yangisi dasturni o'chirmasdan ishga tushadi.

## Ulanishlar bo'yicha eslatmalar

**Telegram kanal (kontent joylash):** botni kanalga admin qiling, admin panelda `@kanal_nomi` yoki `-100...` ID ni kiriting.

**Telegram guruh (sekretar):** botni guruhga qo'shing. «Barcha xabarlarga» rejimi uchun @BotFather → Bot Settings → Group Privacy → **Turn off**.

**Telegram direct (sekretar):** shaxsiy akkauntingizga kelgan xabarlarga javob berish Telegram Business orqali ishlaydi:
@BotFather → Bot Settings → **Business Mode** ni yoqing, so'ng Telegram (Premium) → Sozlamalar → Telegram Business → Chatbotlar → botingizni ulang.

**Instagram (sekretar + joylash):**
- Instagram **Business/Creator** akkaunt va Meta Developer App kerak (Instagram API with Instagram Login).
- Ruxsatlar: `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_comments`, `instagram_business_content_publish`.
- Admin panelga IG user id, access token, App Secret kiriting.
- Webhook: Callback URL `PUBLIC_BASE_URL/webhooks/instagram`, verify token — admin panelda ko'rsatilgan; `messages` va `comments` maydonlariga obuna bo'ling.
- Server internetdan ochiq bo'lishi kerak (`PUBLIC_BASE_URL`, HTTPS). Lokal sinov uchun `ngrok http 8000` / `cloudflared` ishlatish mumkin.
- Instagramga faqat rasm (JPEG) yoki video (Reels) joylanadi; media `PUBLIC_BASE_URL/media/...` orqali Instagramga beriladi.

## Cheklovlar

- Telegram bot API orqali yuklab olish chegarasi 20 MB, yuborish — 50 MB.
- FSM holatlari xotirada saqlanadi: dastur qayta ishga tushsa, joriy qadam (masalan post yaratish) boshidan boshlanadi. Suhbat tarixi, sozlamalar va navbat `data/app.db` da saqlanadi.

## Tuzilma

```
run.py                     — hammasini ishga tushiradi
app/config.py              — .env sozlamalari
app/db.py                  — SQLite
app/settings_store.py      — ulanishlar (admin panel)
app/ai/                    — Claude va OpenAI klientlari
app/agents/                — Claude agentlari, promptlar, avto-montaj (ffmpeg)
app/secretary/             — Sekretar: OpenAI, Instagram webhook, Telegram guruh/business
app/publisher/             — Kontent joylovchi (navbat + scheduler)
app/integrations/          — Instagram Graph API
app/bot/                   — Telegram bot (aiogram 3)
app/admin/                 — HTML admin panel (FastAPI + Jinja2)
```
