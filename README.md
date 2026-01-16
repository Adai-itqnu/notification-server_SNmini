# FCM Notification Server

Server Node.js gửi push notifications cho MiniSocialNetwork.

## Domain: `snmini.daidev.me`

---

## Bước 1: Cấu hình DNS

Vào quản lý DNS của domain `daidev.me`, thêm record:

| Type | Name | Value | TTL |
|------|------|-------|-----|
| A | snmini | `<IP VPS của bạn>` | 3600 |

---

## Bước 2: Upload lên VPS

```bash
# SSH vào VPS
ssh user@<IP-VPS>

# Tạo folder
mkdir -p /var/www/snmini

# Upload files (chạy từ máy local)
scp -r notification-server/* user@<IP-VPS>:/var/www/snmini/
```

---

## Bước 3: Cài đặt Node.js trên VPS

```bash
# Ubuntu/Debian
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Kiểm tra
node -v
npm -v
```

---

## Bước 4: Cài đặt dependencies

```bash
cd /var/www/snmini
npm install
```

---

## Bước 5: Chạy với PM2

```bash
# Cài PM2
sudo npm install -g pm2

# Chạy server
pm2 start index.js --name "snmini-fcm"

# Bật auto-start khi reboot
pm2 startup
pm2 save

# Xem logs
pm2 logs snmini-fcm
```

---

## Bước 6: Cài Nginx + SSL

### Cài Nginx:
```bash
sudo apt update
sudo apt install nginx
```

### Tạo config cho snmini.daidev.me:
```bash
sudo nano /etc/nginx/sites-available/snmini.daidev.me
```

Paste nội dung:
```nginx
server {
    listen 80;
    server_name snmini.daidev.me;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### Enable site:
```bash
sudo ln -s /etc/nginx/sites-available/snmini.daidev.me /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### Cài SSL với Certbot:
```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d snmini.daidev.me
```

---

## Bước 7: Kiểm tra

```bash
# Check server status
curl https://snmini.daidev.me/health

# Kết quả mong đợi:
# {"status":"healthy"}
```

---

## API Endpoints

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| GET | `https://snmini.daidev.me/` | Server info |
| GET | `https://snmini.daidev.me/health` | Health check |
| POST | `https://snmini.daidev.me/send` | Gửi notification thủ công |

### Test gửi notification:
```bash
curl -X POST https://snmini.daidev.me/send \
  -H "Content-Type: application/json" \
  -d '{"userId": "USER_ID_HERE", "title": "Test", "body": "Hello from server!"}'
```

---

## Quản lý PM2

```bash
# Xem status
pm2 status

# Xem logs
pm2 logs snmini-fcm

# Restart
pm2 restart snmini-fcm

# Stop
pm2 stop snmini-fcm
```

---

## Troubleshooting

### 1. Server không start
```bash
# Kiểm tra logs
pm2 logs snmini-fcm --lines 50
```

### 2. Nginx lỗi
```bash
sudo nginx -t
sudo tail -f /var/log/nginx/error.log
```

### 3. Không nhận notification
- Kiểm tra user có `fcmToken` trong Firestore
- Kiểm tra server logs có gửi thành công không

---

## Bảo mật

⚠️ **QUAN TRỌNG**: 
- File `serviceAccountKey.json` chứa private key
- KHÔNG commit lên Git public
- Đặt quyền file: `chmod 600 serviceAccountKey.json`
