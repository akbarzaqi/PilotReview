# Implementation Plan: PilotReview (PR Review Agent)

Source spec: [docs/PRD.md](../docs/PRD.md)

## Overview

PilotReview adalah sistem AI PR Review Agent end-to-end untuk GitHub yang terdiri dari tiga komponen utama: (1) **Backend + Worker** yang menerima webhook GitHub App, mengantrekan job review, menjalankan loop LLM agent dengan tool GitHub, dan memposting komentar ringkasan + inline; (2) **PostgreSQL database** untuk menyimpan repositori, aturan review, riwayat review, komentar, dan sinyal feedback; serta (3) **Web Dashboard (Next.js)** untuk GitHub OAuth, konfigurasi aturan per repo, riwayat/detail review, analitik kualitas komentar, dan landing page. Implementasi dipecah menjadi 22 task vertikal (ukuran S–M) melintasi 7 fase (Fase 0–6) dengan checkpoint verifikasi di setiap akhir fase.

## Architecture Decisions

- **Monorepo TypeScript (`pnpm` workspaces):** Menyatukan `apps/web` (Next.js), `apps/api` (backend webhook + REST API + worker), `packages/db` (Drizzle ORM + migrasi PostgreSQL), `packages/shared` (Zod schemas & tipe kontrak API), dan `eval/` (harness evaluasi kualitas agent) agar tipe data selalu sinkron.
- **Job Queue berbasis PostgreSQL (`pg-boss`):** Menghindari kebutuhan service Redis tambahan saat MVP di Railway/Render, tetap mendukung retry otomatis, concurrency control, dan deduplikasi job.
- **GitHub App (bukan PAT):** Memakai instalasi GitHub App untuk token jangka pendek per instalasi (`@octokit/app`), verifikasi HMAC-SHA256 pada webhook, dan kontrol izin per repo yang bersih.
- **Strict Grounding & Budget Guardrails di Agent Loop:** Agent wajib memanggil `read_file` sebelum membuat komentar inline (mencegah halusinasi baris/konteks), dibatasi maksimal langkah (`MAX_STEPS`), batas token per review, batas review harian per repo, dan maksimal 8 komentar inline per PR.
- **Out of Scope untuk MVP (sesuai PRD):** `run_tests` (direkomendasikan ditunda pasca-MVP karena butuh sandbox eksekusi yang aman), auto-fix commit, GitLab/Bitbucket, billing, dan RBAC tim kompleks.

## Dependency Graph

```text
Phase 0: Monorepo & DB Schema (T1 -> T2)
    │
    ├── Phase 1: Webhook & Basic Summary Agent (T3 -> T4 -> T5 -> T6)
    │       │
    │       └── Phase 2: Inline Comments, Dedup & Persistence (T7 -> T8)
    │               │
    │               ├── Phase 4: Repo Settings & Agent Rule Injection (T14 -> T15, T16)
    │               │
    │               └── Phase 5: Feedback Tracking & Analytics (T17 -> T18 -> T19)
    │
    ├── Phase 3: GitHub OAuth & Dashboard (T9 -> T10 -> T11, T12, T13)
    │
    └── Phase 6: Eval Harness, Landing Page & Deploy (T20, T21, T22)
```

## Task List

Detail lengkap setiap task (acceptance criteria, langkah verifikasi, dependensi, dan estimasi file) ada di [tasks/todo.md](./todo.md).

### Phase 0: Foundation & Data Model
- [x] Task 1: Monorepo workspace & shared tooling setup
- [x] Task 2: PostgreSQL schema & migrations (`users`, `repositories`, `settings`, `reviews`, `comments`, `feedback`)

### Checkpoint: Foundation
- [x] Workspace build & test hijau, migrasi DB berjalan bersih di lokal

### Phase 1: GitHub App, Webhook & Basic Summary Agent (F1–F5, F7–F8)
- [x] Task 3: GitHub App webhook endpoint & HMAC signature verification
- [x] Task 4: Job queue (`pg-boss`), deduplikasi job & retry worker
- [x] Task 5: GitHub API client & read tools (`list_changed_files`, `get_diff`, `read_file`) + file/PR truncation filter
- [x] Task 6: LLM agent loop dengan step/token guardrails, structured logging & `post_summary` tool

### Checkpoint: Phase 1 (End-to-End Summary Review)
- [ ] Membuka PR di repo uji memicu webhook → worker → komentar ringkasan muncul di GitHub < 2 menit

### Phase 2: Inline Comments, Deduplication & Persistence (F5, F6)
- [x] Task 7: `post_inline_comment` tool dengan validasi posisi diff & batas maks 8 komentar/PR
- [x] Task 8: Simpan review & komentar ke DB + deduplikasi komentar saat PR di-update (`synchronize`)

### Checkpoint: Phase 2 (Full Review Agent)
- [x] PR baru mendapat ringkasan + komentar inline akurat; push commit baru tidak menduplikasi komentar lama (verified via unit & mock integration tests)

### Phase 3: GitHub OAuth & Review Dashboard (F15–F18, F22–F24)
- [x] Task 9: GitHub OAuth login, session & otorisasi akses repo
- [x] Task 10: REST API riwayat review (list + filter, detail, trigger manual re-review)
- [x] Task 11: Dashboard UI — halaman daftar review dengan filter repo, status & tanggal
- [x] Task 12: Dashboard UI — halaman detail review & tombol review ulang manual
- [x] Task 13: Sinkronisasi instalasi GitHub App & hapus data repo / uninstall flow

### Checkpoint: Phase 3 (Usable Web Dashboard)
- [x] User login GitHub, hanya melihat repo miliknya, bisa inspeksi detail review & trigger re-review

### Phase 4: Per-Repo Review Settings (F9–F14)
- [x] Task 14: Settings API & validasi Zod (fokus, strictness, style toggle, custom instructions, ignored paths)
- [x] Task 15: Halaman pengaturan review per repo di Dashboard UI
- [x] Task 16: Integrasi live settings ke prompt agent & filter file saat review berjalan

### Checkpoint: Phase 4 (Configurable Agent)
- [x] Mengubah aturan di web langsung mengubah perilaku review pada PR berikutnya

### Phase 5: Feedback Tracking & Analytics (F19–F21)
- [x] Task 17: Pelacakan feedback komentar (reaksi 👍/👎, status resolve, dan deteksi perubahan baris pasca-komentar)
- [x] Task 18: API agregasi statistik (acceptance rate, avg comments/PR, durasi, tren mingguan, per kategori)
- [x] Task 19: Halaman statistik & grafik di Dashboard UI

### Checkpoint: Phase 5 (Closed-Loop Quality Metrics)
- [x] Reaksi & resolve di GitHub tercatat otomatis dan tampil akurat di grafik dashboard (verified via unit tests & UI build)

### Phase 6: Evaluation, Landing Page & Launch (F25–F26, Sec 11)
- [x] Task 20: Harness evaluasi kualitas agent (20–30 PR fixture, ukur recall & false positive rate, komparasi prompt/model)
- [x] Task 21: Landing page (penjelasan produk, contoh komentar, cara kerja, FAQ privasi, tombol Install)
- [x] Task 22: Konfigurasi deploy produksi (Vercel + Railway/Render + Neon/Supabase), README studi kasus & demo checklist

### Checkpoint: Complete (MVP Ready)
- [x] Semua 22 task implementasi selesai, build/typecheck/tests hijau, siap untuk pengujian live GitHub App & deploy produksi

## Parallelization Opportunities

- **Setelah Phase 2 selesai:** Phase 3 (Dashboard) dan Phase 4 Task 14 (Settings API) dapat dikerjakan paralel selama kontrak Zod di `packages/shared` sudah didefinisikan.
- **Di dalam Phase 3:** Task 11 (List UI) dan Task 12 (Detail UI) paralel setelah Task 10 (API) selesai.
- **Di dalam Phase 6:** Task 20 (Eval Harness) dan Task 21 (Landing Page) sepenuhnya independen dan bisa berjalan paralel.
- **Harus berurutan:** Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6 → Task 7 → Task 8.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Inline comment gagal post (422 Unprocessable Entity) karena nomor baris di luar hunk diff | High | Parse unified diff hunk secara deterministik dan validasi `(file_path, line)` sebelum memanggil GitHub API; fallback ke summary jika gagal |
| Komentar terlalu cerewet atau halusinasi | High | Wajibkan `read_file` sebelum komentar, terapkan confidence threshold, dan hard-cap ≤ 8 komentar/PR |
| Biaya LLM membengkak dari PR besar atau loop tak terkendali | High | Hard limit `MAX_STEPS`, batas token per review, quota harian per repo, dan skip lockfile/binary/generated |
| Komentar ganda saat commit baru di-push (`synchronize`) | Med | Simpan fingerprint `(file_path, line/hunk, category, commit_sha)` di DB dan kirim daftar komentar aktif ke prompt agent |
| Delay/missed webhook untuk reaksi 👍/👎 (GitHub tidak punya webhook untuk semua event reaksi komentar PR) | Med | Kombinasikan webhook `pull_request_review_thread` / `synchronize` dengan periodic sync job ringan (misal tiap 1–6 jam untuk PR aktif 14 hari terakhir) |

## Locked Decisions (Confirmed)

1. **Bahasa komentar bot:** English (`en`).
2. **Scope `run_tests`:** Ditunda ke pasca-MVP (fokus static/code-aware agent review dulu).
3. **LLM Provider:** OpenAI (via Vercel AI SDK `@ai-sdk/openai`, model default configurable via env, misal `gpt-4o-mini` / `gpt-4.1-mini` untuk dev & `gpt-4.1` / `gpt-4o` untuk kualitas).
4. **Dukungan Private Repo:** Didukung dari MVP lewat GitHub App installation token (akses hanya ke repo yang dipilih user).
5. **Stack Teknis:** TypeScript monorepo (`pnpm` workspaces) + Next.js (App Router) + Fastify + Drizzle ORM (PostgreSQL) + `pg-boss` + Vercel AI SDK (`ai`, `@ai-sdk/openai`) + Vitest.
