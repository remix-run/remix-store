import { expect, test as base } from "playwright/test";

export { expect };

/** Fails any test whose pages report a CSP violation or uncaught runtime error. */
export const test = base.extend<{
  cspViolations: string[];
  pageErrors: string[];
}>({
  cspViolations: [
    async ({ page }, use) => {
      let violations: string[] = [];
      await page.exposeFunction("reportCspViolation", (violation: string) => {
        violations.push(violation);
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
          let report = (window as { reportCspViolation?: (v: string) => void })
            .reportCspViolation;
          report?.(`${event.effectiveDirective} ${event.blockedURI}`);
        });
      });
      await use(violations);
      expect(violations, "Content Security Policy violations").toEqual([]);
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page }, use) => {
      let errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await use(errors);
      expect(errors, "Uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});
