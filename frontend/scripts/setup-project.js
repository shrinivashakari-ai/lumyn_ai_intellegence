/**
 * First-time project setup: requires Node.js only (npm is bundled).
 * Installs all dependencies from package.json — no global packages needed.
 */
const { execSync } = require("child_process");
const path = require("path");

const [major, minor] = process.version
  .slice(1)
  .split(".")
  .map((part) => parseInt(part, 10));
const supportedNodeVersion =
  (major === 20 && minor >= 19) ||
  (major === 22 && minor >= 13) ||
  major >= 24;

if (!supportedNodeVersion) {
  console.error(
    `Node.js 20.19+, 22.13+, or 24+ is required (found ${process.version}).\n` +
      "Install from https://nodejs.org — npm is included automatically."
  );
  process.exit(1);
}

console.log(`Node ${process.version} detected. npm ${getNpmVersion()}`);
console.log("Installing project dependencies (local only, no global packages)...");

execSync("npm install", {
  stdio: "inherit",
  cwd: path.join(__dirname, ".."),
});

console.log("\nSetup complete. Start the app with: npm start");

function getNpmVersion() {
  try {
    return execSync("npm -v", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}
