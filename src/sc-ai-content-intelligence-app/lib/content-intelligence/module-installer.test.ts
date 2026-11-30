import { beforeEach, describe, expect, it, vi } from "vitest";

// ─── In-memory Sitecore tree standing in for the Authoring GraphQL API ────────

type Node = {
  itemId: string;
  name: string;
  path: string;
  templateId: string;
  fields: Record<string, string>;
};
const tree = new Map<string, Node>(); // key: lower-cased path
let seq = 0;
const calls = { create: 0, update: 0 };

function addNode(path: string, templateId = "seed"): Node {
  const node: Node = {
    itemId: `id-${++seq}`,
    name: path.split("/").pop()!,
    path,
    templateId,
    fields: {},
  };
  tree.set(path.toLowerCase(), node);
  return node;
}
const byId = (id: string) => [...tree.values()].find((n) => n.itemId === id);

vi.mock("./authoring-gql", () => ({
  getItemByPath: vi.fn(async (_c: unknown, _x: string, path: string) => {
    const node = tree.get(path.toLowerCase());
    if (!node) return null;
    const prefix = `${node.path.toLowerCase()}/`;
    const children = [...tree.values()]
      .filter(
        (n) =>
          n.path.toLowerCase().startsWith(prefix) && !n.path.slice(prefix.length).includes("/"),
      )
      .map((n) => ({ itemId: n.itemId, name: n.name }));
    return { itemId: node.itemId, children };
  }),
  createItem: vi.fn(
    async (
      _c: unknown,
      _x: string,
      input: {
        name: string;
        templateId: string;
        parentId: string;
        fields?: Array<{ name: string; value: string }>;
      },
    ) => {
      calls.create++;
      const parent = byId(input.parentId);
      if (!parent) throw new Error(`parent ${input.parentId} missing`);
      const node = addNode(`${parent.path}/${input.name}`, input.templateId);
      for (const f of input.fields ?? []) node.fields[f.name] = f.value;
      return node.itemId;
    },
  ),
  updateItemFields: vi.fn(
    async (
      _c: unknown,
      _x: string,
      itemId: string,
      _l: string,
      fields: Array<{ name: string; value: string }>,
    ) => {
      calls.update++;
      const node = byId(itemId)!;
      for (const f of fields) node.fields[f.name] = f.value;
    },
  ),
}));

const { initializeSettings } = await import("./module-installer");
const client = {} as never;
const TPL = "/sitecore/templates/modules/AI Content Intelligence";
const MOD = "/sitecore/system/modules/AI Content Intelligence";
const get = (p: string) => tree.get(p.toLowerCase());

beforeEach(() => {
  tree.clear();
  seq = 0;
  calls.create = 0;
  calls.update = 0;
  addNode("/sitecore/templates");
  addNode("/sitecore/system/modules");
});

describe("initializeSettings", () => {
  it("creates templates, fields, standard values and module items on a clean instance", async () => {
    const result = await initializeSettings(client, "ctx");
    expect(result.success).toBe(true);
    expect(result.settingsItemId).toBe(get(`${MOD}/Global Settings`)?.itemId);

    const settingsTpl = get(`${TPL}/AI CI Global Settings`)!;
    expect(settingsTpl.fields.__Icon).toBe("Apps/32x32/Options.png");
    expect(get(`${TPL}/AI CI Global Settings/Settings/AIVendor`)?.fields.Type).toBe("Droplink");
    expect(get(`${TPL}/AI CI Global Settings/Settings/AIVendor`)?.fields.Source).toBe(
      `${MOD}/Vendors`,
    );
    expect(
      get(`${TPL}/AI CI Global Settings/Settings/EnableAIAnalysis`)?.fields.Source,
    ).toBeUndefined();

    const std = get(`${TPL}/AI CI Global Settings/__Standard Values`)!;
    expect(std.templateId).toBe(settingsTpl.itemId);
    expect(std.fields.WeightSEO).toBe("25");
    expect(settingsTpl.fields["__Standard values"]).toBe(std.itemId);

    expect(get(`${MOD}/Vendors/Anthropic`)?.fields.VendorName).toBe("anthropic");
    expect(get(`${MOD}/Config/Reading Levels/high-school`)?.fields.DisplayText).toContain(
      "High School",
    );
    expect(get(`${MOD}/Config/Accessibility Levels/AAA`)).toBeDefined();
  });

  it("is idempotent: a second run creates nothing and keeps author changes", async () => {
    await initializeSettings(client, "ctx");
    get(`${MOD}/Vendors/Anthropic`)!.fields.ModelName = "author-choice";
    calls.create = 0;
    calls.update = 0;

    const again = await initializeSettings(client, "ctx");
    expect(again.success).toBe(true);
    expect(calls).toEqual({ create: 0, update: 0 });
    expect(get(`${MOD}/Vendors/Anthropic`)!.fields.ModelName).toBe("author-choice");
  });

  it("resumes a half-built template by creating only the missing fields", async () => {
    // Simulate an earlier run that stopped after creating two fields
    addNode("/sitecore/templates/modules");
    addNode(TPL);
    addNode(`${TPL}/AI CI Global Settings`);
    addNode(`${TPL}/AI CI Global Settings/Settings`);
    addNode(`${TPL}/AI CI Global Settings/Settings/EnableAIAnalysis`);
    addNode(`${TPL}/AI CI Global Settings/Settings/AIVendor`);

    const result = await initializeSettings(client, "ctx");
    expect(result.success).toBe(true);
    expect(get(`${TPL}/AI CI Global Settings/Settings/WeightGovernance`)).toBeDefined();
    expect(get(`${TPL}/AI CI Global Settings/Settings/LocalizationRules`)).toBeDefined();
    // pre-existing field items were not recreated (they keep their seed template)
    expect(get(`${TPL}/AI CI Global Settings/Settings/AIVendor`)?.templateId).toBe("seed");
  });

  it("reports a clear, retryable error when a required root is missing", async () => {
    tree.delete("/sitecore/system/modules");
    const result = await initializeSettings(client, "ctx");
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/\/sitecore\/system\/modules.*safe to run Initialize again/);
  });
});
