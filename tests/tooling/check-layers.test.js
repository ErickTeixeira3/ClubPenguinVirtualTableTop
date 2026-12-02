import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeSourceFiles } from "../../scripts/check-layers.mjs";

const tempDirs = [];

function createTempSrcTree(filesMap) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cpvtt-layers-"));
  tempDirs.push(root);
  for (const [relPath, content] of Object.entries(filesMap)) {
    const full = path.join(root, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("scripts/check-layers.mjs (regras endurecidas FER-1)", () => {
  it("reprova @firebase/*, export * as, import absoluto /src/... e import() dinâmico não-literal", () => {
    const repoRoot = createTempSrcTree({
      "src/infra/firebase.js": "export const db = {};\n",
      "src/components/BadSdk.jsx": 'import { getFirestore } from "@firebase/firestore";\nexport const x = getFirestore;\n',
      "src/hooks/BadReexport.js": 'export * as fb from "../infra/firebase.js";\n',
      "src/components/BadAbsolute.jsx": 'import { db } from "/src/infra/firebase.js";\nexport const d = db;\n',
      "src/components/BadDynamic.jsx": 'export const load = (name) => import(`./${name}.js`);\n',
      "src/engines/badDynamicEngine.js": 'export const load = (mod) => import(mod);\n'
    });

    const report = analyzeSourceFiles({ repoRoot });
    expect(report.total).toBeGreaterThanOrEqual(6);
    expect(report.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: "sdk-fora-de-services-infra",
          file: "src/components/BadSdk.jsx"
        }),
        expect.objectContaining({
          rule: "sdk-fora-de-services-infra",
          file: "src/hooks/BadReexport.js"
        }),
        expect.objectContaining({
          rule: "camadas",
          file: "src/components/BadAbsolute.jsx"
        }),
        expect.objectContaining({
          rule: "sdk-fora-de-services-infra",
          file: "src/components/BadAbsolute.jsx"
        }),
        expect.objectContaining({
          rule: "camadas",
          file: "src/components/BadDynamic.jsx"
        }),
        expect.objectContaining({
          rule: "pureza",
          file: "src/engines/badDynamicEngine.js"
        })
      ])
    );
  });

  it("reprova new Date, crypto, performance.now e globalThis em domain/ e engines/", () => {
    const repoRoot = createTempSrcTree({
      "src/domain/impureDomain.js": "export const now = () => new Date();\nexport const g = globalThis;\n",
      "src/engines/impureEngine.js":
        "export const id = () => crypto.randomUUID();\nexport const t = () => performance.now();\n"
    });

    const report = analyzeSourceFiles({ repoRoot });
    expect(report.counts.pureza).toBe(4);
    expect(report.violations.map((v) => v.detail)).toEqual(
      expect.arrayContaining([
        "usa new Date",
        "usa globalThis",
        "usa crypto",
        "usa performance.now"
      ])
    );
  });

  it("permite import() literal estático em app/ e comentários com palavras impuras em engines/", () => {
    const repoRoot = createTempSrcTree({
      "src/app/Main.jsx": 'export const Modal = () => import("../components/Modal.jsx");\n',
      "src/components/Modal.jsx": "export default function Modal() { return null; }\n",
      "src/engines/pure.js": "// new Date() crypto performance.now globalThis\nexport const ok = (a, b) => a + b;\n"
    });

    const report = analyzeSourceFiles({ repoRoot });
    expect(report.total).toBe(0);
  });

  it("retorna exit code 1 em --strict via CLI quando há violação e exit code 0 no repositório real", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../..");
    const script = path.join(repoRoot, "scripts", "check-layers.mjs");

    const badRoot = createTempSrcTree({
      "src/components/BadCli.jsx": 'import { getFirestore } from "@firebase/firestore";\nexport const x = getFirestore;\n'
    });
    const badResult = spawnSync(process.execPath, [script, "--strict", "--json", "--root", badRoot], {
      cwd: repoRoot,
      encoding: "utf8"
    });
    expect(badResult.status).toBe(1);
    const badParsed = JSON.parse(badResult.stdout);
    expect(badParsed.total).toBe(1);

    const okResult = spawnSync(process.execPath, [script, "--strict", "--json"], {
      cwd: repoRoot,
      encoding: "utf8"
    });
    expect(okResult.status).toBe(0);
    const okParsed = JSON.parse(okResult.stdout);
    expect(okParsed.total).toBe(0);
  });
});
