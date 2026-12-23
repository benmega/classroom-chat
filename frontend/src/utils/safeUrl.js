// Returns a URL safe to use as an href/src (http/https only), or null.
// Scheme-less inputs such as "www.example.com" or "example.com/x" get "https://".
export const safeUrl = (url) => {
    if (typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (!trimmed) return null;

    // "example.com:8080/x" also reads as "scheme:", so a dotted host followed by a port is told apart first
    const isHostWithPort = /^[a-z0-9-]+(\.[a-z0-9-]+)+:\d+([/?#]|$)/i.test(trimmed);
    if (!isHostWithPort && /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
        return /^https?:\/\//i.test(trimmed) ? trimmed : null;
    }
    if (trimmed.startsWith('//')) return null;
    if (/^www\./i.test(trimmed) || /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#:].*)?$/i.test(trimmed)) {
        return `https://${trimmed}`;
    }
    return null;
};

export default safeUrl;
