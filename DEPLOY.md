# Serverga o'rnatish (Ubuntu 22.04 / 24.04)

Quyidagi buyruqlar Ubuntu VPS uchun. `aiagent` — dastur ishlaydigan foydalanuvchi, `example.uz` — domeningiz.

## 0. Kerakli narsalar

- Ubuntu 22.04 yoki 24.04 server (1 GB RAM yetadi, avto-montaj uchun 2 GB tavsiya etiladi).
- Domen (Instagram webhook va media uchun HTTPS kerak). Domenning **A yozuvi** server IP manziliga qaratilgan bo'lsin.
- Telegram bot tokeni (@BotFather), o'z Telegram ID'ingiz (@userinfobot).

## 1. Tizim paketlari

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip git ffmpeg nginx certbot python3-certbot-nginx curl
```

| Paket | Nima uchun |
|---|---|
| python3, python3-venv, python3-pip | Dasturning o'zi (Python 3.10+) |
| git | GitHub'dan kodni olish va yangilash |
| ffmpeg | Montajchi agentining avto-montaji |
| nginx | Domen orqali panelni ochish (teskari proksi) |
| certbot, python3-certbot-nginx | Bepul HTTPS sertifikati |
| curl | Claude Code'ni o'rnatish |

## 2. Foydalanuvchi va kod

```bash
sudo adduser --disabled-password --gecos "" aiagent
sudo -iu aiagent
git clone https://github.com/dillobek/zahiriddin_aka_ai_agent.git ai
cd ai
```

Repozitoriy yopiq (private) bo'lsa, `git clone` GitHub login va parol o'rniga **Personal Access Token** so'raydi
(GitHub → Settings → Developer settings → Personal access tokens → Fine-grained, faqat shu repo uchun «Contents: Read»).

## 3. Python kutubxonalari

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

## 4. `.env` sozlamalari

```bash
cp .env.example .env
nano .env
```

Kamida shularni to'ldiring:

```
ADMIN_IDS=sizning_telegram_id
ADMIN_PANEL_PASSWORD=uzun_va_murakkab_parol
HOST=127.0.0.1
PORT=8000
PUBLIC_BASE_URL=https://example.uz
```

`HOST=127.0.0.1` — panel faqat nginx orqali ochiladi. `SECRET_KEY` ni bo'sh qoldirsangiz, dastur o'zi yaratadi.
Saqlash: `Ctrl+O`, `Enter`, chiqish: `Ctrl+X`.

## 5. Claude Code (Claude akkaunti orqali ishlash uchun)

Hali ham `aiagent` foydalanuvchisi ostida:

```bash
curl -fsSL https://claude.ai/install.sh | bash
~/.local/bin/claude --version
exit
```

Serverda brauzer yo'q, shuning uchun kirish **token** orqali bo'ladi (8-qadam). API kaliti bilan ishlasangiz, bu qadam shart emas.

## 6. Avtomatik ishga tushirish (systemd)

```bash
sudo cp /home/aiagent/ai/deploy/ai-agent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-agent
sudo systemctl status ai-agent
```

## 7. Domen va HTTPS (nginx + certbot)

```bash
sudo cp /home/aiagent/ai/deploy/nginx.conf /etc/nginx/sites-available/ai-agent
sudo nano /etc/nginx/sites-available/ai-agent      # example.uz ni o'z domeningizga almashtiring
sudo ln -s /etc/nginx/sites-available/ai-agent /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d example.uz
```

Firewall:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

## 8. Admin panelda ulanishlar

`https://example.uz` ni oching va `.env` dagi parol bilan kiring.

1. **Telegram bot** — tokenni kiriting va saqlang (bot darhol ishga tushadi).
2. **Claude (agentlar)** — ikki yo'ldan biri:
   - **Claude akkaunti (Pro/Max obuna):** o'z kompyuteringizda Claude Code'ni o'rnating
     (Windows PowerShell: `irm https://claude.ai/install.ps1 | iex`), so'ng buyruqni bajaring:
     ```
     claude setup-token
     ```
     Brauzerda Claude akkauntingiz bilan kiring. Terminalda `sk-ant-oat01-...` token chiqadi.
     Panelda ulanish usulini **«Pro/Max obuna»** qilib, tokenni **«Claude token»** maydoniga kiriting va saqlang.
   - **API kaliti:** usulni «API kaliti» qilib, Claude Console'dan olingan kalitni kiriting.

   So'ng **«Tekshirish»** ni bosing.
3. **OpenAI, Instagram, Telegram kanal** — kerak bo'lganlarini kiriting va tekshiring.
   Instagram uchun **Meta App Secret** albatta kiritilsin: usiz webhook xabarlari rad etiladi.
4. Telegram'da botga `/start` yozing.

## Foydali buyruqlar

```bash
sudo journalctl -u ai-agent -f          # jonli loglar
sudo systemctl restart ai-agent         # qayta ishga tushirish
```

Kodni yangilash (GitHub'ga yangi o'zgarish yuklangandan keyin):

```bash
sudo -iu aiagent
cd ai && git pull && .venv/bin/pip install -r requirements.txt
exit
sudo systemctl restart ai-agent
```

Zaxira nusxa: barcha sozlamalar, foydalanuvchilar va navbat `/home/aiagent/ai/data/` papkasida.
