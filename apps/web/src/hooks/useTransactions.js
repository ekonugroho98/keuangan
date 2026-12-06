import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../api/client";
import { useHousehold } from "../auth/HouseholdProvider";
import { categoryIcons } from "../constants/categories";

function flatten(tx) {
    return {
        id: tx.id,
        type: tx.type,
        amount: tx.amount,
        date: tx.date,
        note: tx.note,
        qty: tx.qty ?? null,
        unit_price: tx.unit_price ?? null,
        discount: tx.discount ?? 0,
        normal_unit_price: tx.normal_unit_price ?? null,
        total_size_label: tx.total_size_label ?? null,
        category: tx.category?.name,
        icon: tx.category?.icon || categoryIcons[tx.category?.name] || "📦",
        beneficiary: tx.beneficiary?.name ?? null, // F-A, 10-fitur-opsional-keluarga.md §3 — null = bersama
        account_name: tx.account?.name,
        to_account_name: tx.to_account?.name,
        recorded_by: tx.recorded_by,
        receipt_url: tx.receipt_url ?? null,
        source: tx.source,
        created_at: tx.created_at,
    };
}

/**
 * Render the newest page immediately so the dashboard can open, then load older pages in a
 * separate background query. Reports still receive the full transaction history once that query
 * finishes, while initial navigation does not wait for every historical page.
 */
export function useTransactions() {
    const { activeHouseholdId } = useHousehold();
    const queryClient = useQueryClient();
    const recentQueryKey = ["transactions", activeHouseholdId, "recent"];

    const recentQuery = useQuery({
        queryKey: recentQueryKey,
        queryFn: async ({ signal }) => unwrap(
            await api.GET("/v1/transactions", { params: { query: { limit: 200 } }, signal }),
        ),
        enabled: !!activeHouseholdId,
    });

    const historyCursor = recentQuery.data?.has_more ? recentQuery.data.next_cursor : null;
    const historyQueryKey = ["transactions", activeHouseholdId, "history", historyCursor];
    const historyQuery = useQuery({
        queryKey: historyQueryKey,
        queryFn: async ({ signal }) => {
            const older = [];
            let cursor = historyCursor;
            while (cursor) {
                const page = await unwrap(
                    await api.GET("/v1/transactions", { params: { query: { limit: 200, cursor } }, signal }),
                );
                older.push(...page.data);
                cursor = page.has_more ? page.next_cursor : undefined;
            }
            return older;
        },
        enabled: !!activeHouseholdId && !!historyCursor,
        staleTime: Infinity,
        refetchInterval: false,
        refetchOnWindowFocus: false,
    });

    const recentTransactions = recentQuery.data?.data ?? [];
    const recentIds = new Set(recentTransactions.map((tx) => tx.id));
    const transactions = [
        ...recentTransactions,
        ...(historyQuery.data ?? []).filter((tx) => !recentIds.has(tx.id)),
    ].map(flatten);

    const invalidate = () => queryClient.invalidateQueries({ queryKey: ["transactions", activeHouseholdId] });
    const retryTransactions = async () => {
        await queryClient.cancelQueries({ queryKey: recentQueryKey, exact: true });
        return recentQuery.refetch();
    };
    const invalidateMoney = () => {
        invalidate();
        queryClient.invalidateQueries({ queryKey: ["accounts"] });
        queryClient.invalidateQueries({ queryKey: ["summary"] });
        queryClient.invalidateQueries({ queryKey: ["shopping"] });
        queryClient.invalidateQueries({ queryKey: ["prices"] });
    };

    const addTx = async ({ type, amount, category, note, account, date, beneficiary, receipt_url }) => {
        const result = await unwrap(
            // beneficiary HANYA dikirim kalau terisi (F-A, feature opsional) — field yang tidak
            // pernah disentuh harus tidak ada di body sama sekali, bukan string kosong, supaya
            // household yang belum mengaktifkan fitur ini tidak pernah memicu gate 400 di backend.
            await api.POST("/v1/transactions", {
                body: {
                    type,
                    amount,
                    category,
                    note,
                    account,
                    date,
                    beneficiary: beneficiary || undefined,
                    receipt_url: receipt_url || undefined,
                },
            }),
        );
        invalidateMoney();
        return { transaction: flatten(result.transaction), account: result.account };
    };

    const addMultipleTx = async (items, accountName, date, receiptUrl) => {
        const result = await unwrap(
            await api.POST("/v1/transactions/batch", {
                body: {
                    account: accountName,
                    date,
                    receipt_url: receiptUrl || undefined,
                    items: items.map((i) => ({
                        amount: i.amount,
                        qty: i.qty && Number(i.qty) > 0 ? Number(i.qty) : undefined,
                        discount: i.discount && Number(i.discount) > 0 ? Math.round(Number(i.discount)) : undefined,
                        category: i.category,
                        note: i.note,
                    })),
                },
            }),
        );
        invalidateMoney();
        return { transactions: result.transactions.map(flatten), account: result.account };
    };

    const editTx = async (id, { type, amount, category, note, account, date, beneficiary, receipt_url }) => {
        const body = {};
        if (type !== undefined) body.type = type;
        if (amount !== undefined) body.amount = amount;
        if (category !== undefined) body.category = category;
        if (note !== undefined) body.note = note;
        if (account !== undefined) body.account = account;
        if (date !== undefined) body.date = date;
        if (receipt_url !== undefined) body.receipt_url = receipt_url || null;
        // `beneficiary` key HARUS tidak ada sama sekali di objek yang dioper kalau caller tidak
        // ikut mengirimnya (household belum aktifkan F-A) — beda dari string kosong ("" = user
        // sengaja pilih "Bersama" di form, yang justru WAJIB jadi beneficiary_id:null eksplisit
        // supaya backend tahu ini "kosongkan", bukan "jangan disentuh"). Caller (Dashboard.jsx)
        // yang memutuskan: hanya spread `beneficiary` ke argumen ini kalau fitur aktif.
        if (beneficiary !== undefined) {
            if (beneficiary) body.beneficiary = beneficiary;
            else body.beneficiary_id = null;
        }
        const result = await unwrap(
            await api.PATCH("/v1/transactions/{id}", { params: { path: { id } }, body }),
        );
        invalidateMoney();
        return flatten(result);
    };

    const deleteTx = async (id) => {
        await unwrap(await api.DELETE("/v1/transactions/{id}", { params: { path: { id } } }));
        invalidateMoney();
    };

    return {
        transactions,
        transactionsLoading: recentQuery.isLoading,
        transactionsError: recentQuery.data ? null : recentQuery.error,
        refetchTransactions: retryTransactions,
        addTx,
        addMultipleTx,
        editTx,
        deleteTx,
    };
}
