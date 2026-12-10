const ENCODED_LEADING_SLASH_RE = /^\/?%(?:2f|5c)/i;

/**
 * Resolves `candidate` against `requestUrl` and returns a same-origin `URL`,
 * falling back to `fallback` for external, protocol-relative, backslash,
 * encoded-slash, or control-character inputs.
 */
export function safeSameOriginUrl(
  requestUrl: URL,
  candidate: string,
  fallback = "/",
): URL {
  if (
    !candidate ||
    candidate !== candidate.trim() ||
    candidate.includes("\\") ||
    hasControlChars(candidate) ||
    candidate.startsWith("//") ||
    ENCODED_LEADING_SLASH_RE.test(candidate)
  ) {
    return new URL(fallback, requestUrl);
  }

  try {
    let target = new URL(candidate, requestUrl);
    let decodedPathname = decodeURIComponent(target.pathname);
    if (
      target.origin !== requestUrl.origin ||
      target.protocol !== requestUrl.protocol ||
      target.username !== "" ||
      target.password !== "" ||
      !target.pathname.startsWith("/") ||
      target.pathname.startsWith("//") ||
      ENCODED_LEADING_SLASH_RE.test(target.pathname) ||
      decodedPathname.startsWith("//") ||
      decodedPathname.includes("\\") ||
      hasControlChars(decodedPathname)
    ) {
      return new URL(fallback, requestUrl);
    }
    return target;
  } catch {
    return new URL(fallback, requestUrl);
  }
}

/** Returns a normalized relative same-origin `Location` value. */
export function safeSameOriginPath(
  requestUrl: URL,
  candidate: string,
  fallback = "/",
): string {
  let target = safeSameOriginUrl(requestUrl, candidate, fallback);
  return `${target.pathname}${target.search}${target.hash}`;
}

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    let code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
