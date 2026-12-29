import env from "@server/env";
import { Team, type User } from "@server/models";
import { buildAdmin, buildSubdomain, buildTeam } from "@server/test/factories";
import { setSelfHosted, withContext } from "@server/test/support";
import { AuthenticationType } from "@server/types";
import { deleteWorkspace, requestWorkspaceDeletion } from "./workspaceDeletion";

describe("self-hosted workspace deletion", () => {
  beforeEach(() => {
    setSelfHosted();
    const previous = {
      ENABLE_MULTI_WORKSPACE: env.ENABLE_MULTI_WORKSPACE,
      ENABLE_WORKSPACE_DELETION: env.ENABLE_WORKSPACE_DELETION,
      EMAIL_ENABLED: env.EMAIL_ENABLED,
    };
    env.ENABLE_MULTI_WORKSPACE = true;
    env.ENABLE_WORKSPACE_DELETION = true;
    env.EMAIL_ENABLED = true;
    return () => {
      Object.assign(env, previous);
    };
  });

  it("only soft-deletes the confirmed workspace, even for matching emails", async () => {
    const first = await buildTeam({ subdomain: buildSubdomain() });
    const second = await buildTeam({ subdomain: buildSubdomain() });
    const admin = await buildAdmin({ teamId: first.id });
    const other = await buildAdmin({ teamId: second.id, email: admin.email });
    const colleague = await buildAdmin({ teamId: first.id });
    const code = await withContext(admin, requestWorkspaceDeletion);
    expect(code).toMatch(/^[A-F0-9]{8}$/);

    await expect(remove(other, code)).rejects.toThrow("incorrect or expired");
    await expect(remove(colleague, code)).rejects.toThrow("incorrect or expired");
    await expect(remove(admin, "")).rejects.toThrow("incorrect or expired");
    await remove(admin, code);

    expect(await Team.findByPk(first.id)).toBeNull();
    const deleted = await Team.findByPk(first.id, { paranoid: false });
    expect(deleted?.deletedAt).toBeInstanceOf(Date);
    expect(await Team.findByPk(second.id)).toBeTruthy();
  });

  it("invalidates earlier codes and rechecks deletion settings", async () => {
    const team = await buildTeam({ subdomain: buildSubdomain() });
    await buildTeam({ subdomain: buildSubdomain() });
    const admin = await buildAdmin({ teamId: team.id });
    const old = await withContext(admin, requestWorkspaceDeletion);
    const current = await withContext(admin, requestWorkspaceDeletion);
    await expect(remove(admin, old)).rejects.toThrow("incorrect or expired");

    env.EMAIL_ENABLED = false;
    await expect(remove(admin, current)).rejects.toMatchObject({ status: 403 });
    expect(await Team.findByPk(team.id)).toBeTruthy();
  });

  it("requires an app session for both actions", async () => {
    const admin = await buildAdmin();
    for (const type of [AuthenticationType.API, AuthenticationType.OAUTH]) {
      await expect(
        withContext(admin, (ctx) => {
          ctx.auth.type = type;
          return requestWorkspaceDeletion(ctx);
        })
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        withContext(admin, (ctx) => {
          ctx.auth.type = type;
          return deleteWorkspace(ctx, "");
        })
      ).rejects.toMatchObject({ status: 403 });
    }
  });

  it("does not issue a code without another active workspace", async () => {
    const admin = await buildAdmin();

    // Test workers share the database. Simulate an empty lookup without
    // altering any workspace owned by another test.
    const lookup = vi.spyOn(Team, "findOne").mockResolvedValueOnce(null);
    try {
      await expect(withContext(admin, requestWorkspaceDeletion)).rejects.toThrow(
        "The last active workspace cannot be deleted"
      );
    } finally {
      lookup.mockRestore();
    }
  });
});

function remove(user: User, code: string) {
  return withContext(user, (ctx) =>
    deleteWorkspace({ ...ctx, href: user.team.url }, code)
  );
}
