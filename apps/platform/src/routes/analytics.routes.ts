import { Elysia } from "elysia";
import { getAnalyticsOverview, parseAnalyticsWindow } from "../services/analytics.service";
import { assertProjectOwned } from "../services/projects.service";
import { requirePlatformAuth } from "../services/requestAuth";

export const analyticsRoutes = new Elysia({
  prefix: "/v1/projects/:projectId/analytics",
}).get("/overview", async ({ headers, params, query }) => {
  const { account } = await requirePlatformAuth(headers);
  await assertProjectOwned(account.id, params.projectId);
  const window = parseAnalyticsWindow(query.window);
  const analytics = await getAnalyticsOverview(params.projectId, window);
  return { analytics };
});
