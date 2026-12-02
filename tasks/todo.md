# Task List: PilotReview (PR Review Agent)

Plan: [tasks/plan.md](./plan.md) | Source PRD: [docs/PRD.md](../docs/PRD.md)

---

## Phase 0: Foundation & Data Model

### Task 1: Monorepo workspace & shared tooling setup

**Description:** Menyiapkan struktur monorepo TypeScript (`apps/web`, `apps/api`, `packages/db`, `packages/shared`, `eval`) menggunakan `pnpm` workspaces, konfigurasi TypeScript strict, linter/formatter, runner test (`vitest`), dan validasi environment variable.

**Acceptance criteria:**
- [ ] `pnpm install` berjalan bersih untuk seluruh workspace (`apps/web`, `apps/api`, `packages/db`, `packages/shared`)
- [ ] Script root `pnpm build`, `pnpm typecheck`, `pnpm lint`, dan `pnpm test` tersedia dan lulus
- [ ] File `.env.example` mendokumentasikan seluruh secret/config yang dibutuhkan (GitHub App, OAuth, DB, LLM API key)

**Verification:**
- [ ] Tests pass: `pnpm test`
- [ ] Build succeeds: `pnpm build && pnpm typecheck`
- [ ] Manual check: Pastikan tidak ada secret yang ter-commit dan `.gitignore` lengkap

**Dependencies:** None

**Files likely touched:**
- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`
- `.env.example`, `.gitignore`
- `packages/shared/src/index.ts`

**Estimated scope:** Medium (4–5 files + scaffold)

---

### Task 2: PostgreSQL schema & migrations

**Description:** Mendesain dan mengimplementasikan skema relasional PostgreSQL menggunakan Drizzle ORM di `packages/db` untuk tabel `users`, `repositories`, `settings`, `reviews`, `comments`, dan `feedback` beserta indeks dan foreign key cascade.

**Acceptance criteria:**
- [ ] Seluruh 6 tabel sesuai PRD Bagian 10 terdefinisi dengan tipe kolom yang ketat, constraint unik (misal `github_repo_id`, `(repo_id, pr_number, commit_sha)`), dan `ON DELETE CASCADE` untuk mendukung F24
- [ ] Migrasi awal dapat dijalankan pada PostgreSQL lokal/Neon tanpa error
- [ ] Helper client DB dan seed data uji dasar tersedia

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/db test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/db build`
- [ ] Manual check: Jalankan migrasi ke DB lokal dan verifikasi seluruh tabel + relasi via SQL client

**Dependencies:** Task 1

**Files likely touched:**
- `packages/db/src/schema.ts`
- `packages/db/src/client.ts`
- `packages/db/drizzle.config.ts`
- `packages/db/migrations/0000_init.sql`

**Estimated scope:** Medium (3–5 files)

---

### Checkpoint: After Tasks 1–2 (Foundation)
- [ ] `pnpm build && pnpm typecheck && pnpm test` lulus
- [ ] Migrasi database berjalan bersih dari nol
- [ ] Review struktur monorepo & skema DB dengan user sebelum lanjut ke Phase 1

---

## Phase 1: GitHub App, Webhook & Basic Summary Agent

### Task 3: GitHub App webhook endpoint & HMAC signature verification (F1, F2)

**Description:** Membangun HTTP server di `apps/api` dengan endpoint `POST /webhooks/github` yang memverifikasi header `X-Hub-Signature-256` menggunakan raw request body, menyaring event `pull_request` dengan action `opened`, `synchronize`, `reopened`, dan mengembalikan `202 Accepted` secepat mungkin.

**Acceptance criteria:**
- [ ] Request tanpa atau dengan signature HMAC-SHA256 invalid ditolak dengan HTTP `401`
- [ ] Event `pull_request` (`opened`, `synchronize`, `reopened`) diterima dan diparse ke payload terstruktur; action lain diabaikan dengan `200`
- [ ] Signature verification memakai constant-time comparison (`crypto.timingSafeEqual`)

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test webhook`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Kirim sample webhook payload lewat GitHub App webhook delivery / `curl` lokal (via smee/ngrok) dan cek status 202 vs 401

**Dependencies:** Task 1

**Files likely touched:**
- `apps/api/src/server.ts`
- `apps/api/src/routes/webhook.ts`
- `apps/api/src/lib/github-signature.ts`
- `apps/api/tests/webhook.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 4: Job queue, deduplication & retry worker

**Description:** Mengintegrasikan `pg-boss` ke `apps/api` agar webhook langsung memasukkan job `pr-review` ke antrean PostgreSQL, dengan deduplikasi per `(repoId, prNumber, commitSha)`, retry otomatis untuk error transien (rate limit/network), dan pengecekan kuota harian per repo.

**Acceptance criteria:**
- [ ] Webhook handler enqueue job dalam < 500ms dan tidak memblokir proses review
- [ ] Job duplikat untuk `commit_sha` yang sama tidak membuat review ganda
- [ ] Kegagalan API sementara di-retry otomatis (exponential backoff, maks 3 kali); kegagalan permanen dicatat dengan status `failed`
- [ ] Batas review harian per repo (configurable via env) menolak/melewati review berlebih secara terkontrol

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test queue`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Enqueue 2 event identik dan pastikan hanya 1 worker job yang dieksekusi

**Dependencies:** Task 2, Task 3

**Files likely touched:**
- `apps/api/src/queue/boss.ts`
- `apps/api/src/queue/review-worker.ts`
- `apps/api/src/lib/rate-limit.ts`
- `apps/api/tests/queue.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 5: GitHub API client & agent read tools + file/PR filters (F3, F7, F8)

**Description:** Mengimplementasikan autentikasi instalasi GitHub App (`@octokit/app`) dan 3 read tools untuk agent: `list_changed_files`, `get_diff`, dan `read_file`. Sertakan filter default untuk mengabaikan lockfile/generated/binary (F7) serta pemotongan terkontrol untuk PR besar dengan metadata `truncated: true` (F8).

**Acceptance criteria:**
- [ ] `list_changed_files` memfilter lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, dll.), binary, dan file hasil generate
- [ ] `get_diff` membatasi ukuran diff/jumlah file sesuai ambang batas dan mengembalikan flag + daftar file yang dilewati jika dipotong
- [ ] `read_file` mengambil isi file pada `commit_sha` PR dengan rentang baris opsional agar hemat token

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test tools`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Uji ketiga tool terhadap 1 PR nyata (termasuk PR dengan lockfile) di repo uji

**Dependencies:** Task 3

**Files likely touched:**
- `apps/api/src/github/client.ts`
- `apps/api/src/agent/tools/read-tools.ts`
- `apps/api/src/agent/filters.ts`
- `apps/api/tests/read-tools.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 6: LLM agent loop, guardrails, structured logs & `post_summary` tool (F3, F4, F5)

**Description:** Membangun core agent loop yang memanggil LLM dengan tool-calling (`list_changed_files`, `get_diff`, `read_file`, `post_summary`), menegakkan `MAX_STEPS` dan batas token per review, mencatat log terstruktur (setiap tool call, durasi, `tokens_used`), lalu memposting satu komentar ringkasan ke PR (termasuk catatan bila PR dipotong).

**Acceptance criteria:**
- [ ] Agent berhenti otomatis bila mencapai `MAX_STEPS` atau budget token dan tetap memposting ringkasan fallback yang rapi
- [ ] Log terstruktur (JSON) mencatat `reviewId`, daftar tool yang dipanggil, durasi, dan total token dipakai
- [ ] `post_summary` memposting tepat 1 komentar ringkasan ke GitHub PR (mencantumkan catatan jika ada file yang dipotong sesuai F8)

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test agent`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Buka PR di repo uji → verifikasi komentar ringkasan muncul di GitHub dalam < 2 menit dan log token tercatat

**Dependencies:** Task 4, Task 5

**Files likely touched:**
- `apps/api/src/agent/runner.ts`
- `apps/api/src/agent/prompts.ts`
- `apps/api/src/agent/tools/post-summary.ts`
- `apps/api/tests/agent-runner.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 3–6 (Phase 1 — End-to-End Summary Review)
- [ ] Semua unit test Phase 1 lulus
- [ ] PR baru di repo uji otomatis menerima komentar ringkasan dari bot < 2 menit
- [ ] Log terstruktur menampilkan tool calls & token usage
- [ ] Review output komentar ringkasan dengan user sebelum lanjut ke Phase 2

---

## Phase 2: Inline Comments, Deduplication & Persistence

### Task 7: `post_inline_comment` tool with diff validation & comment cap (F3, F5)

**Description:** Menambahkan tool `post_inline_comment` yang memvalidasi bahwa `(file_path, line)` berada pada hunk diff yang valid, mewajibkan agent telah memanggil `read_file` untuk file tersebut, membatasi maksimal 8 komentar inline per PR (memprioritaskan severity tertinggi), dan memposting review inline ke GitHub API.

**Acceptance criteria:**
- [ ] Komentar inline pada baris valid berhasil terposting di PR GitHub pada baris yang tepat dengan tag kategori (`security`, `bug`, `performance`, `readability`, `style`)
- [ ] Baris di luar diff hunk tidak membuat seluruh review crash (ditangani aman/dilewati dengan log warning)
- [ ] Jumlah komentar inline per PR tidak pernah melebihi batas (default 8)

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test inline`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Buka PR dengan 2–3 bug sengaja di repo uji → cek komentar inline menempel tepat pada baris bermasalah

**Dependencies:** Task 6

**Files likely touched:**
- `apps/api/src/agent/tools/post-inline-comment.ts`
- `apps/api/src/github/diff-parser.ts`
- `apps/api/tests/diff-parser.test.ts`

**Estimated scope:** Medium (3 files)

---

### Task 8: Review & comment persistence + deduplication on PR updates (F6)

**Description:** Menyimpan setiap eksekusi review (`reviews`) dan setiap komentar inline (`comments` dengan `github_comment_id`) ke PostgreSQL. Pada event `synchronize`, muat komentar sebelumnya untuk PR tersebut dan cegah bot memposting komentar yang sama berulang kali.

**Acceptance criteria:**
- [ ] Setiap review tercatat di tabel `reviews` (status `queued` → `running` → `completed`/`failed`, `started_at`, `finished_at`, `tokens_used`, `summary`)
- [ ] Setiap komentar inline tercatat di tabel `comments` lengkap dengan `file_path`, `line`, `category`, `body`, dan `github_comment_id`
- [ ] Push commit baru ke PR yang sama tidak menduplikasi komentar yang sudah pernah diposting pada file/baris/isu yang sama

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test dedup`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Push commit kedua ke PR uji → cek tabel `reviews` & `comments` di DB serta pastikan tidak ada komentar ganda di GitHub

**Dependencies:** Task 2, Task 7

**Files likely touched:**
- `apps/api/src/services/review-repository.ts`
- `apps/api/src/agent/deduplicator.ts`
- `apps/api/src/queue/review-worker.ts`
- `apps/api/tests/deduplicator.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 7–8 (Phase 2 — Full Review Agent)
- [ ] Semua test lulus & build hijau
- [ ] PR baru mendapat ringkasan + inline comments yang tersimpan rapi di PostgreSQL
- [ ] Update PR (`synchronize`) hanya mengomentari perubahan baru tanpa duplikasi
- [ ] Review kualitas komentar & data DB dengan user sebelum masuk ke Web Dashboard

---

## Phase 3: GitHub OAuth & Review Dashboard

### Task 9: GitHub OAuth login, session & repo authorization guard (F22, F23)

**Description:** Menyiapkan autentikasi GitHub OAuth di `apps/web` (Next.js) dan verifikasi sesi + otorisasi kepemilikan/akses repo di `apps/api` sehingga pengguna hanya dapat mengakses data repo yang ia miliki/izinkan.

**Acceptance criteria:**
- [ ] Pengguna dapat login & logout menggunakan akun GitHub, dan record user tersimpan di tabel `users`
- [ ] Endpoint privat menolak request tanpa sesi valid dengan `401`
- [ ] Request ke repo yang bukan hak akses pengguna ditolak dengan `403`

**Verification:**
- [ ] Tests pass: `pnpm test auth`
- [ ] Build succeeds: `pnpm build`
- [ ] Manual check: Login dengan akun GitHub di browser lokal, akses endpoint repo sendiri (200) vs repo orang lain (403)

**Dependencies:** Task 2

**Files likely touched:**
- `apps/web/src/lib/auth.ts`
- `apps/web/src/app/api/auth/[...nextauth]/route.ts`
- `apps/api/src/middleware/auth.ts`
- `apps/api/tests/auth.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 10: Review history REST API & manual re-review trigger (F15–F18)

**Description:** Membangun endpoint backend untuk dashboard: `GET /api/reviews` (filter by `repoId`, `status`, `from`, `to` + pagination), `GET /api/reviews/:id` (detail review + daftar komentar & statusnya), dan `POST /api/reviews/:id/rerun` untuk memicu review ulang manual via job queue.

**Acceptance criteria:**
- [ ] `GET /api/reviews` mendukung kombinasi filter repo, status, rentang tanggal dan hanya mengembalikan repo milik user
- [ ] `GET /api/reviews/:id` mengembalikan ringkasan, metadata durasi/token, dan semua komentar beserta status feedback-nya
- [ ] `POST /api/reviews/:id/rerun` memasukkan job review baru ke antrean (melewati deduplikasi commit jika diminta manual) dan mengembalikan `202`

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test reviews-api`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Uji ketiga endpoint dengan sesi terautentikasi dan cek filter + trigger rerun

**Dependencies:** Task 8, Task 9

**Files likely touched:**
- `packages/shared/src/schemas/reviews.ts`
- `apps/api/src/routes/reviews.ts`
- `apps/api/tests/reviews-api.test.ts`

**Estimated scope:** Medium (3 files)

---

### Task 11: Dashboard UI — Review list page with filters (F15, F16)

**Description:** Membangun halaman `/dashboard` di Next.js yang menampilkan daftar review dalam tabel responsif (repo, judul PR, status badge, waktu, jumlah komentar) lengkap dengan kontrol filter repo, status, dan rentang tanggal serta empty/loading/error state.

**Acceptance criteria:**
- [ ] Menampilkan kolom wajib: repo, judul PR, status, waktu, jumlah komentar
- [ ] Filter repo, status, dan rentang tanggal memperbarui daftar (sinkron dengan URL query params)
- [ ] Empty state menampilkan panduan instalasi GitHub App jika belum ada repo/review

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/web test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/web build`
- [ ] Manual check: Cek tampilan desktop & mobile di browser lokal, uji semua filter

**Dependencies:** Task 10

**Files likely touched:**
- `apps/web/src/app/dashboard/page.tsx`
- `apps/web/src/components/reviews/review-table.tsx`
- `apps/web/src/components/reviews/review-filters.tsx`

**Estimated scope:** Medium (3 files)

---

### Task 12: Dashboard UI — Review detail page & manual re-review button (F17, F18)

**Description:** Membangun halaman `/dashboard/reviews/[id]` untuk menampilkan ringkasan review, metadata (commit SHA, durasi, token), daftar komentar inline (file, baris, kategori, isi, status feedback), tautan langsung ke PR GitHub, dan tombol **Review Ulang**.

**Acceptance criteria:**
- [ ] Ringkasan dan seluruh komentar inline tampil terstruktur dengan kategori dan status masing-masing
- [ ] Klik tombol **Review Ulang** memanggil `POST /api/reviews/:id/rerun`, menampilkan loading/toast state, dan memperbarui status
- [ ] Tautan ke PR & komentar GitHub terbuka di tab baru

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/web test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/web build`
- [ ] Manual check: Buka detail review dari tabel, klik **Review Ulang**, pastikan job baru masuk dan tampil di riwayat

**Dependencies:** Task 10, Task 11

**Files likely touched:**
- `apps/web/src/app/dashboard/reviews/[id]/page.tsx`
- `apps/web/src/components/reviews/comment-list.tsx`
- `apps/web/src/components/reviews/rerun-button.tsx`

**Estimated scope:** Medium (3 files)

---

### Task 13: Repository installation sync & data deletion / uninstall flow (F24)

**Description:** Menangani webhook GitHub `installation` dan `installation_repositories` agar daftar repo selalu sinkron, serta menyediakan endpoint `DELETE /api/repositories/:id` dan tombol di UI untuk menghapus seluruh data repo (cascade) beserta tautan uninstall GitHub App.

**Acceptance criteria:**
- [ ] Install/uninstall GitHub App otomatis menambah atau menandai repo di DB
- [ ] Pengguna dapat menghapus seluruh data repo (settings, reviews, comments, feedback) dari UI dengan dialog konfirmasi
- [ ] Setelah dihapus, data repo tidak lagi muncul di dashboard maupun API

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test repositories`
- [ ] Build succeeds: `pnpm build`
- [ ] Manual check: Hapus data 1 repo uji dari UI dan verifikasi seluruh record terkait terhapus di DB

**Dependencies:** Task 9, Task 11

**Files likely touched:**
- `apps/api/src/routes/webhook.ts`
- `apps/api/src/routes/repositories.ts`
- `apps/web/src/app/dashboard/repositories/page.tsx`

**Estimated scope:** Medium (3 files)

---

### Checkpoint: After Tasks 9–13 (Phase 3 — Usable Web Dashboard)
- [ ] Semua test & build (web + api) lulus
- [ ] End-to-end flow: Login GitHub → lihat daftar review → filter → buka detail → trigger manual re-review → hapus data repo
- [ ] Review UX dashboard dengan user sebelum masuk ke Phase 4

---

## Phase 4: Per-Repo Review Settings

### Task 14: Settings API & Zod validation (F9–F13)

**Description:** Membuat schema Zod di `packages/shared` dan endpoint `GET /api/repositories/:id/settings` serta `PUT /api/repositories/:id/settings` untuk menyimpan fokus review (`security`, `bug`, `performance`, `readability`), toggle `allow_style_comments`, `strictness` (`relaxed`/`standard`/`strict`), `custom_instructions`, dan `ignored_paths`.

**Acceptance criteria:**
- [ ] `GET` mengembalikan pengaturan repo atau nilai default yang masuk akal jika belum pernah diubah
- [ ] `PUT` memvalidasi input (panjang `custom_instructions`, format glob `ignored_paths`, enum `strictness` & `focus_areas`) dan menolak payload tidak valid dengan `400`
- [ ] Otorisasi repo dicek pada kedua endpoint

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test settings`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Simpan dan baca ulang pengaturan via API

**Dependencies:** Task 2, Task 9

**Files likely touched:**
- `packages/shared/src/schemas/settings.ts`
- `apps/api/src/routes/settings.ts`
- `apps/api/tests/settings.test.ts`

**Estimated scope:** Small (3 files)

---

### Task 15: Settings UI page per repository (F9–F13)

**Description:** Membangun halaman `/dashboard/repositories/[id]/settings` dengan form untuk memilih fokus review (checkbox), tingkat ketegasan (radio/segmented), toggle komentar style, textarea instruksi kustom, dan daftar `ignored_paths` (glob pattern).

**Acceptance criteria:**
- [ ] Seluruh 5 jenis aturan (F9–F13) dapat diubah dan disimpan dengan feedback sukses/error yang jelas
- [ ] Perubahan tersimpan persisten setelah reload halaman
- [ ] Validasi sisi klien membantu pengguna (misal batas karakter instruksi kustom)

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/web test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/web build`
- [ ] Manual check: Ubah seluruh field pengaturan di browser, simpan, refresh, pastikan nilai bertahan

**Dependencies:** Task 14

**Files likely touched:**
- `apps/web/src/app/dashboard/repositories/[id]/settings/page.tsx`
- `apps/web/src/components/settings/repo-settings-form.tsx`

**Estimated scope:** Small (2 files)

---

### Task 16: Inject live repo settings into agent prompt & file filters (F14)

**Description:** Memperbarui worker dan prompt builder agar selalu membaca pengaturan terbaru dari tabel `settings` tepat saat review dimulai, menggabungkan `ignored_paths` repo dengan filter default, dan menyuntikkan `focus_areas`, `strictness`, `allow_style_comments`, serta `custom_instructions` ke system prompt agent.

**Acceptance criteria:**
- [ ] File yang cocok dengan `ignored_paths` repo (misal `tests/**`, `docs/**`) tidak di-review oleh agent
- [ ] Ketika `allow_style_comments = false`, prompt melarang komentar kategori `style` dan parser memfilternya
- [ ] Perubahan `custom_instructions` dan `strictness` langsung tercermin pada review berikutnya tanpa restart server

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test prompt-settings`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Tambahkan `docs/` ke `ignored_paths` dan instruksi kustom → buka PR uji → verifikasi file `docs/` dilewati dan aturan diikuti

**Dependencies:** Task 6, Task 14

**Files likely touched:**
- `apps/api/src/agent/prompts.ts`
- `apps/api/src/agent/filters.ts`
- `apps/api/src/queue/review-worker.ts`
- `apps/api/tests/prompt-settings.test.ts`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 14–16 (Phase 4 — Configurable Agent)
- [ ] Semua test & build lulus
- [ ] Pengaturan per repo tersimpan lewat UI dan langsung mempengaruhi eksekusi review di GitHub
- [ ] Review dengan user sebelum masuk ke Phase 5

---

## Phase 5: Feedback Tracking & Analytics

### Task 17: Feedback ingestion (reactions, resolved status & line-changed-after) (F19)

**Description:** Membangun mekanisme pelacakan respons developer terhadap komentar bot dan menyimpannya ke tabel `feedback`: (1) webhook `pull_request_review_thread` untuk status `resolved`, (2) deteksi `line_changed_after` saat event `synchronize` memodifikasi baris yang sebelumnya dikomentari, dan (3) scheduled sync job via `pg-boss` untuk menarik reaksi 👍/👎 dari GitHub API pada PR aktif.

**Acceptance criteria:**
- [ ] Status `resolved` terupdate di tabel `feedback` ketika thread komentar di-resolve di GitHub
- [ ] `line_changed_after = true` tercatat ketika commit berikutnya mengubah baris yang dikomentari bot
- [ ] Reaksi 👍 (`+1`) dan 👎 (`-1`) tersinkronisasi ke tabel `feedback` tanpa melebihi rate limit GitHub API

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test feedback`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Beri 👍 dan resolve komentar bot di PR uji, lalu push perbaikan baris → cek record di tabel `feedback`

**Dependencies:** Task 8

**Files likely touched:**
- `apps/api/src/services/feedback-tracker.ts`
- `apps/api/src/queue/feedback-sync-worker.ts`
- `apps/api/src/routes/webhook.ts`
- `apps/api/tests/feedback-tracker.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 18: Analytics aggregation API (F20, F21)

**Description:** Membangun endpoint `GET /api/analytics` (dengan filter `repoId` dan rentang waktu) yang menghitung metrik utama PRD: persentase komentar diterima (👍 / resolved / line changed), rata-rata komentar per PR, rata-rata waktu review, tren mingguan, dan pecahan per kategori komentar.

**Acceptance criteria:**
- [ ] Mengembalikan KPI: `acceptanceRate`, `avgCommentsPerPr`, `avgReviewDurationSec`, `successRate`
- [ ] Mengembalikan time-series tren mingguan dan breakdown per kategori (`security`, `bug`, `performance`, `readability`, `style`)
- [ ] Menangani kondisi 0 data (tidak menghasilkan `NaN` atau division by zero)

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/api test analytics`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/api build`
- [ ] Manual check: Uji endpoint dengan data seed beberapa minggu & kategori, verifikasi akurasi perhitungan

**Dependencies:** Task 10, Task 17

**Files likely touched:**
- `packages/shared/src/schemas/analytics.ts`
- `apps/api/src/routes/analytics.ts`
- `apps/api/src/services/analytics-service.ts`
- `apps/api/tests/analytics.test.ts`

**Estimated scope:** Medium (4 files)

---

### Task 19: Analytics dashboard UI (F20, F21)

**Description:** Membangun halaman `/dashboard/analytics` di Next.js yang menampilkan kartu KPI (vs target metrik awal PRD), grafik tren mingguan, tabel/chart pecahan kategori komentar, serta filter per repo dan rentang tanggal.

**Acceptance criteria:**
- [ ] Menampilkan 4 KPI utama: % komentar diterima, rata-rata komentar/PR, waktu review rata-rata, tingkat sukses
- [ ] Grafik tren mingguan dan pecahan per kategori tampil responsif di desktop & mobile
- [ ] Empty state informatif ditampilkan jika belum ada data feedback

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/web test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/web build`
- [ ] Manual check: Buka `/dashboard/analytics` di browser, cek interaksi filter dan kesesuaian angka dengan API

**Dependencies:** Task 18

**Files likely touched:**
- `apps/web/src/app/dashboard/analytics/page.tsx`
- `apps/web/src/components/analytics/kpi-cards.tsx`
- `apps/web/src/components/analytics/trends-chart.tsx`
- `apps/web/src/components/analytics/category-breakdown.tsx`

**Estimated scope:** Medium (4 files)

---

### Checkpoint: After Tasks 17–19 (Phase 5 — Closed-Loop Quality Metrics)
- [ ] Semua test & build lulus
- [ ] Interaksi developer di GitHub (👍/👎, resolve, edit baris) mengalir sampai ke grafik statistik dashboard
- [ ] Review dengan user sebelum masuk ke Phase 6

---

## Phase 6: Evaluation, Landing Page & Launch

### Task 20: Agent evaluation harness & benchmark dataset (PRD Sec 11)

**Description:** Membangun harness evaluasi di folder `eval/` dengan dataset uji 20–30 PR fixture (campuran PR dengan bug terlabeli — security, logic, performance — dan PR bersih) untuk mengukur **recall**, **false positive rate**, rata-rata komentar/PR, serta membandingkan versi prompt atau model berbeda secara reprodusibel.

**Acceptance criteria:**
- [ ] Dataset uji berisi minimal 20 PR fixture berlabel (buggy + clean) dalam format JSON/diff terstruktur
- [ ] CLI runner `pnpm eval` menjalankan agent (mock GitHub tools), menghitung recall, false positive rate, avg latency, dan avg tokens
- [ ] Output laporan Markdown/JSON tersimpan per eksperimen sehingga perbandingan antar prompt/model dapat dikutip di README

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/eval test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/eval build`
- [ ] Manual check: Jalankan minimal 2 konfigurasi prompt/model pada dataset uji dan bandingkan hasilnya

**Dependencies:** Task 7, Task 16

**Files likely touched:**
- `eval/dataset/cases.json`
- `eval/src/runner.ts`
- `eval/src/scorer.ts`
- `eval/reports/baseline.md`

**Estimated scope:** Medium (4 files + fixture data)

---

### Task 21: Landing page (F25, F26)

**Description:** Membangun halaman landing (`/`) di `apps/web` yang menjelaskan value proposition PilotReview, menampilkan contoh nyata komentar ringkasan + inline bot, bagian cara kerja 3 langkah, FAQ (khususnya privasi kode & pengiriman ke LLM), serta tombol CTA **Install ke repo kamu**.

**Acceptance criteria:**
- [ ] Hero section memiliki CTA langsung ke instalasi GitHub App dan link Login Dashboard
- [ ] Contoh komentar bot (summary + inline) mudah dibaca dan merepresentasikan output aktual
- [ ] Bagian cara kerja dan FAQ privasi (sesuai NFR Privasi) tampil jelas dan responsif di mobile & desktop

**Verification:**
- [ ] Tests pass: `pnpm --filter @reviewpilot/web test`
- [ ] Build succeeds: `pnpm --filter @reviewpilot/web build`
- [ ] Manual check: Inspeksi halaman `/` di viewport desktop dan mobile, pastikan semua link CTA valid

**Dependencies:** Task 1

**Files likely touched:**
- `apps/web/src/app/page.tsx`
- `apps/web/src/components/landing/hero.tsx`
- `apps/web/src/components/landing/comment-preview.tsx`
- `apps/web/src/components/landing/faq.tsx`

**Estimated scope:** Medium (4 files)

---

### Task 22: Deployment config, README case study & launch checklist

**Description:** Menyiapkan konfigurasi deployment (Vercel untuk `apps/web`, Dockerfile/config Railway atau Render untuk `apps/api`, koneksi Neon/Supabase), menulis `README.md` komprehensif (arsitektur, setup lokal, hasil evaluasi studi kasus, screenshot/demo), dan menjalankan verifikasi end-to-end di environment produksi.

**Acceptance criteria:**
- [ ] `apps/web` terdeploy di Vercel dan `apps/api` terdeploy di Railway/Render dengan koneksi DB Neon/Supabase
- [ ] `README.md` memuat arsitektur, panduan instalasi lokal, tabel hasil evaluasi prompt/model dari Task 20, dan tautan demo
- [ ] Uji end-to-end pada 1 PR nyata di produksi lulus semua target metrik awal

**Verification:**
- [ ] Tests pass: `pnpm test`
- [ ] Build succeeds: `pnpm build`
- [ ] Manual check: Buka PR di repo publik/uji yang terhubung ke deployment produksi dan verifikasi seluruh alur (webhook → review → dashboard → feedback)

**Dependencies:** Task 19, Task 20, Task 21

**Files likely touched:**
- `Dockerfile` (untuk `apps/api`)
- `README.md`
- `docs/deployment.md`

**Estimated scope:** Small (3 files)

---

### Checkpoint: Complete (MVP Ready)
- [ ] Semua 22 task selesai dan seluruh acceptance criteria terpenuhi
- [ ] Target awal PRD terverifikasi: acceptance ≥ 50%, ≤ 8 komentar/PR, waktu < 2 menit, sukses ≥ 95%
- [ ] Siap untuk demo portofolio & publikasi
