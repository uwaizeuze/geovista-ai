// Standalone Node scripts have no browser origin to resolve relative requests against.
module.exports = function deploymentOrigin(argument, env = process.env) {
  const target = argument || env.GEOVISTA_BASE_URL || (env.VERCEL_URL && "https://" + env.VERCEL_URL);
  if (!target) throw new Error("Pass the deployment URL or set GEOVISTA_BASE_URL before running this check.");
  const url = new URL(target);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Use an HTTP or HTTPS site origin with no credentials, path, query or fragment.");
  }
  return url.origin;
};
