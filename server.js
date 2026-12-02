const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const path = require("path");
require("dotenv").config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const useSSL =
  String(process.env.DB_SSL || "").toLowerCase() === "true" ||
  String(process.env.DB_HOST || "").includes("tidbcloud.com");

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "gokematian_db",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  ...(useSSL
    ? {
        ssl: {
          minVersion: "TLSv1.2",
          rejectUnauthorized: true,
        },
      }
    : {}),
});

function parseJsonField(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function formatLayanan(row) {
  if (!row) return row;
  return {
    ...row,
    harga: Number(row.harga),
    harga_coret:
      row.harga_coret === null || row.harga_coret === undefined
        ? null
        : Number(row.harga_coret),
    rating:
      row.rating !== null && row.rating !== undefined
        ? Number(row.rating)
        : 5.0,
    terjual: Number(row.terjual || 0),
    variasi: parseJsonField(row.variasi, []),
  };
}

function formatPesanan(row) {
  if (!row) return row;
  return {
    ...row,
    item_pesanan: parseJsonField(row.item_pesanan, []),
    total_bayar: Number(row.total_bayar),
  };
}

// Middleware cek akses Admin / Mitra TPU
function wajibMitra(req, res, next) {
  const actor = String(req.headers["x-mitra-user"] || "").trim();
  const role = String(req.headers["x-mitra-role"] || "").toLowerCase();

  if (!actor || (role !== "admin" && role !== "mitra")) {
    return res.status(401).json({
      error: "Akses ditolak: sesi admin/mitra tidak tervalidasi.",
    });
  }

  req.mitraActor = actor;
  next();
}

async function ensureColumn(tableName, columnName, definition) {
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [tableName, columnName],
  );
  if (cols.length === 0) {
    await pool.query(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`,
    );
  }
}

async function modifyColumn(tableName, columnName, definition) {
  await pool.query(
    `ALTER TABLE ${tableName} MODIFY COLUMN ${columnName} ${definition}`,
  );
}

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS layanan_gokem (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nama VARCHAR(200) NOT NULL,
      kategori VARCHAR(100) NOT NULL,
      harga INT NOT NULL,
      harga_coret INT NULL,
      lokasi VARCHAR(200) NOT NULL,
      agama VARCHAR(100) NOT NULL,
      rating DECIMAL(2,1) DEFAULT 5.0,
      terjual INT DEFAULT 0,
      estimasi VARCHAR(100) DEFAULT 'Siaga 24 Jam',
      variasi JSON NOT NULL,
      deskripsi TEXT NOT NULL,
      created_by VARCHAR(100) DEFAULT 'admin',
      updated_by VARCHAR(100) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await modifyColumn("layanan_gokem", "lokasi", "VARCHAR(200) NOT NULL");
  await ensureColumn(
    "layanan_gokem",
    "created_by",
    "VARCHAR(100) DEFAULT 'admin'",
  );
  await ensureColumn("layanan_gokem", "updated_by", "VARCHAR(100) NULL");
  await ensureColumn(
    "layanan_gokem",
    "created_at",
    "TIMESTAMP DEFAULT CURRENT_TIMESTAMP",
  );
  await ensureColumn(
    "layanan_gokem",
    "updated_at",
    "TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP",
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pesanan_gokem (
      id INT AUTO_INCREMENT PRIMARY KEY,
      kode_booking VARCHAR(50) UNIQUE NOT NULL,
      nama_pemesan VARCHAR(150) NOT NULL,
      no_hp VARCHAR(30) NOT NULL,
      nama_almarhum VARCHAR(150) NOT NULL,
      alamat_penjemputan TEXT NOT NULL,
      item_pesanan JSON NOT NULL,
      total_bayar INT NOT NULL,
      metode_bayar VARCHAR(100) DEFAULT 'QRIS',
      status VARCHAR(50) DEFAULT 'Menunggu Armada / Verifikasi',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await modifyColumn(
    "pesanan_gokem",
    "metode_bayar",
    "VARCHAR(100) DEFAULT 'QRIS'",
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pengaduan_gokem (
      id INT AUTO_INCREMENT PRIMARY KEY,
      kode_tiket VARCHAR(50) UNIQUE NOT NULL,
      nama_pelapor VARCHAR(150) NOT NULL,
      no_wa VARCHAR(30) NOT NULL,
      kategori_aduan VARCHAR(100) DEFAULT 'Bantuan Umum',
      isi_pesan TEXT NOT NULL,
      status VARCHAR(50) DEFAULT 'Menunggu Tindak Lanjut',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [cekRows] = await pool.query(
    "SELECT COUNT(*) AS total FROM layanan_gokem",
  );
  if (Number(cekRows[0].total) === 0) {
    const dataAwal = [
      [
        "Ambulans Jenazah Siaga 24 Jam (Dalam Kota Pekanbaru)",
        "Ambulans",
        350000,
        500000,
        "Jl. Jend. Sudirman, Marpoyan Damai, Pekanbaru",
        "Semua Agama",
        5.0,
        312,
        "Tiba ± 20 Menit",
        JSON.stringify([
          "Dalam Kota Pekanbaru",
          "Luar Kota / Kabupaten Riau",
          "VIP Keranda & Sirine",
        ]),
        "Armada ambulans jenazah bersih, ber-AC, lengkap dengan keranda jenazah, kain penutup, dan pengemudi berpengalaman 24 jam.",
      ],
      [
        "Paket Kedukaan Muslim Lengkap (Pemulasaraan & Pemakaman)",
        "Paket Kedukaan",
        2850000,
        3500000,
        "TPU Payung Sekaki / TPU Tampan, Pekanbaru",
        "Islam",
        5.0,
        184,
        "Siaga 24 Jam",
        JSON.stringify([
          "Paket Standar Muslim",
          "Paket Lengkap + Tenda & 100 Kursi",
          "Paket Keluarga Besar",
        ]),
        "Mencakup pemandian & kain kafan lengkap, papan nisan, pendampingan ustaz, serta penggalian liang lahat di TPU Muslim Pekanbaru.",
      ],
      [
        "Paket Kedukaan Kristiani & Katolik (Peti & Ibadah Pelepasan)",
        "Paket Kedukaan",
        4200000,
        5000000,
        "TPU Palas Rumbai / Rumah Duka Pekanbaru",
        "Kristen / Katolik",
        4.9,
        96,
        "Siaga 24 Jam",
        JSON.stringify([
          "Peti Standar Kayu Putih",
          "Peti Ukiran + Bunga Salib",
          "Paket Lengkap + Tenda",
        ]),
        "Mencakup perawatan jenazah, peti jenazah standar, salib, lilin ibadah, bunga peti, serta koordinasi lahan makam TPU Palas Rumbai.",
      ],
      [
        "Paket Persemayaman & Kremasi Yayasan Panca Bhakti Abadi (YSPBA)",
        "Paket Kedukaan",
        6500000,
        7500000,
        "Jl. Siak II, Umban Sari, Kec. Rumbai, Pekanbaru",
        "Buddha / Konghucu",
        5.0,
        74,
        "Terjadwal",
        JSON.stringify([
          "Kremasi Standar + Guci Abu",
          "Persemayaman 3 Hari + Kremasi",
          "Paket VIP Ruang Duka",
        ]),
        "Layanan persemayaman rumah duka, perlengkapan sembahyang, prosesi kremasi resmi di Krematorium YSPBA Pekanbaru, serta guci abu.",
      ],
      [
        "Jasa Pendampingan Pengurusan Akta Kematian Disdukcapil",
        "Administrasi",
        150000,
        250000,
        "MPP Jl. Jend. Sudirman, Pekanbaru",
        "Semua Agama",
        4.9,
        245,
        "1–2 Hari Kerja",
        JSON.stringify([
          "Akta Kematian + Pembaruan KK",
          "Paket Cepat + Surat Keterangan Kelurahan",
        ]),
        "Pendampingan pemberkasan dan pengajuan Akta Kematian resmi ke Disdukcapil Kota Pekanbaru sekaligus pembaruan Kartu Keluarga (KK).",
      ],
      [
        "Kavling Lahan Makam & Penggalian - TPU Payung Sekaki",
        "Lahan Makam",
        1500000,
        1800000,
        "Jl. Pemuda / Labuh Baru Barat, Kec. Payung Sekaki, Pekanbaru",
        "Islam",
        4.9,
        140,
        "Siap Pakai",
        JSON.stringify([
          "Kavling Baru + Jasa Gali",
          "Kavling + Nisan & Rumput",
        ]),
        "Penyediaan lahan makam resmi di TPU Payung Sekaki Pekanbaru beserta jasa penggalian dan penutupan liang lahat.",
      ],
      [
        "Kavling Lahan Makam - TPU Palas Rumbai (Kristiani & Umum)",
        "Lahan Makam",
        1750000,
        2100000,
        "Kel. Palas, Kec. Rumbai, Kota Pekanbaru",
        "Kristen / Katolik",
        4.9,
        88,
        "Siap Pakai",
        JSON.stringify([
          "Kavling Tunggal + Gali",
          "Kavling Keluarga Berdampingan",
        ]),
        "Lahan pemakaman resmi untuk umat Kristiani dan umum di wilayah Rumbai Pekanbaru dengan akses jalan yang mudah dijangkau.",
      ],
      [
        "Krematorium & Rumah Duka Himpunan Bersatu Teguh (HBT)",
        "Lahan Makam",
        5500000,
        6200000,
        "Jl. Juanda / Kec. Senapelan, Pekanbaru",
        "Buddha / Konghucu",
        5.0,
        63,
        "Siaga 24 Jam",
        JSON.stringify([
          "Ruang Persemayaman Standar",
          "Paket Kremasi Lengkap HBT",
        ]),
        "Fasilitas rumah duka dan layanan kremasi terpadu di pusat Kota Pekanbaru.",
      ],
      [
        "TPU Tampan (Binawidya / Tuah Madani) Pekanbaru",
        "Lahan Makam",
        1450000,
        1700000,
        "Jl. Uka, Simpang Baru, Kec. Binawidya / Tampan, Pekanbaru",
        "Islam",
        4.8,
        119,
        "Siap Pakai",
        JSON.stringify(["Kavling Baru + Gali", "Kavling + Papan Nisan"]),
        "Lahan pemakaman umum wilayah Panam, Binawidya, dan Tuah Madani Pekanbaru.",
      ],
    ];

    for (const item of dataAwal) {
      await pool.query(
        `INSERT INTO layanan_gokem
        (nama, kategori, harga, harga_coret, lokasi, agama, rating, terjual, estimasi, variasi, deskripsi, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'system', 'system', NOW())`,
        item,
      );
    }
    console.log(
      "✅ Data awal layanan Gokematian Pekanbaru berhasil dimasukkan!",
    );
  }
  console.log("✅ Database MySQL terhubung & siap digunakan!");
}

// API LAYANAN
app.get("/api/layanan", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT * FROM layanan_gokem ORDER BY id ASC",
    );
    res.json(rows.map(formatLayanan));
  } catch (err) {
    console.error("Error GET /api/layanan:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/layanan", wajibMitra, async (req, res) => {
  try {
    const { nama, kategori, harga, lokasi, agama, deskripsi } = req.body;
    const hargaNum = Number(harga);

    if (!nama || !String(nama).trim()) {
      return res.status(400).json({ error: "Nama layanan wajib diisi." });
    }
    if (!kategori || !String(kategori).trim()) {
      return res.status(400).json({ error: "Kategori layanan wajib dipilih." });
    }
    if (Number.isNaN(hargaNum) || hargaNum < 0) {
      return res.status(400).json({ error: "Biaya resmi tidak valid." });
    }

    const [result] = await pool.query(
      `INSERT INTO layanan_gokem
        (nama, kategori, harga, lokasi, agama, variasi, deskripsi, created_by, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        String(nama).trim(),
        String(kategori).trim(),
        Math.round(hargaNum),
        String(lokasi || "Kota Pekanbaru").trim(),
        String(agama || "Semua Agama").trim(),
        JSON.stringify(["Paket Standar", "Paket Lengkap"]),
        String(deskripsi || "Layanan resmi mitra Gokematian Pekanbaru.").trim(),
        req.mitraActor,
        req.mitraActor,
      ],
    );

    const [rows] = await pool.query(
      "SELECT * FROM layanan_gokem WHERE id = ?",
      [result.insertId],
    );
    res.status(201).json(formatLayanan(rows[0]));
  } catch (err) {
    console.error("Error POST /api/layanan:", err);
    res.status(500).json({ error: err.message });
  }
});

app.put("/api/layanan/:id", wajibMitra, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { nama, kategori, harga, lokasi, agama, deskripsi } = req.body;
    const hargaNum = Number(harga);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "ID layanan tidak valid." });
    }
    if (!nama || !String(nama).trim()) {
      return res.status(400).json({ error: "Nama layanan wajib diisi." });
    }
    if (!kategori || !String(kategori).trim()) {
      return res.status(400).json({ error: "Kategori layanan wajib dipilih." });
    }
    if (Number.isNaN(hargaNum) || hargaNum < 0) {
      return res.status(400).json({ error: "Biaya resmi tidak valid." });
    }

    const [result] = await pool.query(
      `UPDATE layanan_gokem
       SET nama = ?,
           kategori = ?,
           harga = ?,
           lokasi = ?,
           agama = ?,
           deskripsi = ?,
           updated_by = ?,
           updated_at = NOW()
       WHERE id = ?`,
      [
        String(nama).trim(),
        String(kategori).trim(),
        Math.round(hargaNum),
        String(lokasi || "Kota Pekanbaru").trim(),
        String(agama || "Semua Agama").trim(),
        String(deskripsi || "Layanan resmi mitra Gokematian Pekanbaru.").trim(),
        req.mitraActor,
        id,
      ],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Layanan tidak ditemukan." });
    }

    const [rows] = await pool.query(
      "SELECT * FROM layanan_gokem WHERE id = ?",
      [id],
    );
    res.json(formatLayanan(rows[0]));
  } catch (err) {
    console.error("Error PUT /api/layanan/:id:", err);
    res.status(500).json({ error: err.message });
  }
});

app.delete("/api/layanan/:id", wajibMitra, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "ID layanan tidak valid." });
    }

    const [result] = await pool.query(
      "DELETE FROM layanan_gokem WHERE id = ?",
      [id],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Layanan tidak ditemukan." });
    }

    res.json({ deleted: true, id });
  } catch (err) {
    console.error("Error DELETE /api/layanan/:id:", err);
    res.status(500).json({ error: err.message });
  }
});

// API PESANAN
app.get("/api/pesanan", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT * FROM pesanan_gokem ORDER BY created_at DESC",
    );
    res.json(rows.map(formatPesanan));
  } catch (err) {
    console.error("Error GET /api/pesanan:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/pesanan", async (req, res) => {
  try {
    const {
      nama_pemesan,
      no_hp,
      nama_almarhum,
      alamat_penjemputan,
      item_pesanan,
      total_bayar,
      metode_bayar,
    } = req.body;

    if (
      !String(nama_pemesan || "").trim() ||
      !String(no_hp || "").trim() ||
      !String(nama_almarhum || "").trim() ||
      !String(alamat_penjemputan || "").trim()
    ) {
      return res.status(400).json({
        error: "Data penanggung jawab, almarhum, dan alamat wajib diisi.",
      });
    }

    const itemsArr = Array.isArray(item_pesanan) ? item_pesanan : [];
    if (itemsArr.length === 0) {
      return res
        .status(400)
        .json({ error: "Item pesanan tidak boleh kosong." });
    }

    const totalNum = Number(total_bayar);
    if (Number.isNaN(totalNum) || totalNum < 0) {
      return res.status(400).json({ error: "Total bayar tidak valid." });
    }

    const kode_booking =
      "GKM-" +
      Date.now().toString().slice(-6) +
      "-" +
      Math.floor(10 + Math.random() * 90);

    const [result] = await pool.query(
      `INSERT INTO pesanan_gokem
      (kode_booking, nama_pemesan, no_hp, nama_almarhum, alamat_penjemputan, item_pesanan, total_bayar, metode_bayar)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        kode_booking,
        String(nama_pemesan).trim(),
        String(no_hp).trim(),
        String(nama_almarhum).trim(),
        String(alamat_penjemputan).trim(),
        JSON.stringify(itemsArr),
        Math.round(totalNum),
        String(metode_bayar || "QRIS")
          .trim()
          .slice(0, 100),
      ],
    );

    const [rows] = await pool.query(
      "SELECT * FROM pesanan_gokem WHERE id = ?",
      [result.insertId],
    );
    res.status(201).json(formatPesanan(rows[0]));
  } catch (err) {
    console.error("Error POST /api/pesanan:", err);
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/pesanan/:kode/konfirmasi", async (req, res) => {
  try {
    const statusBaru = req.body?.status || "Driver";
    const [result] = await pool.query(
      `UPDATE pesanan_gokem
       SET status = ?
       WHERE kode_booking = ?`,
      [statusBaru, req.params.kode],
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Pesanan tidak ditemukan." });
    }

    const [rows] = await pool.query(
      "SELECT * FROM pesanan_gokem WHERE kode_booking = ?",
      [req.params.kode],
    );
    res.json(formatPesanan(rows[0]));
  } catch (err) {
    console.error("Error PATCH /api/pesanan/:kode/konfirmasi:", err);
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/pesanan/:kode/selesai", async (req, res) => {
  try {
    const [result] = await pool.query(
      `UPDATE pesanan_gokem
       SET status = 'Selesai'
       WHERE kode_booking = ?`,
      [req.params.kode],
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Pesanan tidak ditemukan." });
    }

    const [rows] = await pool.query(
      "SELECT * FROM pesanan_gokem WHERE kode_booking = ?",
      [req.params.kode],
    );
    res.json(formatPesanan(rows[0]));
  } catch (err) {
    console.error("Error PATCH /api/pesanan/:kode/selesai:", err);
    res.status(500).json({ error: err.message });
  }
});

// API PENGADUAN & PUSAT BANTUAN MASYARAKAT
app.get("/api/pengaduan", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT * FROM pengaduan_gokem ORDER BY created_at DESC",
    );
    res.json(rows);
  } catch (err) {
    console.error("Error GET /api/pengaduan:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/pengaduan", async (req, res) => {
  try {
    const { nama_pelapor, no_wa, kategori_aduan, isi_pesan } = req.body;

    if (!nama_pelapor || !no_wa || !isi_pesan) {
      return res
        .status(400)
        .json({ error: "Nama pelapor, nomor WA, dan isi pesan wajib diisi." });
    }

    const kode_tiket =
      "ADU-" +
      Date.now().toString().slice(-6) +
      "-" +
      Math.floor(10 + Math.random() * 90);

    const [result] = await pool.query(
      `INSERT INTO pengaduan_gokem (kode_tiket, nama_pelapor, no_wa, kategori_aduan, isi_pesan)
       VALUES (?, ?, ?, ?, ?)`,
      [
        kode_tiket,
        String(nama_pelapor).trim(),
        String(no_wa).trim(),
        String(kategori_aduan || "Bantuan Umum").trim(),
        String(isi_pesan).trim(),
      ],
    );

    const [rows] = await pool.query(
      "SELECT * FROM pengaduan_gokem WHERE id = ?",
      [result.insertId],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("Error POST /api/pengaduan:", err);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
initDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Server Gokematian berjalan di http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error(
      "❌ Gagal inisialisasi MySQL. Server tidak dijalankan:",
      err.message,
    );
    process.exit(1);
  });
