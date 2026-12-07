import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { defaults } from "../src/core/config";
import { scoped } from "../src/core/io";
import { preview } from "../src/workflows/tasks";

const fixture = mkdtempSync(join(tmpdir(), "backstage-browser-"));
const out = process.argv[2] ? resolve(process.argv[2]) : null;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.BACKSTAGE_CHROMIUM ?? Bun.which("chromium") ?? undefined,
  headless: true,
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname.slice(1);
    return new Response(Bun.file(scoped(fixture, `design-preview/${path}`)));
  },
});
try {
  preview(fixture, defaults);
  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
    [768, 1024],
    [390, 844],
  ]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(`http://127.0.0.1:${server.port}/index.html`);
    if (out) await page.screenshot({ path: join(out, `review-${width}.png`) });
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").textContent(), "Skip to content");
    for (const tab of ["Tokens", "Components", "Try the flow"]) {
      await page
        .getByRole("navigation")
        .getByRole("link", { name: tab })
        .click();
      assert.ok(await page.locator("h1").textContent());
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await page.getByRole("button", { name: "Send request" }).click();
    assert.equal(
      await page.getByRole("status").textContent(),
      "Enter a summary before sending.",
    );
    assert.equal(await page.locator(":focus").getAttribute("id"), "summary");
    await page.getByLabel("Request summary").fill("Example support request");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Request received" }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      `${width}×${height} passed navigation, overflow, keyboard, validation and confirmation`,
    );
  }
} finally {
  server.stop(true);
  await browser.close();
  rmSync(fixture, { recursive: true, force: true });
}
