from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "frontend" / "src"
checks = {
    "Basic route": (ROOT / "variants/basic/App.js", 'path="/intelligence"'),
    "Advanced route": (ROOT / "variants/advanced/App.js", 'path="/intelligence"'),
    "Customized route": (ROOT / "variants/customized/lumyn/App.tsx", 'path="/intelligence"'),
    "Basic navigation": (ROOT / "variants/basic/utils/basicSettingsPaths.js", '"AI Intelligence": "/intelligence"'),
    "Advanced navigation": (ROOT / "variants/advanced/utils/advancedSettingsPaths.js", '"AI Intelligence": "/intelligence"'),
    "Customized settings panel": (ROOT / "variants/customized/lumyn/components/settings/SettingsPanel.tsx", 'IntelligenceSettingsPanel'),
}
failed = []
for name, (path, needle) in checks.items():
    if not path.exists() or needle not in path.read_text(encoding="utf-8"):
        failed.append(name)
    else:
        print(f"PASS: {name}")
if failed:
    raise SystemExit("FAILED: " + ", ".join(failed))
print(f"All {len(checks)} static integration checks passed.")
