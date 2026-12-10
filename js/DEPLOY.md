# Linux serverga o'rnatish (Node.js versiyasi)

Ubuntu 22.04/24.04 yoki Debian 12 uchun yozilgan. Buyruqlarni ketma-ket bajaring.

## 1. Kerakli dasturlar

```bash
sudo apt update
sudo apt install -y git ffmpeg fonts-dejavu-core nginx certbot python3-certbot-nginx curl

# Node.js 24 (LTS)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v        # v24.x bo'lishi kerak (kamida 22.13)

# Claude Code — faqat "Claude akkaunti" usuli uchun (API kaliti uchun shart emas)
sudo npm install -g @anthropic-ai/claude-code
claude --version
```

## 2. Kodni yuklab olish

```bash
sudo useradd -r -m -d /opt/ai-agent -s /bin/bash aiagent
sudo -u aiagent git clone https://github.com/<login>/<repo>.git /opt/ai-agent
cd /opt/ai-agent/js
sudo -u aiagent npm ci --omit=dev
sudo -u aiagent cp .env.example .env
sudo -u aiagent nano .env
```

`.env` faylida kamida quyidagilarni to'ldiring:

- `ADMIN_IDS` — Telegram ID'ingiz (@userinfobot dan bilib olasiz)
- `ADMIN_PANEL_PASSWORD` — uzun va murakkab parol
- `HOST=127.0.0.1` — panel faqat nginx orqali ochiladi
- `PUBLIC_BASE_URL=https://domeningiz.uz` — Instagram uchun shart

## 3. Avtomatik ishga tushirish (systemd)

```bash
sudo cp deploy/ai-agent-js.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-agent-js
journalctl -u ai-agent-js -f      # loglar
```

## 4. Domen va HTTPS (nginx)

Domeningizning A yozuvi server IP manziliga qaragan bo'lishi kerak.

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/ai-agent
sudo sed -i 's/example.uz/domeningiz.uz/' /etc/nginx/sites-available/ai-agent
sudo ln -s /etc/nginx/sites-available/ai-agent /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d domeningiz.uz
```

Endi `https://domeningiz.uz` manzilida panel ochiladi.

## 5. Panelda sozlash (Ulanishlar bo'limi)

1. **Telegram bot** — @BotFather'dan olingan token.
2. **Claude** — ikki yo'ldan biri:
   - **Claude akkaunti (Pro/Max):** «Claude bilan kirish» tugmasini bosing, so'ng «Claude'ni ochish» ni bosing. Akkauntingiz bilan kiring va «Authorize» ni bosing. Claude ko'rsatgan kodni panelga qo'yib, «Tasdiqlash» ni bosing. Bo'ldi.
     Buning uchun Claude Code botni ishga tushiradigan foydalanuvchi ostida o'rnatilgan bo'lishi kerak: `sudo -u aiagent bash -c 'curl -fsSL https://claude.ai/install.sh | bash'`
   - **API kaliti:** Claude Console → API keys bo'limidan oling.
3. **OpenAI** — sekretar, video diktor ovozi va animatsiya rasmlari uchun API kaliti.
   **Video** bo'limida diktor ovozi, uslubi va rasm sifatini tanlaysiz. «Tekshirish» diktor ovozini sinaydi.
4. **Instagram** — Access token, Account ID va App Secret. Meta App → Webhooks'ga panelda ko'rsatilgan Callback URL va Verify token'ni kiriting.
5. **Telegram kanal** — botni kanalga admin qiling va `@kanal` nomini kiriting.

Har bir bo'limdagi «Tekshirish» tugmasi ulanish ishlayotganini darhol ko'rsatadi.

## 6. Brend, scriptlar va Telegram akkaunt

- **Brend** — nom, faoliyat turi, ranglar, logo (shaffof PNG), fon musiqasi va harakat uslubini kiriting. «Namuna videoni yaratish» 10 soniyalik sinov videosini chiqaradi. Animatsion videolar shu brend bilan yig'iladi.
- **Mavzu scriptlari** — ko'p beriladigan savollar uchun. «Aynan shu matn» rejimi OpenAI'siz ham ishlaydi.
- **Telegram akkaunt** — [my.telegram.org/apps](https://my.telegram.org/apps) dan `api_id` va `api_hash` oling, panelga kiriting. Telefon raqamini yozing, Telegram'ga kelgan kodni va (bo'lsa) 2FA parolni kiriting. Sessiya faqat serverdagi bazada saqlanadi.
- **Avto-xabarlar** — Telegram akkaunt ulangandan keyin ishlaydi. Vaqtlar `TIMEZONE` bo'yicha.

Videolardagi yozuvlar uchun serverda shrift bo'lishi kerak: `sudo apt install -y fonts-dejavu-core`. Yoki Brend bo'limida o'z shriftingizni yuklang.

## Yangilash

```bash
cd /opt/ai-agent
sudo -u aiagent git pull
cd js && sudo -u aiagent npm ci --omit=dev
sudo systemctl restart ai-agent-js
```

## Python versiyasidan o'tish

Python versiyasi ishlayotgan bo'lsa, uni to'xtating: `sudo systemctl disable --now ai-agent`. Ikkalasi bir vaqtda bitta bot tokeni bilan ishlay olmaydi.

Ma'lumotlar bazasi alohida (`js/data/app.db`). Shuning uchun sozlamalarni panelda qaytadan kiritasiz.
