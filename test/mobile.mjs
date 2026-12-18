import assert from "node:assert/strict";
import { chromium, webkit } from "playwright-core";
import { build } from "esbuild";
import JSZip from "jszip";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const exe = process.env.CHROME_PATH || join(homedir(), "AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe");
const useWebKit = process.argv.includes("--webkit");
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const bundle = readFileSync("main.js", "utf8");
assert.equal(manifest.isDesktopOnly, false);
assert.ok(!/createElement\(\s*["']script["']|\bnew Function\(|\beval\(/i.test(bundle), "Unexpected dynamic code in plugin bundle");
assert.deepEqual([...new Set([...bundle.matchAll(/\brequire\(["']([^"']+)["']\)/g)].map((m) => m[1]))], ["obsidian"]);
const stub = await build({ entryPoints: ["test/entry-stub.ts"], bundle: true, format: "iife", globalName: "obsidian", write: false });
const browser = useWebKit ? await webkit.launch() : await chromium.launch({ executablePath: exe, headless: true });
const sample = "---\ncloudmind: true\n---\n# 读书计划\n## 书单\n## 整理笔记\n";

async function testPhone(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="host"></div>');
  await page.addStyleTag({ path: "styles.css" });
  await page.addStyleTag({ content: "html, body, #host, .cm-view { margin: 0; width: 100%; height: 100% }" });
  await page.addScriptTag({ content: stub.outputFiles[0].text });
  await page.addScriptTag({ content: 'var module = {exports: {}}; function require(name) { if (name === "obsidian") return obsidian; throw Error(name); }\n' + bundle });
  await page.evaluate(async ({ text, manifest }) => {
    window.__mobile = true;
    window.__app = {
      workspace: {
        on: () => ({}), onLayoutReady: () => {}, getLeavesOfType: () => [],
        getActiveViewOfType: () => window.__view, getActiveFile: () => null,
        getLeaf: () => ({ setViewState: async () => {} }),
      },
      vault: {
        adapter: {
          writeBinary: async (path, data) => {
            window.__export = { path, bytes: Array.from(new Uint8Array(data)) };
          },
        },
        getRoot: () => new window.obsidian.TFolder("/"), getAbstractFileByPath: () => null,
        create: async (path, data) => {
          window.__newNote = data;
          return new window.obsidian.TFile(path);
        },
      },
    };
    const plugin = new window.module.exports.default(window.__app, manifest);
    plugin.registerView = (_, factory) => { window.makeView = factory; };
    plugin.addStatusBarItem = () => { throw Error("No desktop status bar"); };
    await plugin.onload();
    await window.__rec.commands.find((c) => c.id === "create-mindmap").callback();
    if (!window.__newNote.includes("cloudmind: true")) throw Error("New map has no frontmatter");
    window.mm = () => window.__view.mm;
    window.getText = () => window.__view.getViewData();
    window.boot = async (md) => {
      if (window.__view) {
        await window.__view.onClose();
        window.__view.onunload();
        window.__view.contentEl.remove();
      }
      const view = window.__view = window.makeView({});
      view.file = new window.obsidian.TFile("阅读.md");
      document.getElementById("host").appendChild(view.contentEl);
      await view.onOpen();
      view.setViewData(md, true);
    };
    await window.boot(text);
  }, { text: sample, manifest });
  await page.waitForFunction(() => window.mm()?.renderer.root?.group);
  const bar = page.locator(".cm-toolbar");
  const button = (id) => bar.locator('[data-id="' + id + '"]');
  const canvas = page.locator(".cm-canvas");
  const input = page.locator(".cm-mobile-input:visible");
  const text = () => page.evaluate(() => window.getText());
  const tapRoot = async () => {
    const center = await page.waitForFunction(() => {
      const root = window.mm()?.renderer.root;
      if (!root?.group?.node?.isConnected) return false;
      const r = root.getRectInSvg();
      const c = document.querySelector(".cm-canvas").getBoundingClientRect();
      return [c.left + r.left + r.width / 2, c.top + r.top + r.height / 2];
    });
    const [x, y] = await center.jsonValue();
    await page.touchscreen.tap(x, y);
  };
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  assert.ok((await bar.boundingBox()).height <= 55);
  assert.ok((await canvas.boundingBox()).height > height - 100);
  assert.equal(await text(), sample);
  assert.equal(await page.evaluate(() => window.__saves), 0);
  await tapRoot();
  await button("edit").tap();
  await input.fill("不应保存");
  await page.getByText("取消", { exact: true }).tap();
  assert.equal(await text(), sample);
  await button("child").tap();
  await input.waitFor();
  const rect = await input.boundingBox();
  assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.y < height / 2);
  await input.fill("阅读《围城》");
  await page.getByText("完成", { exact: true }).tap();
  await page.waitForFunction(() => window.getText().includes("阅读《围城》"));
  await button("sibling").tap();
  await input.fill("写下感受");
  await page.getByText("完成", { exact: true }).tap();
  await page.waitForFunction(() => window.getText().includes("写下感受"));
  const edited = await text();
  assert.match(edited, /## 阅读《围城》/);
  assert.match(edited, /## 写下感受/);
  await page.evaluate(() => window.__view.save());
  assert.equal(await page.evaluate(() => window.__disk), edited);
  console.log("PASS", width, "touch toolbar, cancel, child, sibling, Chinese text, save");

  const exported = await page.evaluate(async () => {
    await window.__view.exportTo("xmind");
    return window.__export;
  });
  assert.equal(exported?.path, "阅读.xmind");
  const zip = await JSZip.loadAsync(Uint8Array.from(exported.bytes), { checkCRC32: true });
  const [sheet] = JSON.parse(await zip.file("content.json").async("string"));
  assert.equal(sheet.rootTopic.title, "读书计划");
  assert.ok(sheet.rootTopic.children.attached.some((node) => node.title === "写下感受"));
  console.log("PASS", width, "XMind archive integrity and edited topics");

  if (!useWebKit) await testGestures(page, edited);
  await page.locator(".cm-zoom-label").tap();
  await tapRoot();
  await tapRoot();
  await input.fill("新计划");
  await page.getByText("完成", { exact: true }).tap();
  await page.waitForFunction(() => window.getText().includes("# 新计划"));
  const saved = await text();
  await page.setViewportSize({ width: height, height: width });
  await page.waitForFunction(() => window.mm().width === innerWidth);
  assert.equal(await text(), saved);
  await page.evaluate(() => window.boot(window.getText()));
  await page.waitForFunction(() => window.mm()?.renderer.root?.group);
  assert.equal(await text(), saved);
  await tapRoot();
  await button("edit").tap();
  await input.fill("切到后台时保存");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
  });
  assert.match(await page.evaluate(() => window.__disk), /# 切到后台时保存/);
  const plain = "# Preview\n\n## One\n\n  - Item\n";
  await page.evaluate((md) => window.boot(md), plain);
  await page.waitForFunction(() => window.mm()?.renderer.root?.group);
  await tapRoot();
  await button("edit").tap();
  await input.fill("取消编辑");
  await page.getByText("取消", { exact: true }).tap();
  // Let the library's delayed undo checkpoint run before checking the preview.
  await page.waitForTimeout(400);
  assert.equal(await text(), plain);
  assert.deepEqual(errors, []);
  console.log("PASS", width, "double tap, rotation, reload, suspend, unmodified Markdown preview");
  await page.close();
}

async function testGestures(page, edited) {
  const session = await page.context().newCDPSession(page);
  const touch = (type, points) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  const view = () => page.evaluate(() => {
    const { x, y, scale } = window.mm().view;
    return { x, y, scale };
  });
  const before = await view();
  await touch("touchStart", [[60, 125]]);
  await touch("touchMove", [[95, 160]]);
  await touch("touchMove", [[120, 170]]);
  await touch("touchEnd", []);
  const panned = await view();
  assert.ok(panned.x > before.x + 40 && panned.y > before.y + 30);
  await touch("touchStart", [[100, 150], [200, 150]]);
  await touch("touchMove", [[80, 150], [220, 150]]);
  await touch("touchMove", [[60, 150], [240, 150]]);
  await touch("touchEnd", []);
  assert.ok((await view()).scale > before.scale * 1.5);
  assert.equal(await page.evaluate(() => window.getText()), edited);
  const zoomed = await view();
  await touch("touchStart", [[280, 25]]);
  await touch("touchMove", [[140, 25]]);
  await touch("touchMove", [[40, 25]]);
  await touch("touchEnd", []);
  await page.waitForFunction(() => document.querySelector(".cm-toolbar").scrollLeft > 0);
  assert.deepEqual(await view(), zoomed);
  console.log("PASS pan, pinch, toolbar swipe isolation");
}

try {
  await testPhone(320, 568);
  await testPhone(390, 844);
  await testPhone(412, 915);
} finally {
  await browser.close();
}
