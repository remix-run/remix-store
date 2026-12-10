const ENCODED_LEADING_SLASH_RE = /^\/?%(?:2f|5c)/i;

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    let code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Returns whether a URL pathname is a single-leading-slash path that cannot be
 * interpreted as a network-path reference or alternate origin by browsers or
 * intermediate proxies.
 */
export function isSafeSameOriginPathname(pathname: string): boolean {
  if (
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    pathname.includes("\\") ||
    hasControlChars(pathname) ||
    ENCODED_LEADING_SLASH_RE.test(pathname)
  ) {
    return false;
  }

  try {
    let decoded = decodeURIComponent(pathname);
    if (
      decoded.startsWith("//") ||
      decoded.startsWith("/\\") ||
      decoded.includes("\\") ||
      hasControlChars(decoded)
    ) {
      return false;
    }
  } catch {
    return false;
  }

  return true;
}

/**
 * Resolves a redirect target against `requestUrl` and returns a same-origin
 * `URL`, falling back to `/` for external, protocol-relative, backslash,
 * encoded-slash, or otherwise ambiguous inputs.
 */
export function safeSameOriginRedirectUrl(
  requestUrl: URL,
  candidate: string,
): URL {
  if (
    !candidate ||
    candidate !== candidate.trim() ||
    candidate.includes("\\") ||
    hasControlChars(candidate) ||
    candidate.startsWith("//") ||
    ENCODED_LEADING_SLASH_RE.test(candidate)
  ) {
    return new URL("/", requestUrl);
  }

  try {
    let target = new URL(candidate, requestUrl);
    if (
      target.origin !== requestUrl.origin ||
      target.protocol !== requestUrl.protocol ||
      target.username !== "" ||
      target.password !== "" ||
      !isSafeSameOriginPathname(target.pathname)
    ) {
      return new URL("/", requestUrl);
    }
    return target;
  } catch {
    return new URL("/", requestUrl);
  }
}

/**
 * Validates and formats a relative same-origin `Location` header value using
 * the same `URL` parser that resolves it.
 */
export function formatSameOriginRedirectLocation(
  requestUrl: URL,
  location: string,
  fallback = "/",
): string {
  if (
    !location ||
    location !== location.trim() ||
    !location.startsWith("/") ||
    location.startsWith("//") ||
    location.includes("\\") ||
    hasControlChars(location) ||
    ENCODED_LEADING_SLASH_RE.test(location)
  ) {
    return fallback;
  }

  try {
    let parsed = new URL(location, requestUrl);
    if (
      parsed.origin !== requestUrl.origin ||
      parsed.protocol !== requestUrl.protocol ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      !isSafeSameOriginPathname(parsed.pathname)
    ) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
