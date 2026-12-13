import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test("navigation, local team management and privacy page work", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "BOKAMOSO HoopsAnalytics" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Contact: 62066874" })).toHaveAttribute("href", "tel:62066874");
  await expect(page.getByText("Created by Sekantsi Khalane")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change history" })).toHaveCount(0);

  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await expect(page.getByRole("link", { name: "Contact: 62066874" })).toBeVisible();
  await expect(page).toHaveTitle("Teams | BOKAMOSO HoopsAnalytics");
  await page.getByRole("textbox", { name: "Team name" }).fill("QA Falcons");
  await page.getByRole("button", { name: "Add team" }).click();
  await expect(page.getByRole("heading", { name: "QA Falcons" })).toBeVisible();

  await page.getByRole("button", { name: "Players", exact: true }).click();
  await expect(page.getByText("Add a player")).toBeVisible();

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy and data requests" })).toBeVisible();
  await expect(page.getByRole("link", { name: "khalanesekantsi1@gmail.com" })).toHaveAttribute(
    "href",
    "mailto:khalanesekantsi1@gmail.com",
  );
});

test("leaderboard links show more and the newsroom is publicly browsable", async ({ page }) => {
  await expect(page.getByRole("button", { name: "View more" })).toHaveCount(2);
  await page.getByRole("button", { name: "Newsroom", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Newsroom" })).toBeVisible();
  await expect(page.getByText("The newsroom is warming up")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share post" })).toHaveCount(0);
});

test("PWA manifest exposes install metadata and icons", async ({ page }) => {
  const manifestResponse = await page.request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBeTruthy();
  const manifest = await manifestResponse.json();
  expect(manifest.name).toBe("BOKAMOSO HoopsAnalytics");
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ src: "/pwa-192.png", sizes: "192x192" }),
    expect.objectContaining({ src: "/pwa-512.png", sizes: "512x512" }),
  ]));

  for (const icon of manifest.icons) {
    const response = await page.request.get(icon.src);
    expect(response.ok()).toBeTruthy();
  }
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
});

test("production PWA caches the app shell for offline reopening", async ({ page, context }) => {
  test.skip(process.env.PLAYWRIGHT_PREVIEW !== "true");

  await expect.poll(() =>
    page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ""),
  ).toContain("/service-worker.js");
  const cachedAssets = await page.evaluate(async () => {
    const cache = await caches.open("bokamoso-app-shell-v1");
    const keys = await cache.keys();
    return await Promise.all(keys.map(async (request) => ({
      path: new URL(request.url).pathname,
      match: Boolean(await cache.match(request)),
    })));
  });
  expect(cachedAssets.some(({ path }) => path.endsWith(".js"))).toBeTruthy();
  expect(cachedAssets.some(({ path }) => path.endsWith(".css"))).toBeTruthy();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "BOKAMOSO HoopsAnalytics" })).toBeVisible();
  await expect.poll(() =>
    page.locator(".brand-logo").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
  ).toBe(true);
});

test("MVP and scoring panels include ten candidates while the First Team stays at five", async ({ page }) => {
  await page.evaluate(() => {
    const team = { id: "team-1", name: "QA Falcons", logo: "", sort_order: 1, created_at: "2026-01-01T00:00:00Z" };
    const players = Array.from({ length: 11 }, (_, index) => ({
      id: `player-${index + 1}`,
      team_id: team.id,
      name: `Candidate ${String(index + 1).padStart(2, "0")}`,
      jersey: index + 1,
      position: "G",
      photo: "",
      created_at: "2026-01-01T00:00:00Z",
    }));
    const match = {
      id: "game-1",
      week: "Game 1",
      match_date: "2026-01-01",
      team_a_id: team.id,
      opponent_a_name: team.name,
      score_a: 100,
      team_b_id: null,
      opponent_b_name: "Rival team",
      score_b: 0,
      box_scores: players.map((player, index) => ({
        player_id: player.id,
        player_name: player.name,
        team_id: team.id,
        points: 11 - index,
        rebounds: 0,
        assists: 0,
        steals: 0,
        blocks: 0,
        turnovers: 0,
        fouls: 0,
        fg_made: null,
        fg_attempted: null,
        ft_made: null,
        ft_attempted: null,
      })),
      is_forfeit: false,
      created_at: "2026-01-01T00:00:00Z",
    };
    localStorage.setItem("bokamoso-hoops-analytics:v1", JSON.stringify({
      teams: [team],
      players,
      matches: [match],
      brandTitle: "BOKAMOSO HoopsAnalytics",
    }));
  });
  await page.reload();

  const mvpPanel = page.locator(".leaders-panel").filter({ hasText: "Season MVP" });
  const scoringPanel = page.locator(".leaders-panel").filter({ hasText: "Season scoring leaders" });
  const firstTeamPanel = page.locator(".leaders-panel").filter({ hasText: "All-Bokamoso First Team" });
  await expect(mvpPanel.locator(".leader-row")).toHaveCount(10);
  await expect(scoringPanel.locator(".leader-row")).toHaveCount(10);
  await expect(firstTeamPanel.locator(".leader-row")).toHaveCount(5);
  await expect(mvpPanel.locator(".leader-row").first()).toContainText("Candidate 01");
  await expect(scoringPanel.locator(".leader-row").last()).toContainText("Candidate 10");
});

test("mobile layout has no horizontal page overflow", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile");
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(dimensions.pageWidth).toBeLessThanOrEqual(dimensions.viewport);
});

test("production local-demo build has no public edit controls", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_PREVIEW !== "true");

  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Team name" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add team" })).toHaveCount(0);

  await page.getByRole("button", { name: "Players", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Player name" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add player" })).toHaveCount(0);

  await page.getByRole("button", { name: "Games", exact: true }).click();
  await expect(page.getByRole("button", { name: "Record a game" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change history" })).toHaveCount(0);
});

test("records a match between two outside opponents", async ({ page }) => {
  await page.getByRole("button", { name: "Games", exact: true }).click();
  await page.getByRole("button", { name: "Record a game" }).click();
  await page.getByRole("textbox", { name: "Home opponent name" }).fill("Bokamoso U18");
  await page.getByRole("textbox", { name: "Away opponent name" }).fill("International Select");
  await page.getByRole("spinbutton", { name: "Home score" }).fill("76");
  await page.getByRole("spinbutton", { name: "Away score" }).fill("69");
  await page.getByRole("button", { name: "Record game", exact: true }).click();
  await expect(page.getByText("International Select")).toBeVisible();
  await expect(page.getByText("Bokamoso U18")).toBeVisible();
});

test("labels a game explicitly marked as a forfeit", async ({ page }) => {
  await page.getByRole("button", { name: "Games", exact: true }).click();
  await page.getByRole("button", { name: "Record a game" }).click();
  await page.getByRole("textbox", { name: "Home opponent name" }).fill("Pelo");
  await page.getByRole("textbox", { name: "Away opponent name" }).fill("Titans");
  await page.getByRole("spinbutton", { name: "Home score" }).fill("0");
  await page.getByRole("spinbutton", { name: "Away score" }).fill("20");
  await page.getByLabel("Mark this game as a forfeit").check();
  await page.getByRole("button", { name: "Record game", exact: true }).click();
  await expect(page.getByText("FORFEIT", { exact: true })).toHaveCount(2);
  await expect(page.getByText("No player stats", { exact: true })).toBeVisible();
});

test("delete buttons require confirmation before removing records", async ({ page }) => {
  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("textbox", { name: "Team name" }).fill("QA Falcons");
  await page.getByRole("button", { name: "Add team" }).click();

  await page.getByRole("button", { name: "Players", exact: true }).click();
  await page.getByRole("textbox", { name: "Player name" }).fill("Jordan Lee");
  await page.getByRole("button", { name: "Add player" }).click();

  await page.getByRole("button", { name: "Games", exact: true }).click();
  await page.getByRole("button", { name: "Record a game" }).click();
  await page.getByRole("textbox", { name: "Away opponent name" }).fill("Rival team");
  await page.getByRole("button", { name: "Record game", exact: true }).click();

  for (const [pageName, buttonName, expectedPrompt, retainedText] of [
    ["Games", "Delete Game 1", "Delete Game 1", "Game 1"],
    ["Players", "Delete Jordan Lee", "Delete Jordan Lee", "Jordan Lee"],
    ["Teams", "Delete QA Falcons", "Delete QA Falcons", "QA Falcons"],
  ]) {
    await page.getByRole("button", { name: new RegExp(`^${pageName}`) }).click();
    const dialogPromise = page.waitForEvent("dialog");
    const clickPromise = page.getByRole("button", { name: buttonName }).click();
    const dialog = await dialogPromise;
    expect(dialog.message()).toContain(expectedPrompt);
    await dialog.dismiss();
    await clickPromise;
    await expect(page.getByText(retainedText, { exact: true }).first()).toBeVisible();
  }
});

test("adds player stats to a game after recording it", async ({ page }) => {
  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("textbox", { name: "Team name" }).fill("QA Falcons");
  await page.getByRole("button", { name: "Add team" }).click();

  await page.getByRole("button", { name: "Players", exact: true }).click();
  await page.getByRole("textbox", { name: "Player name" }).fill("Jordan Lee");
  await page.getByRole("button", { name: "Add player" }).click();

  await page.getByRole("button", { name: "Games", exact: true }).click();
  await page.getByRole("button", { name: "Record a game" }).click();
  await page.getByRole("textbox", { name: "Away opponent name" }).fill("Rival team");
  await page.getByRole("button", { name: "Record game", exact: true }).click();
  await expect(page.getByText("No player stats", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add player stats" }).click();
  await page.getByRole("textbox", { name: "Jordan Lee PTS" }).fill("501");
  await page.getByRole("button", { name: "Save game", exact: true }).click();
  await expect(page.getByText("Enter a whole number from 0 to 500 or NA for each player stat.")).toBeVisible();
  await page.getByRole("textbox", { name: "Jordan Lee PTS" }).fill("18");
  await page.getByRole("textbox", { name: "Jordan Lee REB" }).fill("NA");
  await page.getByRole("button", { name: "Save game", exact: true }).click();
  await expect(page.getByText("1 player line", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Season MVP" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Season scoring leaders" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "All-Bokamoso First Team" })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: /^Games/ }).click();
  await page.getByRole("button", { name: "Edit player stats" }).click();
  await expect(page.getByRole("textbox", { name: "Jordan Lee PTS" })).toHaveValue("18");
  await expect(page.getByRole("textbox", { name: "Jordan Lee REB" })).toHaveValue("NA");
});
