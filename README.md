# PIXEL CLASH: MUGEN ONLINE

Tựa game đối kháng 2D Anime Pixel phong cách **MUGEN** chạy trực tiếp trên trình duyệt **PC & Điện thoại (iOS Safari / Android Chrome)**, triển khai trọn gói trên **Vercel (Node.js Fluid Compute)** với **GGPO-style Rollback Netcode (WebRTC DataChannel + 4G/5G Relay Fallback)**.

---

## Tính năng nổi bật

- **Đồ hoạ Pixel Art chuẩn Arcade `480×270`**:
  - Bộ biên dịch **16-Color Indexed Pixel Sprite Compiler** tự động tạo viền đen `1px`, cel-shading và pre-bake toàn bộ 33 tư thế nhân vật + bóng mờ Afterimage + ảnh **Super Cut-In** sang `Canvas` đệm (giữ vững 60FPS không nóng máy trên điện thoại).
  - **10 Đấu sĩ Anime (6 nhân vật biến hình chuẩn Anime trong trận)** × **6 Palette Swaps/nhân vật**, kèm **Xem trước Form** & **Bảng Command List** ngay trong màn chọn tướng và Pause:
    1. **SON GOKU** (*Saiyan Z-Warrior* — *Base* → *Super Saiyan `[SSJ]`* → *Mastered Ultra Instinct `[MUI]`*; Kamehameha, Dịch chuyển tức thời, Kaioken Dragon Fist, UI Reflex Counter & Super Spirit Bomb)
    2. **NARUTO UZUMAKI** (*Nine-Tails Jinchuriki* — *Base* → *Toad Sage Mode `[SAGE]`* → *Six Paths Kurama Mode `[KCM]`*; Phân thân Kage Bunshin, Rasengan, Rasenshuriken 3 hit & Bijuudama)
    3. **MONKEY D. LUFFY** (*Straw Hat Emperor* — *Base* → *Gear 4: Bounceman `[G4]`* → *Gear 5: Sun God Nika `[G5]`*; Jet Pistol co giãn, Red Hawk, Jet Gatling, Dawn Rocket, King Kong Gun & Bajrang Gun)
    4. **ICHIGO KUROSAKI** (*Substitute Soul Reaper* — *Shikai* → *Bankai: Tensa Zangetsu `[BANKAI]`* → *Vasto Lorde Hollow `[HOLLOW]`*; Getsuga Tensho, Shunpo Cross-Slash, Gran Rey Cero, Getsuga Jujisho & Final Getsuga: Mugetsu)
    5. **SASUKE UCHIHA** (*Uchiha Lightning Blade* — *Sharingan* → *Mangekyo Sharingan `[MS]`* → *Rinnegan Susanoo `[RINNEGAN]`*; Fireball/Amaterasu, Chidori, Amenotejikara, Susanoo Arrow, Kirin & Indra's Arrow)
    6. **SATORU GOJO** (*The Strongest Sorcerer* — *Blindfold* → *Six Eyes Unsealed `[SIX EYES]`*; Lapse: Blue, Reversal: Red, Limitless Space Warp, Infinity Counter, Hollow Purple & Domain Expansion: Unlimited Void)
    7. **KAIRO** (*Crimson Ki Brawler* — All-Rounder)
    8. **RENJI** (*Shadow Shinobi* — Rushdown / 2x Air-Dash / Substitution Counter)
    9. **AKIRA** (*Cursed Blade* — Mid-Range Katana / Iaijutsu Parry)
    10. **YUKI** (*Arcane Valkyrie* — Mecha Zoner / Funnel Lasers & Sigil Traps)
  - **4 Sân đấu Pixel Parallax đa lớp**: *Shibuya Rooftop*, *Sakura Dojo*, *Crater Wasteland*, *Final Valley* (Thác nước & Tượng Đá Huyền Thoại) + **Arcade Ladder 6 vòng Anime** (`Luffy → Ichigo → Sasuke → Naruto → Gojo → Goku`).
- **60Hz Deterministic Fighting Engine (`src/engine/`)**:
  - Toán học Fixed-point (`1px = 1000` đơn vị), Seeded PRNG (Mulberry32) và mã băm **FNV-1a 32-bit Checksum** chống Desync.
  - Đầy đủ Pushbox (corner pushback), Hurtbox, Hitbox, Gatling Cancel, Jump-Cancel Air Combo, Wall/Ground Bounce, High/Low/Overhead Guard, Pushblock, Throw Tech, Air Ukemi, Burst phá combo và Proration.
- **Trải nghiệm Điện thoại & Đa thiết bị**:
  - **PWA Fullscreen Landscape** (`Thêm vào Màn hình chính` trên iOS & Android).
  - **Multi-Touch Arcade Pad 0 độ trễ** (chuyển đổi Virtual 8-Way Stick / Cross D-Pad miết liên tục + trình kéo thả **Touch HUD Editor** + rung phản hồi Haptics).
  - Hỗ trợ Remap bàn phím P1/P2 và tối đa 2 tay cầm USB/Bluetooth (Xbox, PlayStation, Fightstick).
  - Tự mở khóa âm thanh 16-bit Web Audio ngay ở cú chạm đầu tiên trên iOS Safari.
- **Online Crossplay trên Vercel (`PC ↔ Mobile`)**:
  - Truyền gói tin nhị phân `28-byte` kèm **9 frame lịch sử dự phòng** qua **WebRTC DataChannel (`ordered: false, maxRetransmits: 0`, 60Hz)** với **hàng đợi chống rơi SDP/ICE** và **tự gửi lại Offer + `peer_ready`**.
  - **Fallback 3 tầng (`WS → SSE → HTTP Polling`)** + **điều tiết nhịp Relay thích ứng (`30Hz WS / 20Hz HTTP`)** chống nghẽn mạng 4G/Vercel.
  - **Live Rooms Browser** (danh sách phòng công khai đang mở), phòng riêng mã 6 ký tự, **Deep-link `?room=XXXXXX`**, **Quick Match**, ghế **Spectator Live**, **xử lý đối thủ mất kết nối** (cảnh báo 4s / timeout 12s / beacon đóng tab), tự lưu **Replay `.json`** và thanh công cụ **Network Simulator**.

---

## Chạy thử trên máy (Local Development)

```bash
npm install
npm run dev
```

Mở `http://localhost:3000`:
- **Test Online Rollback ngay trên 1 máy**: Vào **ONLINE CROSSPLAY → CREATE PRIVATE ROOM → bấm `+ OPEN 2ND TAB TEST`**. Cả 2 tab chọn nhân vật và bấm **LOCK IN & READY!**. Trong trận có thể bấm nút **`NET SIM`** ở thanh trên cùng để giả lập mạng `Wi-Fi 45ms`, `4G Relay 95ms` hoặc `Stress 180ms / 8% Packet Loss`.
- **Test trên điện thoại qua Wi-Fi nội bộ**: Mở `http://<IP-LAN-máy-tính>:3000` trên iPhone/Android để trải nghiệm bộ nút cảm ứng đa chạm.

### Các lệnh kiểm định chất lượng

```bash
npm test          # Chạy toàn bộ test suite Vitest (Engine, Roster, AI/Replay, Netcode, API Routes)
npm run typecheck # Kiểm tra kiểu TypeScript strict
npm run lint      # Kiểm tra ESLint
npm run build     # Build bản Production Next.js
```

---

## Hướng dẫn Deploy lên Vercel & gắn Upstash Redis

Dự án sử dụng **Node.js runtime trên Vercel Fluid Compute** (cấu hình sẵn tại `vercel.ts`, bao gồm `upgradeWebSocket()` từ `@vercel/functions`).

### Bước 1: Liên kết dự án với Vercel
```bash
npm i -g vercel@latest
vercel login
vercel link
```

### Bước 2: Gắn Upstash Redis từ Vercel Marketplace (Bắt buộc cho Production nhiều instance)
```bash
vercel integration add upstash
vercel env pull --yes
```
Lệnh trên tự động cấp phát `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN` cho dự án để đồng bộ mã phòng, hàng đợi Quick Match và kênh Relay giữa mọi Vercel Function instance.

*(Tùy chọn)* Nếu muốn tăng tỉ lệ kết nối P2P trực tiếp giữa 2 điện thoại dùng 4G khác nhà mạng, thêm biến môi trường `NEXT_PUBLIC_ICE_SERVERS` (chứa cấu hình TURN từ Cloudflare Calls TURN hoặc Metered TURN) trên Vercel Dashboard theo mẫu trong `.env.example`.

### Bước 3: Deploy Production
```bash
vercel deploy --prod
```

Sau khi có link `https://<ten-app>.vercel.app`:
- Mở trên **iPhone (Safari)** → bấm nút **Chia sẻ** → **Thêm vào MH chính (Add to Home Screen)**.
- Mở trên **Android (Chrome)** → bấm **Menu ⋮** → **Cài đặt ứng dụng (Install App)**.

### Theo dõi Custom Metrics trên Vercel
Các route `/api/room` và `/api/ws` đã phát sẵn Vercel Custom Metrics (`matchmaking.room_created`, `matchmaking.room_joined`, `matchmaking.quick_match`, `matchmaking.duration_ms`, `netcode.ws_upgrade`). Có thể tra cứu qua CLI:
```bash
vercel metrics schema
```
