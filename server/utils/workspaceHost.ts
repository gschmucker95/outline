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

  const suffix = app.host.slice("app".length);
  if (!app.hostname.startsWith("app.") || !authority.endsWith(suffix)) {
    return false;
  }

  const label = authority.slice(0, -suffix.length);
  return /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(label);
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
