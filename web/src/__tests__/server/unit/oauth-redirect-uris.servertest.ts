import { isSameLoopbackCallback } from "@/src/features/oauth/server/redirectUris";

describe("isSameLoopbackCallback", () => {
  it.each([
    ["http://127.0.0.1/callback", "http://127.0.0.1:53682/callback"],
    ["http://localhost/callback", "http://localhost:4000/callback"],
    ["http://[::1]:8080/callback", "http://[::1]:9090/callback"],
    ["http://127.0.0.1/cb?app=1", "http://127.0.0.1:1234/cb?app=1"],
  ])("lets %s be used on another port: %s", (registered, requested) => {
    expect(isSameLoopbackCallback(registered, requested)).toBe(true);
  });

  it.each([
    ["another path", "http://127.0.0.1/callback", "http://127.0.0.1:1/other"],
    ["another query", "http://127.0.0.1/cb?a=1", "http://127.0.0.1:1/cb?a=2"],
    ["another loopback host", "http://localhost/cb", "http://127.0.0.1:1/cb"],
    ["userinfo", "http://127.0.0.1/cb", "http://127.0.0.1:9@evil.com/cb"],
    ["a fragment", "http://127.0.0.1/cb", "http://127.0.0.1:1/cb#x"],
    ["https", "http://127.0.0.1/cb", "https://127.0.0.1:1/cb"],
    ["a trailing-dot host", "http://localhost/cb", "http://localhost.:1/cb"],
    ["a mapped address", "http://[::1]/cb", "http://[::ffff:127.0.0.1]:1/cb"],
    [
      "a registered non-loopback URI",
      "http://app.example/cb",
      "http://app.example:1/cb",
    ],
  ])("refuses %s", (_case, registered, requested) => {
    expect(isSameLoopbackCallback(registered, requested)).toBe(false);
  });
});
