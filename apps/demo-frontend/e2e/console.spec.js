import { test, expect } from "@playwright/test";
import { BASE_URL, PASSWORD, VIEWPORT, openDialog, signUpThroughUi, uniqueEmail } from "./helpers";

test.describe.configure({ mode: "serial" });

/**
 * End-to-end coverage of the 14 scenarios from project2.md §11.
 * The first 12 shared scenarios run in one browser context against a fresh
 * account so they exercise a single continuous console session.
 */
test.describe("BunBase console E2E", () => {
  let context;
  let page;
  const state = {};

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ baseURL: BASE_URL, viewport: VIEWPORT });
    page = await context.newPage();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test("1. signs up a new user through the real BunBase auth API", async () => {
    const email = uniqueEmail("e2e-owner");
    state.email = email;
    state.ownerName = "E2E Owner";

    await signUpThroughUi(page, { name: state.ownerName, email });

    // Access token stays in memory: no JWT or refresh cookie is readable from JS.
    const storageDump = await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie }),
    );
    expect(storageDump).not.toContain("bb_refresh");
    expect(storageDump).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    await expect(page.locator(".account-chip__email")).toHaveText(email);
    await expect(page.getByRole("heading", { name: /Create your first workspace/i })).toBeVisible();
    await expect(page.locator(".sidebar__endpoint")).toContainText(BASE_URL.replace(/^https?:\/\//, ""));
  });

  test("2. creates a workspace through the onboarding form", async () => {
    const workspaceName = `E2E Workspace ${Date.now()}`;
    state.workspaceName = workspaceName;

    await page.locator("#workspace-name").fill(workspaceName);
    await page.getByRole("button", { name: "Create workspace", exact: true }).click();

    await expect(page.getByRole("heading", { name: /Create your first workspace/i })).toHaveCount(0);
    await expect(page.locator(".topbar__workspace")).toHaveText(workspaceName);
    await expect(page.locator(".sidebar__workspace select")).toHaveValue(/\S+/);
    await expect(page.getByText("No projects yet")).toBeVisible();
  });

  test("3. creates a project and reveals its one-time credentials", async () => {
    const projectName = `E2E Project ${Date.now()}`;
    state.projectName = projectName;

    await page.locator(".shell__sidebar").getByRole("link", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/projects$/);
    await page.getByRole("button", { name: "New project", exact: true }).click();
    await expect(page.locator("#project-name")).toBeVisible();
    await page.locator("#project-name").fill(projectName);
    await openDialog(page).getByRole("button", { name: "Create project", exact: true }).click();

    const createdDialog = page.getByTestId("created-project-dialog");
    await expect(createdDialog).toBeVisible();
    const projectId = (await createdDialog.locator(".key-project-summary code").textContent()).trim();
    const publicKey = (await createdDialog.locator(".key-reveal--public .key-reveal__value").textContent()).trim();
    const secretKey = (await createdDialog.locator(".key-reveal--secret .key-reveal__value").textContent()).trim();
    expect(projectId).toMatch(/^proj_[A-Za-z0-9]+$/);
    expect(publicKey).toMatch(/^bb_pk_live_/);
    expect(secretKey).toMatch(/^bb_sk_live_/);
    state.projectId = projectId;
    state.publicKey = publicKey;

    await createdDialog.getByRole("button", { name: "Open project", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${projectId}$`));
    await expect(page.locator(".project-header h1")).toHaveText(projectName);
    await expect(page.locator(".project-header__id")).toContainText(projectId);
  });

  test("4. creates a collection in Database Explorer", async () => {
    await page.locator(".project-tabs").getByRole("link", { name: "Database", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${state.projectId}/database$`));

    const collectionsPanel = page.locator(".collections-panel");
    await expect(collectionsPanel).toBeVisible();
    await collectionsPanel.getByRole("button", { name: "New", exact: true }).click();
    await expect(page.locator("#collection-name")).toBeVisible();
    await page.locator("#collection-name").fill("e2e_posts");
    await openDialog(page).getByRole("button", { name: "Create collection", exact: true }).click();

    await expect(page.getByText("Collection “e2e_posts” created.")).toBeVisible();
    await expect(collectionsPanel.locator(".collection-item").filter({ hasText: "e2e_posts" })).toBeVisible();
    await expect(page.locator(".documents-panel__header")).toContainText("e2e_posts");
  });

  test("5. creates a JSON document", async () => {
    await page.locator(".documents-panel__actions").getByRole("button", { name: "New document" }).click();
    const dialog = page.getByTestId("document-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "New document" })).toBeVisible();

    await page.locator("#document-id").fill("e2e-doc-1");
    await page
      .locator("#document-json")
      .fill('{\n  "title": "First document",\n  "ownerId": "user_e2e"\n}');
    await expect(dialog.locator(".json-editor__types")).toContainText("string");
    await dialog.getByRole("button", { name: "Create document", exact: true }).click();

    await expect(page.getByText("Created document “e2e-doc-1” (v1).")).toBeVisible();
    const row = page.locator(".documents-table tbody tr").filter({ hasText: "e2e-doc-1" });
    await expect(row).toContainText("First document");
    await expect(row).toContainText("v1");
  });

  test("6. edits the document with the JSON editor", async () => {
    await page.getByRole("button", { name: "Edit document e2e-doc-1" }).click();
    const dialog = page.getByTestId("document-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Edit document" })).toBeVisible();

    await page
      .locator("#document-json")
      .fill('{\n  "title": "Edited document",\n  "count": 2,\n  "published": true\n}');
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();

    await expect(page.getByText("Updated document “e2e-doc-1” (v2).")).toBeVisible();
    const row = page.locator(".documents-table tbody tr").filter({ hasText: "e2e-doc-1" });
    await expect(row).toContainText("Edited document");
    await expect(row).toContainText("v2");
  });

  test("7. deletes the document after confirmation", async () => {
    await page.getByRole("button", { name: "Delete document e2e-doc-1" }).click();
    const confirm = openDialog(page);
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("Document “e2e-doc-1”");
    await confirm.getByRole("button", { name: "Delete document", exact: true }).click();

    await expect(page.getByText("Deleted document “e2e-doc-1”.")).toBeVisible();
    await expect(page.locator(".documents-table tbody tr").filter({ hasText: "e2e-doc-1" })).toHaveCount(0);
    await expect(page.getByText("No documents yet")).toBeVisible();
  });

  test("8. connects to Realtime over WebSocket and subscribes", async () => {
    await page.locator(".project-tabs").getByRole("link", { name: "Realtime", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${state.projectId}/realtime$`));
    await expect(page.getByTestId("realtime-status")).toHaveText("Not connected");

    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByTestId("realtime-status")).toHaveText("Connected");
    await expect(page.getByTestId("realtime-event-log")).toContainText("STATUS_CONNECTED");

    await expect(page.locator("#realtime-path")).toHaveValue("/rooms/room_1");
    await page.getByRole("button", { name: "Subscribe", exact: true }).click();
    await expect(page.getByTestId("realtime-subscriptions-count")).toHaveText("1");
    await expect(page.getByTestId("realtime-event-log")).toContainText("SUBSCRIBED");
    await expect(page.locator(".subscription-list")).toContainText("/rooms/room_1");
  });

  test("9. receives a realtime event in a second tab", async () => {
    const secondPage = await context.newPage();
    try {
      await secondPage.goto(`/app/projects/${state.projectId}/realtime`);
      await expect(secondPage.getByTestId("realtime-status")).toHaveText("Not connected");
      await secondPage.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(secondPage.getByTestId("realtime-status")).toHaveText("Connected");
      await secondPage.getByRole("button", { name: "Subscribe", exact: true }).click();
      await expect(secondPage.getByTestId("realtime-subscriptions-count")).toHaveText("1");
      await expect(secondPage.getByTestId("realtime-event-log")).toContainText("SUBSCRIBED");

      // Tab 1 writes through its live WebSocket; tab 2 must receive it via outbox -> Kafka -> Redis -> WS.
      await page.locator("#realtime-value").fill('{\n  "players": 4,\n  "map": "arena"\n}');
      await page.getByRole("button", { name: "Set", exact: true }).click();

      const secondLog = secondPage.getByTestId("realtime-event-log");
      await expect(secondLog).toContainText("realtime.updated", { timeout: 20_000 });
      await expect(secondLog).toContainText('"players": 4');
      await expect(secondLog).toContainText('"map": "arena"');
      await expect(secondPage.locator(".snapshot-box")).toContainText('"players": 4');
      await expect(page.getByTestId("realtime-event-log")).toContainText("realtime.updated");
    } finally {
      await secondPage.close();
    }
  });

  test("10. publishes Security Rules and blocks unauthorized requests", async () => {
    await page.locator(".project-tabs").getByRole("link", { name: "Security Rules", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${state.projectId}/rules$`));
    await expect(page.locator("#rules-json")).toBeVisible();

    const rules = {
      collections: {
        e2e_posts: {
          read: "auth != null",
          create: "auth != null && request.data.ownerId == auth.uid",
          update: "auth.uid == document.ownerId",
          delete: "auth.uid == document.ownerId",
        },
      },
      realtime: {
        "/rooms/**": { read: "auth != null", write: "auth != null" },
      },
    };
    await page.locator("#rules-json").fill(JSON.stringify(rules, null, 2));
    await expect(page.locator(".page-header__meta")).toContainText("Unsaved editor changes");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Rules validated and published as v1.")).toBeVisible();
    await expect(page.locator(".page-header__meta")).toContainText("Published v1");

    // Simulator: anonymous read is denied.
    const tester = page.locator(".rules-tester");
    await tester.locator("#test-collection").fill("e2e_posts");
    await tester.locator('input[name="auth-mode"][value="anonymous"]').check();
    await tester.getByRole("button", { name: "Run test" }).click();
    await expect(page.getByTestId("rule-test-decision")).toHaveText("DENIED");
    await expect(page.getByTestId("rule-test-reason")).not.toHaveText("");

    // Simulator: owner update is allowed when auth.uid matches document.ownerId.
    await tester.locator('input[name="auth-mode"][value="authenticated"]').check();
    await tester.locator("#test-uid").fill("user_e2e");
    await tester.locator("#test-action").selectOption("update");
    await tester.locator("#test-document").fill('{\n  "ownerId": "user_e2e",\n  "title": "Owned"\n}');
    await tester.getByRole("button", { name: "Run test" }).click();
    await expect(page.getByTestId("rule-test-decision")).toHaveText("ALLOWED");
    await expect(page.getByTestId("rule-test-result")).toContainText("collection · collection:e2e_posts");

    // Real data-plane check: anonymous public-key listing is rejected with RULE_DENIED.
    await page.locator(".project-tabs").getByRole("link", { name: "Database", exact: true }).click();
    await expect(page.locator("#database-access-mode")).toBeVisible();
    await page.locator("#database-access-mode").selectOption("anonymous");
    await expect(page.getByTestId("documents-error")).toContainText("RULE_DENIED");

    // Owner mode bypasses rules and still reads normally.
    await page.locator("#database-access-mode").selectOption("owner");
    await expect(page.getByTestId("documents-error")).toHaveCount(0);
    await expect(page.getByText("No documents yet")).toBeVisible();
  });

  test("11. denies access to another owner's project", async () => {
    const intruderContext = await context.browser().newContext({ baseURL: BASE_URL, viewport: VIEWPORT });
    const intruderPage = await intruderContext.newPage();
    try {
      await signUpThroughUi(intruderPage, {
        name: "E2E Intruder",
        email: uniqueEmail("e2e-intruder"),
        password: PASSWORD,
      });

      await intruderPage.goto(`/app/projects/${state.projectId}`);
      const errorState = intruderPage.getByTestId("project-access-error");
      await expect(errorState).toBeVisible();
      await expect(errorState).toContainText("404");
      await expect(errorState).toContainText("Project not found");
      await expect(errorState).toContainText("PROJECT_NOT_FOUND");

      // The foreign project is also absent from the intruder's own projects list.
      await intruderPage.goto("/app/projects");
      await expect(intruderPage.getByRole("heading", { name: "Your projects" })).toBeVisible();
      await expect(intruderPage.getByText(state.projectName)).toHaveCount(0);
    } finally {
      await intruderContext.close();
    }
  });

  test("12. restores the session after a full page reload", async () => {
    await page.goto(`/app/projects/${state.projectId}/database`);
    await expect(page.locator(".project-header h1")).toHaveText(state.projectName);
    await expect(page.locator(".collections-panel")).toContainText("e2e_posts");

    const cookies = await context.cookies();
    const refresh = cookies.find((cookie) => cookie.name === "bb_refresh");
    expect(refresh).toBeTruthy();
    expect(refresh.httpOnly).toBe(true);
    expect(refresh.path).toBe("/v1/auth");
    expect(refresh.sameSite).toBe("Lax");

    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${state.projectId}/database$`));
    await expect(page.getByRole("heading", { name: "Database Explorer" })).toBeVisible();
    await expect(page.locator(".project-header h1")).toHaveText(state.projectName);
    await expect(page.locator(".topbar__workspace")).toHaveText(state.workspaceName);
    await expect(page.locator(".collections-panel")).toContainText("e2e_posts");
    await expect(page.getByRole("heading", { name: "Sign in to BunBase" })).toHaveCount(0);

    // Only the workspace id may be persisted; tokens never touch Web Storage.
    const storageDump = await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie }),
    );
    expect(storageDump).not.toContain("bb_refresh");
    expect(storageDump).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(storageDump).not.toContain("accessToken");
  });

  test("13. sends a real HTTP request from the API Playground", async () => {
    await page.locator(".project-tabs").getByRole("link", { name: "API Playground", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/projects/${state.projectId}/playground$`));
    await expect(page.getByRole("heading", { name: "HTTP Playground" })).toBeVisible();

    await page.locator("#playground-preset").selectOption({ label: "GET project overview" });
    await expect(page.locator("#playground-url")).toHaveValue(`/v1/projects/${state.projectId}`);
    await page.getByRole("button", { name: "Send request", exact: true }).click();

    await expect(page.getByTestId("playground-status")).toContainText("200");
    await expect(page.getByTestId("playground-body")).toContainText(state.projectId);
    await expect(page.getByTestId("playground-body")).toContainText(state.projectName);
    await expect(page.getByTestId("playground-duration")).toContainText("ms");

    await page.getByRole("tab", { name: /Headers/ }).click();
    await expect(page.getByTestId("playground-headers")).toContainText("content-type");

    const historyRows = page.locator('section[aria-label="Request history"] tbody tr');
    await expect(historyRows).toHaveCount(1);
    await expect(historyRows.first()).toContainText(`/v1/projects/${state.projectId}`);
    await expect(historyRows.first()).toContainText("bearer");
  });

  test("14. runs the isolated @bunbase/sdk demo end to end", async () => {
    await page.locator(".shell__sidebar").getByRole("link", { name: "SDK Demo", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/sdk-demo$/);
    await expect(page.getByRole("heading", { name: "React SDK Demo" })).toBeVisible();
    await expect(page.locator("#sdk-demo-project")).toHaveValue(state.projectId, { timeout: 15_000 });

    const runButton = page.getByRole("button", { name: "Run SDK demo" });
    await expect(runButton).toBeEnabled({ timeout: 15_000 });
    await runButton.click();

    const summary = page.getByTestId("sdk-demo-summary");
    await expect(summary).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("sdk-demo-error")).toHaveCount(0);
    await expect(page.getByTestId("sdk-demo-step")).toHaveCount(7);
    await expect(page.locator('[data-testid="sdk-demo-step"][data-status="ok"]')).toHaveCount(7);
    await expect(summary).toContainText("SDK Demo completed successfully");
    await expect(summary).toContainText("realtime.updated");
    await expect(summary).toContainText("/sdk_demo/room_1");
    await expect(page.getByTestId("sdk-demo-user")).toContainText("@example.com");
    await expect(page.getByTestId("sdk-demo-after-delete")).toHaveText("DOCUMENT_NOT_FOUND");

    // The demo cleans up its document, so the sdk_demo collection stays empty.
    await page.goto(`/app/projects/${state.projectId}/database`);
    const collectionsPanel = page.locator(".collections-panel");
    const sdkDemoCollection = collectionsPanel.getByRole("button", { name: "sdk_demo", exact: true });
    await expect(sdkDemoCollection).toBeVisible({ timeout: 15_000 });
    await sdkDemoCollection.click();
    await expect(page.getByText("No documents yet")).toBeVisible();
  });
});
