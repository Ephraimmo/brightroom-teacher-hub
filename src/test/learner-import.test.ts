import { describe, expect, it } from "vitest";

import {
  batches,
  checkRows,
  IMPORT_COLUMNS,
  mapHeaders,
  parseCsv,
  parseDate,
  parseGrade,
  parseLanguage,
  parseSubjects,
  reportCsv,
  templateCsv,
  toCsv,
} from "@/domain/learner-import";
import { readXlsx } from "@/lib/spreadsheet";

const GRADES = [
  { code: "G00", label: "Grade R", phase: "foundation" },
  { code: "G04", label: "Grade 4", phase: "intermediate" },
  { code: "G09", label: "Grade 9", phase: "senior" },
  { code: "MATRIC_REWRITE", label: "Matric rewrite", phase: "adult" },
];
const SUBJECTS = [
  { code: "HL", name: "Home Language", phases: ["foundation", "intermediate", "senior", "fet"] },
  { code: "MATH", name: "Mathematics", phases: ["foundation", "intermediate", "senior", "fet"] },
  { code: "NS", name: "Natural Sciences", phases: ["senior"] },
  { code: "PHSC", name: "Physical Sciences", phases: ["fet"] },
];
const context = { grades: GRADES, subjects: SUBJECTS, today: "2026-11-28" };
const HEADER = IMPORT_COLUMNS.map((c) => c.header);

/** A sheet row in template column order. */
function line(values: Partial<Record<(typeof IMPORT_COLUMNS)[number]["key"], string>>) {
  return IMPORT_COLUMNS.map((c) => values[c.key] ?? "");
}
const good = {
  firstName: "Ayanda",
  lastName: "Khumalo",
  dateOfBirth: "2012-05-09",
  grade: "Grade 9",
  subjects: "Home Language; MATH; Natural Sciences",
  guardianFirstName: "Mpho",
  guardianLastName: "Khumalo",
  guardianRelationship: "Mom",
  guardianEmail: "Mpho@Example.com",
  consent: "Yes",
};

describe("reading CSV", () => {
  it("handles quotes, commas, semicolons, CRLF, a BOM and keeps blank lines", () => {
    expect(
      parseCsv(String.fromCharCode(0xfeff) + 'a,"b, c","say ""hi"""\r\n\r\n1,2,3\r\n'),
    ).toEqual([["a", "b, c", 'say "hi"'], [""], ["1", "2", "3"]]);
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("writes CSV that can't run formulas in Excel", () => {
    expect(toCsv([['=HYPERLINK("x")', "a,b", "plain"]])).toBe(
      '"\'=HYPERLINK(""x"")","a,b",plain\r\n',
    );
  });

  it("the template round-trips through the reader", () => {
    const table = parseCsv(templateCsv());
    expect(table[0]).toEqual(HEADER);
    // The help row is skipped and the example row is valid.
    const { rows } = checkRows(table, {
      ...context,
      grades: [...GRADES, { code: "G09", label: "Grade 9", phase: "senior" }],
    });
    expect(rows).toHaveLength(1);
  });
});

describe("understanding values", () => {
  it("reads dates the South African way and from Excel", () => {
    expect(parseDate("2012-05-09")).toBe("2012-05-09");
    expect(parseDate("09/05/2012")).toBe("2012-05-09");
    expect(parseDate("9-5-2012")).toBe("2012-05-09");
    expect(parseDate("41038")).toBe("2012-05-09");
    expect(parseDate("31/02/2012")).toBeNull();
    expect(parseDate("May 9")).toBeNull();
  });

  it("reads grades however they're written", () => {
    expect(parseGrade("Grade 9", GRADES)).toBe("G09");
    expect(parseGrade("gr 9", GRADES)).toBe("G09");
    expect(parseGrade("9", GRADES)).toBe("G09");
    expect(parseGrade("R", GRADES)).toBe("G00");
    expect(parseGrade("matric rewrite", GRADES)).toBe("MATRIC_REWRITE");
    expect(parseGrade("Grade 12", GRADES)).toBeNull();
  });

  it("reads subjects and languages by name or code", () => {
    expect(parseSubjects("home language, math; Physical Sciences | Art", SUBJECTS)).toEqual({
      codes: ["HL", "MATH", "PHSC"],
      unknown: ["Art"],
    });
    expect(parseLanguage("Zulu")).toBe("zu");
    expect(parseLanguage("isiXhosa")).toBe("xh");
    expect(parseLanguage("af")).toBe("af");
    expect(parseLanguage("")).toBeNull();
    expect(parseLanguage("Klingon")).toBeUndefined();
  });

  it("finds columns by their name, ignoring case and spacing", () => {
    const { indexes, missing } = mapHeaders(["first_name", "SURNAME", "DOB", "grade", "Consent"]);
    expect(missing).toEqual([]);
    expect(indexes.dateOfBirth).toBe(2);
    expect(mapHeaders(["First name"]).missing).toEqual([
      "Surname",
      "Date of birth",
      "Grade",
      "Consent given",
    ]);
  });
});

describe("checking rows", () => {
  it("a good row becomes clean values", () => {
    const { rows } = checkRows([HEADER, line(good)], context);
    expect(rows[0]).toMatchObject({ line: 2, errors: [] });
    expect(rows[0]!.clean).toMatchObject({
      gradeCode: "G09",
      subjectCodes: ["HL", "MATH", "NS"],
      category: "school_learner",
      learningMode: "in_person",
      guardian: { relationship: "mother", email: "mpho@example.com" },
    });
  });

  it("explains every problem, with the file's own line numbers", () => {
    const { rows } = checkRows(
      [
        HEADER,
        line(good),
        [],
        line({ ...good, firstName: "", dateOfBirth: "31/02/2012", grade: "Grade 12" }),
        line({ ...good, subjects: "Physical Sciences", consent: "no" }),
        line({
          ...good,
          firstName: "Lwazi",
          guardianEmail: "",
          guardianFirstName: "",
          guardianLastName: "",
        }),
        line(good),
      ],
      context,
    );
    expect(rows.map((r) => r.line)).toEqual([2, 4, 5, 6, 7]);
    expect(rows[1]!.errors).toEqual([
      "First name is missing or too long.",
      'Date of birth "31/02/2012" isn\'t a date. Use YYYY-MM-DD.',
      'Grade "Grade 12" isn\'t one your school offers.',
    ]);
    expect(rows[2]!.errors.join(" ")).toMatch(/Not offered in Grade 9: Physical Sciences.*Consent/);
    expect(rows[3]!.errors).toEqual([
      "Learners under 18 need a parent: add their email or mobile.",
    ]);
    expect(rows[4]!.errors).toEqual(["Same learner as line 2."]);
    expect(rows.filter((r) => r.clean)).toHaveLength(1);
  });

  it("adults don't need a parent", () => {
    const { rows } = checkRows(
      [
        HEADER,
        line({
          ...good,
          dateOfBirth: "1999-01-01",
          grade: "Matric rewrite",
          subjects: "Physical Sciences",
          guardianFirstName: "",
          guardianLastName: "",
          guardianEmail: "",
          guardianRelationship: "",
        }),
      ],
      context,
    );
    expect(rows[0]!.errors).toEqual([]);
  });

  it("says which required columns are missing", () => {
    expect(checkRows([["Name", "Grade"]], context).missingColumns).toContain("Date of birth");
  });

  it("sends rows in batches of 100", () => {
    expect(batches(Array.from({ length: 250 }, (_, i) => i)).map((b) => b.length)).toEqual([
      100, 100, 50,
    ]);
  });

  it("the report lists every row with its result and link code", () => {
    const { rows } = checkRows([HEADER, line(good), line({ ...good, firstName: "" })], context);
    const csv = reportCsv(rows, [
      {
        line: 2,
        status: "created",
        learnerNumber: "LB26-004201-3",
        linkCode: "GRNR-TJ26",
        error: null,
      },
    ]);
    expect(parseCsv(csv)).toEqual([
      ["Line", "Learner", "Result", "Learner number", "Parent link code", "Problem"],
      ["2", "Ayanda Khumalo", "Imported", "LB26-004201-3", "GRNR-TJ26", ""],
      ["3", "Khumalo", "Not imported", "", "", "First name is missing or too long."],
    ]);
  });
});

/** A minimal .xlsx built in the test: a zip with deflated XML parts. */
async function makeXlsx(sheetRows: string, shared: string[]): Promise<ArrayBuffer> {
  const files: Record<string, string> = {
    "xl/workbook.xml":
      '<workbook xmlns:r="r"><sheets><sheet name="Learners" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
  };
  const enc = new TextEncoder();
  const deflate = async (data: Uint8Array) =>
    new Uint8Array(
      await new Response(
        new Response(Uint8Array.from(data)).body!.pipeThrough(new CompressionStream("deflate-raw")),
      ).arrayBuffer(),
    );
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = await deflate(enc.encode(text));
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of parts) {
    out.set(b, at);
    at += b.length;
  }
  return out.buffer;
}

describe("reading .xlsx", () => {
  it("reads the first sheet: shared strings, inline strings, numbers and gaps", async () => {
    const xlsx = await makeXlsx(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>Ayanda &amp; Co</t></is></c><c r="B3"><v>41038</v></c></row>',
      ["First name", "Date of birth"],
    );
    expect(await readXlsx(xlsx)).toEqual([
      ["First name", "", "Date of birth"],
      [],
      ["Ayanda & Co", "41038"],
    ]);
  });
});
