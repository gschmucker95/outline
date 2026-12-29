// Run inside the local Outline test container. Only --init creates test data.
import { request } from "node:http";
import { once } from "node:events";

const port = 3010;
const root = "app.outline.localhost:3010";
const alpha = "alpha.outline.localhost:3010";
const bravo = "bravo.outline.localhost:3010";
const email = "admin@example.com";
const hosts = new Map([root, alpha, bravo].map((host) => [host, {}]));
let sessions = "";
let stage = "Argumente prüfen";

class TestFailure extends Error {}

function check(condition, message) {
  if (!condition) {
    throw new TestFailure(message);
  }
}

function receiveCookies(host, cookies) {
  const local = hosts.get(host);
  for (const cookie of cookies) {
    const pair = cookie.split(";", 1)[0];
    const name = pair.slice(0, pair.indexOf("="));
    const value = pair.slice(pair.indexOf("=") + 1);
    const domain = /;\s*domain=([^;]+)/i.exec(cookie)?.[1];
    if (name === "sessions") {
      check(
        domain?.replace(/^\./, "") === "outline.localhost",
        "Falsche Domain für die Workspace-Liste."
      );
      sessions = value;
    } else if (name === "accessToken" || name === "csrfToken") {
      check(domain === undefined, "Sitzungs- oder CSRF-Cookie ist nicht an den Host gebunden.");
      local[name] = value;
    }
  }
}

async function send(host, path, body, wrongSession = false) {
  check(hosts.has(host) && /^\/(?!\/)/.test(path), "Ungültiges lokales Ziel.");
  const local = hosts.get(host);
  const credentials = {
    sessions,
    csrfToken: local.csrfToken,
    accessToken: wrongSession ? hosts.get(alpha).accessToken : local.accessToken,
  };
  const cookie = Object.entries(credentials)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${value}`)
    .join("; ");
  const headers = { Host: host, Cookie: cookie };
  const payload = body === undefined ? undefined : JSON.stringify(body);
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = Buffer.byteLength(payload);
    headers.Origin = "http://" + host;
    if (local.csrfToken) {
      headers["x-csrf-token"] = local.csrfToken;
    }
  }

  // Never perform DNS lookups, use an environment proxy or follow redirects.
  const req = request({
    hostname: "127.0.0.1",
    port,
    agent: false,
    method: payload === undefined ? "GET" : "POST",
    headers,
    path,
    signal: AbortSignal.timeout(20000),
  });
  const result = once(req, "response");
  req.end(payload);
  const [res] = await result;
  let size = 0;
  const chunks = [];
  for await (const chunk of res) {
    size += chunk.length;
    check(size < 2 * 1024 * 1024, "HTTP-Antwort zu groß.");
    chunks.push(chunk);
  }
  if (!wrongSession) {
    receiveCookies(host, res.headers["set-cookie"] ?? []);
  }
  return {
    status: res.statusCode,
    location: res.headers.location,
    text: Buffer.concat(chunks).toString("utf8"),
  };
}

function expectStatus(response, ...allowed) {
  check(allowed.includes(response.status), "Unerwarteter HTTP-Status " + response.status + ".");
}

async function api(host, route, body = {}) {
  stage = host + " /api/" + route;
  const response = await send(host, "/api/" + route, body);
  expectStatus(response, 200);
  const { data } = JSON.parse(response.text);
  check(data && typeof data === "object", "API-Daten fehlen.");
  return data;
}

async function transfer(host, address) {
  stage = host + " Anmeldung";
  const origin = "http://" + host;
  const target = new URL(address);
  check(
    target.origin === origin && !target.username && !target.password &&
      target.pathname === "/auth/redirect" && target.searchParams.get("token"),
    "Unerwartetes Ziel für die Anmeldung."
  );
  const redirect = await send(host, target.pathname + target.search);
  expectStatus(redirect, 302, 303);
  check(redirect.location && new URL(redirect.location, origin).origin === origin,
    "Weiterleitung nach der Anmeldung verlässt den Workspace.");
  check(hosts.get(host).accessToken, "Sitzungs-Cookie fehlt.");

  // Use a fixed local path to get a new CSRF cookie after sign-in.
  expectStatus(await send(host, "/home"), 200);
  check(hosts.get(host).csrfToken, "CSRF-Cookie fehlt.");
}

async function verifyWorkspace(host, name) {
  const config = await api(host, "auth.config");
  check(config.name === name && config.providers.some((p) => p.id === "email"),
    "Workspace oder E-Mail-Anmeldung nicht verfügbar.");
  const info = await api(host, "auth.info");
  check(info.team?.id && info.team.name === name && info.team.url === "http://" + host,
    "Falscher Workspace oder Port.");
  check(info.user?.id && info.user.email === email, "Falsches Testkonto.");
  return info;
}

async function run() {
  const args = process.argv.slice(2);
  const initialize = args.length === 1 && args[0] === "--init";
  check(initialize || args.length === 0, "Nur --init ist zulässig.");
  stage = "Lokalen Dienst prüfen";
  expectStatus(await send(root, "/_health"), 200);
  const config = await api(root, "auth.config");
  check(typeof config.requiresWorkspace === "boolean", "Multi-Workspace-Modus nicht erkannt.");
  if (!initialize) {
    console.log("OK. Lokaler Dienst und Workspace-Modus erkannt. Keine Testdaten angelegt.");
    return;
  }
  check(!config.requiresWorkspace && !config.name && config.providers?.length === 0,
    "Nur vor der Ersteinrichtung zulässig. Keine Testdaten angelegt.");

  stage = "Alpha anlegen";
  const installation = await send(root, "/api/installation.create", {
    teamName: "Alpha",
    userName: "Outline Tester",
    userEmail: email,
  });
  expectStatus(installation, 302, 303);
  await transfer(alpha, installation.location);
  const first = await verifyWorkspace(alpha, "Alpha");
  check(sessions, "Gemeinsame Workspace-Liste fehlt.");
  check((await api(root, "auth.config")).requiresWorkspace, "Ersteinrichtung bleibt aktiv.");
  console.log("OK. Alpha angelegt und angemeldet.");

  const created = await api(alpha, "teams.create", { name: "Bravo" });
  await transfer(bravo, created.transferUrl);
  const second = await verifyWorkspace(bravo, "Bravo");
  const original = await verifyWorkspace(alpha, "Alpha");
  check(first.team.id === original.team.id && first.team.id !== second.team.id &&
      second.team.id === created.team.id && first.user.id !== second.user.id,
    "Die beiden Workspaces oder Nutzerkonten sind nicht getrennt.");
  for (const info of [original, second]) {
    check(info.availableTeams?.length === 2 &&
      [first.team.id, second.team.id].every((id) =>
        info.availableTeams.some((team) => team.id === id && team.isSignedIn)),
    "Die Workspace-Auswahl zeigt nicht beide aktiven Sitzungen.");
  }
  console.log("OK. Die API meldet beide Workspaces als angemeldet.");

  stage = "Sitzung am falschen Host abweisen";
  const wrongHost = await send(bravo, "/api/auth.info", {}, true);
  expectStatus(wrongHost, 401, 403, 404);
  check(!JSON.parse(wrongHost.text).data, "Workspace-Daten am falschen Host erhalten.");

  const collection = await api(alpha, "collections.create", {
    name: "Nur Alpha",
    sharing: false,
  });
  const query = { id: collection.id };
  const own = await api(alpha, "collections.info", query);
  check(own.id && own.id === query.id && own.name === "Nur Alpha", "Test-Sammlung fehlt.");
  stage = "Sammlung von Alpha in Bravo sperren";
  const denied = await send(bravo, "/api/collections.info", query);
  expectStatus(denied, 403, 404);
  check(!JSON.parse(denied.text).data && !denied.text.includes("Nur Alpha"),
    "Fremde Sammlung sichtbar.");
  console.log("OK. Falscher Host und Zugriff auf die fremde Sammlung abgewiesen.");
  console.log("Testdaten bleiben erhalten. Anmeldung mit admin@example.com über Mailpit.");
}

try {
  await run();
} catch (error) {
  // Native errors can contain request URLs, response bodies or tokens.
  const message = error instanceof TestFailure
    ? error.message
    : "Verbindung oder Antwort prüfen. Bereits angelegte Daten bleiben erhalten.";
  console.error(`Fehler bei „${stage}“. ${message}`);
  process.exitCode = 1;
}
