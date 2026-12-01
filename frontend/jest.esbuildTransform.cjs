// Jest transform for TypeScript test/source files (reuses the esbuild already installed for Vite).
const { transformSync } = require("esbuild")

module.exports = {
  process(sourceText, sourcePath) {
    const { code, map } = transformSync(sourceText, {
      loader: sourcePath.endsWith("x") ? "tsx" : "ts",
      format: "cjs",
      target: "node18",
      jsx: "automatic",
      sourcemap: "inline",
      sourcefile: sourcePath,
    })
    return { code, map }
  },
}
