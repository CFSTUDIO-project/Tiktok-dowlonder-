# Tikdown

Unduh video TikTok milikmu (atau yang kamu punya izinnya), ambil audio dan fotonya, lalu jadikan lirik berjalan. Dibuat untuk dipakai dari HP.

> Pakai hanya untuk video dan lagu milikmu atau yang sudah diizinkan pemiliknya. Alat ini tidak memberi hak atas karya orang lain. Ikuti juga aturan TikTok dan penyedia datanya.

## Fitur

**Video**
- Analisis link, termasuk pesan "Bagikan" dari aplikasi TikTok.
- Pratinjau, pilihan Standar atau HD, dan pemeriksaan isi file: ukuran gambar, codec, dan bitrate asli.
- Tanpa suara, ubah ke H.264 (untuk HP yang menampilkan layar hitam), dan kecilkan ukuran. Semua diproses di HP.

**Audio, foto, dan alat**
- Unduh audio asli atau simpan sebagai MP3 dengan bitrate pilihan.
- Foto slideshow: pilih satu per satu, unduh sekaligus sebagai ZIP, termasuk Live Photo kalau tersedia.
- Potong klip, buat GIF (sampai 10 detik), buat nada dering, ambil satu frame, unduh cover.
- Statistik, keterangan, dan hashtag yang bisa disalin.
- Banyak link sekaligus (sampai 20) dan riwayat di perangkat.

**Studio lirik**
- Cari lagu di [LRCLIB](https://lrclib.net) (gratis, tanpa akun) yang liriknya sudah punya waktu. Link lagu Spotify juga bisa ditempel.
- Sejajarkan lirik dengan klipmu: otomatis, atau cukup ketuk baris yang sedang terdengar.
- Lirik otomatis dari suara (Whisper di HP, atau Cloud lewat Groq), atau ketik sendiri.
- 4 gaya motion, rasio 9:16, 1:1, 16:9, ekspor video, SRT, LRC, TXT.

**Lainnya**
- Bisa dipasang ke layar utama, lalu muncul di menu Bagikan TikTok.

## Yang perlu diketahui

- **HD**: "HD" adalah versi dengan bitrate atau resolusi lebih tinggi dari unggahan asli, bukan gambar yang dipertajam. Hasil pemeriksaan ditampilkan apa adanya. HD sering memakai H.265 yang tidak bisa diputar di semua HP.
- **Spotify**: hanya judul, artis, dan cover yang dibaca dari link. Spotify tidak menyediakan lirik lewat API resminya dan melarang rekamannya disinkronkan dengan video, jadi audio tidak diambil dari sana.
- **Ekspor video** direkam sambil diputar, jadi lamanya sepanjang klip. Format MP4 kalau HP mendukung, selain itu WebM.

## Pasang di Vercel (bisa dari HP)

1. Impor repo ini di Vercel. Vite dikenali otomatis.
2. Buka **Project > Settings > Environment Variables** dan isi sesuai `.env.example`. Semuanya opsional untuk fitur unduh.
3. Deploy ulang.

Kunci hanya dibaca oleh fungsi di `api/`, tidak pernah dikirim ke browser.

## Pengembangan

```bash
npm install
npm run dev    # hanya tampilan; fungsi api/ butuh `vercel dev`
npm test
npm run build
```

Stack: Vite, JavaScript biasa, Vercel Functions, ffmpeg.wasm, Transformers.js (Whisper).
