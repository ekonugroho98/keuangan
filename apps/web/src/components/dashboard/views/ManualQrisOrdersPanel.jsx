import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../../../api/client";
import { formatIdr } from "@karaya/shared/pricing";

export default function ManualQrisOrdersPanel({ showToast }) {
    const queryClient = useQueryClient();
    const [householdChoice, setHouseholdChoice] = useState({});
    const [busyId, setBusyId] = useState("");
    const ordersQuery = useQuery({
        queryKey: ["admin-manual-qris-orders"],
        queryFn: async () => unwrap(await api.GET("/v1/admin/manual-qris-orders")),
        refetchInterval: 30_000,
    });
    const orders = ordersQuery.data || [];

    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["admin-manual-qris-orders"] }),
            queryClient.invalidateQueries({ queryKey: ["admin-overview"] }),
            queryClient.invalidateQueries({ queryKey: ["admin-households"] }),
            queryClient.invalidateQueries({ queryKey: ["household-current"] }),
            queryClient.invalidateQueries({ queryKey: ["manual-qris-orders-mine"] }),
        ]);
    };

    const approve = async (order) => {
        const candidates = order.matching_households || [];
        const householdId = householdChoice[order.id] || (candidates.length === 1 ? candidates[0].id : "");
        if (!householdId) {
            showToast?.("Pilih household dengan email yang cocok sebelum menyetujui order.");
            return;
        }
        setBusyId(order.id);
        try {
            const response = await api.POST("/v1/admin/manual-qris-orders/{id}/approve", {
                params: { path: { id: order.id } },
                body: { household_id: householdId },
            });
            const result = unwrap(response);
            showToast?.(result.idempotent ? "Order ini sudah pernah disetujui; masa aktif tidak ditambah lagi." : "Pembayaran disetujui dan paket diaktifkan.", "success");
            await refresh();
        } catch (err) {
            showToast?.(`Gagal menyetujui order: ${err.message}`);
        } finally {
            setBusyId("");
        }
    };

    const reject = async (order) => {
        const reason = window.prompt("Alasan penolakan (opsional):", "") || "";
        setBusyId(order.id);
        try {
            unwrap(await api.POST("/v1/admin/manual-qris-orders/{id}/reject", {
                params: { path: { id: order.id } },
                body: { reason },
            }));
            showToast?.("Order ditolak.", "success");
            await refresh();
        } catch (err) {
            showToast?.(`Gagal menolak order: ${err.message}`);
        } finally {
            setBusyId("");
        }
    };

    return (
        <section className="bento" style={{ padding: 18 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                <div>
                    <h3 style={{ margin: 0, fontSize: 17 }}>Order QRIS masuk</h3>
                    <p style={{ margin: "4px 0 0", color: "var(--color-muted)", fontSize: 12 }}>Cocokkan nominal dan invoice dengan mutasi QRIS ShopeePay sebelum menyetujui.</p>
                </div>
                <button type="button" className="btn-ghost" style={{ padding: "7px 10px", fontSize: 12 }} onClick={() => ordersQuery.refetch()}>Muat ulang</button>
            </div>
            {ordersQuery.isLoading && <p style={{ color: "var(--color-muted)" }}>Memuat order...</p>}
            {ordersQuery.isError && <p style={{ color: "var(--color-expense, #b83b2a)" }}>{ordersQuery.error?.message || "Order QRIS gagal dimuat."}</p>}
            {!ordersQuery.isLoading && !ordersQuery.isError && orders.length === 0 && <p style={{ color: "var(--color-muted)", fontSize: 13 }}>Belum ada order QRIS.</p>}
            <div style={{ display: "grid", gap: 10 }}>
                {orders.map((order) => {
                    const candidates = order.matching_households || [];
                    const selected = householdChoice[order.id] || (candidates.length === 1 ? candidates[0].id : "");
                    const canReview = order.status === "menunggu_verifikasi";
                    return (
                        <article key={order.id} style={{ border: "1px solid var(--color-border-soft)", borderRadius: 13, padding: 14, display: "grid", gap: 10 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                                <div>
                                    <strong style={{ fontSize: 14 }}>{order.plan_name} · {formatIdr(order.amount_idr)}</strong>
                                    <div style={{ color: "var(--color-muted)", fontSize: 12, marginTop: 3 }}>{order.invoice_id} · {order.duration_days} hari · {order.status}</div>
                                    <div style={{ fontSize: 12, marginTop: 6 }}>{order.buyer_name} · {order.buyer_email} · {order.buyer_contact}</div>
                                    {order.payment_reported_at && <div style={{ fontSize: 11, color: "var(--color-muted)", marginTop: 3 }}>Dikonfirmasi pembeli: {new Date(order.payment_reported_at).toLocaleString("id-ID")}</div>}
                                    {order.reviewed_at && <div style={{ fontSize: 11, color: "var(--color-muted)", marginTop: 3 }}>Direview: {new Date(order.reviewed_at).toLocaleString("id-ID")} · {order.reviewed_by || "admin"}</div>}
                                    {order.active_until && <div style={{ fontSize: 11, color: "var(--color-muted)", marginTop: 3 }}>Paket aktif sampai {new Date(order.active_until).toLocaleString("id-ID")}</div>}
                                    {order.reviewer_note && <div style={{ fontSize: 12, marginTop: 4 }}>Catatan: {order.reviewer_note}</div>}
                                </div>
                                {canReview && (
                                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                                        <select value={selected} onChange={(e) => setHouseholdChoice((prev) => ({ ...prev, [order.id]: e.target.value }))} aria-label="Pilih keluarga berdasarkan email pembeli" style={{ padding: "8px 10px", borderRadius: 9, border: "1px solid var(--color-border)", background: "var(--bg-surface-low)", color: "var(--color-text)", minWidth: 200 }}>
                                            <option value="">Pilih keluarga yang cocok</option>
                                            {candidates.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.plan_tier}</option>)}
                                        </select>
                                        <button type="button" className="btn-primary" disabled={!selected || busyId === order.id} onClick={() => approve(order)} style={{ padding: "8px 12px" }}>{busyId === order.id ? "Memproses..." : "Setujui & aktifkan"}</button>
                                        <button type="button" className="btn-ghost" disabled={busyId === order.id} onClick={() => reject(order)} style={{ padding: "8px 12px" }}>Tolak</button>
                                    </div>
                                )}
                                {canReview && candidates.length === 0 && <div style={{ color: "var(--color-expense, #b83b2a)", fontSize: 12 }}>Belum ada household dengan email anggota yang cocok; minta pembeli masuk dengan email ini sebelum aktivasi.</div>}
                            </div>
                        </article>
                    );
                })}
            </div>
        </section>
    );
}
