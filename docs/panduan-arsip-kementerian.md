# Panduan Unggah Dokumen Knowledge untuk Kementerian

Panduan ini untuk pengurus kementerian yang ingin menampilkan dokumen (PDF) di halaman **Knowledge** website KM ITS. Semua dikerjakan di folder Google Drive **Website**.

## 1. Yang dibutuhkan

- File **PDF** dokumen.
- Akses ke folder **KUMPULAN KNOWLEDGE** dan Sheet **LIST KNOWLEDGE** di folder Website.

## 2. Langkah unggah

1. Upload PDF ke folder **KUMPULAN KNOWLEDGE**. Jangan masukkan ke subfolder.
2. Beri nama file yang jelas, misalnya `kajian_kebijakan_kampus.pdf`. Nama ini jadi judul di website (garis bawah dan tanda hubung dibaca sebagai spasi), kecuali kamu mengisi kolom **Judul**.
3. Buka Sheet **LIST KNOWLEDGE**, lalu isi satu baris baru:

| Kolom | Isi | Wajib |
|---|---|---|
| No | Nomor urut | tidak |
| Nama File | Nama file PDF persis seperti di Drive. Boleh tanpa `.pdf`. Huruf besar/kecil tidak berpengaruh | ya |
| Penulis | Nama penulis. Lebih dari satu: pisahkan dengan koma | ya |
| Kementrian | Nama kementerian persis seperti di daftar (misalnya `Riset dan Teknologi`) | ya |
| Kategori | Misalnya Kajian, Laporan, Notulensi | tidak |
| Judul | Judul tampilan, kalau berbeda dari nama file (maks. 300 karakter) | tidak |
| Deskripsi | Ringkasan singkat (maks. 5000 karakter) | tidak |
| Tahun | 4 digit, minimal 1900 | tidak |
| ID File | Link atau ID file PDF. Isi kalau ada dua file dengan nama sama | tidak |

Baris **contoh** di Sheet dilewati sistem. Jangan dihapus.

## 3. Berapa lama sampai tampil?

Sistem mengecek Sheet dan folder sekitar **setiap 5 menit**. Waktu ini perkiraan, bukan jaminan.

## 4. Mengubah atau menghapus

- **Ubah data** (penulis, kementerian, kategori): edit barisnya. Perubahan ikut terbawa saat pengecekan berikutnya.
- **Ganti PDF dengan versi baru**: upload PDF baru, lalu ubah **Nama File** (atau **ID File**) di baris yang sama ke file baru. PDF lama otomatis hilang dari website. Jangan menimpa isi PDF lama lewat "Manage versions"; sistem akan menolaknya.
- **Hapus dari website**: hapus barisnya, atau hapus PDF-nya. Admin juga bisa menyembunyikan dokumen dari halaman admin.

## 5. Berbagi (sharing)

Folder Website sudah dibagikan "Anyone with the link: Viewer", jadi PDF di dalamnya otomatis bisa dibuka publik. Kalau sebuah PDF diubah menjadi privat, dokumennya tidak tampil di website.

## 6. Kesalahan umum

| Kesalahan | Akibat |
|---|---|
| Nama File di Sheet tidak sama dengan nama PDF | Dokumen tidak tampil |
| Kolom Penulis kosong | Dokumen disembunyikan |
| Nama kementerian salah ketik | Dokumen disembunyikan ("Kementrian tidak terdaftar") |
| Dua PDF dengan nama sama | Dokumen disembunyikan; isi kolom **ID File** |
| Dua baris menunjuk PDF yang sama | Dokumen disembunyikan; hapus salah satu baris |
| PDF disimpan di subfolder | Dokumen tidak tampil |
| PDF diubah menjadi privat | Dokumen tidak tampil |

Kalau dokumen tetap tidak muncul setelah 15 menit, hubungi admin website. Admin bisa melihat alasannya di log sinkronisasi.
