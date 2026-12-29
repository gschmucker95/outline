import { getBaseDomain } from "@shared/utils/domains";
import env from "@server/env";
import Team, { TeamFlag } from "@server/models/Team";
import {
  buildAdmin,
  buildSubdomain,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { setSelfHosted, withContext } from "@server/test/support";
import { AuthenticationType } from "@server/types";
import { isWorkspaceSubdomain } from "@server/utils/workspaceSubdomain";
import teamUpdater from "./teamUpdater";

describe("self-hosted workspace addresses", () => {
  beforeEach(() => {
    setSelfHosted();
    const previous = {
      ENABLE_MULTI_WORKSPACE: env.ENABLE_MULTI_WORKSPACE,
      PROTECT_DEFAULT_WORKSPACE: env.PROTECT_DEFAULT_WORKSPACE,
      MIGRATE_EXISTING_WORKSPACE: env.MIGRATE_EXISTING_WORKSPACE,
    };
    env.ENABLE_MULTI_WORKSPACE = true;
    env.PROTECT_DEFAULT_WORKSPACE = true;
    env.MIGRATE_EXISTING_WORKSPACE = false;
    return () => {
      Object.assign(env, previous);
    };
  });

  it("only accepts unreserved labels of 2 to 32 characters", () => {
    for (const label of ["a1", "wiki-2", "a".repeat(32)]) {
      expect(isWorkspaceSubdomain(label)).toBe(true);
    }
    for (const label of [
      null,
      "",
      "a",
      "a".repeat(33),
      "admin",
      "app",
      "Wiki",
      "wiki.",
      "wiki.test",
      "wiki/path",
      "wiki:80",
      "wiki-",
      "-wiki",
      "xn--abc",
    ]) {
      expect(isWorkspaceSubdomain(label)).toBe(false);
    }
  });

  it("retains old addresses for redirects and future allocations", async () => {
    const previous = [buildSubdomain(), buildSubdomain(), buildSubdomain()];
    const current = buildSubdomain();
    const team = await buildTeam({
      subdomain: current,
      previousSubdomains: previous,
    });
    const user = await buildAdmin({ teamId: team.id });
    const subdomain = buildSubdomain();
    await withContext(user, (ctx) =>
      teamUpdater(ctx, { user, team, params: { subdomain } })
    );

    await team.reload();
    expect(team.subdomain).toBe(subdomain);
    expect(team.previousSubdomains).toEqual([...previous, current]);
    expect((await Team.findBySubdomain(current))?.id).toBe(team.id);
    expect(await Team.findAvailableSubdomain(current)).not.toBe(current);
  });

  it("reserves active, historical, custom and deleted addresses", async () => {
    const current = buildSubdomain();
    const previous = buildSubdomain();
    const custom = buildSubdomain();
    const deleted = buildSubdomain();
    await buildTeam({
      subdomain: current,
      previousSubdomains: [previous],
      domain: `${custom}.${getBaseDomain()}`,
    });
    const removed = await buildTeam({ subdomain: deleted });
    await removed.destroy();
    const team = await buildTeam({ subdomain: buildSubdomain() });
    const user = await buildAdmin({ teamId: team.id });
    for (const subdomain of [current, previous, custom, deleted]) {
      await expect(
        withContext(user, (ctx) =>
          teamUpdater(ctx, { user, team, params: { subdomain } })
        )
      ).rejects.toThrow("Subdomain is already in use");
    }
  });

  it.each([TeamFlag.MultiWorkspacePrimary, TeamFlag.MultiWorkspaceMigrated])(
    "protects a workspace marked %s",
    async (flag) => {
      const team = await buildTeam({
        subdomain: buildSubdomain(),
        flags: { [flag]: 1 },
      });
      const user = await buildAdmin({ teamId: team.id });
      const params = { subdomain: buildSubdomain() };
      await expect(
        withContext(user, (ctx) => teamUpdater(ctx, { user, team, params }))
      ).rejects.toThrow("This workspace address cannot be changed");
    }
  );

  it("requires a workspace administrator session", async () => {
    const team = await buildTeam({ subdomain: buildSubdomain() });
    const admin = await buildAdmin({ teamId: team.id });
    const member = await buildUser({ teamId: team.id });
    const params = { subdomain: buildSubdomain() };
    for (const user of [member, await buildAdmin()]) {
      await expect(
        withContext(user, (ctx) => teamUpdater(ctx, { user, team, params }))
      ).rejects.toThrow("An administrator session is required");
    }
    await expect(
      withContext(admin, (ctx) => {
        ctx.auth.type = AuthenticationType.API;
        return teamUpdater(ctx, { user: admin, team, params });
      })
    ).rejects.toThrow("An administrator session is required");
  });

  it("only releases the primary address after migration and protection are disabled", async () => {
    const team = await buildTeam({
      subdomain: buildSubdomain(),
      flags: { [TeamFlag.MultiWorkspaceMigrated]: 1 },
    });
    const user = await buildAdmin({ teamId: team.id });
    const params = { subdomain: buildSubdomain() };
    env.PROTECT_DEFAULT_WORKSPACE = false;
    env.MIGRATE_EXISTING_WORKSPACE = true;
    await expect(
      withContext(user, (ctx) => teamUpdater(ctx, { user, team, params }))
    ).rejects.toThrow("This workspace address cannot be changed");
    env.MIGRATE_EXISTING_WORKSPACE = false;
    await withContext(user, (ctx) => teamUpdater(ctx, { user, team, params }));
    expect((await team.reload()).subdomain).toBe(params.subdomain);
  });

  it("requires an explicit opt-in for workspace creation by editors", async () => {
    const team = await buildTeam({ memberTeamCreate: true });
    const user = await buildAdmin({ teamId: team.id });
    const flag = TeamFlag.MultiWorkspaceEditorCreation;
    await withContext(user, (ctx) =>
      teamUpdater(ctx, { user, team, params: { description: "Test" } })
    );
    expect((await team.reload()).getFlag(flag)).toBe(0);

    for (const memberTeamCreate of [true, false]) {
      await withContext(user, (ctx) =>
        teamUpdater(ctx, { user, team, params: { memberTeamCreate } })
      );
      expect((await team.reload()).getFlag(flag)).toBe(Number(memberTeamCreate));
    }
  });
});
