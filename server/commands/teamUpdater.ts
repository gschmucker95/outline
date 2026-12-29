import { has, isEqual } from "es-toolkit/compat";
import { TeamPreferenceDefaults } from "@shared/constants";
import { TeamPreference } from "@shared/types";
import env from "@server/env";
import { AuthorizationError, ValidationError } from "@server/errors";
import type { User } from "@server/models";
import {
  AuthenticationProvider,
  Collection,
  Team,
  TeamDomain,
} from "@server/models";
import { TeamFlag } from "@server/models/Team";
import { authorize } from "@server/policies";
import { LockHelper } from "@server/storage/LockHelper";
import { sequelize } from "@server/storage/database";
import { AuthenticationType, type Context } from "@server/types";
import {
  isWorkspaceSubdomain,
  workspaceSubdomainLock,
  workspaceSubdomainWhere,
} from "@server/utils/workspaceSubdomain";

type Props = {
  params: Partial<Omit<Team, "allowedDomains">> & { allowedDomains?: string[] };
  user: User;
  team: Team;
};

const teamUpdater = async (ctx: Context, { params, user, team }: Props) => {
  const { allowedDomains, preferences, subdomain, ...attributes } = params;
  team.fill(attributes);

  const multiWorkspace = env.ENABLE_MULTI_WORKSPACE && !env.isCloudHosted;
  const rename = subdomain !== undefined && subdomain !== team.subdomain;
  if (
    multiWorkspace &&
    (rename || typeof params.memberTeamCreate === "boolean")
  ) {
    if (
      ctx.auth.type !== AuthenticationType.APP ||
      !user.isAdmin ||
      user.teamId !== team.id
    ) {
      throw AuthorizationError("An administrator session is required");
    }

    // The upstream column defaults to true. Require an explicit opt-in.
    if (typeof params.memberTeamCreate === "boolean") {
      team.setFlag(
        TeamFlag.MultiWorkspaceEditorCreation,
        params.memberTeamCreate
      );
    }
  }

  // The caller's lock on the team row serializes this with provider disabling.
  if (team.changed("guestSignin") && !team.guestSignin) {
    const enabledProvider = await AuthenticationProvider.findOne({
      attributes: ["id"],
      where: { teamId: team.id, enabled: true },
      transaction: ctx.transaction,
    });

    if (!enabledProvider) {
      throw ValidationError("At least one authentication provider is required");
    }
  }

  if (attributes.defaultCollectionId) {
    const collection = await Collection.findOne({
      attributes: ["id"],
      where: {
        id: attributes.defaultCollectionId,
        teamId: team.id,
        ownerId: null,
      },
      transaction: ctx.transaction,
    });

    if (!collection) {
      throw ValidationError("Default collection not found");
    }
  }

  if (subdomain !== undefined && env.isCloudHosted) {
    const newSubdomain = subdomain === "" ? null : subdomain;

    if (newSubdomain && newSubdomain !== team.subdomain) {
      const existing = await Team.findOne({
        where: { subdomain: newSubdomain },
        paranoid: false,
        transaction: ctx.transaction,
      });

      if (existing) {
        throw ValidationError("Subdomain is already in use");
      }
    }

    team.subdomain = newSubdomain;
  } else if (multiWorkspace && rename) {
    if (team.isProtectedWorkspace || team.isSuspended || team.domain) {
      throw ValidationError("This workspace address cannot be changed");
    }
    if (!isWorkspaceSubdomain(subdomain)) {
      throw ValidationError("The workspace subdomain is invalid or reserved");
    }

    await LockHelper.acquire(sequelize, workspaceSubdomainLock, ctx.transaction);
    const existing = await Team.findOne({
      attributes: ["id"],
      where: workspaceSubdomainWhere(subdomain),
      paranoid: false,
      transaction: ctx.transaction,
    });
    if (existing) {
      throw ValidationError("Subdomain is already in use");
    }

    team.subdomain = subdomain;
  }

  if (allowedDomains !== undefined) {
    const existingAllowedDomains = await TeamDomain.findAll({
      where: { teamId: team.id },
      transaction: ctx.transaction,
    });

    // Only keep existing domains if they are still in the list of allowed domains
    const newAllowedDomains = team.allowedDomains.filter((existingTeamDomain) =>
      allowedDomains.includes(existingTeamDomain.name)
    );

    // Add new domains
    const existingDomains = team.allowedDomains.map((x) => x.name);
    const newDomains = allowedDomains.filter(
      (newDomain) => newDomain !== "" && !existingDomains.includes(newDomain)
    );
    // Created one at a time so that the limit check on each create counts the
    // domains added earlier in the same request.
    for (const newDomain of newDomains) {
      newAllowedDomains.push(
        await TeamDomain.createWithCtx(ctx, {
          name: newDomain,
          teamId: team.id,
          createdById: user.id,
        })
      );
    }

    // Destroy the existing TeamDomains that were removed
    const deletedDomains = existingAllowedDomains.filter(
      (x) => !allowedDomains.includes(x.name)
    );
    await Promise.all(deletedDomains.map((x) => x.destroyWithCtx(ctx)));
    team.allowedDomains = newAllowedDomains;
  }

  if (preferences) {
    const gated = [
      [TeamPreference.DefaultShareExpiryDays, "setDefaultShareExpiry"],
      [TeamPreference.SessionLengthDays, "setSessionLength"],
    ] as const;

    // Returning to the default stays possible after losing the entitlement.
    for (const [key, ability] of gated) {
      const value = preferences[key];
      if (
        has(preferences, key) &&
        value !== TeamPreferenceDefaults[key] &&
        value !== team.getPreference(key)
      ) {
        authorize(user, ability, team);
      }
    }

    for (const key of Object.values(TeamPreference)) {
      if (
        has(preferences, key) &&
        !isEqual(preferences[key], team.getPreference(key))
      ) {
        team.setPreference(key, preferences[key]);
      }
    }
  }

  return team.saveWithCtx(ctx);
};

export default teamUpdater;
