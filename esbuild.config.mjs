import esbuild from "esbuild";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import process from "process";

const prod = process.argv[2] === "production";

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  plugins: [{
    // JSZip's legacy Promise and setImmediate polyfills create script elements
    // for old browsers. Obsidian already has Promise and timers. Keep the
    // scheduling fallback local to JSZip, without modifying the host window.
    name: "jszip-webview",
    setup(build) {
      // Use the library sources because the browser bundle inlines both polyfills.
      const require = createRequire(import.meta.url);
      build.onResolve({ filter: /^jszip$/ }, () => ({ path: require.resolve("jszip") }));
      build.onLoad({ filter: /[\\/]jszip[\\/]lib[\\/](utils|external)\.js$/ }, async ({ path }) => {
        const source = await readFile(path, "utf8");
        const contents = path.endsWith("utils.js")
          ? source.replace('require("setimmediate");', "const setImmediate = callback => setTimeout(callback, 0);")
          : source.replace('require("lie")', "Promise");
        if (contents === source) throw new Error("Review JSZip polyfills after dependency update: " + path);
        return { contents, loader: "js" };
      });
    },
  }, {
    // XMind export uses ZIP blobs and XML strings. Both JSZip and sax
    // support running without Node streams, which are absent on mobile.
    name: "webview-streams",
    setup(build) {
      build.onResolve({ filter: /^stream$/ }, ({ importer }) =>
        /[\\/](sax[\\/]lib[\\/]sax|jszip[\\/]lib[\\/]readable-stream-browser)\.js$/.test(importer)
          ? { path: "stream", namespace: "webview-streams" } : undefined
      );
      build.onLoad({ filter: /^stream$/, namespace: "webview-streams" }, () => ({ contents: "module.exports = {}" }));
    },
  }],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  mainFields: ["module", "main"],
  outfile: "main.js",
});

if (prod) {
  await ctx.rebuild();
  process.exit(0);
} else {
  await ctx.watch();
}
