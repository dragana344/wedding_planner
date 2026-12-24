// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { SourceMap, type SourceMapping } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// OBS-001: a report is of little use when it names the wrong file. Before the
// upload, Sentry's build step puts a line on top of a file. Up to 11.15 it did
// not move the map with it, and the first error from the live site was shown
// in a file it had nothing to do with (2026-12-23).

const ID = "3d497a76-fbc6-71d4-2323-7e68a222c8f4";
const TURBOPACK_LINE = `;!function(){try { var e="undefined"!=typeof globalThis?globalThis:"undefined"!=typeof global?global:"undefined"!=typeof window?window:"undefined"!=typeof self?self:{},n=(new e.Error).stack;n&&((e._debugIds|| (e._debugIds={}))[n]="${ID}")}catch(e){}}();`;
const MENU = { code: 'console.log("menu");', source: "components/marketing/MarketingNav.tsx" };
const INVITATION = { code: 'console.log("invitation");', source: "lib/couple/invite-share.ts" };

let folder: string;

/** A file and its map in the shape Turbopack gives them. */
function writeChunk(name: string, top: string[], end: string[], ids: object) {
  const sections = [MENU, INVITATION].map(({ source }, i) => ({
    offset: { line: top.length + i, column: 0 },
    map: { version: 3, sources: [source], names: [], mappings: "AAAA" },
  }));
  writeFileSync(join(folder, name), [...top, MENU.code, INVITATION.code, "", ...end, `//# sourceMappingURL=${name}.map`].join("\n"));
  writeFileSync(join(folder, `${name}.map`), JSON.stringify({ version: 3, sources: [], sections, ...ids }));
}

const readMap = (name: string) => JSON.parse(readFileSync(join(folder, `${name}.map`), "utf8"));

/** Where the map says this line of the file came from. */
function sourceOf(name: string, code: string) {
  const line = readFileSync(join(folder, name), "utf8").split("\n").indexOf(code);
  return (new SourceMap(readMap(name)).findEntry(line, 0) as SourceMapping).originalSource;
}

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "sentry-maps-"));
  vi.stubEnv("SENTRY_CONFIG_DIR", join(folder, "config"));
  vi.stubEnv("SENTRY_CLI_NO_TELEMETRY", "1");
  writeChunk("with-id.js", [TURBOPACK_LINE], [`//# debugId=${ID}`], { debugId: ID });
  writeChunk("without-id.js", [], [], {});
  const { createSentryBuildPluginManager } = await import("@sentry/bundler-plugins/core");
  const step = createSentryBuildPluginManager(
    {
      org: "test",
      project: "test",
      authToken: "test",
      silent: true,
      telemetry: false,
      errorHandler: (error) => {
        throw error;
      },
    },
    { buildTool: "turbopack", loggerPrefix: "[test]" },
  );
  await step.injectDebugIds([folder]);
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("Sentry's build step and Turbopack's maps (OBS-001)", () => {
  it.each(["with-id.js", "without-id.js"])("leaves every line tied to the file it came from: %s", (name) => {
    expect(sourceOf(name, MENU.code)).toBe(MENU.source);
    expect(sourceOf(name, INVITATION.code)).toBe(INVITATION.source);
  });

  it("ran, and gave an ID to the file that had none", () => {
    const { debugId, debug_id } = readMap("without-id.js");
    expect(debugId ?? debug_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
