import { useCallback, useEffect, useState } from "react";
import { useHousehold } from "../auth/HouseholdProvider";

const DEFAULT_SCOPE = { scope: "household" };

function readScope(householdId) {
    if (!householdId || typeof window === "undefined") return DEFAULT_SCOPE;
    try {
        const saved = JSON.parse(window.localStorage.getItem(`karaya:report-scope:${householdId}`) || "null");
        if (saved?.scope === "member" && typeof saved.member === "string") return saved;
        if (saved?.scope === "account" && typeof saved.account === "string") return saved;
    } catch {
        // Ignore malformed or unavailable local storage and use the household-wide view.
    }
    return DEFAULT_SCOPE;
}

export function useReportScope() {
    const { activeHouseholdId } = useHousehold();
    const [scope, setScope] = useState(() => readScope(activeHouseholdId));

    useEffect(() => {
        setScope(readScope(activeHouseholdId));
    }, [activeHouseholdId]);

    const updateScope = useCallback((next) => {
        setScope(next);
        if (!activeHouseholdId || typeof window === "undefined") return;
        try {
            window.localStorage.setItem(`karaya:report-scope:${activeHouseholdId}`, JSON.stringify(next));
        } catch {
            // Keep the current view usable when browser storage is disabled.
        }
    }, [activeHouseholdId]);

    return [scope, updateScope];
}
