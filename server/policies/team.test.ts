import { UserRole } from "@shared/types";
import env from "@server/env";
import { TeamFlag } from "@server/models/Team";
import { buildUser, buildTeam, buildAdmin } from "@server/test/factories";
import { setSelfHosted } from "@server/test/support";
import { serialize } from "./index";

describe("policies/team", () => {
  it("should allow reading only", async () => {
    setSelfHosted();

    const team = await buildTeam();
    const user = await buildUser({
      teamId: team.id,
    });
    const abilities = serialize(user, team);
    expect(abilities.read).toBeTruthy();
    expect(abilities.createTeam).toEqual(false);
    expect(abilities.createAttachment).toBeTruthy();
    expect(abilities.createCollection).toBeTruthy();
    expect(abilities.createTemplate).toEqual(false);
    expect(abilities.createGroup).toEqual(false);
    expect(abilities.createIntegration).toEqual(false);
  });

  it("should allow admins to manage", async () => {
    setSelfHosted();

    const team = await buildTeam();
    const admin = await buildAdmin({
      teamId: team.id,
    });
    const abilities = serialize(admin, team);
    expect(abilities.read).toBeTruthy();
    expect(abilities.createTeam).toEqual(false);
    expect(abilities.createAttachment).toBeTruthy();
    expect(abilities.createCollection).toBeTruthy();
    expect(abilities.createTemplate).toBeTruthy();
    expect(abilities.createGroup).toBeTruthy();
    expect(abilities.createIntegration).toBeTruthy();
  });

  describe("self-hosted multi-workspace management", () => {
    beforeEach(() => {
      setSelfHosted();
      const previous = {
        ENABLE_MULTI_WORKSPACE: env.ENABLE_MULTI_WORKSPACE,
        ENABLE_WORKSPACE_DELETION: env.ENABLE_WORKSPACE_DELETION,
        PROTECT_DEFAULT_WORKSPACE: env.PROTECT_DEFAULT_WORKSPACE,
        MIGRATE_EXISTING_WORKSPACE: env.MIGRATE_EXISTING_WORKSPACE,
        EMAIL_ENABLED: env.EMAIL_ENABLED,
      };
      env.ENABLE_MULTI_WORKSPACE = true;
      env.ENABLE_WORKSPACE_DELETION = false;
      env.PROTECT_DEFAULT_WORKSPACE = true;
      env.MIGRATE_EXISTING_WORKSPACE = false;
      env.EMAIL_ENABLED = true;

      return () => {
        Object.assign(env, previous);
      };
    });

    it("allows editors to create workspaces only after explicit opt-in", async () => {
      const team = await buildTeam({ memberTeamCreate: true });
      const admin = await buildAdmin({ teamId: team.id });
      const member = await buildUser({ teamId: team.id, role: UserRole.Member });
      const other = await buildAdmin();
      expect(serialize(admin, team).createTeam).toBe(true);
      expect(serialize(admin, team).delete).toBe(false);
      expect(serialize(member, team).createTeam).toBe(false);
      expect(serialize(other, team).createTeam).toBe(false);

      team.setFlag(TeamFlag.MultiWorkspaceEditorCreation);
      expect(serialize(member, team).createTeam).toBe(true);
      for (const role of [UserRole.Guest, UserRole.Viewer]) {
        const user = await buildUser({ teamId: team.id, role });
        expect(serialize(user, team).createTeam).toBe(false);
      }

      team.setFlag(TeamFlag.MultiWorkspaceEditorCreation, false);
      expect(serialize(member, team).createTeam).toBe(false);
    });

    it("restricts deletion to admins of this team with email enabled", async () => {
      env.ENABLE_WORKSPACE_DELETION = true;
      const team = await buildTeam();
      const admin = await buildAdmin({ teamId: team.id });
      expect(serialize(admin, team).delete).toBe(true);
      expect(serialize(await buildAdmin(), team).delete).toBe(false);
      for (const role of [UserRole.Member, UserRole.Viewer, UserRole.Guest]) {
        const user = await buildUser({ teamId: team.id, role });
        expect(serialize(user, team).delete).toBe(false);
      }

      env.EMAIL_ENABLED = false;
      expect(serialize(admin, team).delete).toBe(false);
      env.EMAIL_ENABLED = true;
      env.ENABLE_MULTI_WORKSPACE = false;
      expect(serialize(admin, team).delete).toBe(false);
    });

    it.each([TeamFlag.MultiWorkspacePrimary, TeamFlag.MultiWorkspaceMigrated])(
      "protects a workspace marked %s, including during migration",
      async (flag) => {
        env.ENABLE_WORKSPACE_DELETION = true;
        const team = await buildTeam({ flags: { [flag]: 1 } });
        const admin = await buildAdmin({ teamId: team.id });
        expect(serialize(admin, team).delete).toBe(false);
        env.PROTECT_DEFAULT_WORKSPACE = false;
        expect(serialize(admin, team).delete).toBe(true);
        env.MIGRATE_EXISTING_WORKSPACE = true;
        expect(serialize(admin, team).delete).toBe(false);
      }
    );
  });

  it("should allow creation on hosted envs", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({
      teamId: team.id,
    });
    const abilities = serialize(admin, team);
    expect(abilities.read).toBeTruthy();
    expect(abilities.createTeam).toBeTruthy();
    expect(abilities.createAttachment).toBeTruthy();
    expect(abilities.createCollection).toBeTruthy();
    expect(abilities.createTemplate).toBeTruthy();
    expect(abilities.createGroup).toBeTruthy();
    expect(abilities.createIntegration).toBeTruthy();
  });

  it("should not allow creation from another team", async () => {
    const team = await buildTeam({ memberTeamCreate: true });
    const admin = await buildAdmin();
    expect(serialize(admin, team).createTeam).toEqual(false);
  });

  describe("read template", () => {
    const permissions = new Map<UserRole, boolean>([
      [UserRole.Admin, true],
      [UserRole.Member, true],
      [UserRole.Viewer, false],
      [UserRole.Guest, false],
    ]);
    for (const [role, permission] of permissions.entries()) {
      it(`check permission for ${role}`, async () => {
        const team = await buildTeam();
        const user = await buildUser({
          teamId: team.id,
          role,
        });

        const abilities = serialize(user, team);
        expect(abilities.readTemplate).toEqual(permission);
      });
    }
  });

  describe("create template", () => {
    const permissions = new Map<UserRole, boolean>([
      [UserRole.Admin, true],
      [UserRole.Member, false],
      [UserRole.Viewer, false],
      [UserRole.Guest, false],
    ]);
    for (const [role, permission] of permissions.entries()) {
      it(`check permission for ${role}`, async () => {
        const team = await buildTeam();
        const user = await buildUser({
          teamId: team.id,
          role,
        });

        const abilities = serialize(user, team);
        expect(abilities.createTemplate).toEqual(permission);
      });
    }
  });

  describe("update template", () => {
    const permissions = new Map<UserRole, boolean>([
      [UserRole.Admin, true],
      [UserRole.Member, false],
      [UserRole.Viewer, false],
      [UserRole.Guest, false],
    ]);
    for (const [role, permission] of permissions.entries()) {
      it(`check permission for ${role}`, async () => {
        const team = await buildTeam();
        const user = await buildUser({
          teamId: team.id,
          role,
        });

        const abilities = serialize(user, team);
        expect(abilities.updateTemplate).toEqual(permission);
      });
    }
  });
});
