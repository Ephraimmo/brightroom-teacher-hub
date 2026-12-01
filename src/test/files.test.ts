import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  contentMatchesType,
  fileProblem,
  fileTypeFor,
  formatBytes,
  MAX_FILE_BYTES,
  safeFileName,
  uploadErrorMessage,
} from "@/domain/files";
import { endDemo, startDemo } from "@/demo/demo-session";
import { GREENRIDGE } from "@/demo/demo-data";
import * as store from "@/demo/demo-store";
import { checkFile, FileCheckError } from "@/lib/files";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const PDF = "application/pdf";
const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);

/** A File whose arrayBuffer works in jsdom. */
function makeFile(bytes: Uint8Array<ArrayBuffer>, name: string, type: string): File {
  const file = new File([bytes], name, { type });
  Object.defineProperty(file, "slice", {
    value: () => ({ arrayBuffer: () => Promise.resolve(bytes.buffer.slice(0)) }),
  });
  return file;
}

beforeEach(() => {
  endDemo();
  store.clearDemoData();
});

describe("file rules", () => {
  it("allows only the listed types, with a matching extension, up to 25 MB", () => {
    expect(fileProblem({ name: "notes.pdf", type: PDF, size: 1000 })).toBeNull();
    expect(fileProblem({ name: "notes.exe", type: "application/x-msdownload", size: 10 })).toMatch(
      /can't be uploaded/,
    );
    expect(fileProblem({ name: "notes.docx", type: PDF, size: 10 })).toMatch(/doesn't match/);
    expect(fileProblem({ name: "notes.pdf", type: PDF, size: 0 })).toMatch(/empty/);
    expect(fileProblem({ name: "notes.pdf", type: PDF, size: MAX_FILE_BYTES + 1 })).toMatch(
      /25 MB/,
    );
  });

  it("works out the type from the extension when the browser gives none", () => {
    expect(fileTypeFor("Paper.PDF", "")).toBe(PDF);
    expect(fileTypeFor("photo.jpg", "")).toBe("image/jpeg");
    expect(fileTypeFor("script.js", "")).toBeNull();
  });

  it("checks the first bytes really match the type", () => {
    expect(contentMatchesType(PDF, pdfBytes)).toBe(true);
    expect(contentMatchesType(PDF, exeBytes)).toBe(false);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
    expect(contentMatchesType("image/webp", webp)).toBe(true);
    expect(contentMatchesType("image/webp", pdfBytes)).toBe(false);
  });

  it("makes file names safe for storage, keeping the extension", () => {
    expect(safeFileName("Algebra notes (week 3).pdf")).toBe("Algebra notes (week 3).pdf");
    expect(safeFileName("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(safeFileName("C:\\Users\\me\\Désolé.pdf")).toBe("Desole.pdf");
    expect(safeFileName("***.pdf")).toBe("file.pdf");
    expect(safeFileName(`${"a".repeat(200)}.pdf`)).toHaveLength(120);
  });

  it("words sizes and database refusals", () => {
    expect(formatBytes(900)).toBe("900 bytes");
    expect(formatBytes(48_213)).toBe("47 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(uploadErrorMessage({ code: "LBRF1" })).toMatch(/type of file/);
    expect(uploadErrorMessage({ code: "PGRST202" })).toMatch(/switched on/);
  });
});

describe("checking a file before upload", () => {
  it("refuses a renamed program", async () => {
    await expect(checkFile(makeFile(exeBytes, "notes.pdf", PDF))).rejects.toBeInstanceOf(
      FileCheckError,
    );
    await expect(checkFile(makeFile(pdfBytes, "My notes!.pdf", PDF))).resolves.toEqual({
      name: "My notes.pdf",
      type: PDF,
    });
  });
});

describe("demo files", () => {
  it("attach to a resource and open only for people who may see it", async () => {
    globalThis.URL.createObjectURL ??= () => "blob:demo";
    startDemo("teacher");
    const up = await store.uploadLearningFile(
      GREENRIDGE,
      new Blob([pdfBytes]),
      "Exponents.pdf",
      PDF,
    );
    await store.setResourceFile("demo-resource-2", up.id);
    const path = `${GREENRIDGE}/${up.id}/Exponents.pdf`;
    expect(await store.learningFileLink(path)).toMatch(/^blob:/);

    startDemo("learner");
    expect(await store.learningFileLink(path)).toMatch(/^blob:/);

    startDemo("parent");
    await expect(store.learningFileLink(path)).rejects.toMatchObject({ code: "42501" });
  });
});
