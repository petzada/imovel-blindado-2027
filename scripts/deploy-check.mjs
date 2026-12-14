import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER_DB_ID = "00000000-0000-0000-0000-000000000000";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function stripJsonComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,(\s*[}\]])/g, "$1");
}

function checkWranglerConfig() {
  const wranglerPath = path.join(repoRoot, "wrangler.jsonc");
  if (!existsSync(wranglerPath)) {
    return {
      ok: false,
      message: "wrangler.jsonc não encontrado na raiz do repositório.",
    };
  }

  let parsed;
  try {
    const raw = readFileSync(wranglerPath, "utf8");
    parsed = JSON.parse(stripJsonComments(raw));
  } catch (err) {
    return {
      ok: false,
      message: `Falha ao ler wrangler.jsonc: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const dbs = Array.isArray(parsed.d1_databases) ? parsed.d1_databases : [];
  const mainDb = dbs.find((db) => db.binding === "DB") ?? dbs[0];
  const dbId = typeof mainDb?.database_id === "string" ? mainDb.database_id.trim() : "";

  if (!dbId || dbId === PLACEHOLDER_DB_ID) {
    return {
      ok: false,
      message: `d1_databases[DB].database_id ainda é placeholder (${dbId || "vazio"}). Atualize com o UUID real retornado por \`npx wrangler d1 create imovelblindado-db\`.`,
    };
  }

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dbId)) {
    return {
      ok: false,
      message: `d1_databases[DB].database_id não parece um UUID válido: "${dbId}".`,
    };
  }

  return {
    ok: true,
    message: `wrangler.jsonc OK (database_id=${dbId}).`,
  };
}

function checkDistContent() {
  const distContentDir = path.join(repoRoot, "dist", "content");
  const manifestPath = path.join(distContentDir, "manifest.json");

  if (!existsSync(distContentDir)) {
    return {
      ok: false,
      message: "Diretório dist/content não existe. Execute `npm run build` (ou `npm run content:build`).",
    };
  }

  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      message: "dist/content/manifest.json não encontrado. Execute `npm run build`.",
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    return {
      ok: false,
      message: `dist/content/manifest.json inválido: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const entries = Array.isArray(manifest)
    ? manifest
    : Array.isArray(manifest?.items)
      ? manifest.items
      : typeof manifest === "object" && manifest !== null
        ? Object.values(manifest)
        : [];

  if (entries.length === 0) {
    return {
      ok: false,
      message: "dist/content/manifest.json está vazio. Execute `npm run content:build`.",
    };
  }

  const missingFiles = [];
  for (const entry of entries) {
    const fileName =
      typeof entry === "string"
        ? entry
        : entry?.file ?? entry?.localFile ?? entry?.filename;
    if (typeof fileName === "string" && fileName.trim()) {
      const fullPath = path.isAbsolute(fileName)
        ? fileName
        : path.join(distContentDir, path.basename(fileName));
      if (!existsSync(fullPath)) {
        missingFiles.push(path.basename(fileName));
      }
    }
  }

  if (missingFiles.length > 0) {
    return {
      ok: false,
      message: `Arquivos ausentes em dist/content: ${missingFiles.join(", ")}. Execute \`npm run build\`.`,
    };
  }

  return {
    ok: true,
    message: `dist/content OK (${entries.length} objeto(s) no manifesto).`,
  };
}

function checkDistWeb() {
  const distWeb = path.join(repoRoot, "dist", "web");
  const missing = ["index.html", "express-manifest.json", "saas.css"].filter(
    (file) => !existsSync(path.join(distWeb, file))
  );
  if (missing.length > 0) {
    return {
      ok: false,
      message: `Arquivos ausentes em dist/web: ${missing.join(", ")}. Execute \`npm run build\`.`,
    };
  }
  return { ok: true, message: "dist/web OK (index.html, express-manifest.json, saas.css)." };
}

function checkWranglerSecrets() {
  const secretsConfigPath = path.join(__dirname, "required-secrets.json");
  if (!existsSync(secretsConfigPath)) {
    return {
      ok: false,
      message: "scripts/required-secrets.json não encontrado.",
    };
  }

  const { required = [], optional = [] } = JSON.parse(
    readFileSync(secretsConfigPath, "utf8")
  );

  const isWin = process.platform === "win32";
  const result = spawnSync(
    isWin ? "npx.cmd" : "npx",
    ["wrangler", "secret", "list", "--format", "json"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      shell: isWin,
    }
  );

  if (result.error || result.status !== 0) {
    const stderr = (result.stderr || result.stdout || "").trim();
    return {
      ok: false,
      message: `Falha ao executar \`npx wrangler secret list --format json\` (exit ${result.status ?? "erro"}). Verifique autenticação (\`npx wrangler login\`) e se o Worker já existe na conta Cloudflare.\nDetalhe: ${stderr.slice(0, 400)}`,
    };
  }

  let listed;
  try {
    listed = JSON.parse(result.stdout.trim());
  } catch {
    return {
      ok: false,
      message: `Saída inesperada de \`wrangler secret list --format json\`: ${result.stdout.slice(0, 200)}`,
    };
  }

  const configuredNames = new Set(
    Array.isArray(listed)
      ? listed
          .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
          .filter(Boolean)
      : []
  );

  const missingRequired = required.filter((name) => !configuredNames.has(name));
  const missingOptional = optional.filter((name) => !configuredNames.has(name));

  if (missingRequired.length > 0) {
    return {
      ok: false,
      message:
        `Secrets obrigatórios ausentes no Cloudflare (${missingRequired.length}/${required.length}):\n` +
        missingRequired.map((name) => `  - ${name}  (rode: npx wrangler secret put ${name})`).join("\n"),
      missingOptional,
    };
  }

  return {
    ok: true,
    message: `Secrets obrigatórios OK (${required.length}/${required.length} presentes no Cloudflare).`,
    missingOptional,
  };
}

function main() {
  console.log("=== ImóvelBlindado 2027 — Pré-check de Deploy ===\n");

  const skipSecrets = process.argv.includes("--skip-secrets");
  const checks = [
    { name: "1. wrangler.jsonc (D1 database_id)", result: checkWranglerConfig() },
    { name: "2. Build de conteúdo pago (dist/content)", result: checkDistContent() },
    { name: "3. Build da SPA/Express (dist/web)", result: checkDistWeb() },
  ];
  if (skipSecrets) {
    console.log("[INFO] --skip-secrets: verificação de `wrangler secret list` ignorada.\n");
  } else {
    checks.push({ name: "4. Secrets remotos (wrangler secret list)", result: checkWranglerSecrets() });
  }

  let allOk = true;
  for (const { name, result } of checks) {
    const prefix = result.ok ? "[OK]" : "[FALHA]";
    console.log(`${prefix} ${name}`);
    console.log(`     ${result.message.replace(/\n/g, "\n     ")}`);
    if (Array.isArray(result.missingOptional) && result.missingOptional.length > 0) {
      console.log(
        `     [INFO] Secrets opcionais não configurados (${result.missingOptional.length}): ${result.missingOptional.join(", ")}`
      );
    }
    console.log("");
    if (!result.ok) allOk = false;
  }

  if (!allOk) {
    console.error("Deploy bloqueado: corrija os itens marcados com [FALHA] acima antes de rodar `npx wrangler deploy`.");
    process.exit(1);
  }

  console.log("Tudo pronto para deploy em produção.");
}

main();
