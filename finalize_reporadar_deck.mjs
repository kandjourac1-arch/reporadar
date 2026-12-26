import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const workspaceDir = process.cwd();
const skillDir = "C:\\Users\\KANDRAX\\.codex\\plugins\\cache\\openai-primary-runtime\\presentations\\26.1112.11217\\skills\\presentations";
const runtimePython = "C:\\Users\\KANDRAX\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe";
const candidatePath = path.join(workspaceDir, ".ppt-build", "reporadar-promo-deck-draft.pptx");
const finalPath = path.join(workspaceDir, "output", "reporadar-promo-deck-v2.pptx");
const stagingDir = path.join(workspaceDir, ".codex-finalizer");

const { finalizePresentation } = await import(pathToFileURL(
  path.join(skillDir, "container_tools", "artifact_tool_utils.mjs"),
).href);

await fs.mkdir(stagingDir, { recursive: true });
await fs.mkdir(path.dirname(finalPath), { recursive: true });

const result = await finalizePresentation({
  explicitTotalSlideCount: 8,
  requiredNativeTableOwnerSlides: [],
  requiredNativeChartOwnerSlides: [],
  materializeLiteralChartWorkbooks: true,
  workspaceDir,
  candidatePath,
  finalPath,
  pythonExecutable: runtimePython,
  integrityValidatorPath: path.join(skillDir, "container_tools", "inspect_presentation_package_integrity.py"),
  layoutValidatorPath: path.join(skillDir, "container_tools", "inspect_presentation_layout_geometry.py"),
  layoutArgs: [
    "--expected-slide-size-emu", "12192000,6858000",
    "--validate-bullet-geometry",
    "--validate-heading-fit",
  ],
  fontPolicy: { basis: "design", families: ["Arial", "Consolas"] },
  verifyArtifactToolImport: true,
  receiptPath: path.join(stagingDir, "reporadar-promo-deck-v2.pptx.validation.json"),
});

console.log(JSON.stringify(result, null, 2));

