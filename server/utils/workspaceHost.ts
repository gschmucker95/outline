/**
 * Return whether a Host header is the configured entry point or one direct
 * workspace label below the dedicated base domain. Match the port exactly.
 *
 * @param host request authority, including any non-default port.
 * @param appUrl configured public application origin.
 * @returns true for a host on this installation.
 */
export function isWorkspaceHost(host: string | undefined, appUrl: string) {
  if (!host) {
    return false;
  }

  const app = new URL(appUrl);
  const authority = host.toLowerCase();
  if (authority === app.host) {
    return true;
  }

  const suffix = app.hostname.startsWith("app.")
    ? app.host.slice("app".length)
    : `.${app.host}`;
  if (!authority.endsWith(suffix)) {
    return false;
  }

  const label = authority.slice(0, -suffix.length);
  return /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(label);
}

/**
 * Require a canonical HTTP origin and a dedicated DNS suffix. Both a bare
 * installation URL and the original app-prefixed entry point are supported.
 *
 * @param appUrl configured public application origin.
 * @throws if the origin cannot safely be used for workspace routing.
 */
export function validateWorkspaceOrigin(appUrl: string) {
  const url = new URL(appUrl);
  const base = url.hostname.replace(/^app\./, "");
  const labels = base.split(".");
  if (
    url.origin !== appUrl ||
    !["http:", "https:"].includes(url.protocol) ||
    base.length > 220 ||
    labels.length < 2 ||
    !/[a-z]/.test(labels[labels.length - 1]) ||
    !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    throw new Error(
      "Multi-workspace URL must be an origin such as https://wiki.example.org or https://app.wiki.example.org"
    );
  }
}

/**
 * Validate the same-origin realtime transport, including scheme and port.
 *
 * @param host request authority.
 * @param origin Origin header of the upgrade.
 * @param appUrl public application origin.
 * @returns true only for the requested host on this installation.
 */
export function isWorkspaceSocket(
  host: string | undefined,
  origin: string | undefined,
  appUrl: string
) {
  return (
    !!host &&
    isWorkspaceHost(host, appUrl) &&
    origin === `${new URL(appUrl).protocol}//${host.toLowerCase()}`
  );
}
