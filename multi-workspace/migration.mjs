// Run inside the isolated migration fixture. Retain only non-secret record
// IDs and bookmark paths across the simulated container upgrade.
import { once } from "node:events";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const root = "wiki.example.test";
const workspace = "app." + root;
const second = "bravo." + root;
const email = "owner@example.com";
const marker = "Existing document before workspace migration";
const third = "charlie." + root;
const renamed = "delta." + root;
const sessions = new Map([root, workspace, second, third, renamed].map((host) => [host, {}]));
const csrfName = "__Host-csrfToken";
let step = "check fixture";

function check(valid) {
  if (!valid) {
    throw new Error("Migration test failed");
  }
}

async function send(host, path, body, expected = [200]) {
  const local = sessions.get(host);
  check(local && /^\/(?!\/)/.test(path));
  const headers = {
    Host: host,
    Origin: "https://" + host,
    "X-Forwarded-Proto": "https",
    Cookie: Object.entries(local).map(([key, value]) => key + "=" + value).join("; "),
  };
  if (local[csrfName]) {
    headers["x-csrf-token"] = local[csrfName];
  }
  const payload = JSON.stringify(body);
  if (payload) {
    headers["Content-Type"] = "application/json";
    headers["Content-Length"] = Buffer.byteLength(payload);
  }

  // Send only to this container. Do not follow redirects automatically.
  const req = request({
    hostname: "127.0.0.1",
    port: 3010,
    path,
    headers,
    method: payload ? "POST" : "GET",
    signal: AbortSignal.timeout(15000),
  });
  const result = once(req, "response");
  req.end(payload);
  const [res] = await result;
  step += " HTTP " + res.statusCode;
  check(expected.includes(res.statusCode));
  for (const cookie of res.headers["set-cookie"] ?? []) {
    const pair = cookie.split(";", 1)[0];
    const key = pair.slice(0, pair.indexOf("="));
    if (key === csrfName || key === "accessToken") {
      check(!/;\s*domain=/i.test(cookie));
      local[key] = pair.slice(key.length + 1);
    }
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of res) {
    size += chunk.length;
    check(size < 2 * 1024 * 1024);
    chunks.push(chunk);
  }
  return { location: res.headers.location, text: Buffer.concat(chunks).toString() };
}

async function api(host, route, body = {}) {
  step = host + " " + route;
  const result = await send(host, "/api/" + route, body);
  return JSON.parse(result.text).data;
}

async function mailbox(path) {
  const response = await fetch("http://mailpit:8025/api/v1/" + path, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  check(response.ok);
  return response.json();
}

async function signIn() {
  step = "email login on migrated workspace";
  const seen = new Set((await mailbox("messages")).messages.map((m) => m.ID));
  await send(workspace, "/auth/email", { email });
  for (let attempt = 0; attempt < 30; attempt++) {
    for (const mail of (await mailbox("messages")).messages) {
      if (seen.has(mail.ID) || !mail.To?.some((to) => to.Address === email)) {
        continue;
      }
      seen.add(mail.ID);
      const { Text } = await mailbox("message/" + encodeURIComponent(mail.ID));
      const link = Text.split(/\s+/).find((url) =>
        url.startsWith("https://" + workspace + "/auth/email.callback?token=")
      );
      if (!link) {
        continue;
      }
      step = "confirm local email";
      const token = new URL(link).searchParams.get("token");
      const reply = await send(workspace, "/auth/email.callback", { token, follow: "true" }, [302, 303]);
      const target = new URL(reply.location);
      check(target.origin === "https://" + workspace && target.pathname === "/auth/redirect");
      step = "workspace session transfer";
      await send(workspace, target.pathname + target.search, undefined, [302, 303]);
      return;
    }
    await delay(1000);
  }
  throw new Error("Missing test email");
}

async function acceptTransfer(host, link) {
  step = "confirm transfer to " + host;
  const target = new URL(link);
  check(target.origin === "https://" + host && target.pathname === "/auth/redirect");
  await send(host, target.pathname + target.search, undefined, [302, 303]);
  await send(host, "/home");
  return (await api(host, "auth.info")).team;
}

async function deletionCode(host) {
  const seen = new Set((await mailbox("messages")).messages.map((m) => m.ID));
  await api(host, "teams.requestDelete");
  step = "read workspace-scoped confirmation email";
  for (let attempt = 0; attempt < 30; attempt++) {
    for (const mail of (await mailbox("messages")).messages) {
      if (seen.has(mail.ID) || !mail.To?.some((to) => to.Address === email)) {
        continue;
      }
      seen.add(mail.ID);
      const { Text } = await mailbox("message/" + encodeURIComponent(mail.ID));
      const code = Text.match(/Code:\s*([A-F0-9]{8})\b/i)?.[1];
      if (code && Text.includes("https://" + host) && Text.includes("Charlie")) {
        return code;
      }
    }
    await delay(1000);
  }
  throw new Error("Missing test code");
}

async function manage(original, team) {
  step = "protect original and default to admins";
  check(team.workspaceAddressLocked === true && team.memberTeamCreate === false);
  await send(workspace, "/api/teams.requestDelete", {}, [403]);
  await send(workspace, "/api/teams.delete", { code: "INVALID0" }, [403]);
  await send(workspace, "/api/teams.update", { subdomain: "renamed" }, [400]);
  for (const enabled of [true, false]) {
    const changed = await api(workspace, "teams.update", {
      memberTeamCreate: enabled,
      inviteRequired: enabled,
    });
    check(changed.memberTeamCreate === enabled && changed.inviteRequired === enabled);
    const reloaded = (await api(workspace, "auth.info")).team;
    check(reloaded.memberTeamCreate === enabled && reloaded.inviteRequired === enabled);
  }
  console.log("OK. Original protected, editor creation opt-in and SSO invitation policy persisted.");

  const created = await api(workspace, "teams.create", { name: "Charlie" });
  const current = await acceptTransfer(third, created.transferUrl);
  check(current.id === created.team.id && !current.workspaceAddressLocked);
  step = "reject invalid and occupied addresses";
  for (const subdomain of ["admin", "bad.host", "bravo", "app"]) {
    await send(third, "/api/teams.update", { subdomain }, [400]);
  }
  step = "rename Charlie to delta";
  const updated = JSON.parse((await send(third, "/api/teams.update", { subdomain: "delta" })).text);
  check(updated.data.url === "https://" + renamed);
  check((await acceptTransfer(renamed, updated.transferUrl)).id === current.id);
  step = "redirect historical address and reject reuse";
  const page = "/home?ref=old";
  const redirect = await send(third, page, undefined, [302]);
  check(redirect.location === "https://" + renamed + page);
  await send(renamed, "/api/teams.update", { subdomain: "charlie" }, [400]);
  console.log("OK. Subdomain conflicts rejected, login transferred and old bookmark redirected.");

  const code = await deletionCode(renamed);
  step = "reject wrong code";
  await send(renamed, "/api/teams.delete", { code: "INVALID0" }, [400]);
  check((await api(renamed, "auth.info")).team.id === current.id);
  await api(renamed, "teams.delete", { code });
  step = "verify removal and surviving workspaces";
  check(!sessions.get(renamed).accessToken);
  await send(renamed, "/api/auth.config", {}, [404]);
  check((await api(second, "auth.config")).name === "Bravo");
  const saved = await api(workspace, "documents.info", { id: original.document });
  check((saved.document ?? saved).text.includes(marker));
  console.log("OK. Emailed code required, session cleared, Bravo and original document preserved.");
}

async function run() {
  check(process.env.URL === "https://" + root && process.env.SMTP_HOST === "mailpit");
  const [phase, record] = process.argv.slice(2);
  if (phase === "seed") {
    check(process.env.ENABLE_MULTI_WORKSPACE === "false");
    step = "create single workspace";
    await send(root, "/api/installation.create", {
      teamName: "Legacy",
      userName: "Original user",
      userEmail: email,
    }, [302, 303]);
    await send(root, "/home");
    const { user, team } = await api(root, "auth.info");
    check(team.url === "https://" + root && user.email === email);
    const collection = await api(root, "collections.create", { name: "Original collection", sharing: false });
    const document = await api(root, "documents.create", {
      collectionId: collection.id,
      title: "Original document",
      text: marker,
      publish: true,
    });
    check(document.publishedAt && document.text.includes(marker));
    console.log(JSON.stringify({
      user: user.id,
      team: team.id,
      collection: collection.id,
      document: document.id,
      collectionPath: collection.url,
      documentPath: document.path,
    }));
    return;
  }

  const original = JSON.parse(record);
  check((await api(root, "auth.config")).requiresWorkspace);
  check((await api(workspace, "auth.config")).name === "Legacy");
  for (const [type, path] of [["doc", original.documentPath], ["collection", original.collectionPath]]) {
    step = "check original " + type + " bookmark";
    check(path.startsWith("/" + type + "/"));
    const bookmark = path + "?ref=legacy&view=original";
    const redirect = await send(root, bookmark, undefined, [302]);
    check(redirect.location === "https://" + workspace + bookmark);
  }
  console.log("OK. Original document and collection bookmarks preserve path and query.");
  await signIn();
  await send(workspace, "/home");
  const { team, user } = await api(workspace, "auth.info");
  check(team.id === original.team && team.url === "https://" + workspace);
  check(user.id === original.user && user.email === email);
  const result = await api(workspace, "documents.info", { id: original.document });
  const document = result.document ?? result;
  check(document.id === original.document && document.collectionId === original.collection);
  check(document.text.includes(marker) && document.title === "Original document");
  if (phase === "migrate") {
    const created = await api(workspace, "teams.create", { name: "Bravo" });
    check(created.team.id !== original.team && created.team.url === "https://" + second);
    console.log("OK. Migrated existing account and document to app, then added Bravo.");
  }
  check((await api(second, "auth.config")).name === "Bravo");
  if (phase === "manage") {
    await manage(original, team);
  }
}

try {
  await run();
} catch {
  // Avoid logging one-time URLs, cookies, mail or API response bodies.
  console.error("Migration test failed at " + step);
  process.exitCode = 1;
}
