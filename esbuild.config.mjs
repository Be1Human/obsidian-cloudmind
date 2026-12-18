import esbuild from "esbuild";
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
  // xml-js uses sax's string parser. Its optional Node stream adapter is
  // unavailable in the mobile WebView. Use sax's built-in browser fallback.
  plugins: [{
    name: "sax-browser",
    setup(build) {
      build.onResolve({ filter: /^stream$/ }, ({ importer }) =>
        /[\\/]sax[\\/]lib[\\/]sax\.js$/.test(importer) ? { path: "stream", namespace: "sax-browser" } : undefined
      );
      build.onLoad({ filter: /^stream$/, namespace: "sax-browser" }, () => ({ contents: "module.exports = {}" }));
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
