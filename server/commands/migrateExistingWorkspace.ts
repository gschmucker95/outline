import { getBaseDomain, isReservedSubdomain, parseDomain } from "@shared/utils/domains";
import { TeamValidation } from "@shared/validations";
import env from "@server/env";
import Logger from "@server/logging/Logger";
import Team, { TeamFlag } from "@server/models/Team";
import { LockHelper } from "@server/storage/LockHelper";
import { sequelize } from "@server/storage/database";
import { validateWorkspaceOrigin } from "@server/utils/workspaceHost";

/**
 * Validate the migration request before any database migrations are run.
 *
 * @param noMigrate whether database changes are disabled on this startup.
 * @returns the validated label or undefined for a normal startup.
 * @throws if the requested migration cannot be performed safely.
 */
export function workspaceMigrationTarget(noMigrate: boolean) {
  if (env.ENABLE_MULTI_WORKSPACE) {
    validateWorkspaceOrigin(env.URL);
  }
  if (!env.MIGRATE_EXISTING_WORKSPACE) {
    return;
  }
  if (noMigrate || !env.ENABLE_MULTI_WORKSPACE || env.isCloudHosted) {
    return refuse("Enable self-hosted multi-workspace mode and allow migrations.");
  }

  const label = env.DEFAULT_WORKSPACE_SUBDOMAIN;
  if (
    !label ||
    label.length < TeamValidation.minSubdomainLength ||
    label.length > TeamValidation.maxSubdomainLength ||
    !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(label) ||
    isReservedSubdomain(label)
  ) {
    return refuse(
      "Set DEFAULT_WORKSPACE_SUBDOMAIN to an available lowercase DNS label. For app, use a URL without the app. prefix."
    );
  }
  return label;
}

/**
 * Convert exactly one existing team, keeping its identity, content and
 * memberships. The migration marker and the new address commit together.
 *
 * @param label validated target subdomain.
 * @throws if the existing team or its destination is ambiguous.
 */
export async function migrateExistingWorkspace(label: string) {
  const migrated = await sequelize.transaction(async (transaction) => {
    await LockHelper.acquire(sequelize, "installation:create", transaction);

    // Block concurrent inserts as well as updates while checking cardinality.
    // The global migration advisory lock is on a different connection.
    const schema = env.DATABASE_SCHEMA
      ? sequelize.getQueryInterface().quoteIdentifier(env.DATABASE_SCHEMA) + "."
      : "";
    await sequelize.query(
      `LOCK TABLE ${schema}"teams" IN SHARE ROW EXCLUSIVE MODE`,
      { transaction }
    );

    const teams = await Team.unscoped().findAll({
      paranoid: false,
      transaction,
    });
    const marked = teams.filter((team) =>
      team.getFlag(TeamFlag.MultiWorkspaceMigrated)
    );
    const active = teams.filter((team) => !team.deletedAt);

    if (marked.length > 1 || (!marked.length && active.length !== 1)) {
      return refuse(
        "Expected exactly one existing workspace. For an empty or already multi-workspace installation set MIGRATE_EXISTING_WORKSPACE=false."
      );
    }
    const original = marked[0] ?? active[0];
    if (!original || original.deletedAt || original.isSuspended || original.domain) {
      return refuse("The original workspace is unavailable or uses a custom domain.");
    }
    if (marked.length) {
      if (original.subdomain !== label) {
        return refuse("The workspace has already been migrated to another subdomain.");
      }
      return false;
    }

    const destination = new URL(env.URL);
    destination.hostname = `${label}.${getBaseDomain()}`;
    if (
      parseDomain(destination.href).teamSubdomain !== label ||
      teams.some(
        (team) =>
          team.id !== original.id &&
          (team.subdomain === label ||
            team.previousSubdomains?.includes(label) ||
            team.domain === destination.hostname)
      )
    ) {
      return refuse("The destination is already used or reserved.");
    }

    original.subdomain = label;
    original.setFlag(TeamFlag.MultiWorkspaceMigrated);
    await original.save({ transaction });
    return true;
  });

  Logger.info(
    "database",
    migrated
      ? "Workspace migration completed. Set MIGRATE_EXISTING_WORKSPACE=false after verification."
      : "Workspace migration already completed. No changes were made."
  );
}

/**
 * Mark the first active workspace on upgrades from multi-workspace builds
 * that predate primary flags. A migrated workspace already carries its marker.
 * Do not elect another primary if an operator deliberately deleted the first.
 */
export async function markOriginalWorkspace() {
  await sequelize.transaction(async (transaction) => {
    await LockHelper.acquire(sequelize, "installation:create", transaction);
    const teams = await Team.unscoped().findAll({
      paranoid: false,
      attributes: ["id", "flags", "deletedAt", "suspendedAt", "createdAt"],
      order: [
        ["createdAt", "ASC"],
        ["id", "ASC"],
      ],
      transaction,
    });
    if (teams.some((team) => team.isPrimaryWorkspace)) {
      return;
    }
    const original = teams.find((team) => !team.deletedAt && !team.isSuspended);
    if (original) {
      await original.reload({ transaction, lock: transaction.LOCK.UPDATE });
      original.setFlag(TeamFlag.MultiWorkspacePrimary);
      await original.save({ fields: ["flags"], transaction });
    }
  });
}

function refuse(reason: string): never {
  throw new Error(`Workspace migration refused. ${reason}`);
}
