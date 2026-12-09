import { css, type Handle } from "remix/component";
import { createMultiMatcher } from "remix/route-pattern/match";

import { CartShell } from "../assets/public/cart.tsx";
import { MobileMenu, RemixLogo } from "../assets/public/navbar.tsx";
import type { CartInitialData } from "../data/cart.ts";
import {
  marketPath,
  resolveMarketPath,
  type ActiveMarket,
} from "../lib/public/market.ts";
import { isCurrentPage } from "../lib/public/navigation.ts";
import { routes } from "../routes.ts";
import type {
  NavigationMenuData,
  StoreWideSaleData,
} from "../data/storefront.ts";
import { StoreWideSaleMarquee } from "./store-wide-sale.tsx";

interface NavbarProps {
  cartInitialData?: CartInitialData;
  currentPath: string;
  market: ActiveMarket;
  menu: NavigationMenuData;
  storeWideSale: StoreWideSaleData | null;
}

export function Navbar(handle: Handle<NavbarProps>) {
  return () => {
    let menu = {
      items: handle.props.menu.items.map((item) => ({
        ...item,
        prefetch: isCatalogLink(item.url),
      })),
    };

    return (
      <>
        {handle.props.storeWideSale ? (
          <StoreWideSaleMarquee
            locale={handle.props.market.locale}
            sale={handle.props.storeWideSale}
          />
        ) : null}
        <header
          mix={css({
            alignItems: "center",
            background:
              "linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 100%)",
            display: "grid",
            gridTemplateColumns: "auto minmax(0, 1fr) auto",
            left: 0,
            maxHeight: "var(--header-height)",
            padding: "16px",
            position: "fixed",
            right: 0,
            top: "var(--store-wide-sale-height)",
            width: "100%",
            zIndex: 10,
            "@media (min-width: 810px)": {
              gridTemplateColumns: "1fr auto 1fr",
              padding: "36px",
            },
          })}
        >
          <a
            href={marketPath("/", handle.props.market.pathPrefix)}
            aria-label="Remix Store home"
            data-rmx-prefetch="intent"
            mix={css({
              display: "flex",
              justifyContent: "flex-start",
              maxWidth: "fit-content",
            })}
          >
            <RemixLogo />
          </a>

          <nav
            aria-label="Main navigation"
            mix={css({
              display: "none",
              justifyContent: "center",
              "& ul": {
                alignItems: "center",
                display: "flex",
                flexWrap: "nowrap",
                gap: "20px",
                listStyle: "none",
                margin: 0,
                padding: 0,
              },
              "& a": {
                fontSize: "1rem",
                fontWeight: 600,
                lineHeight: 1.25,
                textDecoration: "none",
                whiteSpace: "nowrap",
              },
              "@media (min-width: 810px)": { display: "flex" },
              "@media (min-width: 1400px)": { "& ul": { gap: "28px" } },
              "@media (min-width: 1640px)": { "& ul": { gap: "36px" } },
            })}
          >
            <ul>
              {menu.items.map((item) => (
                <li key={item.id}>
                  <a
                    href={item.url}
                    data-rmx-prefetch={item.prefetch ? "intent" : undefined}
                    aria-current={
                      isCurrentPage(item.url, handle.props.currentPath)
                        ? "page"
                        : undefined
                    }
                  >
                    {item.title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div
            mix={css({
              alignItems: "center",
              display: "flex",
              gap: "8px",
              justifyContent: "flex-end",
              "@media (min-width: 810px)": { gap: "12px" },
            })}
          >
            <MobileMenu currentPath={handle.props.currentPath} menu={menu} />
            <CartShell
              initialData={handle.props.cartInitialData}
              automaticDiscountLabel={handle.props.storeWideSale?.title}
              market={handle.props.market}
            />
          </div>
        </header>
      </>
    );
  };
}

const catalogRoutes = createMultiMatcher<true>();
for (let route of [
  routes.collections.index,
  routes.collections.show,
  routes.products.show,
]) {
  catalogRoutes.add(route.pattern, true);
}

/**
 * Whether a link leads to a catalog page, which is safe to prefetch. Menus
 * come from Shopify and may link to routes with side effects, such as
 * discount codes or cart permalinks.
 */
function isCatalogLink(href: string): boolean {
  let url = URL.parse(href, "http://localhost");
  if (url?.origin !== "http://localhost") return false;
  let resolution = resolveMarketPath(url.pathname);
  if (resolution.kind !== "market") return false;
  url.pathname = resolution.pathname;
  return catalogRoutes.match(url) != null;
}
