export function resolveSonarQubeBaseUrl(
  value?: string,
): URL {
  const url = new URL(value ?? "https://sonarcloud.io");

  const isProductionHost =
    url.protocol === "https:" &&
    url.hostname === "sonarcloud.io";

  const isLocalhost =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

  if (
    (!isProductionHost && !isLocalhost) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error(
      "Untrusted SonarQube base URL. Use https://sonarcloud.io or an explicit localhost test server.",
    );
  }

  return url;
}
