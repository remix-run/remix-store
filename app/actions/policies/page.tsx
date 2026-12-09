import { css, unsafeHTML, type Handle } from "remix/component";

import { PageTitle } from "../../assets/public/page-title.tsx";
import type { PolicyData } from "../../data/policies.ts";
import {
  localizeInternalUrl,
  type ActiveMarket,
  type MarketPathPrefix,
} from "../../lib/public/market.ts";
import { Document } from "../../ui/document.tsx";

export function PolicyPage(
  handle: Handle<{
    canonicalUrl: string;
    market: ActiveMarket;
    policy: PolicyData;
  }>,
) {
  return () => (
    <Document
      canonicalUrl={handle.props.canonicalUrl}
      title={handle.props.policy.title}
    >
      <main>
        <PageTitle title={handle.props.policy.title} />
        <article
          mix={css({
            margin: "-48px auto 0",
            maxWidth: "700px",
            overflowWrap: "anywhere",
            padding: "0 36px 144px",
            position: "relative",
            "& h2, & h3, & h4, & h5, & h6": {
              fontFamily: "var(--font-sans)",
              fontWeight: 700,
              lineHeight: 1.25,
              margin: "48px 0 0",
            },
            "& h2": { fontSize: "1.5rem" },
            "& h3": { fontSize: "1.25rem" },
            "& h4, & h5, & h6": { fontSize: "1rem" },
            "& p": {
              fontSize: "0.875rem",
              lineHeight: "1.25rem",
              margin: "24px 0 0",
            },
            "& a": {
              color: "var(--color-blue-brand)",
              textDecoration: "none",
              transition: "none",
            },
            "@media (hover: hover)": {
              "& a:hover": { textDecoration: "underline" },
            },
            "& blockquote": {
              background: "var(--color-gray-800)",
              margin: "24px 0 0",
              padding: "24px",
            },
            "& blockquote p:first-child": { marginTop: 0 },
            "& ol, & ul": { margin: 0, paddingLeft: "24px" },
            "& ol": { listStyle: "decimal" },
            "& ul": { listStyle: "disc" },
            "& li": { lineHeight: 1.5, marginTop: "16px" },
            "& pre, & table": { margin: "24px 0 0" },
            "& table": { borderCollapse: "collapse", width: "100%" },
            "& th, & td": {
              border: "1px solid var(--color-gray-600)",
              padding: "0.625rem",
              textAlign: "left",
              verticalAlign: "top",
            },
            "& pre": { overflowX: "auto", whiteSpace: "pre-wrap" },
            "@media (min-width: 810px)": {
              "& h2": { fontSize: "2.25rem" },
              "& h3": { fontSize: "1.75rem" },
            },
            "@media (min-width: 1400px)": {
              "& h2": { fontSize: "2.5rem" },
              "& h3": { fontSize: "2rem" },
              "& p": { fontSize: "1rem", lineHeight: "1.4rem" },
            },
          })}
          innerHTML={unsafeHTML(
            localizePolicyLinks(
              handle.props.policy.body,
              handle.props.market.pathPrefix,
            ),
          )}
        />
      </main>
    </Document>
  );
}

/**
 * Policy bodies are staff-authored in Shopify admin and rendered as-is; the
 * enforced CSP keeps injected script from running. Shopify serializes links
 * with double-quoted `href`s, so internal links can gain the market prefix
 * without parsing the document.
 */
function localizePolicyLinks(html: string, pathPrefix: MarketPathPrefix) {
  if (!pathPrefix) return html;
  return html.replace(
    /(<a\s[^>]*?\bhref=")([^"]*)"/gi,
    (_, start: string, href: string) =>
      `${start}${localizeInternalUrl(href, pathPrefix)}"`,
  );
}
