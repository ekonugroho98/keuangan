import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../../api/client";
import { useHouseholdInfo } from "../../../hooks/useHouseholdInfo";
import { PAID_PLAN_CATALOG, formatIdr } from "@karaya/shared/pricing";

const ORDER_STATUS = {
    menunggu_pembayaran: "Menunggu pembayaran",
    menunggu_verifikasi: "Menunggu verifikasi admin",
    disetujui: "Disetujui",
    ditolak: "Ditolak",
};

export default function PaketView() {
    const { household, householdLoading } = useHouseholdInfo();
    const ordersQuery = useQuery({
        queryKey: ["manual-qris-orders-mine"],
        queryFn: async () => unwrap(await api.GET("/v1/orders/account/mine")),
        enabled: !!household,
    });
    const plan = household?.plan;

    return (
        <div style={{ display: "grid", gap: 16, maxWidth: 960 }}>
            <section className="bento-hero" style={{ padding: 22 }}>
                <div style={{ fontSize: 11, color: "var(--color-primary)", fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase" }}>Paket & Langganan</div>
                <h2 style={{ margin: "6px 0 8px", fontSize: 22 }}>Paket keluarga Anda</h2>
                {householdLoading ? <p style={{ margin: 0, color: "var(--color-muted)" }}>Memuat status paket...</p> : (
                    <>
                        <p style={{ margin: 0, color: "var(--color-text)", fontWeight: 700 }}>
                            {plan?.effective_tier === "lifetime" ? "Lifetime · aktif selamanya" :
                                plan?.is_active ? `${plan.tier === "pro" ? "Pro" : "Aktif"} · aktif` : "Paket gratis"}
                        </p>
                        {plan?.expires_at && <p style={{ margin: "5px 0 0", color: "var(--color-muted)", fontSize: 13 }}>Berlaku sampai {new Date(plan.expires_at).toLocaleDateString("id-ID", { dateStyle: "long" })}.</p>}
                    </>
                )}
                <a href="https://keluargaberkembang.com/#paket" target="_blank" rel="noreferrer" className="btn-primary" style={{ display: "inline-flex", marginTop: 14, padding: "10px 15px", textDecoration: "none" }}>
                    Upgrade atau perpanjang paket
                </a>
            </section>

            <section className="bento" style={{ padding: 20 }}>
                <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Cara aktivasi</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
                    {[
                        ["1", "Daftar atau masuk", "Gunakan email yang sama dengan email pesanan."],
                        ["2", "Bayar lewat QRIS", "Pilih paket, scan QRIS sesuai nominal, lalu tandai sudah bayar."],
                        ["3", "Admin verifikasi", "Paket aktif setelah pembayaran disetujui. Untuk Paket Lengkap, admin membuat dan mengoordinasikan grup WhatsApp setelah verifikasi; waktunya mengikuti proses verifikasi dan koordinasi."],
                    ].map(([n, title, body]) => (
                        <div key={n} style={{ padding: 13, borderRadius: 12, background: "var(--bg-surface-low)", border: "1px solid var(--color-border-soft)" }}>
                            <div style={{ color: "var(--color-primary)", fontSize: 11, fontWeight: 800, marginBottom: 5 }}>LANGKAH {n}</div>
                            <strong style={{ display: "block", fontSize: 13, marginBottom: 4 }}>{title}</strong>
                            <span style={{ color: "var(--color-muted)", fontSize: 12, lineHeight: 1.5 }}>{body}</span>
                        </div>
                    ))}
                </div>
            </section>

            <section className="bento" style={{ padding: 20 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
                    <h3 style={{ fontSize: 16, margin: 0 }}>Status pesanan</h3>
                    <button type="button" onClick={() => ordersQuery.refetch()} className="btn-ghost" style={{ padding: "7px 10px", fontSize: 12 }}>Muat ulang</button>
                </div>
                {ordersQuery.isLoading ? <p style={{ color: "var(--color-muted)" }}>Memuat pesanan...</p> : null}
                {ordersQuery.isError ? <p style={{ color: "var(--color-expense, #b83b2a)" }}>{ordersQuery.error?.message || "Pesanan belum bisa dimuat."}</p> : null}
                {!ordersQuery.isLoading && !ordersQuery.isError && (ordersQuery.data || []).length === 0 ? (
                    <p style={{ color: "var(--color-muted)", fontSize: 13, margin: 0 }}>Belum ada order yang terhubung ke email akun ini.</p>
                ) : null}
                <div style={{ display: "grid", gap: 9 }}>
                    {(ordersQuery.data || []).map((order) => (
                        <article key={order.id} style={{ border: "1px solid var(--color-border-soft)", borderRadius: 12, padding: 13, display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "center" }}>
                            <div>
                                <strong style={{ display: "block", fontSize: 13 }}>{order.plan_name}</strong>
                                <span style={{ color: "var(--color-muted)", fontSize: 11 }}>{order.invoice_id} · {order.duration_days} hari</span>
                                {order.reviewer_note && <div style={{ color: "var(--color-muted)", fontSize: 12, marginTop: 4 }}>{order.reviewer_note}</div>}
                                {order.active_until && <div style={{ color: "var(--color-muted)", fontSize: 12, marginTop: 4 }}>Aktif sampai {new Date(order.active_until).toLocaleDateString("id-ID", { dateStyle: "long" })}</div>}
                            </div>
                            <div style={{ textAlign: "right" }}>
                                <strong style={{ display: "block", color: "var(--color-primary)" }}>{formatIdr(order.amount_idr)}</strong>
                                <span style={{ fontSize: 11, color: "var(--color-muted)" }}>{ORDER_STATUS[order.status] || order.status}</span>
                            </div>
                        </article>
                    ))}
                </div>
            </section>

            <section style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
                {Object.values(PAID_PLAN_CATALOG).map((item) => (
                    <div key={item.code} className="bento" style={{ padding: 14 }}>
                        <strong style={{ display: "block", fontSize: 13 }}>{item.name}</strong>
                        <span style={{ color: "var(--color-primary)", fontWeight: 800 }}>{formatIdr(item.amountIdr)}</span>
                        <span style={{ color: "var(--color-muted)", fontSize: 11 }}> / {item.durationDays} hari</span>
                    </div>
                ))}
            </section>
        </div>
    );
}
