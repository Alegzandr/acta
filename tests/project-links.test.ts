import { expect, test } from "vitest";
import * as records from "../src/core/store/records.ts";
import { addTranscript } from "../src/core/store/transcripts.ts";
import { addressTip } from "../src/renderer/record/link-tip.ts";
import { cleanLinks, LINKS_MAX, linkAddress } from "../src/shared/project-links.ts";
import { Desk, quietDesk } from "./agent/desk.ts";
import { levels, openStore, refusal } from "./helpers.ts";

quietDesk();

const DEV = { name: "Dev", url: "https://dev.example.com/" };
const TEST = { name: "Test", url: "https://test.example.com/" };

test("an address is completed, and what could mislead or run is refused", () => {
  expect(linkAddress(" contoso.crm.dynamics.com/main.aspx?appid=1 ")).toBe(
    "https://contoso.crm.dynamics.com/main.aspx?appid=1",
  );
  expect(linkAddress("localhost:3000")).toBe("https://localhost:3000/");
  expect(linkAddress("//intranet/wiki")).toBe("https://intranet/wiki");
  expect(linkAddress("http://intranet/")).toBe("http://intranet/");
  // As the browser reads it.
  expect(linkAddress("https://gіthub.com")).toBe("https://xn--gthub-n2e.com/");
  const refused = [
    ...["", "  ", "javascript:alert(1)", "JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x"],
    ...["file:///c:/x.exe", "ms-word:ofe|u|https://x", "vbscript:x", "mailto:a@example.com", "https://"],
    ...[
      "https://admin:secret@example.com",
      "https://example.com@evil.example",
      "https://a b.com",
      "https://a\u202e.com",
    ],
    `https://example.com/${"x".repeat(2_000)}`,
  ];
  for (const typed of refused) expect([typed, linkAddress(typed)]).toEqual([typed, null]);
});

test("a list is kept whole or refused", () => {
  expect(cleanLinks([{ name: " Dev\u202e\n1 ", url: "dev.example.com" }])).toEqual([{ ...DEV, name: "Dev 1" }]);
  // Undo compares what was sent with what was stored.
  for (const name of ["a \u200b b", " \u202eDev\u200d ", "👨‍💻 Dev", "\u3164", "\u2800\u200b", "\ufe0f \u034f"]) {
    const once = cleanLinks([{ ...DEV, name }]);
    expect(cleanLinks(once)).toEqual(once);
  }
  expect(cleanLinks([{ ...DEV, name: "👨‍💻 Dev" }])?.[0]?.name).toBe("👨‍💻 Dev");
  expect(cleanLinks([{ ...DEV, name: "\u3164\u2800" }])?.[0]?.name).toBe("dev.example.com");
  expect(cleanLinks([{ ...DEV, name: "\ufe0f \u034f" }])?.[0]?.name).toBe("dev.example.com");
  expect(cleanLinks([{ name: "", url: "dev.example.com:8080/a" }])?.[0]?.name).toBe("dev.example.com:8080");
  for (const wrong of [
    null,
    "x",
    [null],
    [{ url: DEV.url }],
    [{ ...DEV, name: "x".repeat(61) }],
    [DEV, { ...DEV, url: "x:y" }],
  ]) {
    expect(cleanLinks(wrong)).toBeNull();
  }
  expect(cleanLinks(Array(LINKS_MAX + 1).fill(DEV))).toBeNull();
});

test("the store keeps them in order, for one project or all", () => {
  const store = openStore();
  const { project } = levels(store);
  const other = records.createProject(store, { title: "Other" }, "human");
  records.setLinks(store, { projectId: project, links: [TEST, DEV] }, "human");
  records.setLinks(store, { projectId: other, links: [DEV] }, "human");
  expect(records.project(store, project).links).toEqual([TEST, DEV]);
  expect(records.allLinks(store).map(({ projectId, name }) => [projectId, name])).toEqual([
    [project, "Test"],
    [project, "Dev"],
    [other, "Dev"],
  ]);
  const bad = [{ name: "x", url: "javascript:x" }];
  expect(refusal(() => records.setLinks(store, { projectId: project, links: bad }, "human"))).toMatch(/^invalid/);
  expect(records.project(store, project).links).toHaveLength(2);
});

test("an agent reads whole addresses, and how to have the others", async () => {
  const desk = new Desk();
  const project = records.createProject(desk.store, { title: "Contoso" }, "human");
  const session = desk.session("s1", { ACTA_PROJECT: `P-${project}` });
  expect(await session.call("brief")).not.toContain("links");
  const links = Array.from({ length: 9 }, (_, i) => ({
    name: `Site ${i}`,
    url: `https://site-${i}.example.com/${"p".repeat(30)}`,
  }));
  records.setLinks(desk.store, { projectId: project, links }, "human");
  const said = await session.call("brief");
  expect(said).toContain(`links: Site 0 ${links[0]?.url} · Site 1 ${links[1]?.url}`);
  expect(said).toMatch(/· \+\d more on its page in Acta/);
  const long = { name: "Long", url: `https://long.example.com/${"x".repeat(500)}` };
  records.setLinks(desk.store, { projectId: project, links: [long] }, "human");
  expect(await session.call("brief")).toContain("links: 1 on its page in Acta");
  records.setLinks(desk.store, { projectId: project, links: [long, DEV] }, "human");
  expect(await session.call("brief")).toContain(`links: Dev ${DEV.url} · +1 more`);
  records.setLinks(desk.store, { projectId: project, links }, "human");
  expect(await desk.run(["brief", "--json"], { env: { ACTA_PROJECT: `P-${project}` } })).toContain(
    JSON.stringify(links),
  );
});

test("a session starts on the work: links take what it leaves, or a quarter", async () => {
  const desk = new Desk();
  const { store } = desk;
  const projectId = records.createProject(store, { title: "Contoso" }, "human");
  const owner = { level: "project", id: projectId } as const;
  addTranscript(store, { owner, title: "Kick-off", text: "Alexandre: hello" }, "human");
  const links = Array.from({ length: 9 }, (_, i) => ({
    name: `Site ${i}`,
    url: `https://site-${i}.example.com/${"p".repeat(30)}`,
  }));
  records.setLinks(store, { projectId, links }, "human");
  const add = (n: number) => {
    for (let i = 0; i < n; i++) {
      records.createTopic(store, { projectId, epicId: null, title: `Topic ${i} ${"x".repeat(45)}` }, "human");
    }
  };
  const start = async () => {
    const said = await desk.run(["hook", "session-start"], {
      env: { ACTA_PROJECT: `P-${projectId}` },
      input: JSON.stringify({ session_id: "s1", source: "compact" }),
    });
    const text: string = JSON.parse(said).hookSpecificOutput.additionalContext;
    expect(text).toContain("Transcripts to process: R-1");
    expect(text).toContain("links: ");
    return text.match(/T-\d+ draft/g)?.length ?? 0;
  };
  add(4);
  expect(await start()).toBe(4);
  add(20);
  expect(await start()).toBeGreaterThanOrEqual(5);
});

test("the host of a long address is never cut", () => {
  expect(addressTip(DEV.url)).toBe(DEV.url);
  const host = `https://production.contoso.com.${"a".repeat(60)}.${"b".repeat(60)}.evil.example`;
  expect(addressTip(`${host}/${"x".repeat(300)}`).startsWith(`${host}/`)).toBe(true);
});
