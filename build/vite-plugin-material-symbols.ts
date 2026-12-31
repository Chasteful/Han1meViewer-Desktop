import fs from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import type { Plugin } from "vite";

const VIRTUAL_ID = "virtual:material-symbols";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".cts", ".cjs", ".html"]);
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".git"]);

export interface MaterialSymbolsOptions {
  /** Path to the Material Symbols variable font, relative to the Vite root. */
  font?: string;
  /** Directory to scan for `<Icon name="..." />` usages, relative to the Vite root. */
  srcDir?: string;
  /** Icons that are not statically visible in source, e.g. chosen from a server-driven list. */
  extraIcons?: string[];
}

interface GlyphData {
  viewBox: string;
  outlined: string;
  filled: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

/**
 * Reads the props of a JSX opening tag. Braces and quotes are tracked so that
 * arrows such as `onClick={() => ...}` do not terminate the tag early.
 */
function readTagProps(source: string, start: number): { props: string; end: number } | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (quote) {
      if (char === "\\" && quote !== "`") {
        i++;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
    } else if (char === ">" && depth === 0) {
      return { props: source.slice(start, i), end: i + 1 };
    }
  }
  return null;
}

function collectIconNames(srcDir: string, extraIcons: string[]): string[] {
  const names = new Set(extraIcons);
  const files = fs.existsSync(srcDir) ? walk(srcDir) : [];

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const tagPattern = /<(?:Icon|MaterialSymbol)\b/g;
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(source))) {
      const tag = readTagProps(source, tagPattern.lastIndex);
      if (!tag) continue;
      tagPattern.lastIndex = tag.end;

      const namePattern =
        /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)')\s*\}|\{([^}]*)\})/;
      const nameMatch = namePattern.exec(tag.props);
      if (!nameMatch) continue;

      const staticName = nameMatch[1] ?? nameMatch[2] ?? nameMatch[3] ?? nameMatch[4];
      if (staticName === undefined) {
        throw new Error(
          `[material-symbols] <Icon> in ${path.relative(process.cwd(), file)} uses a dynamic name ` +
            `(${nameMatch[5]?.trim()}). Icon names must be string literals so they can be extracted at build time.`,
        );
      }
      if (staticName) names.add(staticName);
    }
  }

  return [...names].sort();
}

function extractGlyphs(fontPath: string, names: string[]): Record<string, GlyphData> {
  if (!fs.existsSync(fontPath)) {
    throw new Error(`[material-symbols] Font file not found: ${fontPath}`);
  }

  const font = fontkit.openSync(fontPath);
  const unitsPerEm = font.unitsPerEm;
  const viewBox = `0 0 ${unitsPerEm} ${unitsPerEm}`;
  const axis = { FILL: 0, wght: 400, GRAD: 0, opsz: 24 };
  const variants = {
    outlined: (font as any).getVariation({ ...axis, FILL: 0 }),
    filled: (font as any).getVariation({ ...axis, FILL: 1 }),
  };

  const result: Record<string, GlyphData> = {};
  for (const name of names) {
    const glyphData = {} as Record<"outlined" | "filled", string>;
    for (const variant of ["outlined", "filled"] as const) {
      const run = variants[variant].layout(name);
      const glyph = run.glyphs[0];
      const validName = glyph?.name === name || (variant === "filled" && glyph?.name === `${name}.fill`);
      if (run.glyphs.length !== 1 || !glyph || glyph.id === 0 || !validName) {
        throw new Error(`[material-symbols] Unknown icon "${name}" in ${fontPath}`);
      }
      // fontkit returns font-space coordinates (y axis pointing up). Flip the
      // glyph into the SVG coordinate space (y axis pointing down) before
      // emitting the path, otherwise every icon is rendered upside down.
      glyphData[variant] = glyph.path.scale(1, -1).translate(0, unitsPerEm).toSVG();
    }
    result[name] = { viewBox, ...glyphData };
  }
  return result;
}

/**
 * Build-time Material Symbols extraction.
 *
 * Scans the app for `<Icon name="..." />` usages, reads those glyphs from the
 * variable font and exposes only their SVG outlines through `virtual:material-symbols`.
 * The font itself never enters the bundle.
 */
export function materialSymbols(options: MaterialSymbolsOptions = {}): Plugin {
  let root = process.cwd();
  let fontPath = "";
  let srcDir = "";
  let srcRoot = "";
  const extraIcons = options.extraIcons ?? [];
  let lastKey: string | null = null;

  const resolvePaths = () => {
    fontPath = path.resolve(root, options.font ?? "assets/fonts/MaterialSymbolsOutlined.ttf");
    srcRoot = path.resolve(root, options.srcDir ?? "src");
    srcDir = srcRoot;
  };

  const scan = (): string[] => collectIconNames(srcDir, extraIcons);
  const generate = (): string => {
    const names = scan();
    lastKey = names.join(",");
    const icons = extractGlyphs(fontPath, names);
    return `// Generated by vite-plugin-material-symbols. Do not edit.\nexport const icons = ${JSON.stringify(icons)};\n`;
  };

  return {
    name: "material-symbols-svg",
    enforce: "pre",
    configResolved(config) {
      root = config.root;
      resolvePaths();
    },
    buildStart() {
      resolvePaths();
      this.addWatchFile(fontPath);
    },
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      return generate();
    },
    handleHotUpdate({ file, server }) {
      if (!path.resolve(file).startsWith(srcRoot + path.sep)) return;
      const nextKey = scan().join(",");
      if (nextKey === lastKey) return;
      const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
      if (mod) server.moduleGraph.invalidateModule(mod);
      server.ws.send({ type: "full-reload" });
    },
    configureServer(server) {
      server.watcher.add(fontPath);
      server.watcher.on("change", (file) => {
        if (path.resolve(file) !== fontPath) return;
        lastKey = null;
        const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}
