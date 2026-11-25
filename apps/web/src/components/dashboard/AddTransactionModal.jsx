import { useId, useRef, useState, useEffect } from "react";
import Modal from "../ui/Modal";
import {
  expenseCategories,
  incomeCategories,
} from "../../constants/categories";
import { useLanguage } from "../../i18n/LanguageContext";
import { api, unwrap } from "../../api/client";
import { useBeneficiaries } from "../../hooks/useBeneficiaries";
import { useCategories } from "../../hooks/useCategories";
import { formatReceiptNote, parseReceiptNote } from "@karaya/shared/format";

/* ── Scan Struk: kirim gambar ke AI, ekstrak semua item transaksi ──
   Daftar kategori yang dipakai untuk validasi, tebakan fallback, dan dropdown per-item adalah
   kategori pengeluaran HOUSEHOLD (dari API), bukan daftar hardcode — server (scan-receipt.ts)
   sudah menormalkan jawaban AI ke nama yang sama, jadi di sini tinggal jaga-jaga. */

/* ── Cari nama kategori household yang cocok (case-insensitive), kembalikan ejaan kanoniknya ── */
function matchCategory(name, scanCategories) {
  if (typeof name !== "string") return null;
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return scanCategories.find((c) => c.toLowerCase() === n) || null;
}

/* ── Validasi & sanitasi hasil parse AI/OCR ── */
function sanitizeScanResult(raw, scanCategories) {
  if (!raw || typeof raw !== "object") throw new Error("Hasil scan tidak valid");
  if (raw.error) return raw; // pass-through error dari AI

  const items = Array.isArray(raw.items) ? raw.items : [];
  const sanitized = items
    .map((item) => {
      const amount =
        typeof item.amount === "number"
          ? Math.round(item.amount)
          : parseInt(String(item.amount).replace(/\D/g, ""), 10);
      const qtyRaw = Number(item.qty);
      const qty = !Number.isNaN(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
      const discRaw = Number(item.discount);
      const discount = !Number.isNaN(discRaw) && discRaw > 0 ? Math.round(discRaw) : 0;
      const note =
        typeof item.note === "string" ? item.note.trim() : String(item.note || "").trim();
      const category =
        matchCategory(item.category, scanCategories) || guessCategory(note, scanCategories);
      if (!note || isNaN(amount) || amount <= 0) return null;
      return { note, qty, amount, discount, category };
    })
    .filter(Boolean);

  if (!sanitized.length)
    throw new Error("Tidak ada item valid yang terdeteksi dari struk.");

  const subtotal =
    typeof raw.subtotal === "number" && raw.subtotal > 0
      ? Math.round(raw.subtotal)
      : null;
  const date =
    typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      ? raw.date
      : null;
  const merchant =
    typeof raw.merchant === "string" && raw.merchant.trim()
      ? raw.merchant.trim()
      : "Struk";
  const receipt_url =
    typeof raw.receipt_url === "string" && raw.receipt_url.startsWith("http")
      ? raw.receipt_url
      : null;

  return { merchant, date, subtotal, receipt_url, items: sanitized };
}

/* ── Kompres foto struk di browser ke WebP (maxWidth 1080px, quality 0.78 -> ~60-90 KB) ── */
async function compressReceiptImage(file, maxWidth = 1080, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const dataUrlOrig = reader.result;
      const img = new Image();
      img.onerror = () => {
        // Fallback jika gagal decode di canvas
        resolve({
          base64: String(dataUrlOrig).split(",")[1],
          mimeType: file.type || "image/jpeg",
        });
      };
      img.onload = () => {
        try {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          let outUrl = canvas.toDataURL("image/webp", quality);
          let mimeType = "image/webp";
          if (!outUrl.startsWith("data:image/webp")) {
            outUrl = canvas.toDataURL("image/jpeg", quality);
            mimeType = "image/jpeg";
          }
          resolve({
            base64: outUrl.split(",")[1],
            mimeType,
          });
        } catch {
          resolve({
            base64: String(dataUrlOrig).split(",")[1],
            mimeType: file.type || "image/jpeg",
          });
        }
      };
      img.src = dataUrlOrig;
    };
    reader.readAsDataURL(file);
  });
}

/* ── Guess kategori dari nama item → dipetakan ke nama kategori household yang ada.
   Hanya dipakai untuk jalur regex tanpa AI dan sebagai jaring kalau server tidak mengembalikan
   nama yang dikenal. Urutan kandidat = prioritas; "Lainnya" jadi jaring terakhir, BUKAN makanan. ── */
const GUESS_RULES = [
  {
    re: /obat|vitamin|masker|apotek|klinik|dokter|rumah sakit|suplemen|kesehatan|plester|betadine/,
    candidates: ["Kesehatan"],
  },
  {
    re: /pulsa|paket data|token|listrik|pln|internet|wifi|indihome|tagihan/,
    candidates: ["Utilitas", "Tagihan"],
  },
  {
    re: /bensin|bbm|pertamax|pertalite|parkir|toll|\btol\b|ojek|taxi|taksi|grab|gojek|bus|kereta|transjakarta/,
    candidates: ["Transport", "Transportasi"],
  },
  {
    re: /buku|alat tulis|pensil|pulpen|pendidikan|sekolah|kursus|\bles\b|fotokopi|fotocopy/,
    candidates: ["Pendidikan"],
  },
  {
    re: /deterjen|sabun|sampo|shampoo|pasta gigi|odol|sikat|tisu|tissue|pembalut|popok|diapers|kebersihan|\bpel\b|sapu|pewangi|pembersih|baju|celana|kaos|sandal|sepatu/,
    candidates: ["Rumah Tangga", "Kebersihan", "Shopping", "Belanja"],
  },
  {
    re: /mie|nasi|ayam|sapi|ikan|sayur|buah|kopi|teh|susu|roti|snack|kerupuk|minyak|beras|gula|garam|tepung|saus|kecap|aqua|air mineral|minuman|makanan|bumbu|santan|telur|daging|bakso|soto|biskuit|coklat|cokelat|permen|yogurt|keju|sosis|nugget/,
    candidates: ["Makanan", "Makanan & Minuman"],
  },
];

function guessCategory(note, scanCategories) {
  const n = (note || "").toLowerCase();
  for (const rule of GUESS_RULES) {
    if (!rule.re.test(n)) continue;
    for (const cand of rule.candidates) {
      const hit = matchCategory(cand, scanCategories);
      if (hit) return hit;
    }
  }
  return matchCategory("Lainnya", scanCategories) || scanCategories[0] || "Lainnya";
}

/* ── Parse teks OCR dengan regex (fallback tanpa AI) ── */
function parseOCRTextRegex(text, scanCategories) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 1);
  const skipRe =
    /total|subtotal|bayar|kembali|ppn|pajak|tax|diskon|discount|kembalian|tunai|cash|change|terima kasih|thank|invoice|struk|nota|no\.\s*\d|^jl\.|telp|phone|alamat|tanda terima|receipt|kasir|member|harga|tgl|tanggal|jam|waktu/i;
  const dateRe = /(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/;

  function parsePrice(raw) {
    let s = raw.replace(/rp\.?\s*/i, "").trim();
    if (/^\d{1,3}(,\d{3})+$/.test(s)) return parseInt(s.replace(/,/g, ""));
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) return parseInt(s.replace(/\./g, ""));
    if (/^\d{3,}$/.test(s)) return parseInt(s);
    return null;
  }

  const priceEndRe = /(?:rp\.?\s*)?((?:\d{1,3}(?:[.,]\d{3})+|\d{4,}))\s*$/i;

  const merchant =
    lines.find(
      (l) =>
        l.length > 2 && !/^\d/.test(l) && !dateRe.test(l) && !skipRe.test(l),
    ) || "Struk";

  let date = null;
  for (const line of lines) {
    const m = line.match(dateRe);
    if (m) {
      const [, d, mo, y] = m;
      const year = y.length === 2 ? "20" + y : y;
      date = `${year}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
      break;
    }
  }

  let subtotal = null;
  for (const line of lines) {
    if (/total|subtotal|bayar|grand total/i.test(line)) {
      const m = line.match(priceEndRe);
      if (m) {
        subtotal = parsePrice(m[1]);
        if (subtotal) break;
      }
    }
  }

  const items = [];

  for (const line of lines) {
    if (skipRe.test(line)) continue;
    const m = line.match(
      /^(.+?)\s{2,}((?:rp\.?\s*)?(?:\d{1,3}(?:[.,]\d{3})+|\d{4,}))\s*$/i,
    );
    if (m) {
      const note = m[1].replace(/\s+/g, " ").trim();
      const amount = parsePrice(m[2]);
      if (note.length >= 2 && amount && amount > 0 && !skipRe.test(note))
        items.push({ note, amount, category: guessCategory(note, scanCategories) });
    }
  }

  if (items.length === 0) {
    for (const line of lines) {
      if (skipRe.test(line)) continue;
      const m = line.match(
        /^(.+?)[\t|]+\s*((?:rp\.?\s*)?(?:\d{1,3}(?:[.,]\d{3})+|\d{4,}))\s*$/i,
      );
      if (m) {
        const note = m[1].replace(/\s+/g, " ").trim();
        const amount = parsePrice(m[2]);
        if (note.length >= 2 && amount && amount > 0 && !skipRe.test(note))
          items.push({ note, amount, category: guessCategory(note, scanCategories) });
      }
    }
  }

  if (items.length === 0) {
    for (let i = 0; i < lines.length - 1; i++) {
      const nameLine = lines[i];
      const nextLine = lines[i + 1];
      if (skipRe.test(nameLine) || /^\d/.test(nameLine) || nameLine.length < 2)
        continue;
      const m = nextLine.match(priceEndRe);
      if (m) {
        const amount = parsePrice(m[1]);
        if (amount && amount > 0 && !skipRe.test(nameLine)) {
          items.push({
            note: nameLine.replace(/\s+/g, " ").trim(),
            amount,
            category: guessCategory(nameLine, scanCategories),
          });
          i++;
        }
      }
    }
  }

  if (items.length === 0) {
    for (const line of lines) {
      if (skipRe.test(line)) continue;
      const m = line.match(priceEndRe);
      if (m) {
        const amount = parsePrice(m[1]);
        const priceStr = m[0].trim();
        const note = line
          .slice(0, line.length - priceStr.length)
          .replace(/\s+/g, " ")
          .trim();
        if (note.length >= 2 && amount && amount > 0 && !skipRe.test(note))
          items.push({ note, amount, category: guessCategory(note, scanCategories) });
      }
    }
  }

  if (!items.length)
    throw new Error(
      "Tidak ada item yang terdeteksi. Coba foto lebih jelas atau gunakan AI.",
    );
  return { merchant, date, subtotal, items };
}

/* ── Kirim teks OCR ke AI untuk distrukturkan (POST /v1/ai/scan-receipt, mode ocr_text) ── */
async function parseOCRTextWithAI(ocrText, scanCategories) {
  const raw = await unwrap(await api.POST("/v1/ai/scan-receipt", { body: { ocr_text: ocrText } }));
  return sanitizeScanResult(raw, scanCategories);
}

/* ── OCR: ekstrak teks di browser (tesseract.js, tanpa API key), lalu minta server merapikan ── */
async function scanReceiptWithOCR(base64, mimeType, onProgress, aiConfig, scanCategories) {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("ind+eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text")
        onProgress?.(Math.round(m.progress * 100));
    },
  });
  const blob = await fetch(`data:${mimeType};base64,${base64}`).then((r) =>
    r.blob(),
  );
  const {
    data: { text },
  } = await worker.recognize(blob);
  await worker.terminate();

  if (aiConfig?.apiKey && !aiConfig?.disabled)
    return await parseOCRTextWithAI(text, scanCategories);
  return parseOCRTextRegex(text, scanCategories);
}

/* ── Foto struk → AI vision server-side (POST /v1/ai/scan-receipt, mode image_base64) ──
   API key provider dibaca dari user_settings di server; tidak pernah dikirim/disimpan di browser. */
async function scanReceiptWithAI(base64, mimeType, scanCategories) {
  const raw = await unwrap(
    await api.POST("/v1/ai/scan-receipt", { body: { image_base64: base64, mime_type: mimeType } }),
  );
  return sanitizeScanResult(raw, scanCategories);
}


const fmtRpLocal = (n) => "Rp " + Number(n).toLocaleString("id-ID");
const fmtAmount = (raw) => {
  if (raw === "" || raw === null || raw === undefined) return "";
  const n = parseInt(String(raw).replace(/\D/g, ""), 10);
  if (isNaN(n)) return "";
  return n.toLocaleString("id-ID");
};

/* ── DatePicker: 3 selects (day/month/year) — glassy ── */
const MONTHS_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];
const DatePicker = ({ value, onChange }) => {
  const [y, m, d] = (value || new Date().toISOString().slice(0, 10)).split("-");
  const year = parseInt(y),
    month = parseInt(m),
    day = parseInt(d);
  const daysInMonth = new Date(year, month, 0).getDate();
  const years = Array.from({ length: 5 }, (_, i) => year - 2 + i);
  const sel = {
    padding: "12px 10px",
    borderRadius: 12,
    border: "1px solid var(--glass-border)",
    background: "rgba(255,255,255,.02)",
    color: "var(--color-text)",
    fontSize: 14,
    fontFamily: "inherit",
    outline: "none",
    cursor: "pointer",
    flex: 1,
    minHeight: 46,
    boxSizing: "border-box",
  };
  const set = (newY, newM, newD) => {
    const maxD = new Date(newY, newM, 0).getDate();
    const safeD = Math.min(newD, maxD);
    onChange(
      `${newY}-${String(newM).padStart(2, "0")}-${String(safeD).padStart(2, "0")}`,
    );
  };
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <select
        value={day}
        onChange={(e) => set(year, month, parseInt(e.target.value))}
        style={sel}
      >
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
      <select
        value={month}
        onChange={(e) => set(year, parseInt(e.target.value), day)}
        style={{ ...sel, flex: 2 }}
      >
        {MONTHS_ID.map((mn, i) => (
          <option key={i + 1} value={i + 1}>
            {mn}
          </option>
        ))}
      </select>
      <select
        value={year}
        onChange={(e) => set(parseInt(e.target.value), month, day)}
        style={{ ...sel, flex: 2 }}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
};

const TYPES = [
  { v: "expense", l: "Pengeluaran", c: "var(--color-expense)" },
  { v: "income", l: "Pemasukan", c: "var(--color-primary)" },
  { v: "transfer", l: "Transfer", c: "var(--color-transfer)" },
];

/* Reusable field shell */
const FieldLabel = ({ children, hint, htmlFor }) => (
  <div
    style={{
      display: "flex",
      alignItems: "baseline",
      justifyContent: "space-between",
      marginBottom: 8,
    }}
  >
    <label
      htmlFor={htmlFor}
      style={{
        fontSize: 11,
        fontWeight: 700,
        color: "var(--color-muted)",
        letterSpacing: 0.8,
      }}
    >
      {children}
    </label>
    {hint && (
      <span style={{ fontSize: 10, color: "var(--color-subtle)" }}>{hint}</span>
    )}
  </div>
);

const glassInputStyle = {
  width: "100%",
  padding: "14px 16px",
  fontSize: 15,
  borderRadius: 14,
  border: "1px solid var(--glass-border)",
  background: "rgba(255,255,255,.02)",
  color: "var(--color-text)",
  fontFamily: "inherit",
  outline: "none",
  transition: "border-color .2s, background .2s, box-shadow .2s",
  minHeight: 46,
  boxSizing: "border-box",
};

const AddTransactionModal = ({
  open,
  onClose,
  txForm,
  setTxForm,
  onSubmit,
  onTransfer,
  accounts,
  customCategories = [],
  editMode = false,
  onUpdate,
  isSaving = false,
  aiConfig = null,
  onSubmitMultiple,
  autoSelectAccount = false,
  beneficiaryEnabled = false,
}) => {
  const { t } = useLanguage();
  const categoryInputId = useId();
  // F-A (10-fitur-opsional-keluarga.md §3.5): hook di-gate oleh `enabled` supaya household yang
  // belum mengaktifkan fitur ini tidak pernah memicu GET /v1/beneficiaries (403 feature_disabled).
  const { beneficiaries, addBeneficiary } = useBeneficiaries(beneficiaryEnabled);
  const [showAddBen, setShowAddBen] = useState(false);
  const [newBenName, setNewBenName] = useState("");
  const [addingBen, setAddingBen] = useState(false);

  // Kategori pengeluaran household untuk scan struk: dari API kalau sudah dimuat (nama persis
  // seperti di DB, termasuk yang di-rename user), fallback ke default + custom sebelum itu.
  const { allCategoriesFromApi, categoriesLoading, categoriesLoadFailed, refetchCategories } = useCategories();
  const apiExpenseNames = allCategoriesFromApi
    .filter((c) => !c.is_system && c.type !== "income")
    .map((c) => c.name);
  // "Piutang" (kategori sistem) ikut ditawarkan untuk item TITIPAN: barang yang dibelikan untuk
  // orang lain yang akan mengganti uangnya — backend otomatis membuat catatan piutang atas nama
  // orangnya (tulis "titipan <nama>" di nama item). Lihat apps/api/src/services/titipan.ts.
  const piutangName = allCategoriesFromApi.find((c) => c.system_key === "piutang")?.name;
  const scanCategories = [
    ...(apiExpenseNames.length
      ? apiExpenseNames
      : [...expenseCategories, ...customCategories.filter((c) => c.type !== "income").map((c) => c.name)]),
    ...(piutangName ? [piutangName] : []),
  ];

  const postableAccounts = accounts.filter((a) => a.can_post !== false);

  // Auto-select akun pertama yang bisa dipakai jika belum ada yang dipilih
  useEffect(() => {
    if (
      open &&
      autoSelectAccount &&
      !editMode &&
      postableAccounts.length > 0 &&
      !txForm.account
    ) {
      setTxForm((p) => ({ ...p, account: postableAccounts[0].name }));
    }
  }, [open, autoSelectAccount, editMode, postableAccounts, txForm.account, setTxForm]);

  const fileRef = useRef(null);
  const fileRefGallery = useRef(null);
  const attachRef = useRef(null);
  const [uploadingAttach, setUploadingAttach] = useState(false);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanMode, setScanMode] = useState("");
  const [scanError, setScanError] = useState("");
  const [scanResults, setScanResults] = useState(null);
  const [scanItems, setScanItems] = useState([]);
  const [scanAccount, setScanAccount] = useState("");

  const resetScan = () => {
    setScanResults(null);
    setScanItems([]);
    setScanError("");
    setScanProgress(0);
    setScanMode("");
  };

  useEffect(() => {
    if (!open) {
      setScanError("");
      setUploadingAttach(false);
    }
  }, [open]);

  const handleAttachReceipt = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setScanError("");
    setUploadingAttach(true);
    try {
      const { base64, mimeType } = await compressReceiptImage(file);
      const uploaded = await unwrap(
        await api.POST("/v1/receipts/upload", {
          body: { image_base64: base64, mime_type: mimeType },
        }),
      );
      if (uploaded?.receipt_url) {
        setTxForm((p) => ({ ...p, receipt_url: uploaded.receipt_url }));
      }
    } catch (err) {
      setScanError("❌ " + (err.message || "Gagal mengunggah foto struk"));
    } finally {
      setUploadingAttach(false);
    }
  };

  const handleScanFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setScanError("");
    setScanProgress(0);
    setScanLoading(true);

    // Dukungan vision per-provider sekarang ditentukan server-side (provider_no_vision) — di sini
    // cukup tahu apakah AI sudah diatur sama sekali, supaya tidak ada round-trip percuma.
    const hasAiConfigured = !aiConfig?.disabled && aiConfig?.apiKey;

    try {
      const { base64, mimeType } = await compressReceiptImage(file);

      const applyResult = (result) => {
        if (result.error) {
          setScanError("⚠️ " + result.error);
          return;
        }
        if (!result.items?.length) {
          setScanError(
            "⚠️ Tidak ada item yang terdeteksi. Coba foto lebih jelas.",
          );
          return;
        }
        setScanResults(result);
        setScanItems(
          result.items.map((item, i) => ({ ...item, id: i, selected: true })),
        );
        setScanAccount(txForm.account || postableAccounts[0]?.name || "");
      };

      let result;
      if (hasAiConfigured) {
        try {
          setScanMode("ai");
          result = await scanReceiptWithAI(base64, mimeType, scanCategories);
        } catch (err) {
          if (err.code !== "provider_no_vision") throw err;
          setScanMode("ocr");
          result = await scanReceiptWithOCR(
            base64,
            mimeType,
            (p) => setScanProgress(p),
            aiConfig,
            scanCategories,
          );
        }
      } else {
        setScanMode("ocr");
        result = await scanReceiptWithOCR(
          base64,
          mimeType,
          (p) => setScanProgress(p),
          aiConfig,
          scanCategories,
        );
      }

      if (result && !result.error && !result.receipt_url) {
        const up = await unwrap(
          await api.POST("/v1/receipts/upload", {
            body: { image_base64: base64, mime_type: mimeType },
          }),
        ).catch(() => null);
        if (up?.receipt_url) result.receipt_url = up.receipt_url;
      }

      applyResult(result);
    } catch (err) {
      setScanError("❌ " + (err.message || "Gagal membaca struk"));
    } finally {
      setScanLoading(false);
      setScanProgress(0);
    }
  };

  const handleSaveMultiple = async () => {
    const selected = scanItems.filter((i) => i.selected);
    if (!selected.length) return;
    const zeroItems = selected.filter((i) => !i.amount || i.amount <= 0);
    if (zeroItems.length) {
      setScanError(
        `❌ ${zeroItems.length} item memiliki jumlah Rp 0. Isi jumlahnya dulu.`,
      );
      return;
    }
    setScanError("");
    if (onSubmitMultiple) {
      // Note kanonik "[Nama Toko] Nama item x2" (sama dengan ingest_receipt di backend) — toko di depan
      // supaya terbaca di daftar transaksi dan bisa diurai untuk perbandingan harga antar toko.
      const withMerchant = selected.map((i) => ({ ...i, note: formatReceiptNote(i.note, scanResults?.merchant, null, i.qty) }));
      await onSubmitMultiple(withMerchant, scanAccount, scanResults?.date, scanResults?.receipt_url);
    }
    resetScan();
  };

  const DEFAULT_CATS = new Set([...expenseCategories, ...incomeCategories]);
  const tCat = (name) => {
    if (!DEFAULT_CATS.has(name)) return name;
    const k = "cat.name." + name;
    const v = t(k);
    return v === k ? name : v;
  };

  const apiIncomeNames = allCategoriesFromApi
    .filter((c) => !c.is_system && c.type !== "expense")
    .map((c) => c.name);
  const isTransfer = txForm.type === "transfer";
  const availableCategories = txForm.type === "income" ? apiIncomeNames : apiExpenseNames;
  const categoryOptions =
    editMode && txForm.category && !availableCategories.includes(txForm.category)
      ? [txForm.category, ...availableCategories]
      : availableCategories;
  const selectedCategory = categoryOptions.includes(txForm.category) ? txForm.category : "";
  const firstCategory = availableCategories[0];

  // Pastikan txForm.category selalu merujuk ke kategori aktif di DB saat tambah baru
  useEffect(() => {
    if (open && !editMode && !isTransfer && !selectedCategory && firstCategory) {
      setTxForm((p) => ({ ...p, category: firstCategory }));
    }
  }, [open, editMode, isTransfer, selectedCategory, firstCategory, setTxForm]);

  const activeType = TYPES.find((tt) => tt.v === txForm.type) || TYPES[0];
  const canSubmit = isTransfer
    ? txForm.amount &&
      txForm.account &&
      txForm.toAccount &&
      txForm.account !== txForm.toAccount
    : !!(txForm.amount && txForm.account && selectedCategory);

  const handleSubmit = () => {
    if (editMode) {
      onUpdate();
      return;
    }
    if (isTransfer) {
      onTransfer();
      return;
    }
    onSubmit();
  };

  const submitLabel = isSaving
    ? "Menyimpan..."
    : editMode
      ? "Update Transaksi"
      : isTransfer
        ? "Pindahkan Antar Rekening"
        : "Simpan Transaksi";

  /* ── Chip-style picker for accounts & categories ── */
  const Chip = ({
    active,
    color = "var(--color-primary)",
    onClick,
    disabled,
    children,
    style,
  }) => (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        padding: "9px 14px",
        borderRadius: 999,
        border: `1px solid ${active ? `color-mix(in srgb, ${color} 40%, transparent)` : "var(--glass-border)"}`,
        background: active
          ? `color-mix(in srgb, ${color} 14%, transparent)`
          : "rgba(255,255,255,.02)",
        color: active ? color : "var(--color-muted)",
        fontSize: 12.5,
        fontWeight: 700,
        cursor: disabled ? "not-allowed" : "pointer",
        fontFamily: "inherit",
        opacity: disabled ? 0.35 : 1,
        minHeight: 36,
        boxShadow: active
          ? `inset 0 0 0 1px color-mix(in srgb, ${color} 22%, transparent)`
          : "none",
        transition: "all .18s",
        ...style,
      }}
    >
      {children}
    </button>
  );

  return (
    <Modal open={open} onClose={onClose}>
      {({ isDesktop }) => (
        <div
          style={{
            background: "var(--glass-hero)",
            backdropFilter: "var(--glass-blur)",
            WebkitBackdropFilter: "var(--glass-blur)",
            border: "1px solid var(--glass-border)",
            borderRadius: isDesktop ? 24 : "24px 24px 0 0",
            padding: isDesktop
              ? "28px 28px 32px"
              : "24px 20px calc(32px + env(safe-area-inset-bottom))",
            maxHeight: "90vh",
            overflowY: "auto",
            boxShadow: "var(--glass-highlight), 0 20px 60px rgba(0,0,0,.35)",
            position: "relative",
          }}
        >
          {/* Header */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              marginBottom: 20,
            }}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginBottom: 6,
                }}
              >
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    color: "var(--color-subtle)",
                    textTransform: "uppercase",
                    letterSpacing: 1.8,
                  }}
                >
                  {editMode ? "EDIT" : "TRANSAKSI BARU"}
                </div>
                {editMode && (
                  <span
                    className="chip chip-blue"
                    style={{ fontSize: 9, letterSpacing: 0.5 }}
                  >
                    ✏️ Edit mode
                  </span>
                )}
              </div>
              <h3
                style={{
                  fontSize: "clamp(20px, 2.6vw, 26px)",
                  fontWeight: 800,
                  color: "var(--color-text)",
                  letterSpacing: "-.025em",
                  margin: 0,
                }}
              >
                {editMode ? "Edit Transaksi" : "Tambah Transaksi"}
              </h3>
              <p
                style={{
                  fontSize: 12,
                  color: "var(--color-muted)",
                  marginTop: 4,
                  margin: "4px 0 0",
                }}
              >
                {editMode
                  ? "Ubah detail transaksi di bawah"
                  : "Catat pengeluaran, pemasukan, atau transfer"}
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                background: "var(--color-border-soft)",
                border: "1px solid var(--glass-border)",
                color: "var(--color-muted)",
                cursor: "pointer",
                fontSize: 16,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transition: "all .2s",
                fontFamily: "inherit",
              }}
            >
              ✕
            </button>
          </div>

          {/* Type segmented control */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${TYPES.length}, 1fr)`,
              gap: 6,
              padding: 4,
              marginBottom: 18,
              background: "rgba(255,255,255,.03)",
              border: "1px solid var(--glass-border)",
              borderRadius: 14,
            }}
          >
            {TYPES.map((tt) => {
              const active = txForm.type === tt.v;
              const disabled =
                (editMode && isTransfer && tt.v !== "transfer") || editMode;
              return (
                <button
                  key={tt.v}
                  onClick={() =>
                    !disabled &&
                    !editMode &&
                    setTxForm((p) => ({ ...p, type: tt.v, toAccount: "" }))
                  }
                  disabled={disabled}
                  style={{
                    padding: "10px 8px",
                    borderRadius: 10,
                    border: "none",
                    background: active
                      ? `color-mix(in srgb, ${tt.c} 14%, transparent)`
                      : "transparent",
                    color: active ? tt.c : "var(--color-muted)",
                    boxShadow: active
                      ? `inset 0 0 0 1px color-mix(in srgb, ${tt.c} 25%, transparent)`
                      : "none",
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: disabled ? "default" : "pointer",
                    fontFamily: "inherit",
                    minHeight: 42,
                    transition: "all .2s",
                    opacity: disabled && !active ? 0.35 : 1,
                  }}
                >
                  {tt.l}
                </button>
              );
            })}
          </div>

          {/* Scan Struk CTA — selalu tampil saat tambah baru */}
          {!editMode && !isTransfer && !scanResults && (
            <div style={{ marginBottom: 18 }}>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={handleScanFile}
              />
              <input
                ref={fileRefGallery}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={handleScanFile}
              />
              {scanLoading ? (
                <div
                  style={{
                    width: "100%",
                    padding: "14px 16px",
                    borderRadius: 14,
                    border:
                      "1px solid color-mix(in srgb, var(--color-primary) 35%, transparent)",
                    background:
                      "color-mix(in srgb, var(--color-primary) 8%, transparent)",
                    color: "var(--color-primary)",
                    fontSize: 13,
                    fontWeight: 700,
                    fontFamily: "inherit",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                    minHeight: 48,
                  }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      border: "2px solid currentColor",
                      borderTopColor: "transparent",
                      borderRadius: "50%",
                      animation: "spin .7s linear infinite",
                    }}
                  />
                  {scanMode === "ocr" ? (
                    <span>
                      OCR{" "}
                      {scanProgress > 0 ? `${scanProgress}%` : "memproses..."}
                    </span>
                  ) : (
                    <span>AI sedang membaca struk...</span>
                  )}
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={() => {
                      setScanError("");
                      fileRef.current?.click();
                    }}
                    className="chip chip-mint"
                    style={{
                      flex: 1,
                      padding: "12px 14px",
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      minHeight: 46,
                      borderRadius: 14,
                      fontFamily: "inherit",
                    }}
                  >
                    📷 Scan Kamera
                    {!aiConfig?.apiKey && (
                      <span style={{ fontSize: 10, opacity: 0.7 }}>· OCR</span>
                    )}
                  </button>
                  <button
                    onClick={() => {
                      setScanError("");
                      fileRefGallery.current?.click();
                    }}
                    className="chip chip-mint"
                    style={{
                      flex: 1,
                      padding: "12px 14px",
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      minHeight: 46,
                      borderRadius: 14,
                      fontFamily: "inherit",
                    }}
                  >
                    🖼️ Galeri
                  </button>
                </div>
              )}
              {!aiConfig?.apiKey && !scanLoading && (
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 10.5,
                    color: "var(--color-subtle)",
                    textAlign: "center",
                  }}
                >
                  Mode OCR Standar · Aktifkan Paket Asisten AI untuk baca struk otomatis
                </div>
              )}
              {scanError && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 14px",
                    background:
                      "color-mix(in srgb, var(--color-expense) 8%, transparent)",
                    border:
                      "1px solid color-mix(in srgb, var(--color-expense) 25%, transparent)",
                    borderRadius: 12,
                    fontSize: 12,
                    color: "var(--color-expense)",
                  }}
                >
                  {scanError}
                </div>
              )}
            </div>
          )}

          {/* ── Hasil Scan Multi-Item ── */}
          {scanResults && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Merchant + date */}
              <div
                style={{
                  padding: "14px 16px",
                  background:
                    "color-mix(in srgb, var(--color-primary) 8%, transparent)",
                  border:
                    "1px solid color-mix(in srgb, var(--color-primary) 25%, transparent)",
                  borderRadius: 14,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: 800,
                      color: "var(--color-primary)",
                    }}
                  >
                    🧾 {scanResults.merchant || "Struk"}
                  </span>
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 800,
                      padding: "3px 8px",
                      borderRadius: 999,
                      background:
                        scanMode === "ocr"
                          ? aiConfig?.apiKey
                            ? "color-mix(in srgb, var(--color-purple) 18%, transparent)"
                            : "color-mix(in srgb, var(--color-amber) 18%, transparent)"
                          : "color-mix(in srgb, var(--color-primary) 18%, transparent)",
                      color:
                        scanMode === "ocr"
                          ? aiConfig?.apiKey
                            ? "var(--color-purple)"
                            : "var(--color-amber)"
                          : "var(--color-primary)",
                      letterSpacing: 0.8,
                      textTransform: "uppercase",
                    }}
                  >
                    {scanMode === "ocr"
                      ? aiConfig?.apiKey
                        ? "OCR+AI"
                        : "OCR"
                      : "AI Vision"}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span
                    style={{
                      fontSize: 11,
                      color: "var(--color-muted)",
                      flexShrink: 0,
                      fontWeight: 700,
                    }}
                  >
                    📅 Tanggal
                  </span>
                  <input
                    type="date"
                    value={scanResults.date || ""}
                    onChange={(e) =>
                      setScanResults((p) => ({ ...p, date: e.target.value }))
                    }
                    onClick={(e) => e.target.showPicker?.()}
                    style={{
                      flex: 1,
                      padding: "8px 12px",
                      borderRadius: 10,
                      border: "1px solid var(--glass-border)",
                      background: "rgba(255,255,255,.03)",
                      color: "var(--color-text)",
                      fontSize: 13,
                      fontFamily: "inherit",
                      outline: "none",
                      cursor: "pointer",
                      colorScheme: "dark",
                      minHeight: 40,
                      boxSizing: "border-box",
                    }}
                  />
                </div>
              </div>

              {/* Akun selector */}
              <div>
                <FieldLabel>AKUN (berlaku ke semua item)</FieldLabel>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {postableAccounts.map((a) => (
                    <Chip
                      key={a.name}
                      active={scanAccount === a.name}
                      color={a.color || "var(--color-primary)"}
                      onClick={() => setScanAccount(a.name)}
                    >
                      {a.icon} {a.name}
                    </Chip>
                  ))}
                </div>
              </div>

              {/* Item list header */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: "var(--color-muted)",
                    letterSpacing: 0.5,
                  }}
                >
                  ITEM ({scanItems.filter((i) => i.selected).length}/
                  {scanItems.length}) · ketuk untuk edit
                </span>
                <button
                  onClick={() =>
                    setScanItems((p) =>
                      p.every((i) => i.selected)
                        ? p.map((i) => ({ ...i, selected: false }))
                        : p.map((i) => ({ ...i, selected: true })),
                    )
                  }
                  className="link-btn"
                  style={{ fontSize: 11, fontWeight: 700, flexShrink: 0 }}
                >
                  {scanItems.every((i) => i.selected)
                    ? "Batal semua"
                    : "Pilih semua"}
                </button>
              </div>

              {/* Items */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  maxHeight: "42vh",
                  overflowY: "auto",
                  paddingRight: 4,
                }}
              >
                {scanItems.map((item, idx) => (
                  <div
                    key={item.id}
                    style={{
                      padding: 12,
                      background: item.selected
                        ? "rgba(255,255,255,.03)"
                        : "transparent",
                      border: `1px solid ${item.selected ? "var(--glass-border)" : "var(--color-border-soft)"}`,
                      borderRadius: 14,
                      opacity: item.selected ? 1 : 0.45,
                      transition: "all .2s",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 8,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) =>
                          setScanItems((p) =>
                            p.map((it, i) =>
                              i === idx
                                ? { ...it, selected: e.target.checked }
                                : it,
                            ),
                          )
                        }
                        style={{
                          accentColor: "var(--color-primary)",
                          cursor: "pointer",
                          flexShrink: 0,
                          width: 18,
                          height: 18,
                        }}
                      />
                      <button
                        onClick={() =>
                          setScanItems((p) => p.filter((_, i) => i !== idx))
                        }
                        title="Hapus item"
                        style={{
                          background: "none",
                          border: "none",
                          color: "var(--color-expense)",
                          cursor: "pointer",
                          fontSize: 14,
                          padding: 0,
                          flexShrink: 0,
                          opacity: 0.6,
                          lineHeight: 1,
                        }}
                      >
                        ✕
                      </button>
                      <input
                        value={item.note}
                        onChange={(e) =>
                          setScanItems((p) =>
                            p.map((it, i) =>
                              i === idx ? { ...it, note: e.target.value } : it,
                            ),
                          )
                        }
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: "9px 12px",
                          borderRadius: 10,
                          border: "1px solid var(--glass-border)",
                          background: "rgba(255,255,255,.02)",
                          color: "var(--color-text)",
                          fontSize: 13,
                          fontWeight: 600,
                          fontFamily: "inherit",
                          outline: "none",
                          boxSizing: "border-box",
                        }}
                      />
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <select
                        value={item.category}
                        onChange={(e) =>
                          setScanItems((p) =>
                            p.map((it, i) =>
                              i === idx
                                ? { ...it, category: e.target.value }
                                : it,
                            ),
                          )
                        }
                        style={{
                          flex: 1,
                          padding: "9px 10px",
                          borderRadius: 10,
                          border: "1px solid var(--glass-border)",
                          background: "rgba(255,255,255,.02)",
                          color: "var(--color-muted)",
                          fontFamily: "inherit",
                          cursor: "pointer",
                          outline: "none",
                          fontSize: 12,
                          minWidth: 0,
                          boxSizing: "border-box",
                        }}
                      >
                        {scanCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={Number(item.amount).toLocaleString("id-ID")}
                        onChange={(e) => {
                          const raw =
                            parseInt(e.target.value.replace(/\D/g, "")) || 0;
                          setScanItems((p) =>
                            p.map((it, i) =>
                              i === idx ? { ...it, amount: raw } : it,
                            ),
                          );
                        }}
                        style={{
                          width: "38%",
                          maxWidth: 130,
                          textAlign: "right",
                          padding: "9px 12px",
                          borderRadius: 10,
                          border:
                            "1px solid color-mix(in srgb, var(--color-expense) 30%, transparent)",
                          background:
                            "color-mix(in srgb, var(--color-expense) 6%, transparent)",
                          color: "var(--color-expense)",
                          fontSize: 13,
                          fontWeight: 800,
                          fontFamily: "inherit",
                          outline: "none",
                          flexShrink: 0,
                          boxSizing: "border-box",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Tambah item manual */}
              <button
                onClick={() =>
                  setScanItems((p) => [
                    ...p,
                    {
                      id: Date.now(),
                      note: "",
                      amount: 0,
                      category: guessCategory("", scanCategories),
                      selected: true,
                    },
                  ])
                }
                className="link-btn"
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "10px 0",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  color: "var(--color-primary)",
                  border: "1px dashed color-mix(in srgb, var(--color-primary) 30%, transparent)",
                  borderRadius: 12,
                  background: "color-mix(in srgb, var(--color-primary) 4%, transparent)",
                  cursor: "pointer",
                }}
              >
                + Tambah Item
              </button>

              {/* Total + validation */}
              {(() => {
                const selected = scanItems.filter((i) => i.selected);
                if (!selected.length) return null;
                const totalSelected = selected.reduce(
                  (s, i) => s + i.amount,
                  0,
                );
                const subtotal = scanResults?.subtotal;
                const mismatch =
                  subtotal && Math.abs(totalSelected - subtotal) > 0;
                const hasZero = selected.some(
                  (i) => !i.amount || i.amount <= 0,
                );
                return (
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: 6 }}
                  >
                    <div
                      style={{
                        padding: "12px 16px",
                        background:
                          "color-mix(in srgb, var(--color-expense) 8%, transparent)",
                        border: `1px solid ${mismatch ? "color-mix(in srgb, var(--color-amber) 40%, transparent)" : "color-mix(in srgb, var(--color-expense) 20%, transparent)"}`,
                        borderRadius: 12,
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          color: "var(--color-muted)",
                          fontWeight: 600,
                        }}
                      >
                        Total {selected.length} item
                      </span>
                      <span
                        className="num-tight"
                        style={{
                          fontSize: 16,
                          fontWeight: 800,
                          color: "var(--color-expense)",
                        }}
                      >
                        {fmtRpLocal(totalSelected)}
                      </span>
                    </div>
                    {subtotal && (
                      <div
                        style={{
                          padding: "10px 16px",
                          background: mismatch
                            ? "color-mix(in srgb, var(--color-amber) 10%, transparent)"
                            : "color-mix(in srgb, var(--color-primary) 8%, transparent)",
                          border: `1px solid ${mismatch ? "color-mix(in srgb, var(--color-amber) 35%, transparent)" : "color-mix(in srgb, var(--color-primary) 25%, transparent)"}`,
                          borderRadius: 12,
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <span
                          style={{ fontSize: 11, color: "var(--color-muted)" }}
                        >
                          {mismatch ? "⚠️" : "✅"} Subtotal di struk
                        </span>
                        <span
                          className="num-tight"
                          style={{
                            fontSize: 13,
                            fontWeight: 800,
                            color: mismatch
                              ? "var(--color-amber)"
                              : "var(--color-primary)",
                          }}
                        >
                          {fmtRpLocal(subtotal)}
                        </span>
                      </div>
                    )}
                    {mismatch && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--color-amber)",
                          padding: "0 4px",
                        }}
                      >
                        Selisih {fmtRpLocal(Math.abs(totalSelected - subtotal))}{" "}
                        — mungkin ada item yang di-uncheck atau jumlah yang
                        perlu dicek.
                      </div>
                    )}
                    {hasZero && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--color-expense)",
                          padding: "0 4px",
                        }}
                      >
                        ❌ Ada item dengan jumlah Rp 0, isi dulu sebelum simpan.
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Actions */}
              <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
                <button
                  onClick={resetScan}
                  className="btn-secondary"
                  style={{ flex: 1, minHeight: 48, fontSize: 13 }}
                >
                  ← Kembali
                </button>
                <button
                  onClick={handleSaveMultiple}
                  disabled={
                    isSaving ||
                    !scanItems.filter((i) => i.selected).length ||
                    !scanAccount
                  }
                  className="btn-primary"
                  style={{
                    flex: 2,
                    minHeight: 48,
                    fontSize: 13,
                    opacity:
                      isSaving ||
                      !scanItems.filter((i) => i.selected).length ||
                      !scanAccount
                        ? 0.5
                        : 1,
                    cursor:
                      isSaving ||
                      !scanItems.filter((i) => i.selected).length ||
                      !scanAccount
                        ? "not-allowed"
                        : "pointer",
                  }}
                >
                  {isSaving
                    ? "Menyimpan..."
                    : `Simpan ${scanItems.filter((i) => i.selected).length} Transaksi`}
                </button>
              </div>
            </div>
          )}

          {/* ── Form (non-scan) ── */}
          {!scanResults && editMode && isTransfer && (
            <>
              <div
                style={{
                  background:
                    "color-mix(in srgb, var(--color-transfer) 8%, transparent)",
                  border:
                    "1px solid color-mix(in srgb, var(--color-transfer) 25%, transparent)",
                  borderRadius: 12,
                  padding: "12px 14px",
                  marginBottom: 16,
                  fontSize: 12,
                  color: "var(--color-muted)",
                  lineHeight: 1.55,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, fontWeight: 800, color: "var(--color-text)", fontSize: 13 }}>
                  <span>🔄 {txForm.account}{txForm.toAccount ? ` → ${txForm.toAccount}` : ""}</span>
                  <span className="mono num-tight" style={{ color: "var(--color-transfer)" }}>Rp {fmtAmount(txForm.amount)}</span>
                </div>
                ℹ️ Transfer hanya bisa diubah catatan &amp; tanggalnya. Untuk
                mengubah akun / jumlah,{" "}
                <strong style={{ color: "var(--color-expense)" }}>
                  hapus dan buat ulang
                </strong>
                .
              </div>
              <div style={{ marginBottom: 16 }}>
                <FieldLabel>CATATAN</FieldLabel>
                <input
                  value={txForm.note}
                  onChange={(e) =>
                    setTxForm((p) => ({ ...p, note: e.target.value }))
                  }
                  placeholder="Opsional"
                  style={glassInputStyle}
                />
              </div>
              <div style={{ marginBottom: 16 }}>
                <FieldLabel>📅 TANGGAL</FieldLabel>
                <DatePicker
                  value={txForm.date}
                  onChange={(date) => setTxForm((p) => ({ ...p, date }))}
                />
              </div>
            </>
          )}

          {!scanResults && !editMode && isTransfer && (
            <>
              {/* Amount hero */}
              <div style={{ marginBottom: 18 }}>
                <FieldLabel>JUMLAH TRANSFER</FieldLabel>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 12px 10px 10px",
                    borderRadius: 16,
                    border: "1px solid var(--glass-border)",
                    background: "rgba(255,255,255,.02)",
                    minHeight: 64,
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      padding: "8px 12px",
                      borderRadius: 12,
                      background:
                        "color-mix(in srgb, var(--color-transfer) 14%, transparent)",
                      color: "var(--color-transfer)",
                      fontSize: 13,
                      fontWeight: 800,
                      letterSpacing: 0.5,
                      flexShrink: 0,
                    }}
                  >
                    Rp
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={fmtAmount(txForm.amount)}
                    onChange={(e) =>
                      setTxForm((p) => ({
                        ...p,
                        amount: e.target.value.replace(/\D/g, ""),
                      }))
                    }
                    placeholder="150.000"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      color: "var(--color-text)",
                      fontSize: 24,
                      fontWeight: 800,
                      fontFamily: "inherit",
                      outline: "none",
                      fontVariantNumeric: "tabular-nums",
                      letterSpacing: "-0.02em",
                    }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: 14 }}>
                <FieldLabel>DARI AKUN</FieldLabel>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {postableAccounts.map((a) => {
                    const selected = txForm.account === a.name;
                    const isDestination = txForm.toAccount === a.name;
                    return (
                      <Chip
                        key={a.name}
                        active={selected}
                        disabled={isDestination}
                        color={a.color || "var(--color-transfer)"}
                        onClick={() =>
                          !isDestination &&
                          setTxForm((p) => ({ ...p, account: a.name }))
                        }
                      >
                        {a.icon} {a.name}
                      </Chip>
                    );
                  })}
                </div>
              </div>

              <div
                style={{
                  textAlign: "center",
                  fontSize: 18,
                  margin: "10px 0",
                  color: "var(--color-transfer)",
                }}
              >
                ↓
              </div>

              <div style={{ marginBottom: 16 }}>
                <FieldLabel>KE AKUN</FieldLabel>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {accounts.map((a) => {
                    const selected = txForm.toAccount === a.name;
                    const isSource = txForm.account === a.name;
                    return (
                      <Chip
                        key={a.name}
                        active={selected}
                        disabled={isSource}
                        color={a.color || "var(--color-primary)"}
                        onClick={() =>
                          !isSource &&
                          setTxForm((p) => ({ ...p, toAccount: a.name }))
                        }
                      >
                        {a.icon} {a.name}
                      </Chip>
                    );
                  })}
                </div>
              </div>

              {txForm.account && txForm.toAccount && txForm.amount && (
                <div
                  style={{
                    background:
                      "color-mix(in srgb, var(--color-transfer) 8%, transparent)",
                    border:
                      "1px solid color-mix(in srgb, var(--color-transfer) 22%, transparent)",
                    borderRadius: 14,
                    padding: "14px 16px",
                    marginBottom: 16,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div style={{ textAlign: "center", minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--color-subtle)",
                        marginBottom: 2,
                        letterSpacing: 0.8,
                        fontWeight: 700,
                      }}
                    >
                      DARI
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 800,
                        color: "var(--color-expense)",
                      }}
                    >
                      {txForm.account}
                    </div>
                    <div
                      className="num-tight"
                      style={{ fontSize: 11, color: "var(--color-expense)" }}
                    >
                      −Rp {parseInt(txForm.amount || 0).toLocaleString("id-ID")}
                    </div>
                  </div>
                  <div style={{ fontSize: 18, color: "var(--color-transfer)" }}>
                    →
                  </div>
                  <div style={{ textAlign: "center", minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--color-subtle)",
                        marginBottom: 2,
                        letterSpacing: 0.8,
                        fontWeight: 700,
                      }}
                    >
                      KE
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 800,
                        color: "var(--color-primary)",
                      }}
                    >
                      {txForm.toAccount}
                    </div>
                    <div
                      className="num-tight"
                      style={{ fontSize: 11, color: "var(--color-primary)" }}
                    >
                      +Rp {parseInt(txForm.amount || 0).toLocaleString("id-ID")}
                    </div>
                  </div>
                </div>
              )}

              <div style={{ marginBottom: 16 }}>
                <FieldLabel>CATATAN</FieldLabel>
                <input
                  value={txForm.note}
                  onChange={(e) =>
                    setTxForm((p) => ({ ...p, note: e.target.value }))
                  }
                  placeholder="Opsional"
                  style={glassInputStyle}
                />
              </div>

              <div style={{ marginBottom: 16 }}>
                <FieldLabel>📅 TANGGAL</FieldLabel>
                <DatePicker
                  value={txForm.date}
                  onChange={(date) => setTxForm((p) => ({ ...p, date }))}
                />
              </div>
            </>
          )}

          {!scanResults && !isTransfer && (
            <>
              {/* Amount hero */}
              <div style={{ marginBottom: 18 }}>
                <FieldLabel>JUMLAH</FieldLabel>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "12px 12px 12px 10px",
                    borderRadius: 16,
                    border: `1px solid color-mix(in srgb, ${activeType.c} 25%, var(--glass-border))`,
                    background: `linear-gradient(135deg, color-mix(in srgb, ${activeType.c} 6%, transparent), rgba(255,255,255,.02))`,
                    minHeight: 72,
                    transition: "all .2s",
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      padding: "10px 14px",
                      borderRadius: 12,
                      background: `color-mix(in srgb, ${activeType.c} 16%, transparent)`,
                      color: activeType.c,
                      fontSize: 14,
                      fontWeight: 800,
                      letterSpacing: 0.5,
                      flexShrink: 0,
                      boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${activeType.c} 25%, transparent)`,
                    }}
                  >
                    Rp
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={fmtAmount(txForm.amount)}
                    onChange={(e) =>
                      setTxForm((p) => ({
                        ...p,
                        amount: e.target.value.replace(/\D/g, ""),
                      }))
                    }
                    placeholder="150.000"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      color: "var(--color-text)",
                      fontSize: "clamp(24px, 4.5vw, 32px)",
                      fontWeight: 800,
                      fontFamily: "inherit",
                      outline: "none",
                      fontVariantNumeric: "tabular-nums",
                      letterSpacing: "-0.025em",
                    }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <FieldLabel htmlFor={categoryInputId}>{t("addTx.category") || "KATEGORI"}</FieldLabel>
                <select
                  id={categoryInputId}
                  value={selectedCategory}
                  disabled={!categoryOptions.length}
                  aria-describedby={`${categoryInputId}-hint`}
                  onChange={(e) => setTxForm((p) => ({ ...p, category: e.target.value }))}
                  style={{
                    width: "100%", minHeight: 44, padding: "10px 12px",
                    borderRadius: 12, border: "1px solid var(--glass-border)",
                    color: "var(--color-text)", font: "inherit",
                  }}
                >
                  <option value="" disabled>
                    {categoriesLoading ? "Memuat kategori…" : categoryOptions.length ? "Pilih kategori" : "Tidak ada pilihan"}
                  </option>
                  {categoryOptions.map((name) => (
                    <option key={name} value={name}>{tCat(name)}</option>
                  ))}
                </select>
                <p id={`${categoryInputId}-hint`} style={{ marginTop: 6, fontSize: 12, color: "var(--color-muted)" }}>
                  {categoriesLoadFailed ? (
                    <>Kategori gagal dimuat. <button type="button" onClick={refetchCategories}>Coba lagi</button></>
                  ) : "Untuk menambah pilihan, buka menu Kategori."}
                </p>
              </div>

              {beneficiaryEnabled && (
                <div style={{ marginBottom: 16 }}>
                  <FieldLabel>UNTUK</FieldLabel>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                    <Chip
                      active={!txForm.beneficiary}
                      onClick={() => setTxForm((p) => ({ ...p, beneficiary: "" }))}
                    >
                      👪 Bersama
                    </Chip>
                    {beneficiaries.map((b) => (
                      <Chip
                        key={b.id}
                        active={txForm.beneficiary === b.name}
                        onClick={() => setTxForm((p) => ({ ...p, beneficiary: b.name }))}
                      >
                        {b.icon || "👤"} {b.name}
                      </Chip>
                    ))}
                    {!showAddBen ? (
                      <button
                        type="button"
                        onClick={() => setShowAddBen(true)}
                        style={{
                          padding: "6px 11px",
                          borderRadius: 99,
                          border: "1px dashed var(--color-border)",
                          background: "transparent",
                          color: "var(--color-primary)",
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        + Tambah
                      </button>
                    ) : (
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <input
                          value={newBenName}
                          onChange={(e) => setNewBenName(e.target.value)}
                          placeholder="Nama (mis. Adik)..."
                          autoFocus
                          onKeyDown={async (e) => {
                            if (e.key === "Enter" && newBenName.trim() && !addingBen) {
                              e.preventDefault();
                              setAddingBen(true);
                              try {
                                const created = await addBeneficiary({ name: newBenName.trim(), kind: "child", icon: "👶" });
                                setTxForm((p) => ({ ...p, beneficiary: created.name || newBenName.trim() }));
                                setNewBenName("");
                                setShowAddBen(false);
                              } finally {
                                setAddingBen(false);
                              }
                            } else if (e.key === "Escape") {
                              setShowAddBen(false);
                            }
                          }}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 99,
                            border: "1px solid var(--color-primary)",
                            background: "var(--bg-surface-low)",
                            color: "var(--color-text)",
                            fontSize: 12,
                            fontFamily: "inherit",
                            outline: "none",
                            width: 130,
                          }}
                        />
                        <button
                          type="button"
                          disabled={!newBenName.trim() || addingBen}
                          onClick={async () => {
                            if (!newBenName.trim() || addingBen) return;
                            setAddingBen(true);
                            try {
                              const created = await addBeneficiary({ name: newBenName.trim(), kind: "child", icon: "👶" });
                              setTxForm((p) => ({ ...p, beneficiary: created.name || newBenName.trim() }));
                              setNewBenName("");
                              setShowAddBen(false);
                            } finally {
                              setAddingBen(false);
                            }
                          }}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 99,
                            border: "none",
                            background: "var(--color-primary)",
                            color: "var(--color-on-primary)",
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {addingBen ? "..." : "Simpan"}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setShowAddBen(false); setNewBenName(""); }}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--color-muted)",
                            cursor: "pointer",
                            fontSize: 12,
                            padding: "0 4px",
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div style={{ marginBottom: 16 }}>
                <FieldLabel>AKUN SUMBER</FieldLabel>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {postableAccounts.map((a) => (
                    <Chip
                      key={a.name}
                      active={txForm.account === a.name}
                      color={a.color || "var(--color-primary)"}
                      onClick={() =>
                        setTxForm((p) => ({ ...p, account: a.name }))
                      }
                    >
                      {a.icon} {a.name}
                    </Chip>
                  ))}
                </div>
              </div>

              {txForm.type === "expense" ? (() => {
                const parsed = parseReceiptNote(txForm.note || "");
                const curMerchant = parsed.merchant || "";
                const curName = parsed.merchant
                  ? `${parsed.name}${parsed.qty && parsed.qty > 1 ? ` x${parsed.qty}` : ""}`
                  : (txForm.note || "");
                const setMerchantAndName = (m, n) => {
                  const cleanM = (m || "").trim();
                  const cleanN = n ?? "";
                  const nextNote = cleanM
                    ? formatReceiptNote(cleanN || cleanM, cleanM, parsed.refNo)
                    : cleanN;
                  setTxForm((p) => ({ ...p, note: nextNote }));
                };
                const QUICK_STORES = ["Indomaret", "Alfamart", "Alfamidi", "Super Indo", "Pasar"];
                return (
                  <>
                    <div style={{ marginBottom: 16 }}>
                      <FieldLabel hint="Isi ukuran (mis. 1L / 500g) agar masuk Banding Harga">
                        NAMA BARANG / CATATAN
                      </FieldLabel>
                      <input
                        value={curName}
                        onChange={(e) => setMerchantAndName(curMerchant, e.target.value)}
                        placeholder="Mis. Susu Ultra 1L, Minyak Goreng 2L, atau catatan..."
                        style={glassInputStyle}
                      />
                    </div>
                    <div style={{ marginBottom: 16 }}>
                      <FieldLabel hint="Opsional · otomatis masuk Banding Harga">
                        🏪 TOKO / TEMPAT BELI
                      </FieldLabel>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                        {QUICK_STORES.map((st) => {
                          const isAct = curMerchant.toLowerCase() === st.toLowerCase();
                          return (
                            <Chip
                              key={st}
                              active={isAct}
                              onClick={() => setMerchantAndName(isAct ? "" : st, curName)}
                            >
                              🏪 {st}
                            </Chip>
                          );
                        })}
                      </div>
                      <input
                        value={curMerchant}
                        onChange={(e) => setMerchantAndName(e.target.value, curName)}
                        placeholder="Atau ketik nama toko lain (kosongkan jika bukan belanja barang)..."
                        style={{ ...glassInputStyle, padding: "10px 14px", fontSize: 13, minHeight: 40 }}
                      />
                    </div>
                  </>
                );
              })() : (
                <div style={{ marginBottom: 16 }}>
                  <FieldLabel>CATATAN</FieldLabel>
                  <input
                    value={txForm.note}
                    onChange={(e) =>
                      setTxForm((p) => ({ ...p, note: e.target.value }))
                    }
                    placeholder="Opsional"
                    style={glassInputStyle}
                  />
                </div>
              )}

              <div style={{ marginBottom: 16 }}>
                <FieldLabel>📅 TANGGAL</FieldLabel>
                <DatePicker
                  value={txForm.date}
                  onChange={(date) => setTxForm((p) => ({ ...p, date }))}
                />
              </div>
            </>
          )}

          {!scanResults && (
            <div style={{ marginBottom: 16 }}>
              <FieldLabel hint="Otomatis dikompres ke WebP hemat kuota">
                🧾 BUKTI STRUK / NOTA (OPSIONAL)
              </FieldLabel>
              <input
                ref={attachRef}
                type="file"
                accept="image/*"
                onChange={handleAttachReceipt}
                style={{ display: "none" }}
              />
              {txForm.receipt_url ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "10px 12px",
                    borderRadius: 14,
                    border: "1px solid rgba(131,155,122,.35)",
                    background: "rgba(131,155,122,.08)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <img
                      src={txForm.receipt_url}
                      alt="Bukti Struk"
                      style={{
                        width: 44,
                        height: 44,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid var(--color-border)",
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--color-primary)" }}>
                        ✅ Foto Struk Tersimpan
                      </div>
                      <a
                        href={txForm.receipt_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: 11, color: "var(--color-muted)", textDecoration: "underline" }}
                      >
                        Buka ukuran penuh ↗
                      </a>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => attachRef.current?.click()}
                      disabled={uploadingAttach}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--color-border)",
                        background: "var(--bg-surface-low)",
                        color: "var(--color-text)",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      Ganti
                    </button>
                    <button
                      type="button"
                      onClick={() => setTxForm((p) => ({ ...p, receipt_url: "" }))}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        border: "1px solid rgba(255,113,108,.3)",
                        background: "rgba(255,113,108,.1)",
                        color: "var(--color-expense)",
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => attachRef.current?.click()}
                  disabled={uploadingAttach}
                  style={{
                    width: "100%",
                    padding: "11px 14px",
                    borderRadius: 14,
                    border: "1px dashed var(--color-border)",
                    background: "rgba(255,255,255,.02)",
                    color: "var(--color-muted)",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: uploadingAttach ? "wait" : "pointer",
                    fontFamily: "inherit",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                >
                  {uploadingAttach ? "⏳ Mengompres & mengunggah struk..." : "📷 Lampirkan Foto Struk / Bukti Transfer"}
                </button>
              )}
              {scanError && (editMode || isTransfer) && (
                <div
                  style={{
                    marginTop: 8,
                    padding: "10px 14px",
                    background:
                      "color-mix(in srgb, var(--color-expense) 8%, transparent)",
                    border:
                      "1px solid color-mix(in srgb, var(--color-expense) 25%, transparent)",
                    borderRadius: 12,
                    fontSize: 12,
                    color: "var(--color-expense)",
                  }}
                >
                  {scanError}
                </div>
              )}
            </div>
          )}

          {!scanResults && (
            <button
              onClick={handleSubmit}
              disabled={(!canSubmit && !editMode) || isSaving}
              className="btn-primary"
              style={{
                width: "100%",
                minHeight: 48,
                fontSize: 15,
                marginTop: 8,
                opacity: (!canSubmit && !editMode) || isSaving ? 0.5 : 1,
                cursor:
                  (!canSubmit && !editMode) || isSaving
                    ? "not-allowed"
                    : "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                ...(isTransfer && !editMode
                  ? {
                      background:
                        "linear-gradient(135deg, var(--color-transfer), color-mix(in srgb, var(--color-transfer) 70%, #000))",
                      color: "#fff",
                    }
                  : {}),
              }}
            >
              {isSaving && (
                <span
                  style={{
                    width: 15,
                    height: 15,
                    border: "2px solid rgba(255,255,255,.3)",
                    borderTopColor: "#fff",
                    borderRadius: "50%",
                    display: "inline-block",
                    animation: "spin .7s linear infinite",
                  }}
                />
              )}
              {submitLabel}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
};

export default AddTransactionModal;
