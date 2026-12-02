// Verificador de camadas e de pureza (DIRETRIZES_ARQUITETURA.md, §1.3 e §3.1).
//
// Modo relatório (padrão): imprime as violações e sai com código 0.
// Modo estrito (`--strict`): sai com código 1 se houver violação.
// `--json` imprime o relatório em JSON (para registrar contagens).
//
// Regras:
// 1. Dependências entre camadas (§3.1). Arquivos na raiz de `src/` (main.jsx) são a
//    camada de composição `app` e podem importar tudo.
// 2. SDKs (`firebase/*`, `@firebase/*`, `firebase-admin`) só em `services/` e `infra/` (§1.3).
// 3. Pureza de `domain/` e `engines/`: sem React, Firebase, `window`, `document`, `localStorage`,
//    `sessionStorage`, `indexedDB`, `Date.now`, `new Date`, `Math.random`, `crypto`,
//    `performance.now` nem `globalThis`.
// 4. Arquivos em diretórios fora da arquitetura-alvo (ex.: `utils/`, `constants/`).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const defaultRepoRoot = path.resolve(import.meta.dirname, "..");
const SOURCE_EXT = /\.(jsx?|mjs)$/;

const KNOWN_LAYERS = ["app", "infra", "domain", "engines", "services", "hooks", "contexts", "components"];

// Camadas que cada camada pode importar (além dela mesma). `components/ui` é parte de `components`.
const ALLOWED_DEPENDENCIES = {
  app: KNOWN_LAYERS,
  components: ["components", "hooks", "contexts", "domain", "engines"],
  hooks: ["hooks", "contexts", "services", "domain", "engines"],
  contexts: ["contexts", "hooks", "services", "domain", "engines"],
  services: ["services", "infra", "domain", "engines"],
  engines: ["engines", "domain"],
  domain: ["domain"],
  infra: ["infra", "domain"]
};

const SDK_ALLOWED_LAYERS = new Set(["services", "infra"]);
const PURE_LAYERS = new Set(["domain", "engines"]);
const isSdkImport = (spec) =>
  spec === "firebase" ||
  spec.startsWith("firebase/") ||
  spec.startsWith("@firebase/") ||
  spec.startsWith("firebase-admin");
const isReactImport = (spec) => spec === "react" || spec.startsWith("react/") || spec.startsWith("react-dom");

const IMPURE_GLOBALS = [
  ["window", /\bwindow\b/],
  ["document", /\bdocument\b/],
  ["localStorage", /\blocalStorage\b/],
  ["sessionStorage", /\bsessionStorage\b/],
  ["indexedDB", /\bindexedDB\b/],
  ["Date.now", /\bDate\s*\.\s*now\b/],
  ["new Date", /\bnew\s+Date\b/],
  ["Math.random", /\bMath\s*\.\s*random\b/],
  ["crypto", /(?<!\.)\bcrypto\b/],
  ["performance.now", /\bperformance\s*\.\s*now\b/],
  ["globalThis", /\bglobalThis\b/]
];

function listSourceFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return SOURCE_EXT.test(entry.name) ? [full] : [];
  });
}

// Todos os arquivos de infraestrutura residem exclusivamente em `src/infra/`.
const INFRA_FILES_OUTSIDE_INFRA = new Set();

function layerOf(absPath, srcRoot) {
  if (INFRA_FILES_OUTSIDE_INFRA.has(absPath)) return "infra";
  const rel = path.relative(srcRoot, absPath).split(path.sep);
  if (rel.length === 1) return "app";
  return rel[0];
}

function resolveSourceFile(target) {
  for (const candidate of [target, `${target}.js`, `${target}.jsx`, `${target}.mjs`, path.join(target, "index.js")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return target;
}

/** Remove comentários e literais (string, template) preservando quebras de linha e posições. */
export function stripCommentsAndStrings(code) {
  let out = "";
  let i = 0;
  const templateDepth = [];
  const blank = (text) => text.replace(/[^\n]/g, " ");
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? code.length : end;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? code.length : end + 2;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== ch && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      out += ch + blank(code.slice(i + 1, j)) + ch;
      i = j + 1;
    } else if (ch === "`" || (ch === "}" && templateDepth.at(-1) === 0)) {
      if (ch === "}") templateDepth.pop();
      let j = i + 1;
      while (j < code.length && code[j] !== "`" && !(code[j] === "$" && code[j + 1] === "{")) {
        j += code[j] === "\\" ? 2 : 1;
      }
      out += ch + blank(code.slice(i + 1, j));
      if (code[j] === "$") {
        out += "${";
        templateDepth.push(0);
        i = j + 2;
      } else {
        out += "`";
        i = j + 1;
      }
    } else {
      if (templateDepth.length > 0) {
        if (ch === "{") templateDepth[templateDepth.length - 1] += 1;
        else if (ch === "}") templateDepth[templateDepth.length - 1] -= 1;
      }
      out += ch;
      i += 1;
    }
  }
  return out;
}

function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function findBalancedParenEnd(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        i += text[i] === "\\" ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

export function extractImports(code) {
  const withoutComments = stripComments(code);
  const specs = [];
  const staticPatterns = [
    /\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bexport\s+(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g
  ];
  for (const re of staticPatterns) {
    for (const match of withoutComments.matchAll(re)) {
      const line = withoutComments.slice(0, match.index).split("\n").length;
      specs.push({ spec: match[1], line, dynamic: false });
    }
  }

  const dynamicImportRe = /\bimport\s*\(/g;
  for (const match of withoutComments.matchAll(dynamicImportRe)) {
    const openIdx = withoutComments.indexOf("(", match.index);
    const closeIdx = findBalancedParenEnd(withoutComments, openIdx);
    const line = withoutComments.slice(0, match.index).split("\n").length;
    if (closeIdx === -1) {
      specs.push({ spec: null, line, dynamic: true, raw: "import(...)" });
      continue;
    }
    const arg = withoutComments.slice(openIdx + 1, closeIdx).trim();
    const literalMatch = arg.match(/^["']([^"']+)["']$/);
    if (literalMatch) {
      specs.push({ spec: literalMatch[1], line, dynamic: false });
      continue;
    }
    const templateNoInterpMatch = arg.match(/^`([^`$]+)`$/);
    if (templateNoInterpMatch && !templateNoInterpMatch[1].includes("${")) {
      specs.push({ spec: templateNoInterpMatch[1], line, dynamic: false });
      continue;
    }
    specs.push({ spec: null, line, dynamic: true, raw: `import(${arg})` });
  }

  return specs;
}

function resolveImportLayer(fromFile, spec, { srcRoot, repoRoot }) {
  if (spec === "/src" || spec.startsWith("/src/")) {
    const absTarget = resolveSourceFile(path.join(repoRoot, spec.slice(1)));
    if (!absTarget.startsWith(srcRoot)) return { layer: null, target: absTarget, isAbsoluteSrc: true };
    return { layer: layerOf(absTarget, srcRoot), target: absTarget, isAbsoluteSrc: true };
  }
  if (!spec.startsWith(".")) return null;
  const target = resolveSourceFile(path.resolve(path.dirname(fromFile), spec));
  if (!target.startsWith(srcRoot)) return null;
  return { layer: layerOf(target, srcRoot), target, isAbsoluteSrc: false };
}

export const RULE_TITLES = {
  camadas: "Dependências entre camadas (DIRETRIZES §3.1)",
  "sdk-fora-de-services-infra": "SDK fora de services/ e infra/ (DIRETRIZES §1.3)",
  pureza: "Pureza de domain/ e engines/ (DIRETRIZES §1.3 e §3.1)",
  "fora-da-arquitetura": "Arquivos fora da arquitetura-alvo (DIRETRIZES §3.3)"
};

export function analyzeSourceFiles({ repoRoot = defaultRepoRoot, srcRoot = path.join(repoRoot, "src") } = {}) {
  const violations = [];
  const report = (rule, file, line, detail) =>
    violations.push({ rule, file: path.relative(repoRoot, file).split(path.sep).join("/"), line, detail });

  const files = listSourceFiles(srcRoot);
  for (const file of files) {
    const layer = layerOf(file, srcRoot);
    const code = fs.readFileSync(file, "utf8");

    if (!KNOWN_LAYERS.includes(layer)) {
      report("fora-da-arquitetura", file, 1, `diretório "${layer}/" não existe na arquitetura-alvo`);
    }

    for (const { spec, line, dynamic, raw } of extractImports(code)) {
      if (dynamic) {
        const rule = PURE_LAYERS.has(layer) ? "pureza" : "camadas";
        report(rule, file, line, `import dinâmico não-literal não permitido: "${raw}"`);
        continue;
      }
      if (isSdkImport(spec) && !SDK_ALLOWED_LAYERS.has(layer)) {
        report("sdk-fora-de-services-infra", file, line, `importa "${spec}"`);
      }
      if (PURE_LAYERS.has(layer) && (isSdkImport(spec) || isReactImport(spec))) {
        report("pureza", file, line, `importa "${spec}"`);
      }
      const resolved = resolveImportLayer(file, spec, { srcRoot, repoRoot });
      if (!resolved) continue;
      if (resolved.isAbsoluteSrc) {
        report("camadas", file, line, `import absoluto "${spec}" não permitido; use caminho relativo`);
      }
      if (!resolved.layer) continue;
      if (PURE_LAYERS.has(layer) && resolved.layer === "infra") {
        report("pureza", file, line, `importa infra ("${spec}")`);
        continue;
      }
      if (resolved.layer === "infra" && !SDK_ALLOWED_LAYERS.has(layer) && layer !== "app") {
        // Contado só aqui (e não também como violação de camada) para não duplicar a mesma importação.
        report("sdk-fora-de-services-infra", file, line, `importa o adaptador do SDK "${spec}"`);
        continue;
      }
      const allowed = ALLOWED_DEPENDENCIES[layer];
      if (!allowed) continue;
      if (!KNOWN_LAYERS.includes(resolved.layer)) {
        report("camadas", file, line, `${layer} → ${resolved.layer} (fora da arquitetura): "${spec}"`);
      } else if (!allowed.includes(resolved.layer)) {
        report("camadas", file, line, `${layer} → ${resolved.layer}: "${spec}"`);
      }
    }

    if (PURE_LAYERS.has(layer)) {
      const lines = stripCommentsAndStrings(code).split("\n");
      lines.forEach((text, idx) => {
        for (const [name, re] of IMPURE_GLOBALS) {
          if (re.test(text)) report("pureza", file, idx + 1, `usa ${name}`);
        }
      });
    }
  }

  const counts = Object.fromEntries(Object.keys(RULE_TITLES).map((rule) => [rule, 0]));
  for (const v of violations) counts[v.rule] += 1;

  return { filesScanned: files.length, total: violations.length, counts, violations };
}

function main() {
  const strict = process.argv.includes("--strict");
  const rootFlagIndex = process.argv.indexOf("--root");
  const targetRoot =
    rootFlagIndex !== -1 && process.argv[rootFlagIndex + 1]
      ? path.resolve(process.argv[rootFlagIndex + 1])
      : defaultRepoRoot;
  const reportData = analyzeSourceFiles({ repoRoot: targetRoot });

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(reportData, null, 2));
  } else {
    console.log(`Camadas e pureza — ${reportData.filesScanned} arquivos em src/ (${strict ? "modo estrito" : "modo relatório"})`);
    for (const [rule, title] of Object.entries(RULE_TITLES)) {
      const list = reportData.violations.filter((v) => v.rule === rule);
      console.log(`\n${title}: ${list.length}`);
      for (const v of list) console.log(`  ${v.file}:${v.line}  ${v.detail}`);
    }
    console.log(`\nTotal: ${reportData.total} violações.`);
  }

  if (strict && reportData.total > 0) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
