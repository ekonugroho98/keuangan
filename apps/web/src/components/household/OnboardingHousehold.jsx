import { useState } from "react";
import { api, unwrap } from "../../api/client";
import { useHousehold } from "../../auth/HouseholdProvider";
import { PAID_PLAN_CATALOG, formatIdr } from "@karaya/shared/pricing";

const STEPS = ["Buat keluarga", "WhatsApp keluarga", "Pilih paket"];

export default function OnboardingHousehold({ userEmail, userFullName, isGoogleSignup = false, onLogout }) {
    const { refetchMe } = useHousehold();
    const [step, setStep] = useState(1);
    const [name, setName] = useState("Keluarga");
    const [displayName, setDisplayName] = useState(userFullName || userEmail?.split("@")[0] || "");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const createHousehold = async (event) => {
        event.preventDefault();
        if (!name.trim() || !displayName.trim() || loading) return;
        setLoading(true);
        setError("");
        try {
            await unwrap(await api.POST("/v1/households", {
                body: { name: name.trim(), timezone: "Asia/Jakarta", display_name: displayName.trim() },
            }));
            setStep(2);
        } catch (err) {
            setError(err.message || "Gagal membuat household");
        } finally {
            setLoading(false);
        }
    };

    const finishSetup = async () => {
        if (loading) return;
        setLoading(true);
        setError("");
        try {
            sessionStorage.setItem("kb_open_package_after_onboarding", "1");
            sessionStorage.removeItem("kb_google_signup_pending_user_id");
            const result = await refetchMe();
            if (result.isError) throw result.error;
        } catch (err) {
            sessionStorage.removeItem("kb_open_package_after_onboarding");
            setError(err.message || "Keluarga berhasil dibuat, tetapi dasbor belum bisa dibuka. Coba muat ulang halaman.");
        } finally {
            setLoading(false);
        }
    };

    const openPlanCatalog = (planCode) => `https://keluargaberkembang.com/?plan=${encodeURIComponent(planCode)}#paket`;

    return (
        <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20, background: "var(--bg-app)" }}>
            <main style={{ width: "100%", maxWidth: 620, background: "var(--bg-surface, #12151c)", borderRadius: 18, padding: "clamp(20px, 5vw, 32px)", border: "1px solid var(--color-border-soft, rgba(255,255,255,.08))", color: "var(--color-text, #fff)" }}>
                <div style={{ fontSize: 11, color: "var(--color-primary, #839B7A)", fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase" }}>
                    Langkah {step} dari 3
                </div>
                <h1 style={{ fontSize: 25, fontWeight: 800, margin: "7px 0 8px", fontFamily: "var(--font-display)" }}>
                    {step === 1 ? "Buat ruang keluarga" : step === 2 ? "Siapkan WhatsApp keluarga" : "Pilih paket Kelola"}
                </h1>
                <p style={{ fontSize: 13, color: "var(--color-muted, #9aa)", margin: "0 0 20px", lineHeight: 1.6 }}>
                    {isGoogleSignup && step === 1
                        ? "Akun Google Anda siap. Lengkapi nama rumah tangga untuk mulai."
                        : step === 1
                            ? "Buat ruang rumah tangga untuk mulai mencatat keuangan, belanja dapur, dan stok kulkas."
                            : step === 2
                                ? "Untuk Paket Lengkap, admin akan membuat dan mengoordinasikan grup WhatsApp setelah pembayaran diverifikasi. Tidak perlu menghubungkan nomor dulu."
                                : "Pilih paket di katalog QRIS. Sesudah bayar, status pesanan muncul di menu Paket & Langganan dan admin memeriksa pembayaran."}
                </p>

                <div aria-label="Progres onboarding" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 22 }}>
                    {STEPS.map((label, index) => {
                        const number = index + 1;
                        const active = number === step;
                        const done = number < step;
                        return (
                            <div key={label} style={{ padding: "9px 8px", borderRadius: 10, textAlign: "center", background: active || done ? "var(--color-primary-soft, rgba(131,155,122,.16))" : "var(--bg-surface-low, rgba(255,255,255,.04))", border: `1px solid ${active || done ? "var(--color-primary, #839B7A)" : "var(--color-border-soft, rgba(255,255,255,.08))"}`, color: active || done ? "var(--color-text, #fff)" : "var(--color-muted, #9aa)", fontSize: 11, fontWeight: 700 }}>
                                {done ? "✓ " : `${number}. `}{label}
                            </div>
                        );
                    })}
                </div>

                {step === 1 && (
                    <form onSubmit={createHousehold}>
                        <label style={labelStyle}>Nama panggilanmu</label>
                        <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Ayah / Bunda" style={inputStyle} required />
                        <label style={{ ...labelStyle, marginTop: 14 }}>Nama rumah tangga</label>
                        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Keluarga Harmonis" style={inputStyle} required />
                        {error && <p role="alert" style={errorStyle}>{error}</p>}
                        <button type="submit" disabled={loading} className="btn-primary" style={primaryButtonStyle}>{loading ? "Membuat..." : "Buat keluarga dan lanjut"}</button>
                    </form>
                )}

                {step === 2 && (
                    <section>
                        <div style={{ borderRadius: 12, padding: 15, background: "var(--bg-surface-low, rgba(255,255,255,.04))", border: "1px solid var(--color-border-soft, rgba(255,255,255,.08))", fontSize: 13, lineHeight: 1.65 }}>
                            <strong>Grup WhatsApp belum disambungkan.</strong> Fitur grup keluarga termasuk Paket Lengkap. Setelah pembayaran paket disetujui, admin membantu membuat dan mengoordinasikan grup. Paket lain tetap bisa dipakai lewat web dan Telegram.
                        </div>
                        {error && <p role="alert" style={errorStyle}>{error}</p>}
                        <button type="button" onClick={() => setStep(3)} className="btn-primary" style={primaryButtonStyle}>Lanjut pilih paket</button>
                        <button type="button" onClick={() => setStep(1)} className="btn-ghost" style={secondaryButtonStyle}>Kembali</button>
                    </section>
                )}

                {step === 3 && (
                    <section>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 10 }}>
                            {Object.values(PAID_PLAN_CATALOG).map((plan) => (
                                <a key={plan.code} href={openPlanCatalog(plan.code)} target="_blank" rel="noreferrer" style={{ display: "block", padding: 14, borderRadius: 12, border: "1px solid var(--color-border-soft, rgba(255,255,255,.08))", background: "var(--bg-surface-low, rgba(255,255,255,.04))", color: "inherit", textDecoration: "none" }}>
                                    <strong style={{ display: "block", fontSize: 13, lineHeight: 1.4 }}>{plan.name}</strong>
                                    <span style={{ display: "block", marginTop: 7, color: "var(--color-primary, #839B7A)", fontWeight: 800 }}>{formatIdr(plan.amountIdr)}</span>
                                    <span style={{ display: "block", color: "var(--color-muted, #9aa)", fontSize: 11, marginTop: 2 }}>{plan.durationDays} hari · buka QRIS</span>
                                </a>
                            ))}
                        </div>
                        <p style={{ color: "var(--color-muted, #9aa)", fontSize: 12, lineHeight: 1.6, margin: "14px 0 0" }}>
                            Invoice dibuat server dengan nominal katalog. Setelah pembayaran disetujui, status dan masa aktif bisa dilihat di Paket & Langganan.
                        </p>
                        {error && <p role="alert" style={errorStyle}>{error}</p>}
                        <button type="button" onClick={finishSetup} disabled={loading} className="btn-primary" style={primaryButtonStyle}>{loading ? "Menyiapkan dasbor..." : "Selesai, buka Paket & Langganan"}</button>
                        <button type="button" onClick={finishSetup} disabled={loading} className="btn-ghost" style={secondaryButtonStyle}>Pilih paket nanti</button>
                        <button type="button" onClick={() => setStep(2)} className="btn-ghost" style={secondaryButtonStyle}>Kembali</button>
                    </section>
                )}

                {onLogout && <button type="button" onClick={onLogout} style={{ width: "100%", marginTop: 12, padding: 10, border: 0, background: "transparent", color: "var(--color-muted, #9aa)", fontSize: 12, cursor: "pointer" }}>Keluar</button>}
            </main>
        </div>
    );
}

const labelStyle = { display: "block", fontSize: 12, fontWeight: 700, color: "var(--color-muted, #9aa)", marginBottom: 6 };
const inputStyle = { width: "100%", padding: "11px 12px", borderRadius: 9, border: "1px solid var(--color-border-soft, rgba(255,255,255,.12))", background: "var(--bg-surface-low, rgba(255,255,255,.04))", color: "var(--color-text, #fff)", fontSize: 14 };
const primaryButtonStyle = { width: "100%", marginTop: 16, padding: "12px 14px", borderRadius: 10 };
const secondaryButtonStyle = { width: "100%", marginTop: 9, padding: "9px 12px", fontSize: 12 };
const errorStyle = { marginTop: 12, color: "var(--color-expense, #ff716c)", fontSize: 12 };
