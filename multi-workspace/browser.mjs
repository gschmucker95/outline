// Exercise the temporary CI installation only. No external SMTP or account.
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

if (process.env.GITHUB_ACTIONS !== "true") {
  throw new Error("Run only in the isolated Docker test workflow");
}

const app = "http://app.outline.localhost:3010";
const alpha = "http://alpha.outline.localhost:3010";
const bravo = "http://bravo.outline.localhost:3010";
const mailpit = "http://127.0.0.1:8025/api/v1";
const email = "admin@example.com";

async function messages() {
  const response = await fetch(mailpit + "/messages", {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  return (await response.json()).messages ?? [];
}

async function findLink(origin, seen) {
  for (let attempt = 0; attempt < 30; attempt++) {
    for (const mail of await messages()) {
      if (seen.has(mail.ID) || !mail.To?.some((to) => to.Address === email)) {
        continue;
      }
      const response = await fetch(mailpit + "/message/" + encodeURIComponent(mail.ID), {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      const { Text } = await response.json();
      const link = Text.split(/\s+/).find((s) => s.startsWith(origin + "/auth/email.callback?token="));
      if (link) {
        return link;
      }
      seen.add(mail.ID);
    }
    await delay(1000);
  }
  throw new Error("Missing test message");
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(20000);
let step = "start";
let lastResponse = 0;
const navigation = [];
const appErrors = [];
page.on("pageerror", (error) => appErrors.push(error.name));
page.on("response", (response) => {
  if (response.request().isNavigationRequest()) {
    lastResponse = response.status();
    const { pathname } = new URL(response.url());
    const route = ["/", "/auth/email.callback", "/auth/redirect", "/home"].includes(pathname)
      ? pathname
      : "other";
    navigation.push([route, lastResponse]);
  }
});

// Keep the test browser on this stack, even if a link is misconfigured.
await page.route("**/*", (route) => {
  const origin = new URL(route.request().url()).origin;
  return [app, alpha, bravo].includes(origin) ? route.continue() : route.abort();
});

async function login(origin) {
  step = "request email on " + origin;
  const seen = new Set((await messages()).map((item) => item.ID));
  const form = page.locator('form[action="/auth/email"]');
  await form.locator('button[type="submit"]').click();
  await form.locator('input[name="email"]').fill(email);
  await form.locator('button[type="submit"]').click();

  step = "receive mail for " + origin;
  const link = await findLink(origin, seen);
  step = "sign in on " + origin;
  await page.goto(link, { waitUntil: "commit" });
  // The local app renders a confirmation form for automated mail clients.
  // Some browser builds submit it automatically, others show a Continue button.
  const confirm = page.locator('#redirect-form input[type="submit"]');
  const account = page.locator('button[aria-label="Account"]').first();
  await confirm.or(account).first().waitFor();
  if (await confirm.isVisible()) {
    step = "confirm local email link on " + origin;
    await confirm.click();
    console.log("OK. Confirmed local email link in Chrome.");
  }
  step = "render authenticated account on " + origin;
  await page.waitForURL((u) => u.origin === origin && u.pathname !== "/" && !u.pathname.startsWith("/auth/"));
  await account.waitFor();
  console.log("OK. Browser login on " + origin);
}

try {
  step = "choose a workspace in a clean browser";
  await page.goto(app);
  const input = page.locator('input[name="subdomain"]');
  await input.fill("alpha");
  await input.press("Enter");
  await page.waitForURL(alpha + "/");
  await login(alpha);

  step = "open second workspace";
  await page.goto(bravo);
  await login(bravo);

  step = "check the workspace chooser";
  await page.goto(app);
  const links = page.locator("a[href]");
  const alphaLink = links.filter({ hasText: "Alpha" }).first();
  const bravoLink = links.filter({ hasText: "Bravo" }).first();
  const chooserWorks = await Promise.all([
    alphaLink.waitFor({ timeout: 10000 }),
    bravoLink.waitFor({ timeout: 10000 }),
  ]).then(() => true, () => false);
  if (chooserWorks) {
    step = "follow the link to Alpha";
    await alphaLink.click();
  } else {
    // Exercise the menu independently, but fail the run if the chooser failed.
    console.error("Missing chooser links. Testing the account menu separately.");
    await reportPage();
    await page.goto(alpha);
  }

  step = "load the signed-in Alpha workspace";
  await page.waitForURL((u) => u.origin === alpha && u.pathname !== "/");
  const account = page.locator('button[aria-label="Account"]').first();
  await account.waitFor();
  await page.keyboard.press("Escape");
  step = "open admin menu in Alpha";
  await account.click();
  await page.getByText(/^New workspace/).first().waitFor();
  console.log("OK. New workspace is available to the administrator.");
  step = "switch to Bravo from Alpha";
  await page.locator('[role="menu"]').getByText("Bravo", { exact: true }).first().click();
  await page.waitForURL((u) => u.origin === bravo && u.pathname !== "/");
  await account.waitFor();
  console.log("OK. Browser workspace switch via account menu.");
  if (!chooserWorks) {
    step = "list both workspaces on the entry page";
    throw new Error("Missing chooser");
  }
  console.log("OK. Browser chooser and workspace links.");
} catch {
  await reportPage().catch(() => undefined);
  // Avoid Playwright error messages containing the one-time link or cookies.
  console.error("Navigation status history", navigation.slice(-12), appErrors.slice(-3));
  console.error("Browser test failed at " + step + " (navigation status " + lastResponse + ")");
  process.exitCode = 1;
} finally {
  await browser.close();
}

// Only report switcher state, never session contents, credentials or URLs.
async function reportPage() {
  const summary = await page.evaluate(() => {
    const labels = document.body.innerText;
    const raw = document.cookie.split("; ").find((s) => s.startsWith("sessions="));
    let count = 0;
    try {
      count = raw ? Object.keys(JSON.parse(decodeURIComponent(raw.slice(9)))).length : 0;
    } catch {
      count = -1;
    }
    return {
      enabled: window.env?.ENABLE_MULTI_WORKSPACE === true,
      root: window.env?.URL === window.location.origin,
      remembered: count,
      chooser: labels.includes("Choose a workspace") || labels.includes("Choose workspace"),
      rendered: document.querySelector("#root")?.childElementCount,
      error: labels.includes("Error"),
      heading: !!document.querySelector("h1, h2"),
      buttonCount: document.querySelectorAll("button").length,
      login: !!document.querySelector('form[action="/auth/email"]'),
      subdomainInput: !!document.querySelector('input[name="subdomain"]'),
      alpha: labels.includes("Alpha"),
      bravo: labels.includes("Bravo"),
      menu: !!document.querySelector('[role="menu"]'),
      links: document.querySelectorAll("a[href]").length,
      account: !!document.querySelector('[aria-label="Account"]'),
      dialog: !!document.querySelector('[role="dialog"]'),
    };
  });
  console.log("Workspace state", JSON.stringify(summary));
}
