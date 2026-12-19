# 13 — Pembayaran Paket Kelola dengan QRIS Manual

> **Status implementasi per 2026-12-19:** migrasi dan deploy produksi selesai dari branch `feat/qris-qris-manual-checkout` (kode deploy pada commit `17619cc`). Sandaran yang dipakai adalah WAL-G aktif sesuai konfirmasi PARTIMAH; dump lokal tidak dibuat karena Docker daemon tidak tersedia. Nominal final Rp9.000 / Rp29.000 / Rp59.000 dikonfirmasi PARTIMAH pada 2026-12-19. Tidak menggunakan webhook atau mengaktifkan kembali Midtrans.

## 1. Alur pembeli

1. Pembeli mengisi nama, email akun Kelola, dan kontak; memilih salah satu paket berbayar yang sudah ada.
2. `POST /v1/orders` menerima `plan_code` dan data pembeli. Harga, durasi, nama paket, dan aset QRIS diambil dari katalog server `packages/shared/src/pricing.ts`, tidak diterima dari browser. API membuat invoice `INV-KB-QRIS-...` dengan UUID acak dan status `menunggu_pembayaran`.
3. Halaman checkout menampilkan QRIS sesuai nominal, nama penerima Aulia, instruksi pembayaran, dan tombol **Saya sudah bayar — minta verifikasi**. Tombol hanya mengubah status menjadi `menunggu_verifikasi`; itu bukan bukti pembayaran. Unggah bukti belum termasuk alur ini.
4. Pembeli dapat melihat status invoice dari landing page dan melihat order yang cocok dengan email login di menu dashboard **Paket & Langganan**.
5. Superadmin mencocokkan mutasi QRIS, memilih household yang memiliki anggota dengan email pembeli, lalu menyetujui atau menolak order. Paket aktif hanya setelah persetujuan.
6. Untuk Paket Lengkap, admin membuat/mengoordinasikan grup WhatsApp setelah verifikasi. Tidak ada janji durasi layanan tertentu.

## 2. Katalog dan pemetaan nominal

| Kode paket lama | Nama yang dipakai | Durasi | Nominal QRIS | Aset QRIS |
|---|---|---:|---:|---|
| `ast-sachet` | Paket Sachet Coba Dulu | 7 hari | Rp9.000 | `apps/web/public/qris/qris-9000.jpg` |
| `ast-hemat` | Paket Hemat Bulanan | 30 hari | Rp29.000 | `apps/web/public/qris/qris-29000.jpg` |
| `ast-keluarga` | Paket Lengkap Keluarga | 30 hari | Rp59.000 | `apps/web/public/qris/qris-59000.jpg` |

Paket yang sudah ada dipetakan ke nominal yang tersedia tanpa menambah paket/fitur baru. Satu sumber katalog untuk harga landing dan dashboard adalah `packages/shared/src/pricing.ts`; API membaca katalog yang sama untuk menetapkan invoice. **Nominal Rp9.000 / Rp29.000 / Rp59.000 telah dikonfirmasi final oleh PARTIMAH pada 2026-12-19.** Perubahan harga berikutnya dilakukan di katalog bersama tersebut. Gambar QRIS diberikan pemilik dan tidak diedit.

## 3. API

Public:

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/v1/orders/catalog` | Katalog paket berbayar dan nominal dari kode server. |
| `POST` | `/v1/orders` | Membuat invoice. Body: `plan_code`, `buyer_name`, `buyer_email`, `buyer_contact`; tidak menerima nominal/durasi. |
| `GET` | `/v1/orders/{invoice_id}` | Membaca status invoice dengan ID invoice sebagai token referensi. |
| `POST` | `/v1/orders/{invoice_id}/paid` | Mencatat laporan pembeli bahwa ia sudah membayar. Status menjadi `menunggu_verifikasi`. |

JWT:

| Method | Path | Fungsi |
|---|---|---|
| `GET` | `/v1/orders/account/mine` | Daftar invoice yang email pembelinya cocok dengan email akun JWT. |
| `GET` | `/v1/admin/manual-qris-orders` | Daftar order dan household kandidat; hanya superadmin. |
| `POST` | `/v1/admin/manual-qris-orders/{id}/approve` | Menyetujui order dan mengaktifkan paket; hanya superadmin. Body `household_id`. |
| `POST` | `/v1/admin/manual-qris-orders/{id}/reject` | Menolak order; hanya superadmin. Body `reason` opsional. |

Endpoint admin memeriksa superadmin di service sebelum memanggil fungsi SQL internal. Tabel order tidak memberi akses langsung kepada `anon`, `authenticated`, atau `karaya_api`; pembacaan/penulisan dilakukan lewat fungsi dengan privilege terbatas. Fungsi order pembeli yang memakai `auth.uid()` mengikat hasil ke email JWT saat ini.

## 4. Aktivasi dan idempotensi

- Persetujuan hanya dapat dilakukan pada status `menunggu_verifikasi`.
- Email pembeli harus cocok dengan email anggota household aktif yang dipilih. Akun dengan email berbeda tidak bisa diaktifkan lewat order ini sampai admin memilih/menyelesaikan kecocokan yang benar.
- Order yang disetujui mengubah `plan_tier` menjadi `pro`, mengisi seluruh entitlement berbayar yang sudah ada, menyimpan reviewer UUID, waktu review, household, dan expiry.
- Durasi 7 atau 30 hari dimulai dari sekarang jika paket lama tidak aktif. Jika Pro masih aktif, durasi baru ditambahkan dari expiry lama. Paket `lifetime` ditolak agar tidak diturunkan/ditimpa.
- Lock transaksi atas order dan household membuat persetujuan paralel aman. Persetujuan ulang order yang sama untuk household yang sama mengembalikan hasil sebelumnya tanpa memperpanjang expiry; persetujuan untuk household lain ditolak.
- Setelah aktivasi, cache entitlement household di API dihapus agar perubahan langsung terlihat.

## 5. Admin dan dashboard

Panel order QRIS masuk ditambahkan ke AdminView. Panel menampilkan data pembeli, nominal, invoice, status laporan pembayaran, household kandidat, hasil review, dan aksi setujui/tolak. Pembeli melihat status paket, expiry, order, nominal, dan cara aktivasi lewat **Paket & Langganan**.

Landing page dan PaketView menjelaskan tiga langkah: daftar/masuk dengan email yang akan dipakai untuk order, bayar sesuai QRIS invoice, tunggu verifikasi admin. Paket Lengkap menyebut bahwa grup WhatsApp dikoordinasikan admin setelah pembayaran disetujui; tidak ada estimasi waktu tetap.

## 6. Verifikasi dan batas operasional

Integration test dummy mencakup katalog, pengabaian nominal/durasi yang dikirim browser, status `menunggu_verifikasi`, approval, expiry 7 hari, perpanjangan 30 hari dari expiry aktif, tampilan plan lewat endpoint household, dan approval ulang tanpa menambah durasi. Test membutuhkan database lokal Supabase; jangan memakai data keluarga produksi.

Produksi: migrasi 33 diterapkan; API `https://karaya-api-v1.vercel.app` dan web `https://keluargaberkembang.com` berstatus `READY`. Katalog live merespons harga Rp9.000 / Rp29.000 / Rp59.000. Akun tester `Keluarga Tester` belum mengonfirmasi email, jadi smoke test invoice produksi tidak dibuat; jangan gunakan akun itu sampai emailnya terkonfirmasi. Tidak ada pembayaran atau aktivasi berbayar yang dilakukan.

Layanan eksternal `api.keluargaberkembang.com/v1/orders` tidak diubah; pemeriksaan repo `karaya-api` tidak menemukan implementasi endpoint itu, sehingga jalur baru ada di `apps/api` repo ini. Web produksi menggunakan alias Vercel API `karaya-api-v1.vercel.app`.
