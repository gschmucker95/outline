import Router from "@koa/router";
import { subMinutes } from "date-fns";
import { UserRole } from "@shared/types";
import teamCreator from "@server/commands/teamCreator";
import teamUpdater from "@server/commands/teamUpdater";
import {
  deleteWorkspace,
  requestWorkspaceDeletion,
} from "@server/commands/workspaceDeletion";
import ConfirmTeamDeleteEmail from "@server/emails/templates/ConfirmTeamDeleteEmail";
import env from "@server/env";
import { ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import { Team, TeamDomain, User } from "@server/models";
import { authorize } from "@server/policies";
import { presentTeam, presentPolicies } from "@server/presenters";
import { AuthenticationType } from "@server/types";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { SessionsCookieHelper } from "@server/utils/SessionsCookieHelper";
import { safeEqual } from "@server/utils/crypto";
import { clearCSRFCookie } from "@server/utils/csrf";
import * as T from "./schema";

const router = new Router();

const handleTeamUpdate = async (ctx: Context<T.TeamsUpdateSchemaReq>) => {
  const { transaction } = ctx;
  const { user } = ctx.auth;
  const team = await Team.findByPk(user.teamId, {
    include: [{ model: TeamDomain, separate: true }],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  authorize(user, "update", team);

  const previousSubdomain = team.subdomain;
  const updatedTeam = await teamUpdater(ctx, {
    params: ctx.input.body,
    user,
    team,
  });

  const transferSession =
    env.ENABLE_MULTI_WORKSPACE &&
    !env.isCloudHosted &&
    ctx.auth.type === AuthenticationType.APP &&
    ctx.input.body.subdomain !== undefined &&
    updatedTeam.subdomain !== previousSubdomain &&
    updatedTeam.url !== new URL(ctx.href).origin;

  ctx.body = {
    data: presentTeam(updatedTeam),
    policies: presentPolicies(user, [updatedTeam]),
    ...(transferSession && {
      transferUrl: `${updatedTeam.url}/auth/redirect?token=${user.getTransferToken(
        ctx.auth.service
      )}`,
    }),
  };
};

router.post(
  "team.update",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.TeamsUpdateSchema),
  transaction(),
  handleTeamUpdate
);

router.post(
  "teams.update",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.TeamsUpdateSchema),
  transaction(),
  handleTeamUpdate
);

router.post(
  "teams.requestDelete",
  rateLimiter(RateLimiterStrategy.FivePerHour),
  auth(),
  async (ctx: Context) => {
    if (!env.EMAIL_ENABLED) {
      throw ValidationError("Email support is not set up for this instance");
    }

    const { user } = ctx.auth;
    const { team } = user;
    const multiWorkspace = env.ENABLE_MULTI_WORKSPACE && !env.isCloudHosted;
    let deleteConfirmationCode: string;
    if (multiWorkspace) {
      deleteConfirmationCode = await requestWorkspaceDeletion(ctx);
    } else {
      authorize(user, "delete", team);
      deleteConfirmationCode = team.getDeleteConfirmationCode(user);
    }

    await new ConfirmTeamDeleteEmail({
      to: user.email,
      language: user.language,
      deleteConfirmationCode,
      ...(multiWorkspace && { teamName: team.name, teamUrl: team.url }),
    }).schedule();

    ctx.body = {
      success: true,
    };
  }
);

router.post(
  "teams.delete",
  rateLimiter(RateLimiterStrategy.TenPerHour),
  auth(),
  validate(T.TeamsDeleteSchema),
  transaction(),
  async (ctx: Context<T.TeamsDeleteSchemaReq>) => {
    const { auth } = ctx;
    const { code } = ctx.input.body;
    const { user } = auth;
    const { team } = user;

    if (env.ENABLE_MULTI_WORKSPACE && !env.isCloudHosted) {
      await deleteWorkspace(ctx, code);

      const sessions = SessionsCookieHelper.read(ctx);
      delete sessions[team.id];
      SessionsCookieHelper.write(ctx, sessions);
      ctx.cookies.set("accessToken", "", {
        sameSite: "lax",
        expires: subMinutes(new Date(), 1),
      });
      clearCSRFCookie(ctx);
    } else {
      authorize(user, "delete", team);
      if (env.EMAIL_ENABLED) {
        const deleteConfirmationCode = team.getDeleteConfirmationCode(user);

        if (!safeEqual(code, deleteConfirmationCode)) {
          throw ValidationError("The confirmation code was incorrect");
        }
      }

      await team.destroyWithCtx(ctx);
    }

    ctx.body = {
      success: true,
    };
  }
);

router.post(
  "teams.create",
  rateLimiter(RateLimiterStrategy.FivePerHour),
  auth({ type: AuthenticationType.APP }),
  validate(T.TeamsCreateSchema),
  transaction(),
  async (ctx: Context<T.TeamsCreateSchemaReq>) => {
    const { transaction } = ctx;
    const { user } = ctx.auth;
    const { name } = ctx.input.body;

    const existingTeam = await Team.scope(
      "withAuthenticationProviders"
    ).findByPk(user.teamId, {
      rejectOnEmpty: true,
      transaction,
    });

    authorize(user, "createTeam", existingTeam);

    const authenticationProviders = existingTeam.authenticationProviders.map(
      (provider) => ({
        name: provider.name,
        providerId: provider.providerId,
        ...(env.ENABLE_MULTI_WORKSPACE &&
          !env.isCloudHosted && { enabled: provider.enabled }),
      })
    );

    const team = await teamCreator(ctx, {
      name,
      subdomain: name,
      authenticationProviders,
    });

    const newUser = await User.createWithCtx(ctx, {
      teamId: team.id,
      name: user.name,
      email: user.email,
      role: UserRole.Admin,
    });

    ctx.body = {
      success: true,
      data: {
        team: presentTeam(team),
        transferUrl: `${
          team.url
        }/auth/redirect?token=${newUser?.getTransferToken()}`,
      },
    };
  }
);

export default router;
