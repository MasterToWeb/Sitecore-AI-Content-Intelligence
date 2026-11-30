import { describe, expect, it } from "vitest";
import { extractDatasourceRefs, formatGuid, toDatasourceRef } from "./page-fields";

const PAGE = "/sitecore/content/Site/Home/About";
const GUID = "{1B2C3D4E-5F60-7182-93A4-B5C6D7E8F901}";

describe("toDatasourceRef", () => {
  it("normalises GUIDs with or without braces/dashes", () => {
    expect(toDatasourceRef("1b2c3d4e5f60718293a4b5c6d7e8f901", PAGE)).toEqual({
      kind: "id",
      id: GUID,
    });
    expect(toDatasourceRef(GUID.toLowerCase(), PAGE)).toEqual({ kind: "id", id: GUID });
  });

  it("resolves local: datasources relative to the page", () => {
    expect(toDatasourceRef("local:/Data/Hero", PAGE)).toEqual({
      kind: "path",
      path: `${PAGE}/Data/Hero`,
    });
  });

  it("keeps absolute paths and skips queries / empty values", () => {
    expect(toDatasourceRef("/sitecore/content/Site/Data/Promo", PAGE)).toEqual({
      kind: "path",
      path: "/sitecore/content/Site/Data/Promo",
    });
    expect(toDatasourceRef("query:./*", PAGE)).toBeNull();
    expect(toDatasourceRef("", PAGE)).toBeNull();
    expect(toDatasourceRef("local:/Data/X", "")).toBeNull();
  });
});

describe("extractDatasourceRefs", () => {
  it("collects dataSource values from presentationDetails JSON at any depth", () => {
    const json = JSON.stringify({
      devices: [
        {
          renderings: [
            { id: "r1", dataSource: GUID },
            { id: "r2", dataSource: "local:/Data/Text 1" },
            { id: "r3", dataSource: "" },
            { id: "r4", nested: { datasource: GUID } }, // duplicate
          ],
        },
      ],
    });
    expect(extractDatasourceRefs(json, [], PAGE)).toEqual([
      { kind: "id", id: GUID },
      { kind: "path", path: `${PAGE}/Data/Text 1` },
    ]);
  });

  it("falls back to __Final Renderings XML ds attributes", () => {
    const xml = `<r xmlns:p="p" xmlns:s="s"><d id="{FE5D7FDF}"><r uid="{A}" s:ds="${GUID}" /><r uid="{B}" s:ds="local:/Data/Promo &amp; More" /></d></r>`;
    expect(extractDatasourceRefs(undefined, [xml], PAGE)).toEqual([
      { kind: "id", id: GUID },
      { kind: "path", path: `${PAGE}/Data/Promo & More` },
    ]);
  });

  it("ignores invalid JSON", () => {
    expect(extractDatasourceRefs("not json", [], PAGE)).toEqual([]);
  });
});

describe("formatGuid", () => {
  it("returns non-GUID input unchanged", () => {
    expect(formatGuid("abc")).toBe("abc");
  });
});
