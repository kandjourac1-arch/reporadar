import fs from "node:fs/promises";
import path from "node:path";
import { Presentation, PresentationFile } from "@oai/artifact-tool";

const workspaceDir = process.cwd();
const buildDir = path.join(workspaceDir, ".ppt-build");
const previewDir = path.join(buildDir, "previews");
const finalPath = path.join(workspaceDir, "output", "reporadar-promo-deck.pptx");

const W = 1280;
const H = 720;
const FONT = "Arial";
const MONO = "Consolas";

const C = {
  navy: "#0B1020",
  navy2: "#10182D",
  ink: "#111827",
  white: "#F8FAFC",
  muted: "#A8B3C7",
  mutedDark: "#526176",
  line: "#2A3856",
  lineLight: "#D9E2F0",
  cyan: "#40D9FF",
  cyanSoft: "#DDF7FF",
  violet: "#8B5CF6",
  violetSoft: "#EDE9FE",
  green: "#22C55E",
  greenSoft: "#DCFCE7",
  amber: "#F59E0B",
  amberSoft: "#FEF3C7",
  paper: "#F4F7FB",
};

async function writeBlob(filePath, blob) {
  await fs.writeFile(filePath, new Uint8Array(await blob.arrayBuffer()));
}

function addText(slide, text, x, y, w, h, style = {}) {
  const shape = slide.shapes.add({
    geometry: "textbox",
    position: { left: x, top: y, width: w, height: h },
    fill: "none",
    line: { style: "solid", fill: "none", width: 0 },
  });
  shape.text = text;
  shape.text.style = {
    fontFamily: FONT,
    fontSize: 18,
    color: C.ink,
    ...style,
  };
  return shape;
}

function addBox(slide, x, y, w, h, fill, line = "none", radius = "rounded-xl") {
  return slide.shapes.add({
    geometry: "roundRect",
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { style: "solid", fill: line, width: line === "none" ? 0 : 1 },
    borderRadius: radius,
  });
}

function addRule(slide, x, y, w, color, h = 2) {
  return slide.shapes.add({
    geometry: "rect",
    position: { left: x, top: y, width: w, height: h },
    fill: color,
    line: { style: "solid", fill: color, width: 0 },
  });
}

function addFooter(slide, number, dark = true) {
  const color = dark ? C.muted : C.mutedDark;
  addText(slide, "REPORADAR", 72, 677, 160, 18, {
    fontSize: 12,
    bold: true,
    color,
    letterSpacing: 1,
  });
  addText(slide, String(number).padStart(2, "0"), 1148, 677, 60, 18, {
    fontSize: 12,
    bold: true,
    color,
    alignment: "right",
  });
}

function addTitle(slide, title, subtitle, dark = true) {
  addText(slide, title, 72, 54, 920, 52, {
    fontSize: 34,
    bold: true,
    color: dark ? C.white : C.ink,
  });
  if (subtitle) {
    addText(slide, subtitle, 74, 111, 950, 30, {
      fontSize: 17,
      color: dark ? C.muted : C.mutedDark,
    });
  }
}

function setNotes(slide, note) {
  slide.speakerNotes.text = `Source: README.md du dépôt local REPORADAR. ${note}`;
}

function addStep(slide, x, y, number, title, body, accent, dark) {
  addText(slide, String(number).padStart(2, "0"), x, y, 42, 32, {
    fontSize: 18,
    bold: true,
    color: accent,
  });
  addText(slide, title, x + 58, y - 2, 180, 30, {
    fontSize: 21,
    bold: true,
    color: dark ? C.white : C.ink,
  });
  addText(slide, body, x + 58, y + 34, 180, 80, {
    fontSize: 16,
    color: dark ? C.muted : C.mutedDark,
  });
}

async function main() {
  await fs.mkdir(previewDir, { recursive: true });
  await fs.mkdir(path.dirname(finalPath), { recursive: true });

  const presentation = Presentation.create({ slideSize: { width: W, height: H } });

  // 1. Cover
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.navy;
    addRule(slide, 72, 70, 8, C.cyan, 126);
    addText(slide, "REPORADAR", 112, 78, 520, 54, {
      fontSize: 22,
      bold: true,
      color: C.cyan,
      letterSpacing: 2,
    });
    addText(slide, "La boussole des\ntendances GitHub", 112, 168, 760, 170, {
      fontSize: 58,
      bold: true,
      color: C.white,
      lineSpacingMultiple: 0.9,
    });
    addText(slide, "Plateforme open source d’intelligence GitHub,\nlocal-first et lisible sur un ordinateur modeste.", 116, 374, 650, 70, {
      fontSize: 22,
      color: C.muted,
    });
    addText(slide, "Découvrir les tendances. Comprendre la technologie. Créer la suite.", 116, 570, 780, 28, {
      fontSize: 16,
      color: C.white,
    });
    addText(slide, "GitHub Trend Intelligence Platform", 910, 620, 280, 22, {
      fontSize: 13,
      color: C.muted,
      alignment: "right",
    });
    setNotes(slide, "Slide de couverture. Le nom et la description reprennent l’identité du README.");
  }

  // 2. Signal
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.navy;
    addTitle(slide, "Le signal derrière le bruit", "REPORADAR transforme des métadonnées GitHub en signaux comparables.", true);
    addText(slide, "GitHub donne beaucoup de données.\nLa vraie question reste :\nquels projets prennent de l’élan ?", 72, 188, 470, 190, {
      fontSize: 31,
      bold: true,
      color: C.white,
      lineSpacingMultiple: 0.93,
    });
    addText(slide, "REPORADAR suit la croissance dans le temps et explique d’où vient le mouvement.", 74, 415, 430, 56, {
      fontSize: 18,
      color: C.muted,
    });

    const x0 = 648;
    const y = 238;
    addBox(slide, x0, y, 160, 104, C.navy2, C.line);
    addText(slide, "GitHub", x0 + 26, y + 24, 108, 28, { fontSize: 24, bold: true, color: C.white, alignment: "center" });
    addText(slide, "métadonnées\nread-only", x0 + 24, y + 60, 112, 34, { fontSize: 14, color: C.muted, alignment: "center" });
    addRule(slide, x0 + 170, y + 50, 56, C.cyan, 3);
    addBox(slide, x0 + 236, y, 160, 104, C.navy2, C.line);
    addText(slide, "Snapshots", x0 + 252, y + 24, 128, 28, { fontSize: 23, bold: true, color: C.white, alignment: "center" });
    addText(slide, "SQLite + cache TTL", x0 + 252, y + 60, 128, 20, { fontSize: 14, color: C.muted, alignment: "center" });
    addRule(slide, x0 + 406, y + 50, 56, C.violet, 3);
    addBox(slide, x0 + 472, y, 160, 104, C.navy2, C.line);
    addText(slide, "Signaux", x0 + 490, y + 24, 124, 28, { fontSize: 23, bold: true, color: C.white, alignment: "center" });
    addText(slide, "trends + Viral Score", x0 + 487, y + 60, 130, 20, { fontSize: 14, color: C.muted, alignment: "center" });

    addRule(slide, x0 + 30, 418, 570, C.line, 1);
    addText(slide, "Star Growth", x0 + 30, 445, 170, 24, { fontSize: 16, bold: true, color: C.cyan });
    addText(slide, "Fork Progression", x0 + 210, 445, 170, 24, { fontSize: 16, bold: true, color: C.violet });
    addText(slide, "Dev Activity", x0 + 400, 445, 170, 24, { fontSize: 16, bold: true, color: C.green });
    addText(slide, "Des données datées, une lecture claire de la dynamique.", x0 + 30, 490, 530, 30, { fontSize: 18, color: C.muted });
    addFooter(slide, 2, true);
    setNotes(slide, "Le README décrit les snapshots SQLite datés, la mise en cache TTL et le score de momentum transparent.");
  }

  // 3. Architecture
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.paper;
    addTitle(slide, "Une architecture qui reste locale", "Une interface web moderne, une API lisible et une base SQLite durable.", false);

    const y = 230;
    addBox(slide, 90, y, 280, 142, C.white, C.lineLight);
    addText(slide, "Interface", 118, y + 24, 210, 30, { fontSize: 24, bold: true, color: C.ink });
    addText(slide, "React + TypeScript\nTailwind + Vite", 118, y + 67, 210, 54, { fontSize: 18, color: C.mutedDark });
    addRule(slide, 382, y + 70, 96, C.cyan, 4);
    addBox(slide, 490, y, 280, 142, C.white, C.lineLight);
    addText(slide, "API", 518, y + 24, 210, 30, { fontSize: 24, bold: true, color: C.ink });
    addText(slide, "FastAPI\nservices d’analyse", 518, y + 67, 210, 54, { fontSize: 18, color: C.mutedDark });
    addRule(slide, 782, y + 70, 96, C.violet, 4);
    addBox(slide, 890, y, 280, 142, C.white, C.lineLight);
    addText(slide, "Stockage", 918, y + 24, 210, 30, { fontSize: 24, bold: true, color: C.ink });
    addText(slide, "SQLite en mode WAL\nrapports sauvegardés", 918, y + 67, 220, 54, { fontSize: 18, color: C.mutedDark });

    addRule(slide, 630, 398, 4, C.lineLight, 74);
    addBox(slide, 430, 492, 420, 84, C.cyanSoft, C.cyan);
    addText(slide, "GitHub REST API", 468, 509, 250, 26, { fontSize: 19, bold: true, color: C.ink });
    addText(slide, "lecture seule + cache TTL", 468, 542, 260, 20, { fontSize: 16, color: C.mutedDark });
    addBox(slide, 874, 492, 280, 84, C.violetSoft, C.violet);
    addText(slide, "Ollama", 910, 509, 110, 26, { fontSize: 20, bold: true, color: C.ink });
    addText(slide, "IA locale en option", 910, 542, 180, 20, { fontSize: 16, color: C.mutedDark });
    addFooter(slide, 3, false);
    setNotes(slide, "Architecture reprise du diagramme du README : React + TS + Tailwind, FastAPI, SQLite WAL, GitHub REST API et Ollama optionnel.");
  }

  // 4. Modules
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.navy;
    addTitle(slide, "Les briques du produit", "Chaque module répond à une question précise sur l’écosystème open source.", true);
    const rows = [
      ["01", "Trending Radar", "Quels dépôts montent maintenant ?", C.cyan],
      ["02", "Repository Intelligence", "Que contient réellement un dépôt ?", C.violet],
      ["03", "Viral Score", "Quelle dynamique explique sa trajectoire ?", C.green],
      ["04", "Idea Generator", "Quelles idées originales peut-on en tirer ?", C.amber],
    ];
    let y = 190;
    for (const [number, name, body, accent] of rows) {
      addText(slide, number, 82, y + 10, 52, 28, { fontSize: 18, bold: true, color: accent });
      addText(slide, name, 168, y + 4, 330, 34, { fontSize: 25, bold: true, color: C.white });
      addText(slide, body, 540, y + 9, 500, 28, { fontSize: 19, color: C.muted });
      addRule(slide, 168, y + 58, 960, C.line, 1);
      y += 96;
    }
    addText(slide, "Collections, digests, exports Markdown / JSON / CSV et scheduler complètent le flux de travail.", 168, 590, 850, 28, { fontSize: 16, color: C.muted });
    addFooter(slide, 4, true);
    setNotes(slide, "Modules et capacités synthétisés depuis la section Modules du README.");
  }

  // 5. Viral Score
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.paper;
    addTitle(slide, "Le Viral Score rend la dynamique lisible", "Un score de 0 à 100, expliqué critère par critère.", false);
    const frame = addBox(slide, 72, 174, 760, 430, C.white, C.lineLight);
    slide.charts.add("bar", {
      position: { left: 112, top: 216, width: 680, height: 330 },
      categories: ["Star Growth", "Fork Progression", "Dev Activity", "Community Signals", "Consistency"],
      series: [{ name: "Poids", values: [35, 20, 20, 15, 10], fill: C.violet }],
      hasLegend: false,
      dataLabels: { showValue: true, position: "outEnd" },
      yAxis: { majorGridlines: { style: "solid", fill: C.lineLight, width: 1 } },
    });
    addText(slide, "Poids dans la formule", 112, 564, 260, 20, { fontSize: 14, color: C.mutedDark });
    addBox(slide, 876, 210, 300, 178, C.navy, "none");
    addText(slide, "35 %", 910, 242, 210, 58, { fontSize: 48, bold: true, color: C.cyan });
    addText(slide, "Star Growth\nouvre la lecture de la trajectoire.", 912, 309, 220, 48, { fontSize: 18, color: C.white });
    addBox(slide, 876, 420, 300, 184, C.violetSoft, C.violet);
    addText(slide, "< 2 snapshots", 910, 452, 210, 34, { fontSize: 25, bold: true, color: C.violet });
    addText(slide, "Le score reste explicitement\nprovisoire quand l’historique est court.", 912, 505, 220, 54, { fontSize: 18, color: C.mutedDark });
    addFooter(slide, 5, false);
    setNotes(slide, "Les cinq pondérations et la règle des scores provisoires avec moins de deux snapshots viennent du README.");
  }

  // 6. Guarantees
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.navy;
    addTitle(slide, "Les garanties qui comptent", "REPORADAR est pensé pour rester utile même quand la connexion ou la machine sont limitées.", true);
    const items = [
      ["LOCAL", "SQLite WAL, cache TTL\net rapports sauvegardés", C.cyan],
      ["SÛR", "L’outil ne clone ni n’exécute\nle code des dépôts", C.green],
      ["OUVERT", "Aucune API payante\nobligatoire", C.amber],
      ["EXTENSIBLE", "Ollama local pour enrichir\nles résumés et les idées", C.violet],
    ];
    const xs = [72, 360, 648, 936];
    for (let i = 0; i < items.length; i += 1) {
      const [label, body, accent] = items[i];
      addRule(slide, xs[i], 192, 168, accent, 5);
      addText(slide, label, xs[i], 222, 190, 30, { fontSize: 18, bold: true, color: accent, letterSpacing: 1 });
      addText(slide, body, xs[i], 280, 210, 80, { fontSize: 20, bold: true, color: C.white });
      addRule(slide, xs[i], 410, 210, C.line, 1);
    }
    addText(slide, "Cible de référence : un ordinateur portable modeste, sans dépendance cloud obligatoire.", 72, 560, 980, 28, { fontSize: 17, color: C.muted });
    addFooter(slide, 6, true);
    setNotes(slide, "Le README mentionne le fonctionnement local-first, le support de machines modestes, le caractère strictement read-only et Ollama en option.");
  }

  // 7. Workflow
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.paper;
    addTitle(slide, "Un flux de travail de la découverte à l’idée", "Le produit garde les données proches de l’utilisateur et les transforme en décisions exploitables.", false);
    const xs = [78, 318, 558, 798, 1038];
    const steps = [
      ["Choisir", "un dépôt", C.cyan],
      ["Synchroniser", "les métadonnées", C.violet],
      ["Analyser", "les signaux", C.green],
      ["Sauvegarder", "le rapport", C.amber],
      ["Générer", "des idées", C.cyan],
    ];
    for (let i = 0; i < steps.length; i += 1) {
      const [title, body, accent] = steps[i];
      addBox(slide, xs[i], 250, 170, 138, C.white, C.lineLight);
      addText(slide, String(i + 1), xs[i] + 22, 272, 32, 30, { fontSize: 22, bold: true, color: accent });
      addText(slide, title, xs[i] + 22, 316, 145, 30, { fontSize: 18, bold: true, color: C.ink });
      addText(slide, body, xs[i] + 22, 354, 145, 40, { fontSize: 15, color: C.mutedDark });
      if (i < steps.length - 1) addRule(slide, xs[i] + 180, 319, 58, accent, 3);
    }
    addText(slide, "Les rapports peuvent être exportés en Markdown ou JSON. Les collections ajoutent aussi CSV.", 172, 500, 900, 28, { fontSize: 19, color: C.mutedDark, alignment: "center" });
    addFooter(slide, 7, false);
    setNotes(slide, "Workflow dérivé des modules Repository Intelligence, Idea Generator, Collections et Digests du README.");
  }

  // 8. Start
  {
    const slide = presentation.slides.add();
    slide.background.fill = C.navy;
    addTitle(slide, "Démarrer en deux clics", "Un projet open source prêt à lancer sur Windows 11, macOS, Linux ou Docker.", true);
    addText(slide, "Windows 11", 72, 190, 230, 34, { fontSize: 22, bold: true, color: C.cyan });
    addBox(slide, 72, 240, 482, 66, C.navy2, C.line);
    addText(slide, "start-backend.bat", 102, 260, 380, 28, { fontFamily: MONO, fontSize: 20, color: C.white });
    addBox(slide, 72, 330, 482, 66, C.navy2, C.line);
    addText(slide, "start-frontend.bat", 102, 350, 380, 28, { fontFamily: MONO, fontSize: 20, color: C.white });
    addText(slide, "Alternative Docker", 72, 460, 240, 32, { fontSize: 22, bold: true, color: C.violet });
    addBox(slide, 72, 510, 482, 66, C.navy2, C.line);
    addText(slide, "docker compose up --build", 102, 530, 410, 28, { fontFamily: MONO, fontSize: 20, color: C.white });

    addRule(slide, 700, 192, 5, C.green, 300);
    addText(slide, "REPORADAR", 756, 205, 350, 60, { fontSize: 42, bold: true, color: C.white, letterSpacing: 1 });
    addText(slide, "Free. Open source.\nLocal-first.", 760, 295, 360, 100, { fontSize: 31, bold: true, color: C.green });
    addText(slide, "MIT License\nConfiguration optionnelle pour GitHub Token et Ollama.", 760, 438, 360, 64, { fontSize: 18, color: C.muted });
    addText(slide, "Commencez par le README du dépôt.", 760, 560, 360, 28, { fontSize: 18, color: C.white });
    addFooter(slide, 8, true);
    setNotes(slide, "Les scripts de démarrage, Docker Compose et la licence MIT sont indiqués dans le README.");
  }

  for (const [index, slide] of presentation.slides.items.entries()) {
    const stem = `slide-${String(index + 1).padStart(2, "0")}`;
    await writeBlob(path.join(previewDir, `${stem}.png`), await presentation.export({ slide, format: "png", scale: 1 }));
  }
  await writeBlob(path.join(previewDir, "deck-montage.webp"), await presentation.export({ format: "webp", montage: true, scale: 1 }));

  const pptx = await PresentationFile.exportPptx(presentation);
  const draftPath = path.join(buildDir, "reporadar-promo-deck-draft.pptx");
  await pptx.save(draftPath);
  console.log(JSON.stringify({ draftPath, finalPath, previewDir, slideCount: presentation.slides.items.length }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

