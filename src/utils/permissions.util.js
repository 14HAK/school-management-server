/**
 * Same rule as middlewares/authorize.middleware.js, usable from inside a service where the
 * required permission depends on data (e.g. which report template was asked for) and so can't be
 * a static `authorize("…")` on the route. SUPER_ADMIN always passes.
 */
export const userHasPermission = (user, key) => {
  const roles = user.roleIds || [];
  if (roles.some((r) => r.name === "SUPER_ADMIN")) return true;
  return roles.some((r) => (r.permissions || []).some((p) => p.key === key));
};
