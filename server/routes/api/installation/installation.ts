import Router from "@koa/router";
import { Client, UserRole } from "@shared/types";
import teamCreator from "@server/commands/teamCreator";
import env from "@server/env";
import { ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { Team, User } from "@server/models";
import { TeamFlag } from "@server/models/Team";
import { LockHelper } from "@server/storage/LockHelper";
import { sequelize } from "@server/storage/database";
import type { Context } from "@server/types";
import { signIn } from "@server/utils/authentication";
import { getVersion, getVersionInfo } from "@server/utils/getInstallationInfo";
import * as T from "./schema";

// Note: This entire router is only mounted in self-hosted installations.
const router = new Router();

router.post(
  "installation.create",
  validate(T.InstallationCreateSchema),
  transaction(),
  async (ctx: Context<T.InstallationCreateSchemaReq>) => {
    const { teamName, userName, userEmail } = ctx.input.body;
    const { transaction } = ctx;

    if (env.ENABLE_MULTI_WORKSPACE) {
      if (ctx.host !== new URL(env.URL).host) {
        throw ValidationError("Run setup on the application host");
      }

      // Serialize concurrent setup requests against an initially empty table.
      await LockHelper.acquire(sequelize, "installation:create", transaction);
    }

    // Check that this can only be called when there are no existing teams
    const existingTeamCount = await Team.count({ transaction });
    if (existingTeamCount > 0) {
      throw ValidationError("Installation already has existing teams");
    }

    const team = await teamCreator(ctx, {
      name: teamName,
      subdomain: teamName,
      authenticationProviders: [],
    });

    if (env.ENABLE_MULTI_WORKSPACE) {
      team.setFlag(TeamFlag.MultiWorkspacePrimary);
      await team.save({ transaction });
    }

    const user = await User.createWithCtx(ctx, {
      name: userName,
      email: userEmail,
      teamId: team.id,
      role: UserRole.Admin,
    });

    await signIn(ctx, "email", {
      user,
      team,
      isNewTeam: true,
      isNewUser: true,
      client: Client.Web,
    });
  }
);

router.post("installation.info", auth(), async (ctx: Context) => {
  const currentVersion = getVersion();
  const { latestVersion, versionsBehind } =
    await getVersionInfo(currentVersion);

  ctx.body = {
    data: {
      version: currentVersion,
      latestVersion,
      versionsBehind,
    },
    policies: [],
  };
});

export default router;
