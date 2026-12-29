// Exercise the temporary CI installation only. No external SMTP or account.
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

if (process.env.GITHUB_ACTIONS !== "true") {
  throw new Error("Run only in the isolated Docker test workflow");
}

const testProxy = process.argv[2] === "--proxy";
const originFor = (label) =>
  testProxy ? `https://${label}.wiki.example.test` : `http://${label}.outline.localhost:3010`;
const app = originFor("app");
const alpha = originFor("alpha");
const bravo = originFor("bravo");
const newLabel = "delta";
const renamed = originFor(newLabel);
const mailpit = `http://127.0.0.1:${testProxy ? 18025 : 8025}/api/v1`;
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

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: testProxy
    ? ["--no-proxy-server", "--host-resolver-rules=MAP *.wiki.example.test 127.0.0.1"]
    : [],
});
const page = await browser.newPage({
  locale: "en-US",
  ignoreHTTPSErrors: testProxy, // CI-only, short-lived, self-signed certificate
  viewport: { width: 1440, height: 900 },
});
page.setDefaultTimeout(30000);
let step = "start";
let lastResponse = 0;
const navigation = [];
const appErrors = [];
let rateLimited = false;
let scriptCount = 0;
const resourceErrors = new Set();
page.on("requestfailed", (request) => {
  if (request.resourceType() === "script") {
    resourceErrors.add(request.failure()?.errorText?.match(/ERR_[A-Z_]+/)?.[0] ?? "script");
  }
});
page.on("pageerror", (error) => appErrors.push(error.name));
page.on("response", (response) => {
  if (new URL(response.url()).pathname === "/api/teams.update") {
    console.log("Workspace update response", response.status());
  }
  if (response.status() === 429) {
    rateLimited = true;
  }
  if (response.request().resourceType() === "script") {
    scriptCount++;
    if (response.status() >= 400) {
      resourceErrors.add("script HTTP " + response.status());
    }
  }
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
  const allowed = [app, alpha, bravo].includes(origin) || (testProxy && origin === renamed);
  if (!allowed && route.request().isNavigationRequest()) {
    console.log("Blocked navigation outside the test hosts.");
  }
  return allowed ? route.continue() : route.abort();
});

// Retry a blank GET landing page once. Never replay a form submission or
// a redirect carrying a one-time email link.
async function waitForLanding(origin, locator) {
  try {
    await locator.waitFor({ timeout: 20000 });
  } catch (error) {
    if (page.url() !== origin + "/") {
      throw error;
    }
    await reportPage();
    console.log("Retrying landing page once", origin, scriptCount, [...resourceErrors]);
    if (rateLimited) {
      await delay(61000);
      rateLimited = false;
    }
    await page.goto(origin);
    await locator.waitFor();
  }
}

async function login(origin) {
  step = "request email on " + origin;
  const seen = new Set((await messages()).map((item) => item.ID));
  const form = page.locator('form[action="/auth/email"]');
  await waitForLanding(origin, form.locator('button[type="submit"]'));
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

async function setupBehindProxy() {
  step = "first-run workspace setup via HTTPS";
  await page.goto(app);
  const setup = page.locator('form[action="/api/installation.create"]');
  await waitForLanding(app, setup.locator('[name="teamName"]'));
  await setup.locator('[name="teamName"]').fill("Alpha");
  await setup.locator('[name="userName"]').fill("Outline Tester");
  await setup.locator('[name="userEmail"]').fill(email);
  await setup.locator('button[type="submit"]').click();
  const account = page.locator('button[aria-label="Account"]').first();
  step = "redirect to Alpha via HTTPS";
  await page.waitForURL((u) => u.origin === alpha && !u.pathname.startsWith("/auth/"));
  await account.waitFor();
  console.log("OK. HTTPS first-run setup and signed-in Alpha workspace.");

  step = "open new workspace dialog";
  await page.keyboard.press("Escape");
  await account.click();
  await page.getByText(/^New workspace/).first().click();
  const dialog = page.locator('form').filter({ has: page.locator('input[type="text"]') }).filter({
    hasText: "Workspace name",
  }).first();
  await dialog.locator('input[type="text"]').fill("Bravo");
  step = "submit new workspace dialog via HTTPS";
  await dialog.locator('button[type="submit"]').click();
  await page.waitForURL((u) => u.origin === bravo && !u.pathname.startsWith("/auth/"));
  await account.waitFor();

  step = "verify secure sessions on both hosts";
  const cookies = await page.context().cookies();
  for (const origin of [alpha, bravo]) {
    const host = new URL(origin).hostname;
    if (!cookies.some((c) => c.domain === host && c.name === "accessToken" && c.secure && c.httpOnly)) {
      throw new Error("Missing secure account cookie");
    }
  }
  console.log("OK. Created Bravo in the admin menu and verified secure host cookies.");
  await page.goto(app);
  await page.getByRole("link", { name: /Bravo/ }).click();
  await page.waitForURL((u) => u.origin === bravo && u.pathname !== "/");
  await account.waitFor();
  console.log("OK. Signed-in workspace link via HTTPS.");

  // Clear the browser between initial setup and the email flow.
  await page.goto("about:blank");
  await page.context().clearCookies();
  const cdp = await page.context().newCDPSession(page);
  for (const origin of [alpha, bravo, app]) {
    await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" });
  }
  await cdp.detach();
}

try {
  if (testProxy) {
    await setupBehindProxy();
    // Both cold browser sessions load the entire app from the same IP in
    // seconds. Give the default 60-second request budget time to reset.
    console.log("OK. Waiting for the standard request window before the next browser session.");
    await delay(61000);
  }
  step = "choose a workspace in a clean browser";
  await page.goto(app);
  const input = page.locator('input[name="subdomain"]');
  await waitForLanding(app, input);
  await input.fill("alpha");
  await input.press("Enter");
  await page.waitForURL(alpha + "/");
  await login(alpha);

  step = "open second workspace from the entry page";
  await page.goto(app);
  await input.fill("bravo");
  await input.press("Enter");
  await page.waitForURL(bravo + "/");
  await login(bravo);

  step = "check the workspace chooser";
  await page.goto(app);
  const links = page.locator("a[href]");
  const alphaLink = links.filter({ hasText: "Alpha" }).first();
  const bravoLink = links.filter({ hasText: "Bravo" }).first();
  await Promise.all([alphaLink.waitFor(), bravoLink.waitFor()]);
  step = "follow the link to Alpha";
  await alphaLink.click();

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
  console.log("OK. Browser chooser and workspace links.");

  if (testProxy) {
    // Route interception disables Chrome's cache. The preceding two logins
    // and account switch already fetch almost 3,000 assets from one IP.
    await page.goto("about:blank");
    console.log("OK. Waiting for the standard request window before the settings test.");
    await delay(61000);
    rateLimited = false;
    step = "verify workspace security settings behind TLS";
    await page.goto(bravo + "/settings/security");
    await page.locator("#inviteRequired").first().waitFor({ state: "attached" });
    await page.locator("#memberTeamCreate").first().waitFor({ state: "attached" });
    console.log("OK. Security settings for editor creation and SSO invites are visible.");
    step = "verify workspace address and opt-in deletion behind TLS";
    await page.goto(bravo + "/settings/details");
    const field = page.locator("input#subdomain");
    await field.waitFor();
    if (!(await field.isEditable()) || (await field.inputValue()) !== "bravo") {
      throw new Error("Missing editable workspace address");
    }
    if (await page.getByText(/^Delete workspace/).count()) {
      throw new Error("Deletion should be disabled by default");
    }
    // Loading both settings pages with the cache disabled consumes most of
    // the IP budget. Reset the window before issuing the one-time transfer.
    console.log("OK. Waiting for the standard request window before changing hosts.");
    await delay(61000);
    rateLimited = false;
    step = "enter a new address in workspace settings";
    await page.keyboard.press("Escape");
    const save = page.locator("button#saveWorkspaceSubdomain");
    await save.waitFor();
    await field.click();
    await field.selectText();
    await field.pressSequentially(newLabel, { delay: 50 });
    await page.waitForFunction((label) =>
      document.querySelector("input#subdomain")?.value === label &&
      document.querySelector("button#saveWorkspaceSubdomain")?.disabled === false, newLabel);
    step = "save workspace address via HTTPS";
    console.log("OK. Editable subdomain, enabled save button, deletion disabled by default.");
    await save.scrollIntoViewIfNeeded();
    const geometry = await save.evaluate((button) => {
      const field = document.getElementById("subdomain").getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.x + bounds.width/2, bounds.y + bounds.height/2);
      return {
        separate: field.right <= bounds.left || field.bottom <= bounds.top,
        clickable: button.contains(hit),
        element: hit?.tagName,
      };
    });
    if (!geometry.separate || !geometry.clickable) {
      throw new Error("Overlapping workspace controls");
    }
    console.log("OK. Save control is reachable without overlapping the address input.");
    const [updated] = await Promise.all([
      page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/teams.update" &&
        response.request().method() === "POST"),
      save.click({ timeout: 10000 }).then(() => console.log("OK. Clicked address save button.")),
    ]);
    console.log("Subdomain update HTTP status", updated.status());
    if (!updated.ok()) {
      const details = await updated.json().catch(() => ({}));
      console.log("Update error class", /^[a-z_]+$/.test(details.error) ? details.error : "other");
      throw new Error("Unsuccessful update");
    }
    step = "transfer login to renamed workspace via HTTPS";
    await page.waitForURL((u) => u.origin === renamed && !u.pathname.startsWith("/auth/"));
    step = "render authenticated account after subdomain change";
    try {
      await account.waitFor({ timeout: 20000 });
    } catch (error) {
      // Only a read-only home GET may be repeated after an asset rate limit.
      // Never repeat the update or navigate to the one-time transfer link.
      if (!rateLimited || page.url() !== renamed + "/home") {
        throw error;
      }
      console.log("Retrying landing page once after the request window.");
      await delay(61000);
      await page.goto(renamed + "/home");
      await account.waitFor();
    }
    const signedIn = await page.context().cookies([renamed]);
    if (!signedIn.some((cookie) =>
      cookie.name === "accessToken" && cookie.domain === new URL(renamed).hostname &&
      cookie.httpOnly && cookie.secure)) {
      throw new Error("Missing session after rename");
    }
    console.log("OK. Security settings, deletion disabled by default and browser transfer on rename.");
  }
} catch {
  await reportPage().catch(() => undefined);
  // Avoid Playwright error messages containing the one-time link or cookies.
  console.error("Navigation status history", navigation.slice(-12), appErrors.slice(-3));
  console.error("Script responses, errors and rate limit", scriptCount, [...resourceErrors], rateLimited);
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
      settingsInput: !!document.querySelector("input#subdomain"),
      newAddress: document.querySelector("input#subdomain")?.value === "delta",
      saveDisabled: document.querySelector("button#saveWorkspaceSubdomain")?.disabled,
      settingsHost: window.location.hostname.startsWith("bravo."),
      changedHost: window.location.hostname.startsWith("delta."),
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
