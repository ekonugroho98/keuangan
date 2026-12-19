export function getGoogleRedirectUrl(customRedirectTo, locationLike = globalThis.window?.location) {
    if (customRedirectTo) return customRedirectTo;

    if (!locationLike) {
        return "https://kelola.keluargaberkembang.com/auth/callback";
    }

    const { hostname, origin, pathname, search } = locationLike;
    if (pathname.startsWith("/join/")) return `${origin}${pathname}${search}`;

    const appOrigin = hostname === "keluargaberkembang.com" || hostname === "www.keluargaberkembang.com"
        ? "https://kelola.keluargaberkembang.com"
        : origin;
    return new URL("/auth/callback", appOrigin).toString();
}
