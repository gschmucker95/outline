import { PlanFeature } from "@shared/types";
import env from "@server/env";
import { Team, User } from "@server/models";
import { allow } from "./cancan";
import {
  and,
  isCloudHosted,
  isTeamAdmin,
  isTeamModel,
  isTeamMutable,
  or,
  teamHasEntitlement,
} from "./utils";

allow(User, "read", Team, isTeamModel);

allow(User, "readTemplate", Team, (actor, team) =>
  and(
    //
    !actor.isGuest,
    !actor.isViewer,
    isTeamModel(actor, team)
  )
);

allow(User, "share", Team, (actor, team) =>
  and(
    isTeamModel(actor, team),
    !actor.isGuest,
    !actor.isViewer,
    !!team?.sharing
  )
);

allow(User, "createTeam", Team, (actor, team) =>
  and(
    //
    env.usesWorkspaceSubdomains,
    isTeamModel(actor, team),
    !actor.isGuest,
    !actor.isViewer,
    or(
      actor.isAdmin,
      isCloudHosted()
        ? !!team?.memberTeamCreate
        : actor.isMember && !!team?.allowsMemberWorkspaceCreation
    )
  )
);

allow(User, "update", Team, isTeamAdmin);

allow(User, "delete", Team, (actor, team) =>
  and(
    //
    isTeamAdmin(actor, team),
    or(
      isCloudHosted(),
      and(
        env.ENABLE_MULTI_WORKSPACE,
        env.ENABLE_WORKSPACE_DELETION,
        env.EMAIL_ENABLED,
        !!actor.email,
        !actor.isSuspended,
        !team?.isSuspended,
        !team?.isProtectedWorkspace
      )
    )
  )
);

allow(User, "audit", Team, (actor, team) =>
  and(
    //
    isTeamAdmin(actor, team),
    teamHasEntitlement(team, PlanFeature.AuditLog)
  )
);

allow(User, "externalGroupSync", Team, (actor, team) =>
  and(
    //
    isTeamAdmin(actor, team),
    teamHasEntitlement(team, PlanFeature.GroupSync)
  )
);

allow(
  User,
  ["setDefaultShareExpiry", "setSessionLength"],
  Team,
  (actor, team) =>
    and(
      //
      isTeamAdmin(actor, team),
      teamHasEntitlement(team, PlanFeature.AdvancedSecurity)
    )
);

allow(User, ["createTemplate", "updateTemplate"], Team, (actor, team) =>
  and(
    //
    actor.isAdmin,
    isTeamModel(actor, team),
    isTeamMutable(actor)
  )
);
