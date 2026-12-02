# PRD: PR Review Agent

## 1. Ringkasan

**Nama sementara:** PilotReview (bisa diganti)
**Deskripsi:** Bot berbasis AI agent yang otomatis me-review Pull Request di GitHub dan memberi komentar langsung di PR. Dilengkapi website untuk mengatur aturan review, melihat riwayat, dan memantau kualitas komentar.

**Tujuan produk:** Mempercepat proses code review dan menangkap bug lebih awal, tanpa memaksa developer pindah dari GitHub.

**Tujuan proyek (portofolio):** Menunjukkan kemampuan membangun sistem agent end-to-end: integrasi GitHub, tool use LLM, database, web dashboard, dan evaluasi kualitas.

## 2. Masalah

- Code review memakan waktu dan sering jadi bottleneck.
- Reviewer manusia bisa melewatkan bug sederhana, masalah keamanan, atau inkonsistensi.
- Developer solo atau tim kecil sering tidak punya reviewer sama sekali.
- Tool review otomatis yang ada sering terlalu cerewet atau komentarnya generik.

## 3. Target Pengguna

- **Utama:** developer solo dan tim kecil (2-10 orang) yang memakai GitHub.
- **Sekunder:** mahasiswa dan open-source maintainer yang butuh reviewer tambahan.

## 4. Tujuan dan Metrik Keberhasilan

| Tujuan | Metrik | Target awal |
|---|---|---|
| Komentar berguna | % komentar yang diterima (👍 / di-resolve) | ≥ 50% |
| Tidak cerewet | Rata-rata komentar per PR | ≤ 8 |
| Cepat | Waktu dari PR dibuka sampai review muncul | < 2 menit |
| Andal | Review sukses tanpa error | ≥ 95% |

## 5. Ruang Lingkup

**Termasuk (MVP):**
- Review otomatis saat PR dibuka atau di-update
- Komentar ringkasan + komentar per baris
- Aturan review yang bisa diatur per repo
- Dashboard riwayat review
- Statistik komentar diterima vs diabaikan
- Login GitHub dan instalasi lewat GitHub App

**Tidak termasuk (di luar MVP):**
- Auto-fix dan commit otomatis ke branch
- Dukungan GitLab / Bitbucket
- Pembayaran dan langganan
- Fitur tim dan manajemen peran yang kompleks
- Ekstensi VS Code / CLI

## 6. Alur Pengguna

1. Pengguna membuka landing page dan klik **Install ke repo kamu**.
2. Pengguna login dengan GitHub dan memilih repo yang diizinkan.
3. Pengguna (opsional) mengatur aturan review di halaman pengaturan.
4. Developer membuka atau meng-update PR.
5. Bot memposting ringkasan dan komentar per baris di PR.
6. Developer merespons komentar (👍/👎, resolve, atau abaikan).
7. Pengguna melihat riwayat dan statistik di dashboard.

## 7. Kebutuhan Fungsional

### 7.1 Agent dan Integrasi GitHub
- **F1.** Menerima webhook GitHub untuk event PR (`opened`, `synchronize`, `reopened`).
- **F2.** Memverifikasi tanda tangan webhook.
- **F3.** Agent memiliki tool: `get_diff`, `read_file`, `list_changed_files`, `run_tests` (opsional), `post_summary`, `post_inline_comment`.
- **F4.** Agent berjalan dalam loop (LLM memilih tool, hasil dikembalikan, ulangi) dengan batas langkah maksimum.
- **F5.** Memposting satu komentar ringkasan dan komentar inline pada baris yang relevan.
- **F6.** Saat PR di-update, bot tidak mengulang komentar yang sudah ada.
- **F7.** Mengabaikan file tertentu (lockfile, file hasil generate, binary).
- **F8.** Menangani PR besar dengan membatasi jumlah file/baris yang di-review dan memberi tahu jika dipotong.

### 7.2 Aturan Review (Pengaturan)
- **F9.** Per repo, pengguna dapat memilih fokus: keamanan, bug/logika, performa, keterbacaan.
- **F10.** Pengguna dapat mengaktifkan atau mematikan komentar soal gaya penulisan (style).
- **F11.** Pengguna dapat menambah instruksi kustom dalam teks bebas (misal "kami memakai konvensi X").
- **F12.** Pengguna dapat mengatur tingkat ketat: santai, standar, ketat.
- **F13.** Pengguna dapat mengabaikan path tertentu (misal `tests/`, `docs/`).
- **F14.** Agent membaca pengaturan terbaru setiap kali review dimulai.

### 7.3 Dashboard
- **F15.** Daftar review dengan kolom: repo, judul PR, status, waktu, jumlah komentar.
- **F16.** Filter berdasarkan repo, status, dan rentang tanggal.
- **F17.** Halaman detail review: ringkasan, daftar komentar, dan status tiap komentar.
- **F18.** Tombol review ulang manual.

### 7.4 Statistik
- **F19.** Sistem mencatat respons terhadap komentar: reaksi 👍/👎, status resolve, dan apakah baris tersebut berubah setelah komentar.
- **F20.** Dashboard menampilkan: persentase komentar diterima, rata-rata komentar per PR, waktu review, dan tren mingguan.
- **F21.** Statistik dapat dipecah per kategori komentar (keamanan, bug, style, dll.).

### 7.5 Akun dan Instalasi
- **F22.** Login lewat GitHub OAuth.
- **F23.** Pengguna hanya bisa melihat data repo yang ia punya akses.
- **F24.** Pengguna dapat menghapus data repo dan meng-uninstall bot.

### 7.6 Landing Page
- **F25.** Penjelasan produk, contoh komentar bot, dan tombol instalasi.
- **F26.** Bagian cara kerja singkat dan FAQ (termasuk soal privasi kode).

## 8. Kebutuhan Non-Fungsional

- **Performa:** review PR ukuran sedang (< 500 baris diff) selesai dalam < 2 menit.
- **Keamanan:** token GitHub dan API key disimpan sebagai secret; webhook diverifikasi; tidak ada kode pengguna yang disimpan lebih lama dari yang perlu.
- **Privasi:** kode hanya dikirim ke penyedia LLM untuk keperluan review; ini dijelaskan jelas di FAQ.
- **Keandalan:** retry otomatis untuk kegagalan API; bot tidak boleh memposting komentar ganda.
- **Biaya:** batas token per review dan batas review per hari per repo untuk mengontrol biaya LLM.
- **Observabilitas:** log terstruktur per review, termasuk tool yang dipanggil dan token yang dipakai.

## 9. Arsitektur Tingkat Tinggi

- **GitHub App** → mengirim webhook ke **Backend**
- **Backend:** webhook handler → antrean job → worker agent (loop LLM + tools) → GitHub API
- **Database (PostgreSQL):** `users`, `repositories`, `settings`, `reviews`, `comments`, `feedback`
- **Frontend (Next.js):** landing, dashboard, pengaturan, statistik; login via GitHub OAuth
- **Deploy:** Vercel (web), Railway/Render (backend + worker), Neon/Supabase (database)

## 10. Model Data (ringkas)

- **repositories**: id, github_repo_id, owner_user_id, installed_at
- **settings**: repo_id, focus_areas, strictness, allow_style_comments, custom_instructions, ignored_paths
- **reviews**: id, repo_id, pr_number, commit_sha, status, summary, started_at, finished_at, tokens_used
- **comments**: id, review_id, file_path, line, category, body, github_comment_id
- **feedback**: comment_id, reaction, resolved, line_changed_after, recorded_at

## 11. Evaluasi Kualitas Agent

- Siapkan **dataset uji**: 20-30 PR (campuran PR dengan bug yang sengaja disisipkan dan PR bersih).
- Ukur **recall** (bug yang berhasil ditemukan) dan **false positive rate** (komentar yang salah atau tidak perlu).
- Bandingkan versi prompt/model berbeda dan catat hasilnya.
- Hasil evaluasi ditulis di README sebagai bagian dari studi kasus.

## 12. Milestone

| Fase | Isi | Estimasi |
|---|---|---|
| 1 | GitHub App + webhook + agent dasar + komentar ringkasan | 1-2 minggu |
| 2 | Komentar inline + simpan ke database | 1 minggu |
| 3 | Login GitHub + dashboard daftar dan detail review | 1-2 minggu |
| 4 | Halaman pengaturan + agent membaca aturan | 1 minggu |
| 5 | Pelacakan feedback + statistik | 1 minggu |
| 6 | Evaluasi, landing page, README, demo video | 1 minggu |

Estimasi total sekitar 6-8 minggu untuk satu orang paruh waktu.

## 13. Risiko dan Mitigasi

| Risiko | Mitigasi |
|---|---|
| Komentar terlalu banyak atau tidak berguna | Batas komentar per PR, filter berdasarkan tingkat keyakinan, aturan yang bisa diatur |
| Biaya LLM membengkak | Batas token, batas review harian, lewati file tidak relevan |
| PR terlalu besar | Pemotongan terkontrol dan pemberitahuan di ringkasan |
| Kekhawatiran privasi kode | Penjelasan transparan, hanya repo yang diizinkan, opsi hapus data |
| Komentar ganda saat PR di-update | Lacak komentar per commit dan per baris |
| Agent berhalusinasi (komentar salah) | Wajibkan agent membaca file asli sebelum berkomentar, evaluasi rutin |

## 14. Pertanyaan Terbuka

- Bahasa komentar bot: Inggris, Indonesia, atau bisa dipilih per repo?
- Apakah `run_tests` masuk MVP, mengingat butuh lingkungan eksekusi yang aman?
- Penyedia dan model LLM mana yang dipakai, dan berapa anggaran per bulan?
- Apakah repo privat didukung dari awal atau hanya repo publik dulu?
