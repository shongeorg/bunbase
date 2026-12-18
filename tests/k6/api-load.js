/* global __ENV, __VU, __ITER */
import http from "k6/http";
import { check, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

/**
 * BunBase k6 load test (project2.md §11).
 *
 * Exercises the real platform API against a running BunBase instance:
 *   setup     -> sign up owner, create workspace + project, publish Security Rules,
 *                create collection, register project user, mint public keys per VU, seed documents
 *   default   -> health + owner analytics + rules simulator, rule-protected document CRUD
 *                as a project user, and realtime path set/get
 *   teardown  -> delete the temporary project
 *
 * Run against the default local API:
 *   k6 run tests/k6/api-load.js
 *   k6 run -e BASE_URL=http://localhost:3000 -e K6_PEAK_VUS=10 tests/k6/api-load.js
 */

const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const PEAK_VUS = Math.max(1, Number(__ENV.K6_PEAK_VUS || 6));
const PASSWORD = "LoadTest!123456";
const COLLECTION = "loadtest_posts";

const documentCrudMs = new Trend("loadtest_document_crud_ms", true);
const ruleTestMs = new Trend("loadtest_rule_test_ms", true);
const ownerApiMs = new Trend("loadtest_owner_api_ms", true);
const dataPlaneFailures = new Rate("loadtest_data_plane_failures");

export const options = {
  scenarios: {
    console_api_mix: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "3s", target: PEAK_VUS },
        { duration: "12s", target: PEAK_VUS },
        { duration: "3s", target: 0 },
      ],
      gracefulRampDown: "5s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(95)<750", "p(99)<2000"],
    checks: ["rate>0.98"],
    loadtest_document_crud_ms: ["p(95)<750"],
    loadtest_rule_test_ms: ["p(95)<500"],
    loadtest_owner_api_ms: ["p(95)<500"],
    loadtest_data_plane_failures: ["rate<0.02"],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function jsonHeaders(extra = {}) {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...extra,
  };
}

function safeJson(response) {
  try {
    return response.json();
  } catch {
    return null;
  }
}

function requireStatus(response, label, expectedStatus) {
  const ok = check(response, {
    [`setup: ${label}`]: (res) => res.status === expectedStatus,
  });
  if (!ok) {
    throw new Error(
      `Load test setup failed at "${label}": HTTP ${response.status} ${String(response.body).slice(0, 300)}`,
    );
  }
  return safeJson(response);
}

export function setup() {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const ownerEmail = `k6-owner-${suffix}@example.com`;
  const userEmail = `k6-user-${suffix}@example.com`;

  // 1. Platform owner account + workspace + project.
  const owner = requireStatus(
    http.post(
      `${BASE_URL}/v1/auth/signup`,
      JSON.stringify({ email: ownerEmail, password: PASSWORD, name: "k6 Owner" }),
      { headers: jsonHeaders(), tags: { name: "setup_signup" } },
    ),
    "owner signup",
    201,
  );
  const ownerAuth = { Authorization: `Bearer ${owner.accessToken}` };

  const workspace = requireStatus(
    http.post(
      `${BASE_URL}/v1/workspaces`,
      JSON.stringify({ name: `k6 Workspace ${suffix}` }),
      { headers: jsonHeaders(ownerAuth), tags: { name: "setup_workspace" } },
    ),
    "create workspace",
    201,
  );

  const created = requireStatus(
    http.post(
      `${BASE_URL}/v1/workspaces/${workspace.workspace.id}/projects`,
      JSON.stringify({ name: `k6 Project ${suffix}` }),
      { headers: jsonHeaders(ownerAuth), tags: { name: "setup_project" } },
    ),
    "create project",
    201,
  );
  const projectId = created.project.id;
  const defaultPublicKey = created.apiKeys.public.key;

  // 2. Publish Security Rules so the project user is evaluated by the real rules engine.
  const rules = {
    collections: {
      [COLLECTION]: {
        read: "auth != null",
        create: "auth != null && request.data.ownerId == auth.uid",
        update: "auth.uid == document.ownerId",
        delete: "auth.uid == document.ownerId",
      },
    },
    realtime: {
      "/loadtest/**": { read: "auth != null", write: "auth != null" },
    },
  };
  requireStatus(
    http.put(
      `${BASE_URL}/v1/projects/${projectId}/rules`,
      JSON.stringify({ rules }),
      { headers: jsonHeaders(ownerAuth), tags: { name: "setup_rules_draft" } },
    ),
    "save rules draft",
    200,
  );
  requireStatus(
    http.post(`${BASE_URL}/v1/projects/${projectId}/rules/publish`, null, {
      headers: jsonHeaders(ownerAuth),
      tags: { name: "setup_rules_publish" },
    }),
    "publish rules",
    200,
  );

  // 3. Collection + project user + one public key per VU (keeps each key's 600/min budget isolated).
  requireStatus(
    http.post(
      `${BASE_URL}/v1/projects/${projectId}/collections`,
      JSON.stringify({ name: COLLECTION }),
      { headers: jsonHeaders(ownerAuth), tags: { name: "setup_collection" } },
    ),
    "create collection",
    201,
  );

  const projectUser = requireStatus(
    http.post(
      `${BASE_URL}/v1/projects/${projectId}/auth/signup`,
      JSON.stringify({
        email: userEmail,
        password: PASSWORD,
        data: { name: "k6 End User", source: "k6-load-test" },
      }),
      { headers: jsonHeaders({ "x-api-key": defaultPublicKey }), tags: { name: "setup_project_user" } },
    ),
    "project user signup",
    201,
  );
  const userId = projectUser.user.id;
  const userToken = projectUser.accessToken;

  const publicKeys = [defaultPublicKey];
  for (let index = 1; index < PEAK_VUS; index += 1) {
    const keyResult = requireStatus(
      http.post(
        `${BASE_URL}/v1/projects/${projectId}/api-keys`,
        JSON.stringify({ type: "public", name: `k6-vu-${index + 1}` }),
        { headers: jsonHeaders(ownerAuth), tags: { name: "setup_public_key" } },
      ),
      `create public key ${index + 1}`,
      201,
    );
    publicKeys.push(keyResult.apiKey.key);
  }

  // 4. Seed documents as the project user so list/get have real rows to read.
  const seedHeaders = jsonHeaders({
    "x-api-key": defaultPublicKey,
    Authorization: `Bearer ${userToken}`,
  });
  for (let index = 0; index < 12; index += 1) {
    requireStatus(
      http.post(
        `${BASE_URL}/v1/projects/${projectId}/collections/${COLLECTION}/documents`,
        JSON.stringify({
          id: `seed-${suffix}-${index}`,
          data: {
            ownerId: userId,
            title: `Seed document ${index}`,
            index,
            active: index % 2 === 0,
            tags: ["seed", "k6"],
          },
        }),
        { headers: seedHeaders, tags: { name: "setup_seed_document" } },
      ),
      `seed document ${index}`,
      201,
    );
  }

  return {
    ownerToken: owner.accessToken,
    projectId,
    workspaceId: workspace.workspace.id,
    publicKeys,
    userId,
    userEmail,
    userToken,
    collection: COLLECTION,
  };
}

export default function defaultScenario(data) {
  const apiKey = data.publicKeys[(__VU - 1) % data.publicKeys.length];
  const ownerHeaders = jsonHeaders({ Authorization: `Bearer ${data.ownerToken}` });
  const dataHeaders = jsonHeaders({
    "x-api-key": apiKey,
    Authorization: `Bearer ${data.userToken}`,
  });
  const docsUrl = `${BASE_URL}/v1/projects/${data.projectId}/collections/${data.collection}/documents`;

  // 1. Health endpoint (no auth).
  const health = http.get(`${BASE_URL}/health`, { tags: { name: "GET /health" } });
  const healthBody = safeJson(health);
  check(health, {
    "health returns ok": (res) => res.status === 200 && healthBody?.status === "ok",
  });

  // 2. Owner-only analytics overview (real Postgres aggregation).
  const analytics = http.get(
    `${BASE_URL}/v1/projects/${data.projectId}/analytics/overview?window=15m`,
    { headers: ownerHeaders, tags: { name: "GET analytics overview" } },
  );
  ownerApiMs.add(analytics.timings.duration);
  const analyticsBody = safeJson(analytics);
  check(analytics, {
    "analytics overview 200": (res) =>
      res.status === 200 &&
      analyticsBody?.analytics?.window === "15m" &&
      Array.isArray(analyticsBody?.analytics?.series),
  });

  // 3. Security Rules simulator against the published rules.
  const ruleTest = http.post(
    `${BASE_URL}/v1/projects/${data.projectId}/rules/test`,
    JSON.stringify({
      useDraft: false,
      action: "read",
      collection: data.collection,
      auth: { uid: data.userId, email: data.userEmail },
    }),
    { headers: ownerHeaders, tags: { name: "POST rules test" } },
  );
  ruleTestMs.add(ruleTest.timings.duration);
  const ruleTestBody = safeJson(ruleTest);
  check(ruleTest, {
    "rules allow authenticated read": (res) =>
      res.status === 200 && ruleTestBody?.result?.allowed === true,
  });

  // 4. Rule-protected document CRUD as a project user (public key + project user JWT).
  const docId = `k6-${__VU}-${__ITER}-${Date.now()}`;
  const createRes = http.post(
    docsUrl,
    JSON.stringify({
      id: docId,
      data: {
        ownerId: data.userId,
        title: "k6 load test document",
        iteration: __ITER,
        active: true,
        tags: ["k6", "load"],
      },
    }),
    { headers: dataHeaders, tags: { name: "POST document" } },
  );
  documentCrudMs.add(createRes.timings.duration);
  const createBody = safeJson(createRes);
  const createOk = check(createRes, {
    "create document 201 v1": (res) =>
      res.status === 201 &&
      createBody?.document?.id === docId &&
      createBody?.document?.version === 1,
  });
  dataPlaneFailures.add(!createOk);

  if (createOk) {
    const updateRes = http.patch(
      `${docsUrl}/${docId}`,
      JSON.stringify({
        data: { iteration: __ITER + 1, updatedBy: "k6-load-test" },
        merge: true,
      }),
      { headers: dataHeaders, tags: { name: "PATCH document" } },
    );
    documentCrudMs.add(updateRes.timings.duration);
    const updateBody = safeJson(updateRes);
    const updateOk = check(updateRes, {
      "update document merges and bumps version": (res) =>
        res.status === 200 &&
        updateBody?.document?.version === 2 &&
        updateBody?.document?.data?.ownerId === data.userId &&
        updateBody?.document?.data?.title === "k6 load test document",
    });
    dataPlaneFailures.add(!updateOk);

    const getRes = http.get(`${docsUrl}/${docId}`, {
      headers: dataHeaders,
      tags: { name: "GET document" },
    });
    documentCrudMs.add(getRes.timings.duration);
    const getBody = safeJson(getRes);
    const getOk = check(getRes, {
      "get document 200": (res) =>
        res.status === 200 &&
        getBody?.document?.id === docId &&
        getBody?.document?.data?.iteration === __ITER + 1,
    });
    dataPlaneFailures.add(!getOk);
  }

  const where = encodeURIComponent(JSON.stringify({ ownerId: data.userId }));
  const listRes = http.get(`${docsUrl}?limit=10&order=desc&where=${where}`, {
    headers: dataHeaders,
    tags: { name: "GET documents" },
  });
  documentCrudMs.add(listRes.timings.duration);
  const listBody = safeJson(listRes);
  const listOk = check(listRes, {
    "list documents with where filter": (res) =>
      res.status === 200 && Array.isArray(listBody?.documents),
  });
  dataPlaneFailures.add(!listOk);

  if (createOk) {
    const deleteRes = http.del(`${docsUrl}/${docId}`, null, {
      headers: dataHeaders,
      tags: { name: "DELETE document" },
    });
    documentCrudMs.add(deleteRes.timings.duration);
    const deleteOk = check(deleteRes, {
      "delete document 204": (res) => res.status === 204,
    });
    dataPlaneFailures.add(!deleteOk);
  }

  // 5. Realtime HTTP path set + get under the published /loadtest/** rules.
  const realtimeUrl = `${BASE_URL}/v1/projects/${data.projectId}/realtime/path/loadtest/vu-${__VU}`;
  const realtimeSet = http.put(
    realtimeUrl,
    JSON.stringify({ value: { vu: __VU, iteration: __ITER, at: Date.now() } }),
    { headers: dataHeaders, tags: { name: "PUT realtime path" } },
  );
  documentCrudMs.add(realtimeSet.timings.duration);
  const realtimeSetBody = safeJson(realtimeSet);
  const realtimeSetOk = check(realtimeSet, {
    "realtime set returns node": (res) =>
      res.status === 200 && realtimeSetBody?.node?.exists === true && realtimeSetBody?.node?.value?.vu === __VU,
  });
  dataPlaneFailures.add(!realtimeSetOk);

  const realtimeGet = http.get(realtimeUrl, {
    headers: dataHeaders,
    tags: { name: "GET realtime path" },
  });
  documentCrudMs.add(realtimeGet.timings.duration);
  const realtimeGetBody = safeJson(realtimeGet);
  const realtimeGetOk = check(realtimeGet, {
    "realtime get returns stored value": (res) =>
      res.status === 200 &&
      realtimeGetBody?.node?.exists === true &&
      realtimeGetBody?.node?.value?.vu === __VU,
  });
  dataPlaneFailures.add(!realtimeGetOk);

  sleep(1);
}

export function teardown(data) {
  if (!data?.projectId || !data?.ownerToken) return;
  const response = http.del(`${BASE_URL}/v1/projects/${data.projectId}`, null, {
    headers: { Authorization: `Bearer ${data.ownerToken}` },
    tags: { name: "teardown_delete_project" },
  });
  check(response, {
    "teardown deletes temporary project": (res) => res.status === 204 || res.status === 404,
  });
}
