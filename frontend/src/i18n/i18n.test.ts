import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import i18n from "./index";
import { en } from "./en";
import { fr } from "./fr";
import { fmt, shortDate } from "../levels";

type Tree = { [k: string]: string | Tree };

function leaves(o: Tree, prefix = ""): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [prefix + k] : leaves(v, `${prefix}${k}.`)));
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "i18n" ? [] : sources(p);
    return /\.tsx?$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });
}

function hasKey(o: Tree, key: string): boolean {
  let cur: string | Tree = o;
  for (const part of key.split(".")) {
    if (typeof cur !== "object") return false;
    if (part in cur) cur = cur[part];
    else if (`${part}_one` in cur) cur = cur[`${part}_one`];
    else return false;
  }
  return true;
}

describe("translations", () => {
  it("French and English have the same keys", () => {
    expect(leaves(fr as unknown as Tree).sort()).toEqual(leaves(en as unknown as Tree).sort());
  });

  it("no translation is empty", () => {
    for (const tree of [en, fr]) {
      const flat = leaves(tree as unknown as Tree);
      for (const k of flat) expect(k.split(".").reduce<unknown>((o, p) => (o as Tree)[p], tree), k).not.toBe("");
    }
  });

  it("every static key used in the code exists", () => {
    const missing: string[] = [];
    for (const f of sources(join(__dirname, ".."))) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) {
        if (!hasKey(en as unknown as Tree, m[1])) missing.push(`${f}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("formats numbers and dates for the active language", async () => {
    await i18n.changeLanguage("en");
    expect(fmt(1234.5, 1)).toBe("1,234.5");
    expect(shortDate("2026-10-30")).toBe("30 Oct 2026");
    await i18n.changeLanguage("fr");
    expect(fmt(1234.5, 1).replace(/\s/g, " ")).toBe("1 234,5");
    expect(shortDate("2026-10-30")).toBe("30 oct. 2026");
    expect(i18n.t("level.high")).toBe("Élevé");
    expect(shortDate("")).toBe("");
  });
});
