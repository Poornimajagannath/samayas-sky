import { test, expect } from "@playwright/test";
import fs from "node:fs";

const BANNED = /\b(streaks?|badges?|scores?|points)\b/i;
const KANNADA = /[\u0C80-\u0CFF]/;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__speechCalls = 0;
    window.__playCalls = 0;
    window.__active = 0;
    window.__maxActive = 0;
    const stub = {
      speak() {
        window.__speechCalls += 1;
      },
      cancel() {},
      pause() {},
      resume() {},
      getVoices() {
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return true;
      },
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
    };
    try {
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        get() {
          return stub;
        },
      });
    } catch (err) {
      window.__speechStubError = String(err);
    }
    window.SpeechSynthesisUtterance = function SpeechSynthesisUtterance() {
      window.__speechCalls += 1;
    };
    window.__speechStubOk = window.speechSynthesis === stub;

    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() {
      const element = this;
      window.__playCalls += 1;
      if (!element.__skyOn) {
        element.__skyOn = true;
        window.__active += 1;
        window.__maxActive = Math.max(window.__maxActive, window.__active);
      }
      const release = () => {
        if (!element.__skyOn) return;
        element.__skyOn = false;
        window.__active = Math.max(0, window.__active - 1);
      };
      element.addEventListener("pause", release);
      element.addEventListener("ended", release);
      element.addEventListener("emptied", release);
      const pending = origPlay.apply(this, arguments);
      if (pending && typeof pending.catch === "function") pending.catch(release);
      return pending;
    };
  });
});

async function speechCount(page) {
  return page.evaluate(() => window.__speechCalls);
}

function widthOf(page) {
  return page.viewportSize().width;
}

test("the morning window has pictures only, and rain saves the day", async ({ page }) => {
  const outside = [];
  page.on("request", (req) => {
    const host = new URL(req.url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") outside.push(req.url());
  });
  await page.goto("/?on=2026-11-30&hour=10");
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "open");
  expect((await page.locator("#app").innerText()).trim()).toBe("");
  await expect(page.getByText("Monday")).toHaveCount(0);
  await expect(page.getByText("Male")).toHaveCount(0);
  await expect(page.getByText("Go look outside")).toHaveCount(0);
  await expect(page.getByText("Amma hasn't recorded")).toHaveCount(0);
  await expect(page.getByTestId("season-note")).toHaveCount(0);
  await expect(page.locator("[data-strip-day]")).toHaveCount(0);
  expect(await page.locator("#app").innerText()).not.toMatch(KANNADA);

  for (const name of ["Sun", "Cloud", "Rain", "Moon"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(80);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(80);
    expect((await button.innerText()).trim()).toBe("");
  }

  await page.getByRole("button", { name: "Rain", exact: true }).click();
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "rain");
  await expect(page.locator(".window")).toHaveClass(/settled/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("samaya-sky")));
  expect(saved.days["2026-11-30"].sky).toBe("rain");
  expect((await page.locator("#app").innerText()).trim()).toBe("");
  await expect(page.getByText("Amma hasn't recorded")).toHaveCount(0);
  expect(await page.evaluate(() => window.__speechStubOk)).toBe(true);
  expect(await speechCount(page)).toBe(0);
  expect(outside).toEqual([]);
});

test("evening opens the moon, and a tap glides to the next shape", async ({ page }) => {
  await page.goto("/?on=2026-11-30&hour=20");
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "moon");
  await expect(page.locator(".window")).toHaveAttribute("data-phase", "full");
  await expect(page.getByRole("button", { name: "Sky moon" })).toBeVisible();
  const box = await page.getByRole("button", { name: "Sky moon" }).boundingBox();
  expect(Math.round(box.width)).toBeGreaterThanOrEqual(80);
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(80);
  await page.getByRole("button", { name: "Sky moon" }).click();
  await expect(page.locator(".window")).toHaveAttribute("data-phase", "half");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("samaya-sky")));
  expect(saved.days["2026-11-30"].sky).toBe("moon");
  expect(saved.days["2026-11-30"].moon).toBe("half");
  expect((await page.locator("#app").innerText()).trim()).toBe("");
  expect(await speechCount(page)).toBe(0);
});

test("a missing clip stays quiet and never speaks", async ({ page }) => {
  await page.goto("/?on=2026-11-30&hour=10");
  await page.getByRole("button", { name: "Cloud", exact: true }).click();
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "cloud");
  await expect(page.getByText("Amma hasn't recorded")).toHaveCount(0);
  expect(await page.evaluate(() => window.__speechStubOk)).toBe(true);
  expect(await speechCount(page)).toBe(0);
  expect(await page.evaluate(() => window.__playCalls)).toBe(0);
  const js = await (await page.request.get("/js/app.js")).text();
  expect(js.toLowerCase()).not.toContain("speechsynthesis");
});

test("parent corner opens on a hold and keeps the words", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "samaya-sky",
      JSON.stringify({ days: { "2026-11-28": { sky: "sun", moon: "half" } } })
    );
  });
  await page.route("**/audio/*", async (route) => {
    const name = route.request().url().split("/").pop();
    const recorded = name === "rain.m4a" || name === "moon-full.m4a";
    if (!recorded) {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "missing" });
      return;
    }
    await route.fulfill({ status: 200, contentType: "audio/mp4", body: "" });
  });
  await page.goto("/?on=2026-11-30&hour=10");
  const ring = page.getByRole("button", { name: "Parent corner" });
  const ringBox = await ring.boundingBox();
  expect(Math.round(ringBox.width)).toBeGreaterThanOrEqual(80);
  expect(Math.round(ringBox.height)).toBeGreaterThanOrEqual(80);

  await ring.click();
  await page.waitForTimeout(200);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const x = ringBox.x + ringBox.width / 2;
  const y = ringBox.y + ringBox.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForTimeout(1300);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.getByRole("dialog", { name: "For Amma" })).toBeVisible({ timeout: 4000 });
  await page.mouse.up();

  await expect(page.getByTestId("season-note")).toContainText("Rain on the window");
  await expect(page.locator("[data-cal-day]")).toHaveCount(30);
  const earlier = page.locator('[data-cal-day][data-date="2026-11-28"]');
  await expect(earlier).toHaveAttribute("data-sky", "sun");
  await expect(earlier).toHaveAttribute("data-moon", "half");
  await expect(page.locator("[data-clip]")).toHaveCount(8);
  await expect(page.locator('[data-clip="rain"] [data-clip-state]')).toHaveText("Recorded");
  await expect(page.locator('[data-clip="full"] [data-clip-state]')).toHaveText("Recorded");
  await expect(page.locator('[data-clip="cloud"] [data-clip-state]')).toHaveText("Waiting");
  const parentText = await page.locator(".parent").innerText();
  expect(parentText).not.toMatch(KANNADA);
  expect(parentText).not.toMatch(BANNED);
  const sizes = await page.locator(".parent").evaluate((root) => {
    const found = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent.trim()) continue;
      const size = Math.round(parseFloat(getComputedStyle(node.parentElement).fontSize));
      if (size < 16) found.push({ text: node.textContent.trim().slice(0, 40), size });
    }
    return found;
  });
  expect(sizes).toEqual([]);
  const close = page.getByRole("button", { name: "Close" });
  expect(Math.round((await close.boundingBox()).height)).toBeGreaterThanOrEqual(80);
  expect(await speechCount(page)).toBe(0);
});

test("rapid taps play at most one clip", async ({ page }) => {
  await page.route("**/audio/*", async (route) => {
    if (route.request().method() === "HEAD") {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "audio/mp4", "content-length": "800" },
        body: "",
      });
      return;
    }
    await route.fulfill({ path: "tests/fixtures/silence.m4a", contentType: "audio/mp4" });
  });
  await page.goto("/?on=2026-11-30&hour=9");
  await page.getByRole("button", { name: "Rain", exact: true }).waitFor();
  await page.evaluate(() => {
    const rain = document.querySelector('[data-choice="rain"]');
    const cloud = document.querySelector('[data-choice="cloud"]');
    const sun = document.querySelector('[data-choice="sun"]');
    const moon = document.querySelector('[data-choice="moon"]');
    rain.click();
    cloud.click();
    sun.click();
    moon.click();
  });
  await expect.poll(() => page.evaluate(() => window.__playCalls)).toBe(1);
  const stats = await page.evaluate(() => ({
    playCalls: window.__playCalls,
    maxActive: window.__maxActive,
    speech: window.__speechCalls,
    sky: JSON.parse(localStorage.getItem("samaya-sky")).days["2026-11-30"].sky,
  }));
  expect(stats.maxActive).toBeLessThanOrEqual(1);
  expect(stats.speech).toBe(0);
  expect(stats.sky).toBe("moon");
  expect(await page.locator("body").innerText()).not.toMatch(BANNED);
});

test("reduced motion keeps the rain still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?on=2026-11-30&hour=10");
  await page.getByRole("button", { name: "Rain", exact: true }).click();
  const name = await page.locator(".drop").first().evaluate((node) => getComputedStyle(node).animationName);
  expect(name).toBe("none");
});

test("screenshots of the window, the rain, the moon, and Amma's page", async ({ page }) => {
  fs.mkdirSync("tests/screenshots", { recursive: true });
  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
  const width = widthOf(page);
  const shot = async (name) => {
    const file = `${name}-${width}.png`;
    await page.screenshot({ path: `tests/screenshots/${file}`, fullPage: true });
    if (width === 390) await page.screenshot({ path: `/opt/cursor/artifacts/${file}`, fullPage: true });
  };

  await page.goto("/?on=2026-11-30&hour=10");
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "open");
  await shot("day");

  await page.getByRole("button", { name: "Rain", exact: true }).click();
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "rain");
  await expect(page.locator(".window")).toHaveClass(/settled/);
  await shot("rain");

  await page.goto("/?on=2026-11-30&hour=20");
  await expect(page.locator(".window")).toHaveAttribute("data-sky", "moon");
  await shot("moon");

  await page.goto("/?on=2026-11-30&hour=10");
  const ring = page.getByRole("button", { name: "Parent corner" });
  const ringBox = await ring.boundingBox();
  await page.mouse.move(ringBox.x + ringBox.width / 2, ringBox.y + ringBox.height / 2);
  await page.mouse.down();
  await expect(page.getByRole("heading", { name: "For Amma" })).toBeVisible({ timeout: 4000 });
  await page.mouse.up();
  await expect(page.getByTestId("season-note")).toContainText("Rain on the window");
  await expect(page.locator("[data-clip-state]").first()).toBeVisible();
  await shot("parent");
});

test("the page stays on this phone", async ({ request }) => {
  const data = await (await request.get("/data/seasons.json")).json();
  expect(data["49"].line).toContain("Rain on the window");
  for (const path of ["/", "/js/app.js", "/css/styles.css"]) {
    const text = await (await request.get(path)).text();
    expect(text.toLowerCase()).not.toContain("speechsynthesis");
    expect(text.toLowerCase()).not.toMatch(/\b(streaks?|badges?|scores?)\b/);
    expect(text.toLowerCase()).not.toContain("ziggy");
    expect(text).not.toMatch(/fonts\.googleapis|cdn\.|unpkg|jsdelivr/i);
  }
});
