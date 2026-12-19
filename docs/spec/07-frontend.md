Status: draft
Terakhir diubah: 2026-10-04
Bergantung pada: 02-monorepo.md, 05-api.md

> **Riwayat perubahan**
> | Tanggal | Bagian | Perubahan | Alasan |
> | 2026-12-19 | §9 baru | Checkout QRIS manual dan menu Paket & Langganan; harga memakai katalog `@karaya/shared/pricing`. | Jalur A pembayaran tanpa gateway/webhook. Detail: `13-pembayaran-qris-manual.md`. |
> | 2026-12-19 | §10 baru | Google OAuth memakai callback `/auth/callback` dan onboarding 3 langkah sesudah akun baru masuk. | Mengurangi friksi daftar; kredensial provider tetap dikelola di Supabase Auth. |
> |---|---|---|---|
> | 2026-10-04 | §3 Sidebar | Export CSV tetap generate client-side dari array `transactions` yang sudah di memori (TanStack Query), bukan `GET /v1/transactions/export.csv` | Dibangun Fase 4 sebelum bagian §3 ini ditulis detail; `useTransactions()` sudah menarik SELURUH riwayat transaksi ke client (lihat alasannya di PROGRESS.md Fase 4 — `DasborView`/`LaporanView`/`PrediksiView` butuh array mentah itu juga), jadi endpoint export terpisah tidak menambah kemampuan, hanya duplikasi jalur data. Endpoint backend bisa ditambah nanti kalau dataset membesar dan pendekatan "tarik semua ke client" tidak lagi masuk akal. |
> | 2026-10-04 | §4 Komponen baru | `HouseholdSwitcher`, `MembersSettings`, `InvitationsSettings` digabung jadi satu file `HouseholdPanel.jsx` (tab internal) alih-alih file terpisah; `JoinHouseholdPage` menanam `LoginModal`/`SignupModal` yang sudah ada langsung (bukan komponen auth baru) | Fase 5 — mengurangi jumlah file untuk fungsi yang selalu dipakai bersamaan (buka Settings → Household selalu menampilkan switcher+anggota+undangan sekaligus); reuse modal auth yang sudah ada menghindari duplikasi logika `supabase.auth.*`. `ApiKeysSettings`/`AuditLogSettings` belum dibangun (Fase 6, di luar scope Fase 5). `ApiErrorToast` (kandidat `ambiguous_*` sebagai tombol) belum dibangun — dicatat sebagai utang teknis UX, error tetap tampil via toast biasa dengan pesan+hint teks. |

# 07 — Frontend (`apps/web`)

Bab ini ringkas karena fokus proyek ada di backend dan data. Tujuan frontend: **tidak kehilangan satu pun fitur yang ada**, memindahkan semua akses data ke `apps/api`, dan menambah UI minimum untuk household.

## 1. Migrasi `src/` → `apps/web/`

### Fase 1 (pindah apa adanya)
- `git mv src apps/web/src`, `index.html`, `public/`, `vite.config.js → apps/web/vite.config.ts` (konten sama + `envDir` default), `.env.example`.
- `package.json` baru untuk `@karaya/web` berisi dependensi lama (`react`, `react-dom`, `@supabase/supabase-js`, `tesseract.js`, `docx`, `vite-plugin-pwa`, `workbox-window`) + `@karaya/shared: workspace:*`.
- Ganti nama env `VITE_API_BASE_URL` (lama, untuk harga emas) menjadi `VITE_PRICES_API_BASE_URL` di `goldPrice.js`/`stockPrice.js`, karena `VITE_API_BASE_URL` sekarang untuk `apps/api`.
- Tidak ada perubahan perilaku. Kriteria: `pnpm --filter @karaya/web build` sukses, aplikasi jalan identik.

### Fase 4 (cutover data)
- Tambah `src/api/client.ts`: `createClient<paths>({ baseUrl: VITE_API_BASE_URL })` dari `openapi-fetch`, middleware menyisipkan `Authorization: Bearer <session.access_token>` (dari Supabase auth) dan `X-Household-Id` dari store; interceptor error mengubah envelope `{error}` menjadi `ApiError` (dengan `code`, `message`, `hint`, `candidates`) untuk ditampilkan Toast.
- Tambah TanStack Query (`@tanstack/react-query`) dengan `QueryClientProvider` di `main.jsx`. Query key konvensi: `['household', hid, 'accounts']`, `['household', hid, 'transactions', filters]`, dst. Mutasi meng-invalidate key terkait dan menerapkan hasil respons (akun terdampak) secara optimistik.
- `src/api/queries/*.ts` menggantikan `src/hooks/use*.js` satu per satu: `useAccounts`, `useTransactions(filters)`, `useCategories`, `useBudgets`, `useBudgetStatus`, `useGoals`, `useDebts`, `usePiutang`, `useRecurrings`, `useSplitBills`, `useInvestments`, `useSummary`, `useMembers`, `useSettings`, `useBootstrap`.
- `Dashboard.jsx` berhenti menjadi pemilik state semua entitas. Langkah minimal (bukan rewrite): `fetchAll()` diganti `useBootstrap()`; setiap handler (`addTx`, `editTx`, `deleteTx`, `addTransfer`, `addAccount`, `handleAdjustBalance`, `handleAi`, `saveSettings`, …) memanggil mutasi dari `src/api/mutations/*.ts`; `setAccounts/setTransactions` dihapus, view membaca dari query. Props view tetap sama bentuknya di awal (array `accounts`, `transactions`, …) agar view lama tidak perlu diubah di fase ini, kecuali field yang berganti nama (lihat §3).
- `src/lib/supabase.js` tetap, tetapi ESLint rule melarang `supabase.from(` dan `supabase.functions` di `apps/web`. `src/services/api.js` (`callEdge`) dihapus.
- `hooks/` lama dihapus setelah tidak ada importer.

### TSX bertahap (ADR-14)
`tsconfig.json` web: `allowJs: true`, `jsx: react-jsx`, `strict: true` hanya untuk `.ts/.tsx`. File baru (`api/`, `auth/`, komponen household) ditulis `.tsx`. File lama `.jsx` dikonversi hanya ketika disentuh signifikan (`Dashboard.jsx` kemungkinan besar dikonversi di Fase 4 karena hampir seluruh isinya berubah). Tidak ada fase khusus "konversi TSX".

## 2. Perubahan bentuk data yang dilihat view

| Lama (tabel) | Baru (API) | Dampak |
|---|---|---|
| `tx.account_name` (string) | `tx.account.name`, `tx.account.id`, `tx.account.owner` | semua filter/perbandingan `tx.account_name === a.name` → `tx.account.id === a.id` |
| `tx.to_account` | `tx.to_account?.name/id` | TransaksiView summary transfer masuk/keluar |
| `tx.category` (string) | `tx.category.name/id/icon/color` | semua grouping by kategori → by `category.id`, label `category.name` |
| `tx.icon` | `tx.category.icon` | |
| `acc.balance` | `acc.balance` (null bila privat orang lain) | tampilkan "••••" dan badge kunci |
| `budget.month "YYYY-MM"`, `budget.category` | `budget.period_start "YYYY-MM-01"`, `budget.category.{id,name}`, `budget.member|null` | AnggaranView dropdown bulan memetakan ke `period_start`; status dari `/v1/budgets/status` |
| `debt.remaining`, `goal.current`, `piutang.remaining` | sama nama, sekarang derived | tidak berubah |
| `debt.due_date` string | `YYYY-MM-DD` atau null | `fmtDate` aman |
| `recurring.account_name/category` | `recurring.account.{id,name}`, `recurring.category.{…}`, `recurring.type`, `recurring.status` | BerulangView tidak lagi menebak income dari nama kategori |
| `split_bill_members[].paid` | `paid_at` (truthy) | |
| `user_settings.ai_config.apiKey` | `has_api_key` | Sidebar AI settings tidak lagi menampilkan key tersimpan; input kosong = tidak diubah, tombol "Hapus key" |
| — | `me.memberships`, `household`, `members` | konteks baru |

Helper transisi di `packages/shared/src/format/legacy.ts`: `txAccountName(tx)`, `txCategoryName(tx)` agar view lama bisa diubah dengan find-replace minimal.

## 3. Pemetaan per view

| View | Perubahan Fase 4 (paritas) | Perubahan Fase 5 (household) |
|---|---|---|
| `DasborView` | Data dari `useBootstrap`/`useSummary(this_month)` + `useReportsTrend(6)`; perhitungan bulan ini/lalu dari `summary.compare`; "tabungan aktual" dari `summary.balance.by_type.tabungan_inflow` + investasi (API menyediakan `summary.saving.actual`) | **Scope switcher** (Household / Saya / Pasangan) di header; kartu akun menampilkan `OwnerBadge`; `hidden_private_accounts` ditampilkan sebagai catatan |
| `TransaksiView` | Filter → `useTransactions(filters)` server-side dengan cursor (tombol "Muat lebih banyak" menggantikan pagination client); summary dari `totals` respons; `involvesAccount` memakai `account.id`/`to_account.id` | Filter **Pemilik/Member** dan **Dicatat oleh**; `OwnerBadge` dan `RecordedByChip` di tiap baris; baris transaksi `source=api_key` diberi ikon robot; transaksi terhapus bisa ditampilkan (toggle) dan di-restore |
| `AkunView` | `useAccounts`; koreksi saldo → mutasi `adjustBalance`; riwayat akun → `useTransactions({account_id})` | Grup akun: "Milik saya", "Milik <pasangan>", "Bersama"; akun privat orang lain tampil terkunci; edit akun: owner, visibility, aliases |
| `KategoriView` | `useCategories` (default sudah dari server, flag `is_system`); total bulan ini dari `useReportsByCategory` | Edit alias kategori; kategori sistem tidak bisa dihapus (tombol disabled + tooltip) |
| `BerulangView` | `useRecurrings`; status dari API; `last_error` ditampilkan sebagai chip merah "Dilewati: saldo tidak cukup"; tombol "Jalankan sekarang" → `runRecurrings` | Kolom pembuat (member) |
| `GoalsView` | `useGoals`, `contributeGoal`; `deadline` dari API | Owner selector saat buat goal (Saya/Bersama/Pasangan); badge owner; riwayat kontribusi (siapa menabung) |
| `HutangView` | `useDebts`, `payDebt`; riwayat pembayaran (baru, dari `GET /v1/debts/{id}/payments`) | Owner selector; aliases |
| `PiutangView` | `usePiutang`, `lendPiutang`, `receivePiutang` | Owner selector |
| `InvestasiView` | `useInvestments`; harga emas/saham tetap langsung ke karaya-api | Owner selector/badge |
| `AnggaranView` | `useBudgets(month)`, `useBudgetStatus(month)`, `copyBudgets` | Tab "Keluarga" vs "Pribadi (saya)"; buat budget member |
| `LaporanView` | `useReportsByCategory`, `useReportsDaily`, `useSummary(period, compare)`; period chips → `period` API; custom → `from/to` | Scope switcher (household / member / akun) + `useReportsByMember`, `useReportsByAccount` → dua kartu baru "Per anggota" dan "Per akun" |
| `PrediksiView` | Tetap hitung di client dari `useTransactions({period: 4 bulan terakhir, type: expense})` (atau `reports/forecast` bila sudah ada) | Scope switcher |
| `SplitBillView` | `useSplitBills` | Tidak ada |
| `AiView` | `handleAi` → SSE `POST /v1/ai/chat/stream` (fallback JSON `POST /v1/ai/chat`); render Markdown + tabel adaptif (`AiMessage`), indikator status langkah streaming per tool, tombol Berhenti (`AbortController`), kartu aksi (`AiActionCard`), chip saran lanjutan (`suggestions`), tombol Salin/Ulangi, input `textarea` auto-grow | Tidak ada |
| `AddTransactionModal` | `account` di form menjadi `account_id`; scan AI → `POST /v1/ai/scan-receipt` (OCR Tesseract tetap lokal); batch → `POST /v1/transactions/batch`; error `insufficient_funds` menampilkan `hint` | Pemilih akun dikelompokkan per pemilik dengan badge; akun privat orang lain hanya muncul di "Ke akun" transfer |
| `AddAccountModal` | → `POST /v1/accounts` | Field pemilik (Saya / Bersama / member lain [owner saja]), visibilitas, aliases (chip input) |
| `Sidebar` | Settings AI: `has_api_key`; Export CSV → unduh `GET /v1/transactions/export.csv` dengan token; profil → `/v1/me`; hapus akun → `DELETE /v1/me` | Menu Settings baru: **Household** (nama, zona waktu, default visibility), **Anggota** (daftar, role, alias, hapus dengan reassign), **Undangan** (buat code, salin link, revoke), **API Key** (buat/rotate/revoke, tampilkan sekali, tabel penggunaan terakhir), **Audit** (owner; tabel `audit_log` ringkas). `HouseholdSwitcher` di atas profil bila > 1 membership |
| `LandingPage`/`SignupModal`/`LoginModal` | Tidak berubah (auth Supabase) | Route `/join/:code`: preview undangan → login/signup → pilih `display_name` dan mode (`fresh`/`merge`) dengan penjelasan konsekuensi → accept |
| `ResetPasswordPage` | Tidak berubah | |
| `App.jsx` | Tambah `QueryClientProvider`, `HouseholdProvider` (memuat `/v1/me`; kalau `memberships` kosong → `OnboardingHousehold` yang memanggil `POST /v1/households`) | Routing sederhana berbasis `window.location.pathname` untuk `/join/:code` (tanpa router library; konsisten dengan yang ada) |

## 4. Komponen baru (semua `.tsx`, di `apps/web/src/components/household/`)

| Komponen | Fungsi |
|---|---|
| `HouseholdProvider` / `useHousehold()` | Menyimpan `me`, `household`, `members`, `activeMemberId`, helper `memberById`, `isOwner`, `displayNameOf(member_id)` |
| `HouseholdSwitcher` | Dropdown household bila > 1; menyimpan `active_household_id` lewat `PATCH /v1/me/settings` |
| `ScopeSwitcher` | Segmented control: Household / Saya / <nama pasangan> / (Akun…) → mengubah `scope`, `member_id`, `account_id` di query; dipakai Dasbor, Laporan, Prediksi |
| `OwnerBadge` | Chip kecil berwarna `member.color` dengan inisial/nama, atau ikon rumah untuk joint; variasi `locked` untuk privat orang lain |
| `RecordedByChip` | "dicatat oleh Rina" (hanya ditampilkan bila `recorded_by ≠ account.owner`) |
| `OwnerSelect` | Field form: Saya / Bersama / member lain (owner only) |
| `VisibilitySelect` | shared / private dengan penjelasan satu kalimat |
| `AliasInput` | Chip input untuk `aliases` (akun, kategori, member, hutang) |
| `MembersSettings` | Tabel anggota, ubah role/alias/warna, hapus dengan dialog reassign |
| `InvitationsSettings` | Buat undangan (email opsional, role), tampilkan code + link + tombol salin + WhatsApp share, daftar pending, revoke |
| `JoinHouseholdPage` | Alur `/join/:code` |
| `ApiKeysSettings` | Daftar key, buat (nama, scope, kedaluwarsa), modal "salin sekarang, tidak akan ditampilkan lagi", rotate, revoke, link ke `/v1/docs` dan panduan Hermes |
| `AuditLogSettings` | Tabel ringkas dengan filter per key |
| `MigrationReviewBanner` | Muncul bila ada akun `needs_review`; link ke AkunView dengan filter |
| `ApiErrorToast` | Toast yang menampilkan `message` + `hint`; untuk `ambiguous_*` menampilkan kandidat sebagai tombol pilihan yang mengirim ulang mutasi dengan `*_id` |

## 5. i18n

Semua string baru ditambahkan ke 6 bahasa di `translations.js` dengan prefix `hh.*` (household), `apikey.*`, `invite.*`, `audit.*`. Pesan error dari API sudah berbahasa Indonesia; untuk bahasa UI lain, frontend memetakan `error.code` ke terjemahan lokal bila tersedia (`t("err." + code)`), fallback ke `message` server. Ini juga alasan `code` harus stabil.

## 6. PWA dan cache

- `runtimeCaching` workbox untuk `*.supabase.co` dibatasi ke `/auth/`; untuk `VITE_API_BASE_URL` **tidak** di-cache (`NetworkOnly`) agar saldo tidak basi; TanStack Query menangani cache di memori dengan `staleTime` 30 detik untuk list dan 0 untuk summary.
- Offline: hanya shell; mutasi offline tidak didukung (non-tujuan).

## 7. Keamanan di browser

- Token Supabase tetap di `localStorage` (perilaku supabase-js). API key **tidak pernah** disimpan di browser; hanya ditampilkan sekali di modal.
- `ai_config.api_key` tidak lagi disimpan di `localStorage` (hapus key `karaya_ai_config` saat Fase 4 load pertama).

## 8. Testing frontend (minimum)

- Vitest + Testing Library untuk: `ApiErrorToast` (render kandidat), `parseAmountId` (shared), `ScopeSwitcher` (mengubah query key), `JoinHouseholdPage` (alur fresh/merge).
- Smoke E2E manual per fase (checklist di `08`), bukan Playwright, untuk menjaga scope.

## 9. Checkout QRIS dan Paket & Langganan (2026-12-19)

- Landing page menampilkan paket berbayar dari `PAID_PLAN_CATALOG` (`@karaya/shared/pricing`) dan membuat invoice melalui `POST /v1/orders`; harga invoice ditentukan API.
- Modal invoice menampilkan QRIS yang dipilih berdasarkan katalog, instruksi penerima Aulia, tombol “Saya sudah bayar — minta verifikasi”, dan status. Tombol hanya melaporkan pembayaran ke admin.
- Dashboard menambahkan **Paket & Langganan** dengan paket/expiry household, katalog nominal, dan daftar order yang cocok dengan email login (`GET /v1/orders/account/mine`).
- AdminView menampilkan order QRIS dan aksi superadmin untuk setujui/tolak. Setelah approval, query dashboard dan cache household dibersihkan.
- Onboarding tiga langkah: daftar/masuk memakai email order, bayar nominal di QRIS, tunggu admin memeriksa mutasi. Paket Lengkap mengoordinasikan grup WhatsApp setelah verifikasi tanpa menjanjikan waktu tetap.

## 10. Google OAuth dan onboarding akun baru (2026-12-19)

- `GoogleAuthButton` memakai `supabase.auth.signInWithOAuth({ provider: "google" })`. Tombol ada di modal daftar dan masuk; pendaftaran email/password tetap tersedia sebagai jalur cadangan.
- Google mengarahkan pengguna ke `/auth/callback` pada origin aplikasi Kelola. Supabase JS `detectSessionInUrl` memulihkan session; `App.jsx` menampilkan status callback, membersihkan URL setelah session terbentuk, lalu menandai sesi OAuth di `sessionStorage`.
- User tanpa household melihat onboarding tiga langkah: (1) membuat household lewat `POST /v1/households`, (2) informasi koordinasi WhatsApp, (3) memilih katalog paket dari deep link `/?plan=<plan-code>#paket`. Setelah onboarding selesai, aplikasi membuka menu **Paket & Langganan**.
- Koneksi grup WhatsApp belum dilakukan pada langkah onboarding: untuk Paket Lengkap, admin membuat/mengoordinasikan grup setelah pembayaran QRIS disetujui. Ini mengikuti alur manual Jalur A; UI menyatakan kondisi tersebut secara eksplisit.
- OAuth Google memberi session setelah provider menyelesaikan autentikasi, tanpa menunggu konfirmasi email Kelola. Konfirmasi email/password tetap mengikuti konfigurasi Supabase yang sudah ada.
- Audit konfigurasi repo: belum ditemukan kredensial/provider Google di file env contoh, migrasi, atau konfigurasi aktif `supabase/config.toml`. Tidak ada secret yang ditambahkan. Sebelum dipakai, aktifkan Google di Supabase Auth, isi Client ID/Secret di dashboard, izinkan pendaftaran user baru, daftarkan callback Google ke Supabase, lalu masukkan redirect aplikasi ke URL Configuration:
  - Google Cloud → Authorized JavaScript origins: `https://keluargaberkembang.com`, `https://kelola.keluargaberkembang.com`, dan `http://localhost:5173` saat pengujian lokal.
  - Google Cloud → Authorized redirect URI: `https://twcrflhvxzatpfrjmqzi.supabase.co/auth/v1/callback`.
  - Jika memakai Supabase lokal, tambahkan callback lokal `http://127.0.0.1:54321/auth/v1/callback` di Google Cloud.
  - Supabase Auth → URL Configuration → Redirect URLs: `https://kelola.keluargaberkembang.com/auth/callback`, `http://localhost:5173/auth/callback`, dan `http://127.0.0.1:5173/auth/callback`.
  - Supabase Auth → Providers → Google: masukkan Client ID dan Secret dari Google Cloud. Secret hanya disimpan di Supabase, tidak di frontend/env Vite.
- Batas verifikasi: redirect helper diuji unit; OAuth Google ujung-ke-ujung belum bisa dijalankan sampai provider dan redirect allowlist di Supabase/Google Cloud dikonfigurasi.
