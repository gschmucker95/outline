import { escape } from "es-toolkit/compat";
import { Op } from "sequelize";
import { TeamPreference } from "@shared/types";
import {
  getBaseDomain,
  isReservedSubdomain,
  parseDomain,
} from "@shared/utils/domains";
import env from "@server/env";
import { Integration } from "@server/models";
import Team, { TeamFlag } from "@server/models/Team";
import { getSessionRedirectUrl } from "@server/utils/authentication";
import { SessionsCookieHelper } from "@server/utils/SessionsCookieHelper";
import { isWorkspaceHost } from "@server/utils/workspaceHost";
import type { AppRenderOptions } from "./app";
import type { AppContext } from "@server/types";

/**
 * The self-hosted entry point has no user token. Provide same-installation
 * links without booting an authenticated client or exposing a team directory.
 *
 * @param ctx the incoming page request.
 * @returns whether the entry page handled this request.
 */
export async function showRememberedWorkspaces(ctx: AppContext) {
  if (
    !env.ENABLE_MULTI_WORKSPACE ||
    ctx.path !== "/" ||
    ctx.host !== new URL(env.URL).host
  ) {
    return false;
  }

  ctx.set("Cache-Control", "private, no-store");
  if (typeof ctx.query.subdomain === "string") {
    const label = ctx.query.subdomain.trim().toLowerCase();
    if (
      !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(label) ||
      isReservedSubdomain(label)
    ) {
      ctx.redirect("/");
      return true;
    }

    const target = new URL(env.URL);
    target.hostname = `${label}.${getBaseDomain()}`;
    ctx.redirect(target.origin);
    return true;
  }

  if (!ctx.cookies.get("sessions")) {
    return false;
  }

  const teams = (await SessionsCookieHelper.reconcile(ctx)).filter(
    (team) =>
      team.subdomain &&
      !team.domain &&
      isWorkspaceHost(new URL(team.url).host, env.URL)
  );
  if (!teams.length) {
    return false;
  }

  const german = ctx.acceptsLanguages("en", "de") === "de";
  const title = german ? "Workspace auswählen" : "Choose workspace";
  const links = teams
    .map(
      (team) =>
        `<a href="${escape(team.url)}">${escape(team.name)}<small>${escape(
          new URL(team.url).host
        )}</small></a>`
    )
    .join("");

  ctx.type = "html";
  ctx.body = `<!doctype html>
<html lang="${german ? "de" : "en"}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${title} · ${escape(env.APP_NAME)}</title>
<style>
  :root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif }
  main { max-width: 25rem; margin: 12vh auto; padding: 1.25rem }
  h1 { font-size: 1.6rem; margin: .25rem 0 1.5rem }
  small { display: block; opacity: .7; font-weight: normal }
  a, input, button { border: 1px solid #8887; border-radius: .55rem; padding: .8rem 1rem }
  a { display: block; color: inherit; margin: .6rem 0; text-decoration: none; font-weight: 600; overflow-wrap: anywhere }
  a:hover, a:focus-visible { background: #8882 }
  form { margin-top: 2rem }
  div { display: flex; gap: .5rem; margin-top: .5rem }
  input, button { font: inherit; min-width: 0 }
  input { flex: 1 }
  button { background: #2459cc; color: white; cursor: pointer }
</style></head>
<body><main><small>${escape(env.APP_NAME)}</small><h1>${title}</h1>
<nav>${links}</nav>
<form action="/" method="get">
  <label for="subdomain">${german ? "Anderer Workspace" : "Another workspace"}</label>
  <div><input id="subdomain" name="subdomain" required minlength="2" maxlength="63"
    placeholder="Subdomain" pattern="[a-zA-Z0-9][a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9]">
    <button>${german ? "Öffnen" : "Open"}</button></div>
  <small>.${escape(getBaseDomain())}</small>
</form></main></body></html>`;
  return true;
}

/**
 * Returns the URL to redirect an app request to when the request did not
 * arrive on the canonical host of a usable workspace. When no workspace is
 * found, the sessions cookie is reconciled.
 *
 * @param ctx the request context.
 * @param team the workspace for the request host, if any.
 * @returns the URL to redirect to, or undefined to render the app.
 */
export async function getWorkspaceRedirectUrl(
  ctx: AppContext,
  team: Team | null | undefined
): Promise<string | undefined> {
  if (!env.usesWorkspaceSubdomains) {
    return;
  }

  if (team && !team.isSuspended) {
    if (team.isTeamUrl(ctx.href)) {
      return;
    }

    const url = new URL(team.url);
    url.pathname = ctx.path;
    url.search = ctx.search;
    return url.toString();
  }

  if (env.isProduction && ctx.hostname !== parseDomain(env.URL).host) {
    return env.URL;
  }

  if (team) {
    return;
  }

  // Old single-instance bookmarks belong to the migrated workspace, even if
  // the browser happens to have an active session in a different workspace.
  if (
    env.ENABLE_MULTI_WORKSPACE &&
    ctx.host === new URL(env.URL).host &&
    /^\/(doc|collection)\//.test(ctx.path)
  ) {
    const original = await Team.findOne({
      where: {
        flags: { [Op.contains]: { [TeamFlag.MultiWorkspaceMigrated]: 1 } },
      },
    });
    if (original?.subdomain && !original.isSuspended && !original.domain) {
      const target = new URL(original.url);
      target.pathname = ctx.path;
      target.search = ctx.search;
      return target.toString();
    }
  }

  const teams = await SessionsCookieHelper.reconcile(ctx);

  // Links to app paths on the root domain, such as those in emails, are sent
  // on to the workspace the browser is signed in to.
  if (isPublicAppPath(ctx.path)) {
    return;
  }

  return getSessionRedirectUrl(ctx, teams);
}

/**
 * Returns the options used to render the app shell for a workspace.
 *
 * @param team the workspace for the request host, if any.
 * @returns the render options.
 */
export async function getWorkspaceRenderOptions(
  team: Team | null | undefined
): Promise<AppRenderOptions> {
  const analytics = await Integration.findAnalyticsIntegrationsForTeam(
    team?.id
  );

  if (!team?.getPreference(TeamPreference.PublicBranding)) {
    return { analytics };
  }

  return {
    analytics,
    title: team.name || undefined,
    description: team.description || undefined,
    shortcutIcon: team.avatarUrl
      ? ((await team.publicAvatarUrl()) ?? undefined)
      : undefined,
  };
}

// Client routes that render without an authenticated session.
const publicAppPaths = [
  "/",
  "/create",
  "/logout",
  "/desktop-redirect",
  "/oauth/authorize",
];

function isPublicAppPath(pathname: string) {
  return publicAppPaths.includes(pathname.replace(/\/+$/, "") || "/");
}
