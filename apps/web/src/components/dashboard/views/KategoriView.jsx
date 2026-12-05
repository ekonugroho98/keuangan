import { useEffect, useMemo, useRef, useState } from "react";
import { fmtRp } from "../../../utils/formatters";
import { categoryIcons, categoryColors } from "../../../constants/categories";
import { useLanguage } from "../../../i18n/LanguageContext";
import "./KategoriView.css";

const EMOJI_GROUPS = [
    { label: "Umum",         emojis: ["📦","💰","💳","🪙","🤑","💼","📊","📈","🔄","💸","🧾","🏧"] },
    { label: "Makanan",      emojis: ["🍔","🍕","☕","🧋","🍜","🍣","🍗","🍱","🥗","🍰","🧁","🍩","🥤","🍞","🥑","🍎","🍛","🍖","🫕","🍦","🥩","🧇","🥐","🍟","🥡","🫖"] },
    { label: "Anak",         emojis: ["👶","🧒","🍼","🎒","🧸","🎨","🖍️","🧩","🎯","🪀","🏫","🎠","🪁","🎪","🧒‍♂️","🪆","🎡","🧃","🩲","🪅"] },
    { label: "Kesehatan",    emojis: ["💊","🏥","🩺","🦷","👓","💉","🩹","🧬","🧴","🩻","🏃","🧘","💆","🛁","🪥","🧼","😷"] },
    { label: "Transportasi", emojis: ["🚗","✈️","🚌","🛵","⛽","🚕","🚢","🚲","🏍️","🚂","🛺","🚁","🛻","🚐","⚓","🛞"] },
    { label: "Rumah",        emojis: ["🏠","💡","💧","🔑","🛋️","🧹","🪴","🔌","🧺","🪟","🛏️","🚿","🧰","🔨","🪑","🏡","🛗"] },
    { label: "Pendidikan",   emojis: ["📚","🎓","✏️","📝","📐","🔬","🖊️","📖","🗒️","🖋️","🔭","📓","🗂️"] },
    { label: "Hiburan",      emojis: ["🎬","🎮","🎵","🎭","🎤","🎧","🎸","🎹","🎲","🎡","🎢","🎪","📺","🎙️","🃏","🎻"] },
    { label: "Fashion",      emojis: ["👗","👠","👒","💄","💅","💇","🪞","👜","👛","🧥","👟","🧢","💍","💎","🕶️","🧣","👔"] },
    { label: "Olahraga",     emojis: ["🏋️","⚽","🏀","🎾","🏊","🚴","⛳","🤸","🏌️","🏸","🤽","🧗","🥊","🛹","🏄","⛷️","🤾"] },
    { label: "Travel",       emojis: ["🏖️","🏔️","⛺","🗺️","🧳","🌍","🏕️","🗼","🏯","🌋","🎑","🌅","🏝️"] },
    { label: "Hewan",        emojis: ["🐾","🐶","🐱","🐠","🐰","🐦","🦮","🐹","🐢","🦜","🐠","🐇"] },
    { label: "Lainnya",      emojis: ["🌟","⚡","🔧","🚀","🌿","🎁","🏪","🏦","🌸","🔑","📱","🖥️","🌈","🎀","💌","🧿","☀️","🌙","❄️","🔥","🎗️"] },
];
const COLOR_OPTIONS = ["#839B7A","#46634E","#C87D55","#D9A74A","#4FC3F7","#14b8a6","#f97316","#ff716c","#ec4899","#a855f7","#6366f1","#7D513B"];

/* ─── sub-components ─── */
const SummaryCard = ({ label, value, sub, borderColor, valueStyle }) => (
    <div style={{ background: "var(--glass-1)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid var(--glass-border)", borderRadius: 20, padding: "22px 24px", boxShadow: "var(--glass-highlight), 0 2px 10px rgba(0,0,0,.08)", borderLeft: `4px solid ${borderColor}`, position: "relative", overflow: "hidden" }}>
        <div style={{ fontSize: 10, fontWeight: 800, color: "var(--color-subtle)", textTransform: "uppercase", letterSpacing: 1.6, marginBottom: 8 }}>{label}</div>
        <div className="num-tight" style={{ fontSize: "clamp(22px, 3vw, 28px)", fontWeight: 900, margin: 0, lineHeight: 1, letterSpacing: "-.03em", ...valueStyle }}>{value}</div>
        <div className="num-tight mono" style={{ fontSize: 11, color: "var(--color-muted)", marginTop: 6 }}>{sub}</div>
    </div>
);

/* ─── main ─── */
const KategoriView = ({ transactions = [], customCategories, allCategoriesFromApi = [], onAddCategory, onEditCategory, onDeleteCategory, onViewCategory }) => {
    const { t } = useLanguage();

    /* Terjemahkan nama kategori default; custom tetap pakai nama aslinya */
    const DEFAULT_SET = useMemo(() => new Set(Object.keys(categoryIcons).map(k => k.toLowerCase())), []);
    const tCat = (name, isDefault) => { if (!isDefault) return name; const k = "cat.name." + name; const v = t(k); return v === k ? name : v; };

    const [showModal,     setShowModal]     = useState(false);
    const [editTarget,    setEditTarget]    = useState(null);
    const [form,          setForm]          = useState({ name: "", icon: "📦", type: "expense", color: "#839B7A" });
    const [confirmDelete, setConfirmDelete] = useState(null);
    const [filterType,    setFilterType]    = useState("all");  // all | expense | income
    const [search,        setSearch]        = useState("");
    const [hoveredId,     setHoveredId]     = useState(null);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState("");
    const dialogRef = useRef(null);

    useEffect(() => {
        if (!showModal) return;
        const dialog = dialogRef.current;
        const viewport = window.visualViewport;
        const fitViewport = () => {
            dialog.style.setProperty("--category-viewport-height", `${viewport.height}px`);
            dialog.style.setProperty("--category-viewport-top", `${viewport.offsetTop}px`);
        };
        if (viewport) {
            fitViewport();
            viewport.addEventListener("resize", fitViewport);
            viewport.addEventListener("scroll", fitViewport);
        }
        dialog.showModal();
        return () => {
            viewport?.removeEventListener("resize", fitViewport);
            viewport?.removeEventListener("scroll", fitViewport);
            dialog.close();
        };
    }, [showModal]);

    /* ── Hitung expenseTotals & incomeTotals BULAN INI saja ── */
    const now = new Date();
    const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthLabel = now.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
    const monthTxs = transactions.filter(tx => tx.date?.startsWith(currentYM));

    const { expenseTotals, incomeTotals } = useMemo(() => {
        const exp = {};
        const inc = {};
        monthTxs.forEach(tx => {
            if (!tx.category || tx.category === "Piutang") return;
            if (tx.type === "expense") {
                exp[tx.category] = (exp[tx.category] || 0) + tx.amount;
            } else if (tx.type === "income") {
                inc[tx.category] = (inc[tx.category] || 0) + tx.amount;
            }
        });
        return { expenseTotals: exp, incomeTotals: inc };
    }, [monthTxs]);

    /* ── build category list dari DB (allCategoriesFromApi) dengan fallback ── */
    const allCats = useMemo(() => {
        if (allCategoriesFromApi && allCategoriesFromApi.length > 0) {
            return allCategoriesFromApi
                .filter(c => {
                    if (!c.is_system) return true;
                    // Sembunyikan Transfer, Koreksi Saldo & Piutang dari manajemen kategori;
                    // kategori sistem pengeluaran (Tabungan & Goal, Hutang & Cicilan) tetap ditampilkan bila ada transaksi
                    if (c.system_key === "transfer" || c.system_key === "balance_adjustment" || c.system_key === "piutang") return false;
                    return (expenseTotals[c.name] || 0) > 0;
                })
                .map(c => ({
                    ...c,
                    isSystem: !!c.is_system,
                    isDefault: DEFAULT_SET.has(c.name.toLowerCase()),
                }));
        }
        const INCOME_FALLBACK = ["Gaji","Freelance","Bisnis","Investasi"];
        const defaultCats = Object.entries(categoryIcons)
            .filter(([name]) => name !== "Transfer" && name !== "Makanan" && name !== "Piutang")
            .map(([name, icon]) => ({
                id: null, name, icon,
                type: INCOME_FALLBACK.includes(name) ? "income" : name === "Lainnya" ? "both" : "expense",
                color: categoryColors[name] || "#7D513B",
                isDefault: true,
                isSystem: false,
            }));
        return [
            ...defaultCats,
            ...(customCategories || []).map(c => ({ ...c, isDefault: false, isSystem: false })),
        ];
    }, [allCategoriesFromApi, customCategories, expenseTotals, DEFAULT_SET]);

    const expenseCats = useMemo(() => allCats.filter(c => c.type !== "income"), [allCats]);
    const incomeCats  = useMemo(() => allCats.filter(c => !c.isSystem && c.type !== "expense"), [allCats]);

    const getCatAmt = (c) => {
        if (filterType === "income") return incomeTotals[c.name] || 0;
        if (filterType === "expense") return expenseTotals[c.name] || 0;
        if (c.type === "income") return incomeTotals[c.name] || 0;
        if (c.type === "expense") return expenseTotals[c.name] || 0;
        return (expenseTotals[c.name] || 0) + (incomeTotals[c.name] || 0);
    };

    /* ── totals for summary ── */
    const totalExpenseAmt = Object.values(expenseTotals).reduce((s, v) => s + v, 0);
    const totalIncomeAmt  = Object.values(incomeTotals).reduce((s, v) => s + v, 0);

    /* ── filtered display list ── */
    const displayCats = useMemo(() => {
        let list = filterType === "expense" ? expenseCats
                 : filterType === "income"  ? incomeCats
                 : allCats;
        if (search) {
            const q = search.toLowerCase();
            list = list.filter(c =>
                c.name.toLowerCase().includes(q) ||
                tCat(c.name, c.isDefault).toLowerCase().includes(q)
            );
        }
        // sort: by amount desc, then alphabetical
        return [...list].sort((a, b) => getCatAmt(b) - getCatAmt(a));
    }, [filterType, search, allCats, expenseCats, incomeCats, expenseTotals, incomeTotals]);

    /* ── modal handlers ── */
    const openAdd = (event) => {
        event.currentTarget.focus({ preventScroll: true });
        setSaveError("");
        setEditTarget(null);
        setForm({ name: "", icon: "📦", type: "expense", color: "#839B7A" });
        setShowModal(true);
    };
    const openEdit = (event, cat) => {
        event.currentTarget.focus({ preventScroll: true });
        setSaveError("");
        setEditTarget(cat);
        setForm({ name: cat.name, icon: cat.icon, type: cat.type, color: cat.color });
        setShowModal(true);
    };
    const dismissForm = () => {
        dialogRef.current.close();
        setShowModal(false);
    };
    const closeForm = () => {
        if (!isSaving) dismissForm();
    };
    const handleSubmit = async (event) => {
        event.preventDefault();
        if (isSaving || !form.name.trim()) return;
        setIsSaving(true);
        setSaveError("");
        try {
            if (editTarget) {
                await onEditCategory(editTarget.id, form);
            } else {
                await onAddCategory(form);
                setSearch("");
                setFilterType("all");
            }
            dismissForm();
        } catch (error) {
            setSaveError(error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const TYPE_TABS = [
        { id: "all",     label: t("tx.all") || "Semua",       count: allCats.length     },
        { id: "expense", label: t("cat.expense") || "Pengeluaran", count: expenseCats.length },
        { id: "income",  label: t("cat.income") || "Pemasukan",   count: incomeCats.length  },
    ];

    return (
        <div style={{ animation: "fadeIn .4s", display: "flex", flexDirection: "column", gap: 22 }}>

            {/* ── Confirm Delete ── */}
            {confirmDelete && (
                <div onClick={() => setConfirmDelete(null)} style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(0,0,0,.7)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
                    <div onClick={e => e.stopPropagation()} style={{ background: "var(--bg-deep)", border: "1px solid rgba(255,113,108,.2)", borderRadius: 20, padding: 28, width: "100%", maxWidth: 360, textAlign: "center" }}>
                        <div style={{ fontSize: 40, marginBottom: 12 }}>{confirmDelete.icon}</div>
                        <h3 style={{ color: "var(--color-text)", fontWeight: 700, fontSize: 16, margin: "0 0 8px" }}>{t("cat.deleteConfirm")}</h3>
                        <p style={{ color: "var(--color-subtle)", fontSize: 13, margin: "0 0 24px" }}>
                            <strong style={{ color: "#ff716c" }}>{confirmDelete.name}</strong> — {t("cat.deleteMsg")}
                        </p>
                        <div style={{ display: "flex", gap: 10 }}>
                            <button onClick={() => setConfirmDelete(null)} style={{ flex: 1, padding: 11, borderRadius: 10, border: "1px solid var(--color-border-soft)", background: "transparent", color: "var(--color-muted)", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{t("common.cancel")}</button>
                            <button onClick={() => { onDeleteCategory(confirmDelete.id); setConfirmDelete(null); }} style={{ flex: 1, padding: 11, borderRadius: 10, border: "none", background: "linear-gradient(135deg,#ff716c,#e04f4f)", color: "var(--color-text)", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{t("common.delete")}</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Add/Edit Modal ── */}
            {showModal && (
                <dialog ref={dialogRef} className="category-dialog" aria-labelledby="category-dialog-title"
                    onCancel={(event) => { event.preventDefault(); closeForm(); }}
                    onClick={(event) => { if (event.target === event.currentTarget) closeForm(); }}>
                    <form className="category-dialog__form" onSubmit={handleSubmit} aria-busy={isSaving}>
                        <div className="category-dialog__header">
                            <h3 id="category-dialog-title" style={{ color: "var(--color-text)", fontWeight: 700, fontSize: 17, margin: 0 }}>
                                {editTarget ? t("cat.editTitle") : t("cat.addTitle")}
                            </h3>
                            <button type="button" aria-label={t("common.close")} onClick={closeForm}
                                disabled={isSaving} className="category-dialog__close">✕</button>
                        </div>

                        <div className="category-dialog__body">
                            <fieldset disabled={isSaving}>
                                {/* Preview */}
                                <div style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--bg-surface-low)", border: "1px solid var(--color-border-soft)", borderRadius: 12, padding: 14, marginBottom: 20 }}>
                                    <div style={{ width: 44, height: 44, borderRadius: 12, background: form.color + "20", border: `1px solid ${form.color}44`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{form.icon}</div>
                                    <div>
                                        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text)", overflowWrap: "anywhere" }}>{form.name || t("cat.namePlaceholder")}</div>
                                        <div style={{ fontSize: 11, color: "var(--color-subtle)" }}>{form.type === "expense" ? t("cat.expense") : form.type === "income" ? t("cat.income") : t("cat.typeBoth")}</div>
                                    </div>
                                </div>

                                <label htmlFor="category-dialog-name" style={{ fontSize: 11, fontWeight: 600, color: "var(--color-muted)", display: "block", marginBottom: 6 }}>{t("cat.nameLabel")}</label>
                                <input id="category-dialog-name" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder={t("cat.namePlaceholder")} maxLength={30}
                                    style={{ width: "100%", padding: "10px 14px", background: "var(--color-border-soft)", border: "1px solid var(--color-border-soft)", borderRadius: 10, color: "var(--color-text)", fontSize: 16, fontFamily: "inherit", marginBottom: 16, boxSizing: "border-box" }} />

                                <label style={{ fontSize: 11, fontWeight: 600, color: "var(--color-muted)", display: "block", marginBottom: 8 }}>{t("cat.typeLabel")}</label>
                                <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
                                    {[{ v: "expense", l: t("cat.expense"), c: "#ff716c" }, { v: "income", l: t("cat.income"), c: "var(--color-primary)" }, { v: "both", l: t("cat.typeBoth"), c: "#a78bfa" }].map(tp => (
                                        <button type="button" key={tp.v} aria-pressed={form.type === tp.v} onClick={() => setForm(p => ({ ...p, type: tp.v }))}
                                            style={{ flex: 1, padding: "8px 4px", borderRadius: 9, border: `1px solid ${form.type === tp.v ? tp.c + "55" : "var(--color-border-soft)"}`, background: form.type === tp.v ? tp.c + "15" : "transparent", color: form.type === tp.v ? tp.c : "var(--color-subtle)", fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                                            {tp.l}
                                        </button>
                                    ))}
                                </div>

                                <label style={{ fontSize: 11, fontWeight: 600, color: "var(--color-muted)", display: "block", marginBottom: 8 }}>{t("cat.iconLabel")}</label>
                                <div className="category-dialog__icons">
                                    {EMOJI_GROUPS.map(group => (
                                        <div key={group.label} style={{ marginBottom: 10 }}>
                                            <div style={{ fontSize: 9, fontWeight: 700, color: "var(--color-subtle)", letterSpacing: 1, marginBottom: 5, textTransform: "uppercase" }}>
                                                {group.label}
                                            </div>
                                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                                                {group.emojis.map(e => (
                                                    <button type="button" key={e} aria-pressed={form.icon === e} onClick={() => setForm(p => ({ ...p, icon: e }))}
                                                        style={{ width: 34, height: 34, borderRadius: 8, border: `1px solid ${form.icon === e ? "rgba(131,155,122,.45)" : "var(--color-border-soft)"}`, background: form.icon === e ? "rgba(131,155,122,.15)" : "transparent", fontSize: 17, cursor: "pointer", flexShrink: 0 }}>
                                                        {e}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <label style={{ fontSize: 11, fontWeight: 600, color: "var(--color-muted)", display: "block", marginBottom: 8 }}>{t("cat.colorLabel")}</label>
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                    {COLOR_OPTIONS.map(c => (
                                        <button type="button" key={c} aria-label={`${t("cat.colorLabel")} ${c}`} aria-pressed={form.color === c} onClick={() => setForm(p => ({ ...p, color: c }))}
                                            style={{ width: 28, height: 28, borderRadius: "50%", background: c, border: `3px solid ${form.color === c ? "#fff" : "transparent"}`, cursor: "pointer", transition: "border .15s" }} />
                                    ))}
                                </div>
                            </fieldset>
                        </div>
                        <div className="category-dialog__footer">
                            {saveError && <p className="category-dialog__error" role="alert">{saveError}</p>}
                            <button type="submit" className="category-dialog__submit" disabled={isSaving || !form.name.trim()}>
                                {editTarget ? t("cat.submitEdit") : t("cat.submitAdd")}
                            </button>
                        </div>
                    </form>
                </dialog>
            )}

            {/* ── Page Header ── */}
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 24 }}>
                <div>
                    <div style={{ fontSize: 10, fontWeight: 800, color: "var(--color-subtle)", textTransform: "uppercase", letterSpacing: 1.8, marginBottom: 8 }}>
                        KATEGORI
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <h1 style={{ fontSize: "clamp(22px, 3vw, 32px)", fontWeight: 800, color: "var(--color-text)", margin: 0, letterSpacing: "-.025em" }}>
                            {t("cat.title")}
                        </h1>
                        <span className="chip chip-mint">📅 {monthLabel}</span>
                    </div>
                    <p style={{ fontSize: 13, color: "var(--color-muted)", marginTop: 6 }}>
                        {t("cat.subtitle") || "Atur kategori pengeluaran dan pemasukan Anda."}
                    </p>
                </div>
                <button onClick={openAdd} className="btn-primary" style={{ padding: "10px 22px", minHeight: 42, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 6 }}>
                    + {t("cat.addNew")?.replace("+ ", "") || "Kategori Baru"}
                </button>
            </div>

            {/* ── Summary Cards ── */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 14 }}>
                <SummaryCard label={t("cat.totalCats") || "Total Kategori"} value={allCats.length} sub={`${(customCategories||[]).length} ${t("cat.custom") || "kustom"}`} borderColor="var(--color-primary)" valueStyle={{ color: "var(--color-primary)" }} />
                <SummaryCard label={t("cat.expense") || "Pengeluaran"} value={expenseCats.length} sub={fmtRp(totalExpenseAmt)} borderColor="#ff716c" valueStyle={{ color: "#ff716c" }} />
                <SummaryCard label={t("cat.income") || "Pemasukan"} value={incomeCats.length} sub={fmtRp(totalIncomeAmt)} borderColor="#a78bfa" valueStyle={{ color: "#a78bfa" }} />
            </div>

            {/* ── Filter Bar ── */}
            <div style={{ background: "var(--glass-1)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", border: "1px solid var(--glass-border)", borderRadius: 16, padding: "12px 14px", boxShadow: "var(--glass-highlight)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                {/* Type tabs */}
                <div style={{ display: "flex", background: "var(--bg-surface-low)", borderRadius: 10, padding: 4, gap: 2, overflowX: "auto", maxWidth: "100%", scrollSnapType: "x mandatory" }}>
                    {TYPE_TABS.map(tab => {
                        const isActive = filterType === tab.id;
                        return (
                            <button key={tab.id} onClick={() => setFilterType(tab.id)} style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: isActive ? "var(--color-primary)" : "transparent", color: isActive ? "var(--color-on-primary)" : "var(--color-muted)", fontSize: 12, fontWeight: isActive ? 700 : 500, cursor: "pointer", fontFamily: "inherit", transition: "all .15s", display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", minHeight: 36, scrollSnapAlign: "start" }}>
                                {tab.label}
                                <span style={{ fontSize: 10, background: isActive ? "rgba(0,94,68,.2)" : "rgba(255,255,255,.07)", borderRadius: 99, padding: "1px 6px", fontWeight: 700 }}>{tab.count}</span>
                            </button>
                        );
                    })}
                </div>
                {/* Search */}
                <div style={{ position: "relative", flex: "1 1 160px", minWidth: "min(60vw, 160px)" }}>
                    <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, opacity: .4, pointerEvents: "none" }}>🔍</span>
                    <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("cat.search") || "Cari kategori..."}
                        style={{ background: "var(--bg-surface-low)", border: "1px solid var(--color-border)", borderRadius: 10, color: "var(--color-text)", fontSize: 12, fontFamily: "inherit", padding: "10px 12px 10px 28px", outline: "none", width: "100%", boxSizing: "border-box", minHeight: 42 }} />
                </div>
            </div>

            {/* ── Category Grid ── */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 180px), 1fr))", gap: 14 }}>
                {displayCats.map((c) => {
                    const amt      = getCatAmt(c);
                    const total    = filterType === "income" ? totalIncomeAmt : c.type === "income" ? totalIncomeAmt : totalExpenseAmt;
                    const pct      = total > 0 ? Math.min((amt / total) * 100, 100) : 0;
                    const color    = c.color || "var(--color-subtle)";
                    const isHov    = hoveredId === (c.id || c.name);
                    const isCustom = !c.isDefault && !c.isSystem;
                    const canEdit  = !c.isSystem && !!c.id;

                    return (
                        <div key={c.id || c.name}
                            onMouseEnter={() => setHoveredId(c.id || c.name)}
                            onMouseLeave={() => setHoveredId(null)}
                            onClick={() => amt > 0 && onViewCategory?.(c.name)}
                            style={{
                                background: "var(--glass-1)",
                                backdropFilter: "var(--glass-blur)",
                                WebkitBackdropFilter: "var(--glass-blur)",
                                border: `1px solid ${isHov ? color + "45" : "var(--glass-border)"}`,
                                borderRadius: 18, padding: "18px 18px 14px",
                                display: "flex", flexDirection: "column", gap: 10,
                                transition: "border-color .2s, box-shadow .2s, transform .2s",
                                transform: isHov ? "translateY(-2px)" : "translateY(0)",
                                boxShadow: isHov ? `var(--glass-highlight), 0 8px 28px ${color}22` : "var(--glass-highlight), 0 2px 10px rgba(0,0,0,.04)",
                                position: "relative",
                                overflow: "hidden",
                                cursor: amt > 0 ? "pointer" : "default",
                            }}
                        >
                            {/* Top: icon + badges */}
                            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
                                <div style={{ width: 48, height: 48, borderRadius: 14, background: color + "18", border: `1px solid ${color}30`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>
                                    {c.icon}
                                </div>
                                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                    {canEdit && isHov && (
                                        <>
                                            <button onClick={(e) => { e.stopPropagation(); openEdit(e, c); }} title="Edit kategori" style={{ width: 28, height: 28, borderRadius: 7, border: "none", background: "rgba(131,155,122,.12)", color: "var(--color-primary)", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>✏️</button>
                                            <button onClick={(e) => { e.stopPropagation(); setConfirmDelete(c); }} title="Hapus kategori" style={{ width: 28, height: 28, borderRadius: 7, border: "none", background: "rgba(255,113,108,.1)", color: "#ff716c", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>🗑️</button>
                                        </>
                                    )}
                                    {(!canEdit || !isHov) && c.isSystem && (
                                        <span style={{ fontSize: 8, fontWeight: 700, color: "#4FC3F7", background: "rgba(79,195,247,.12)", padding: "2px 6px", borderRadius: 4, letterSpacing: 0.8 }}>SISTEM</span>
                                    )}
                                    {(!canEdit || !isHov) && isCustom && (
                                        <span style={{ fontSize: 8, fontWeight: 700, color: "#a78bfa", background: "rgba(167,139,250,.12)", padding: "2px 6px", borderRadius: 4, letterSpacing: 0.8 }}>KUSTOM</span>
                                    )}
                                    {(!canEdit || !isHov) && !c.isSystem && !isCustom && (
                                        <span style={{ fontSize: 8, fontWeight: 700, color: "#48474f", background: "var(--color-border-soft)", padding: "2px 6px", borderRadius: 4, letterSpacing: 0.8 }}>DEFAULT</span>
                                    )}
                                </div>
                            </div>

                            {/* Name */}
                            <div>
                                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tCat(c.name, c.isDefault)}</div>
                                <div className={amt > 0 ? "num-tight mono" : ""} style={{ fontSize: 11, color: amt > 0 ? color : "var(--color-subtle)", marginTop: 2, fontWeight: amt > 0 ? 700 : 400, letterSpacing: amt > 0 ? "-.01em" : "normal" }}>
                                    {amt > 0 ? fmtRp(amt) : t("cat.noTx") || "Belum ada transaksi"}
                                </div>
                            </div>

                            {/* Progress bar */}
                            {amt > 0 && (
                                <div>
                                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                                        <span style={{ fontSize: 9, color: "var(--color-muted)" }}>{t("cat.ofTotal") || "dari total"}</span>
                                        <span style={{ fontSize: 9, fontWeight: 700, color }}>
                                            {filterType === "all"
                                                ? (totalExpenseAmt + totalIncomeAmt) > 0
                                                    ? Math.round((amt / (totalExpenseAmt + totalIncomeAmt)) * 100) + "%"
                                                    : "0%"
                                                : Math.round(pct) + "%"
                                            }
                                        </span>
                                    </div>
                                    <div style={{ height: 4, borderRadius: 99, background: "var(--color-border-soft)" }}>
                                        <div style={{
                                            height: "100%", borderRadius: 99,
                                            background: color,
                                            width: filterType === "all"
                                                ? (totalExpenseAmt + totalIncomeAmt) > 0
                                                    ? `${Math.min((amt / (totalExpenseAmt + totalIncomeAmt)) * 100, 100)}%`
                                                    : "0%"
                                                : `${pct}%`,
                                            transition: "width .8s",
                                        }} />
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}

                {/* ── Add Category Card ── */}
                <div onClick={openAdd}
                    style={{ minHeight: 160, borderRadius: 16, border: "2px dashed rgba(131,155,122,.2)", background: "transparent", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", cursor: "pointer", gap: 8, transition: "border-color .2s, background .2s" }}
                    onMouseOver={e => { e.currentTarget.style.borderColor = "rgba(131,155,122,.45)"; e.currentTarget.style.background = "rgba(131,155,122,.03)"; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = "rgba(131,155,122,.2)"; e.currentTarget.style.background = "transparent"; }}
                >
                    <div style={{ width: 44, height: 44, borderRadius: "50%", background: "rgba(131,155,122,.1)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, color: "var(--color-primary)" }}>+</div>
                    <span style={{ fontSize: 12, fontWeight: 600, color: "var(--color-primary)" }}>{t("cat.addNew") || "+ Kategori Baru"}</span>
                </div>
            </div>

            {/* ── Empty state ── */}
            {displayCats.length === 0 && search && (
                <div style={{ textAlign: "center", padding: "40px 20px", color: "var(--color-subtle)" }}>
                    <div style={{ fontSize: 40, marginBottom: 12, opacity: .4 }}>🔍</div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text)", marginBottom: 6 }}>Tidak ada hasil</div>
                    <div style={{ fontSize: 12, color: "var(--color-muted)" }}>Tidak ada kategori yang cocok dengan "<strong>{search}</strong>"</div>
                </div>
            )}

        </div>
    );
};

export default KategoriView;
