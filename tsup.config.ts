import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs", "esm"],
  dts: true,
  clean: true,
  target: "node20",
  sourcemap: true,
  splitting: false,
  // A plop action pack is a function, and `plop.load` calls whatever `require`
  // returns. esbuild emits `exports.default` for a module that has both a
  // default and named exports, so the CJS bundle is finished by rebinding
  // `module.exports` to the default export carrying the named ones. ADR 0020
  // records why this is the mechanism and not a wrapper file.
  esbuildOptions(options, context) {
    if (context.format === "cjs") {
      options.footer = {
        js: "module.exports = Object.assign(module.exports.default, module.exports);",
      };
    }
  },
});
