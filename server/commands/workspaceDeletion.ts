import { createHmac, randomBytes } from "node:crypto";
import { Op, type Transaction } from "sequelize";
import { Minute } from "@shared/utils/time";
import { AuthorizationError, ValidationError } from "@server/errors";
import { Team, User } from "@server/models";
import { authorize } from "@server/policies";
import { LockHelper } from "@server/storage/LockHelper";
import { sequelize } from "@server/storage/database";
import Redis from "@server/storage/redis";
import { AuthenticationType, type Context } from "@server/types";
import { safeEqual } from "@server/utils/crypto";

/**
 * Issue a short-lived email challenge for an authorized workspace admin.
 *
 * @param ctx the authenticated request.
 * @returns the code to send to this admin only.
 * @throws if the request cannot proceed or the code cannot be stored.
 */
export async function requestWorkspaceDeletion(ctx: Context) {
  const { user, type } = ctx.auth;
  if (type !== AuthenticationType.APP) {
    throw AuthorizationError();
  }
  authorize(user, "delete", user.team);
  await ensureAnotherWorkspace(user.teamId);

  const code = randomBytes(4).toString("hex").toUpperCase();
  await Redis.ephemeralClient.set(
    deletionKey(user),
    digest(user, code),
    "PX",
    10 * Minute.ms
  );
  return code;
}

/**
 * Soft-delete the current workspace inside the API transaction. The usual
 * cleanup task handles permanent deletion after the retention period.
 *
 * @param ctx the authenticated request.
 * @param code the emailed code submitted by the admin.
 * @throws if permissions, the active workspace count or the code are invalid.
 */
export async function deleteWorkspace(ctx: Context, code: string) {
  const { transaction, auth } = ctx;
  if (auth.type !== AuthenticationType.APP) {
    throw AuthorizationError();
  }
  authorize(auth.user, "delete", auth.user.team);

  // Serialize all deletes with one another and with installation and migration.
  await LockHelper.acquire(sequelize, "installation:create", transaction);
  const options = { transaction, lock: transaction.LOCK.NO_KEY_UPDATE };
  const team = await Team.findByPk(auth.user.teamId, options);
  const user = await User.findByPk(auth.user.id, options);
  if (!team || !user || !team.isTeamUrl(ctx.href)) {
    throw AuthorizationError();
  }
  authorize(user, "delete", team);
  await ensureAnotherWorkspace(team.id, transaction);

  const key = deletionKey(user);
  const expected = digest(user, code);
  const redis = Redis.ephemeralClient;

  // Allow a typo to be corrected, but never accept a superseded or expired code.
  if (
    !safeEqual(await redis.get(key), expected) ||
    !safeEqual(await redis.getdel(key), expected)
  ) {
    throw ValidationError("The confirmation code was incorrect or expired");
  }
  await team.destroyWithCtx(ctx);
}

async function ensureAnotherWorkspace(teamId: string, transaction?: Transaction) {
  const other = await Team.findOne({
    attributes: ["id"],
    where: { id: { [Op.ne]: teamId }, suspendedAt: null },
    transaction,
    lock: transaction?.LOCK.NO_KEY_UPDATE,
  });
  if (!other) {
    throw ValidationError("The last active workspace cannot be deleted");
  }
}

function deletionKey(user: User) {
  return `workspace-deletion:${user.teamId}:${user.id}`;
}

function digest(user: User, code: string) {
  const data = [user.teamId, user.id, user.email, code.toUpperCase()];
  return createHmac("sha256", user.jwtSecret)
    .update(JSON.stringify(data))
    .digest("hex");
}
