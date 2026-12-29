import { Op } from "sequelize";
import { getBaseDomain, RESERVED_SUBDOMAINS } from "@shared/utils/domains";
import { TeamValidation } from "@shared/validations";

/** Serialize allocation of workspace addresses across creation and renaming. */
export const workspaceSubdomainLock = "workspace:subdomain";

/**
 * Validate a requested self-hosted workspace address. Only the migration
 * command may assign the otherwise reserved app label.
 *
 * @param label requested workspace label.
 * @returns whether this is an assignable DNS label.
 */
export function isWorkspaceSubdomain(label: string | null): label is string {
  return (
    !!label &&
    label.length >= TeamValidation.minSubdomainLength &&
    label.length <= TeamValidation.maxSubdomainLength &&
    /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(label) &&
    !label.startsWith("xn--") &&
    !RESERVED_SUBDOMAINS.includes(label)
  );
}

/**
 * Match every workspace that owns a label or uses it for a redirect. Include
 * soft-deleted workspaces by passing paranoid: false to the query.
 *
 * @param label validated workspace label.
 * @returns the filter for the address lookup.
 */
export function workspaceSubdomainWhere(label: string) {
  return {
    [Op.or]: [
      { subdomain: label },
      { previousSubdomains: { [Op.contains]: [label] } },
      { domain: { [Op.iLike]: `${label}.${getBaseDomain()}` } },
    ],
  };
}
