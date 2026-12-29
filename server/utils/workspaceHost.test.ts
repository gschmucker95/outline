import { isWorkspaceHost, isWorkspaceSocket } from "./workspaceHost";

const appUrl = "http://app.outline.localhost:3010";
const alpha = "alpha.outline.localhost:3010";

describe("local workspace hosts", () => {
  it("supports app as a workspace below a bare installation URL", () => {
    const root = "https://wiki.example.test";
    expect(isWorkspaceHost("wiki.example.test", root)).toBe(true);
    expect(isWorkspaceHost("app.wiki.example.test", root)).toBe(true);
    expect(isWorkspaceHost("sibling.example.test", root)).toBe(false);
    expect(isWorkspaceHost("other.app.wiki.example.test", root)).toBe(false);
    expect(isWorkspaceHost("app.wiki.example.test:3010", root)).toBe(false);
    expect(
      isWorkspaceSocket("app.wiki.example.test", "https://app.wiki.example.test", root)
    ).toBe(true);
  });

  it("allows the entry point, one DNS label and a fixed port", () => {
    expect(isWorkspaceHost("app.outline.localhost:3010", appUrl)).toBe(true);
    expect(isWorkspaceHost(alpha, appUrl)).toBe(true);
    expect(isWorkspaceHost("B-2.outline.localhost:3010", appUrl)).toBe(true);
    expect(isWorkspaceHost("beta.docs.example.org", "https://app.docs.example.org")).toBe(true);
  });

  it("rejects foreign authorities, nested names and malformed labels", () => {
    for (const host of [
      undefined,
      "",
      "alpha.outline.localhost",
      "alpha.outline.localhost:3020",
      "alpha.outline.localhost.example:3010",
      "alphaoutline.localhost:3010",
      "abc.alpha.outline.localhost:3010",
      "-alpha.outline.localhost:3010",
      "alpha-.outline.localhost:3010",
      "user@alpha.outline.localhost:3010",
      "alpha.outline.localhost:3010/home",
      "a".repeat(64) + ".outline.localhost:3010",
    ]) {
      expect(isWorkspaceHost(host, appUrl)).toBe(false);
    }
  });

  it("only accepts realtime requests with the matching origin", () => {
    expect(isWorkspaceSocket(alpha, "http://" + alpha, appUrl)).toBe(true);
    for (const origin of [
      undefined,
      "null",
      appUrl,
      "https://" + alpha,
      "http://bravo.outline.localhost:3010",
      "http://alpha.outline.localhost:3000",
    ]) {
      expect(isWorkspaceSocket(alpha, origin, appUrl)).toBe(false);
    }
  });
});
