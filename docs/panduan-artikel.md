# Panduan Menulis Artikel (News) KM ITS

Panduan ini melengkapi **SOP ARTIKEL** di folder Google Drive **Website**. Artikel tidak lagi dikirim lewat Google Form, tetapi langsung lewat folder Drive.

## 1. Aturan dari SOP

- Maksimal **3 gambar** per artikel.
- Setiap gambar maksimal **500 KB**.
- Gambar harus berformat **.webp**. Ubah dulu lewat <https://cloudconvert.com/png-to-webp>.
- Gambar boleh diletakkan di atas, tengah, atau bawah isi.

## 2. Langkah

1. Di folder **SOP ARTIKEL**, buat folder baru dengan **nama = judul artikel**, atau duplikat folder contoh.
2. Di dalam folder itu, buat **satu** Google Docs berisi artikel (format di bawah).
3. Upload gambar `.webp` ke folder yang sama, sejajar dengan Google Docs. Jangan dimasukkan ke subfolder.
4. Tunggu sekitar 15 menit. Artikel masuk ke antrean admin, lalu tampil di website **setelah admin menerbitkannya**.

## 3. Isi Google Docs

Baris-baris pertama berisi data artikel dengan format `Nama: isi`. Setelah itu buat **garis pemisah**: ketik `---` di satu baris (Google Docs sering mengubahnya menjadi `—`; itu tetap dikenali), atau pakai menu *Insert → Horizontal line*. Isi artikel ditulis di bawah garis.

```
Penulis: Akbar, Budi
Kementerian: Riset dan Teknologi
Kategori: Kajian
Ringkasan: Satu atau dua kalimat yang tampil di kartu berita.
---
Latar Belakang

Paragraf pertama artikel...

[gambar: foto-kegiatan.webp]

Paragraf berikutnya...

[gambar: grafik.webp | Grafik anggaran 2026]
```

| Baris | Isi | Wajib |
|---|---|---|
| Penulis | Nama penulis. Lebih dari satu: pisahkan dengan koma | ya |
| Kementerian | Nama kementerian | ya |
| Kategori | Misalnya Berita, Kajian, Opini | tidak |
| Ringkasan | Teks singkat untuk daftar berita (maks. 1000 karakter) | tidak |
| Judul | Judul lain kalau tidak mau memakai nama folder (maks. 300 karakter) | tidak |
| Sampul | Nama file gambar untuk sampul, misalnya `cover.webp` | tidak |

## 4. Menaruh gambar

- Tulis penanda **`[gambar: nama-file.webp]`** di baris tersendiri, di tempat gambar harus muncul.
- Kalau ingin ada keterangan: `[gambar: nama-file.webp | Keterangan gambar]`.
- Nama file harus sama dengan file di folder. Huruf besar/kecil tidak berpengaruh.
- **Jangan menempel (paste) gambar langsung ke Google Docs.** Gambar yang ditempel tidak ikut ke website.
- Gambar sampul: file di baris `Sampul`. Kalau tidak diisi, dipakai file bernama `cover.webp`; kalau tidak ada, gambar pertama yang dipakai di isi artikel.

## 5. Format isi yang didukung

Judul bagian, **tebal**, *miring*, daftar berpoin atau bernomor, tautan, dan kutipan ikut tampil di website. Tabel dan format yang rumit bisa sedikit berubah tampilannya.

## 6. Mengubah artikel

Edit Google Docs atau ganti gambarnya. Perubahan masuk ke admin sebagai revisi baru. Artikel yang sudah terbit **tidak berubah** sampai admin menerbitkan ulang.

## 7. Kesalahan umum

| Kesalahan | Akibat |
|---|---|
| Tidak ada garis `---` setelah baris data | Artikel tidak dikirim |
| Baris `Penulis:` atau `Kementerian:` kosong | Artikel tidak dikirim |
| Lebih dari satu Google Docs di folder | Artikel tidak dikirim |
| Penanda `[gambar: ...]` menyebut file yang tidak ada | Artikel tidak dikirim |
| Gambar lebih dari 500 KB, bukan .webp, atau lebih dari 3 | Artikel ditolak sistem |
| Gambar ditempel langsung di Docs | Gambar tidak muncul |

Kalau artikel tidak muncul di antrean admin setelah 30 menit, hubungi admin website. Admin bisa melihat penyebabnya di log sinkronisasi atau log Apps Script.
