import { describe, expect, it } from "vitest";
import { getGoogleRedirectUrl } from "./googleOAuth";

describe("getGoogleRedirectUrl", () => {
    it("returns to the app callback from the marketing domain", () => {
        expect(getGoogleRedirectUrl(undefined, {
            hostname: "keluargaberkembang.com",
            origin: "https://keluargaberkembang.com",
            pathname: "/",
            search: "",
        })).toBe("https://kelola.keluargaberkembang.com/auth/callback");
    });

    it("uses the current app origin for local development", () => {
        expect(getGoogleRedirectUrl(undefined, {
            hostname: "localhost",
            origin: "http://localhost:5173",
            pathname: "/",
            search: "",
        })).toBe("http://localhost:5173/auth/callback");
    });

    it("keeps invite routes intact so the user can accept the household invitation", () => {
        expect(getGoogleRedirectUrl(undefined, {
            hostname: "kelola.keluargaberkembang.com",
            origin: "https://kelola.keluargaberkembang.com",
            pathname: "/join/abc123",
            search: "?source=email",
        })).toBe("https://kelola.keluargaberkembang.com/join/abc123?source=email");
    });

    it("honors an explicit invitation callback URL", () => {
        expect(getGoogleRedirectUrl("https://kelola.keluargaberkembang.com/join/abc123", null))
            .toBe("https://kelola.keluargaberkembang.com/join/abc123");
    });
});
