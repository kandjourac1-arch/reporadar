import fs from "node:fs/promises";
import path from "node:path";
import { FileBlob, PresentationFile } from "@oai/artifact-tool";

const workspaceDir = process.cwd();
const finalPath = path.join(workspaceDir, "output", "reporadar-promo-deck-v2.pptx");
const outDir = path.join(workspaceDir, ".ppt-build", "final-previews");
await fs.mkdir(outDir, { recursive: true });

const presentation = await PresentationFile.importPptx(await FileBlob.load(finalPath));
for (const [index, slide] of presentation.slides.items.entries()) {
  const stem = `slide-${String(index + 1).padStart(2, "0")}`;
  await fs.writeFile(path.join(outDir, `${stem}.png`), new Uint8Array(await (await presentation.export({ slide, format: "png", scale: 1 })).arrayBuffer()));
}
await fs.writeFile(path.join(outDir, "deck-montage.webp"), new Uint8Array(await (await presentation.export({ format: "webp", montage: true, scale: 1 })).arrayBuffer()));
console.log(JSON.stringify({ outDir, slideCount: presentation.slides.items.length }, null, 2));

