import sharedEnv from "@shared/env";
import env from "~/env";
import {
  getWorkspaceLoginUrl,
  getWorkspaceSessionUrl,
  normalizeHost,
} from "./urls";

describe("self-hosted workspace login", () => {
  const originalUrl = env.URL;
  const originalSharedUrl = sharedEnv.URL;
  const originalMode = sharedEnv.ENABLE_MULTI_WORKSPACE;

  beforeEach(() => {
    env.URL = "https://wiki.example.org";
    sharedEnv.URL = env.URL;
    sharedEnv.ENABLE_MULTI_WORKSPACE = true;
  });

  afterEach(() => {
    env.URL = originalUrl;
    sharedEnv.URL = originalSharedUrl;
    sharedEnv.ENABLE_MULTI_WORKSPACE = originalMode;
    window.history.replaceState(null, "", "/");
  });

  it("uses the configured base, scheme and port for both URL formats", () => {
    expect(getWorkspaceLoginUrl("app")?.origin).toBe(
      "https://app.wiki.example.org"
    );
    env.URL = "http://app.wiki.example.org:8080";
    sharedEnv.URL = env.URL;
    expect(getWorkspaceLoginUrl("app")).toBeUndefined();
    expect(getWorkspaceLoginUrl("docs")?.origin).toBe(
      "http://docs.wiki.example.org:8080"
    );
  });

  it("rejects foreign, malformed and reserved workspace links", () => {
    for (const origin of [
      "",
      "https://wiki.example.org",
      "https://admin.wiki.example.org",
      "https://nested.docs.wiki.example.org",
      "https://docs.wiki.example.org.example.com",
      "https://docs.wiki.example.org@other.example.com",
      "https://user@docs.wiki.example.org",
      "https://docs.wiki.example.org/other",
      "https://docs.wiki.example.org:8443",
      "http://docs.wiki.example.org",
    ]) {
      expect(getWorkspaceSessionUrl(origin)).toBeUndefined();
    }
  });

  it("keeps only consent fields for manual and remembered OAuth logins", () => {
    const params = new URLSearchParams({
      client_id: "client",
      response_type: "code",
      redirect_uri: "https://client.example.org/callback?foo=bar",
      state: "state+value",
      scope: "read write",
      code_challenge: "challenge",
      code_challenge_method: "S256",
    });
    window.history.replaceState(
      null,
      "",
      `/oauth/authorize/?${params}&token=private&code=private#private`
    );
    const url = getWorkspaceLoginUrl("docs");
    expect(url?.origin).toBe("https://docs.wiki.example.org");
    expect(url?.pathname).toBe("/oauth/authorize");
    expect(url?.hash).toBe("");
    expect(Object.fromEntries(url?.searchParams ?? [])).toEqual(
      Object.fromEntries(params)
    );
    expect(getWorkspaceSessionUrl("https://docs.wiki.example.org")).toBe(
      url?.href
    );
  });

  it("preserves app links for remembered workspaces only", () => {
    window.history.replaceState(null, "", "/search?query=hello");
    expect(getWorkspaceSessionUrl("https://docs.wiki.example.org")).toBe(
      "https://docs.wiki.example.org/search?query=hello"
    );
    expect(getWorkspaceLoginUrl("docs")?.href).toBe(
      "https://docs.wiki.example.org/"
    );
  });
});

describe("normalizeHost", () => {
  it("defaults to https when no protocol is given", () => {
    expect(normalizeHost("app.getoutline.com")).toBe(
      "https://app.getoutline.com"
    );
  });

  it("preserves an explicit protocol", () => {
    expect(normalizeHost("http://localhost:3000")).toBe(
      "http://localhost:3000"
    );
  });

  it("strips paths and trailing slashes", () => {
    expect(normalizeHost("https://docs.example.com/")).toBe(
      "https://docs.example.com"
    );
    expect(normalizeHost("docs.example.com/login")).toBe(
      "https://docs.example.com"
    );
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeHost("  app.getoutline.com  ")).toBe(
      "https://app.getoutline.com"
    );
  });

  it("throws on an unparseable host", () => {
    expect(() => normalizeHost("not a url")).toThrow();
  });
});
