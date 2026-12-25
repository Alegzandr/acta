import { describe, expect, it } from "vitest";
import { IMPORT_MAX, parseCsv, readExport } from "../src/core/vault/import.ts";
import { SECRET_MAX_BYTES, SITES_MAX } from "../src/core/vault/model.ts";

const csv = (...rows: string[]) => `${rows.join("\r\n")}\r\n`;
const one = (text: string) => {
  const read = readExport(text);
  expect(read?.entries).toHaveLength(1);
  return read?.entries[0];
};
const CHROME = "name,url,username,password,note";

describe("CSV", () => {
  it("reads quotes, commas and lines in a cell, and any end of line", () => {
    expect(parseCsv('a,"b, ""c""\nd",\r\n\n1,2,3\r"",x,')).toEqual([
      ["a", 'b, "c"\nd', ""],
      ["1", "2", "3"],
      ["", "x", ""],
    ]);
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
    expect(parseCsv("")).toEqual([]);
  });
  it("refuses a quote that never closes", () => {
    expect(parseCsv('a,"b\nc')).toBeNull();
    expect(parseCsv('"a"b,c')).toBeNull();
  });
  it("reads a very long cell", () => {
    const long = "x\n".repeat(500_000);
    expect(parseCsv(`"${long}",b`)).toEqual([[long, "b"]]);
  });
});

describe("the exports of other managers", () => {
  it("Chrome's", () => {
    const text = csv(CHROME, "git.example.com,https://git.example.com/login,alexandre,made up 1,", ",,,,");
    expect(readExport(`\uFEFF${text}`)).toEqual({
      format: "chrome",
      entries: [
        {
          ...{ kind: "login", title: "git.example.com", username: "alexandre", sites: ["https://git.example.com"] },
          ...{ password: "made up 1", totp: null, note: null, fields: [] },
        },
      ],
      skipped: 1,
    });
  });

  it("Firefox's, which names no entry", () => {
    const head = '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated"';
    const text = csv(head, '"http://localhost:8080","alexandre","made up 2","","http://localhost:8080","{1}","1"');
    expect(readExport(text)?.format).toBe("firefox");
    expect(one(text)).toMatchObject({ title: "http://localhost:8080", sites: ["http://localhost:8080"] });
  });

  it("KeePassXC's", () => {
    const totp = "otpauth://totp/Example:alexandre?secret=JBSWY3DPEHPK3PXP&period=30&digits=6&issuer=Example";
    const text = csv(
      '"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"',
      `"Root","Example","alexandre","made ""up"" 3","https://example.com","two\nlines","${totp}","0","",""`,
    );
    expect(readExport(text)?.format).toBe("keepassxc");
    expect(one(text)).toMatchObject({ title: "Example", password: 'made "up" 3', note: "two\nlines", totp });
  });

  it("1Password's", () => {
    const text = csv(
      "Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes",
      "Example,https://example.com/,alexandre,made up 4,,false,false,,hello",
    );
    expect(readExport(text)?.format).toBe("onepassword");
    expect(one(text)).toMatchObject({ sites: ["https://example.com"], password: "made up 4", note: "hello" });
  });

  it("Bitwarden's CSV, with its several addresses and its fields", () => {
    const text = csv(
      "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp",
      `,,login,Example,,"PIN: 0000\ncolour: blue: dark",0,"https://a.example.com/x?y=1,2,https://b.example.com",alexandre,made up 5,JBSWY3DPEHPK3PXP`,
      ",,note,Wifi,the made up note,,0,,,,",
    );
    const read = readExport(text);
    expect(read?.format).toBe("bitwarden");
    expect(read?.entries[0]).toMatchObject({
      sites: ["https://a.example.com", "https://b.example.com"],
      totp: "JBSWY3DPEHPK3PXP",
      fields: [
        { name: "PIN", value: "0000" },
        { name: "colour", value: "blue: dark" },
      ],
    });
    expect(read?.entries[1]).toMatchObject({ kind: "secret_note", title: "Wifi", note: "the made up note" });
  });

  it("Bitwarden's JSON, cards included", () => {
    const items = [
      {
        ...{ type: 1, name: "Example", notes: null, fields: [{ name: "PIN", value: "0000", type: 1 }] },
        login: {
          uris: [{ match: null, uri: "https://example.com" }],
          username: "alexandre",
          password: "p",
          totp: null,
        },
      },
      { type: 3, name: "Card", card: { cardholderName: "Alexandre", number: "4242", code: null } },
    ];
    const read = readExport(JSON.stringify({ encrypted: false, folders: [], items }));
    expect(read).toMatchObject({ format: "bitwarden", skipped: 0 });
    expect(read?.entries[0]).toMatchObject({ kind: "login", password: "p", fields: [{ name: "PIN", value: "0000" }] });
    expect(read?.entries[1]).toMatchObject({
      kind: "secret_note",
      fields: [
        { name: "cardholderName", value: "Alexandre" },
        { name: "number", value: "4242" },
      ],
    });
  });

  it("a passkey, a password of before and the folder go to the note, and only a folder keeps nothing", () => {
    const login = { username: "alexandre", fido2Credentials: [{ credentialId: "made-up", keyValue: "k" }] };
    const items = [
      { name: "Passkey", login, passwordHistory: [{ password: "old-one" }], folderId: "f" },
      { name: "Empty", login: { username: "alexandre" }, folderId: "f" },
    ];
    const read = readExport(JSON.stringify({ folders: [{ id: "f", name: "Work" }], items }));
    expect(read?.skipped).toBe(1);
    expect(read?.entries[0]?.note).toBe(
      'passkey: {"credentialId":"made-up","keyValue":"k"}\nold password: old-one\nfolder: Work',
    );
  });

  it("nothing else", () => {
    for (const text of [
      ...["", "hello", "a,b\n1,2", "{", "[]", '{"items":1}', '{"encrypted":true,"items":[]}'],
      ...[`${CHROME}\n"open`, `${CHROME}\n${"a,,b,c,\n".repeat(IMPORT_MAX + 1)}`],
    ]) {
      expect(readExport(text)).toBeNull();
    }
  });
});

describe("what does not fit an entry goes to its sealed note", () => {
  it("an application's address, a code that is none, a field with a name Acta has", () => {
    const found = one(
      JSON.stringify({
        items: [
          {
            ...{
              name: "Example",
              notes: "mine",
              fields: [
                { name: "password", value: "old" },
                { name: "", value: "x" },
              ],
            },
            login: {
              uris: [{ uri: "androidapp://com.example" }],
              username: "alexandre",
              password: "p",
              totp: "steam://A",
            },
          },
        ],
      }),
    );
    expect(found).toMatchObject({ sites: [], totp: null, fields: [] });
    expect(found?.note).toBe("mine\n\nurl: androidapp://com.example\ntotp: steam://A\npassword: old\nx");
  });

  it("a second field of one name, too many sites, too long a name", () => {
    const uris = Array.from({ length: SITES_MAX + 1 }, (_, i) => ({ uri: `https://s${i}.example.com` }));
    const fields = [
      { name: "my pin", value: "1" },
      { name: "My-Pin", value: "2" },
    ];
    const username = "a".repeat(201);
    const found = one(JSON.stringify({ items: [{ name: "é".repeat(200), fields, login: { uris, username } }] }));
    expect([...(found?.title ?? "")]).toHaveLength(120);
    expect(found?.sites).toHaveLength(SITES_MAX);
    expect(found?.fields).toEqual([{ name: "my pin", value: "1" }]);
    expect(found?.note).toBe(`url: https://s${SITES_MAX}.example.com\nusername: ${username}\nMy-Pin: 2`);
  });

  it("a note longer than one value, in several, no character cut", () => {
    const note = `a${"🔑".repeat(20_000)}`;
    const found = one(csv(CHROME, `Example,,,,${note}`));
    const parts = [found?.note ?? "", ...(found?.fields ?? []).map(({ value }) => value)];
    expect(parts.join("")).toBe(note);
    expect(Math.max(...parts.map((part) => Buffer.byteLength(part)))).toBeLessThanOrEqual(SECRET_MAX_BYTES);
  });
});
