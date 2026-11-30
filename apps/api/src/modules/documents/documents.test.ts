import { describe, expect, it } from "vitest";
import {
  FILE_ACCEPT,
  MAX_LIBRARY_FILES,
  MAX_UPLOAD_BYTES,
  bytesMatchType,
  fileKindOf,
  fileTypeBlocker,
  previewTypeOf,
} from "@tavelle/contracts";
import { fileBlocker, looseUploadBlocker } from "../portal/onboarding.js";
import { includesCustomerFiles, includesLibrary, libraryUploadBlocker } from "./service.js";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

describe("which files can be added", () => {
  it("takes common work files, whatever the case of the name", () => {
    for (const name of ["Brief.PDF", "logo.png", "Quote.docx", "budget.xlsx", "deck.key", "brand.ai", "promo.mov", "fonts.zip"]) {
      expect(fileTypeBlocker(name)).toBeNull();
    }
  });

  it("refuses programs, scripts and pages", () => {
    for (const name of ["setup.exe", "run.sh", "app.js", "index.html", "macro.vbs", "Installer.dmg", "invoice.pdf.exe"]) {
      expect(fileTypeBlocker(name)).toMatch(/can’t be added/);
    }
  });

  it("refuses a name with no type", () => {
    expect(fileTypeBlocker("README")).toMatch(/no type/);
    expect(fileTypeBlocker(".pdf")).toMatch(/no type/);
  });

  it("checks type alongside size on every upload path", () => {
    expect(fileBlocker({ size: 10, name: "a.pdf" })).toBeNull();
    expect(fileBlocker({ size: 10, name: "a.exe" })).toBeTruthy();
    expect(fileBlocker({ size: 0, name: "a.pdf" })).toMatch(/empty/);
    expect(fileBlocker({ size: MAX_UPLOAD_BYTES + 1, name: "a.pdf" })).toMatch(/MB/);
    expect(looseUploadBlocker({ size: 10, name: "a.exe" }, 0)).toBeTruthy();
    expect(libraryUploadBlocker({ size: 10, name: "a.exe" }, 0)).toBeTruthy();
  });

  it("caps the library", () => {
    expect(libraryUploadBlocker({ size: 10, name: "a.pdf" }, MAX_LIBRARY_FILES - 1)).toBeNull();
    expect(libraryUploadBlocker({ size: 10, name: "a.pdf" }, MAX_LIBRARY_FILES)).toMatch(/Remove some/);
  });

  it("offers the same list to the file picker", () => {
    expect(FILE_ACCEPT).toContain(".pdf");
    expect(FILE_ACCEPT).not.toContain(".exe");
  });

  it("sorts files into kinds, with older unknown types as plain files", () => {
    expect(fileKindOf("a.pdf")).toBe("pdf");
    expect(fileKindOf("a.JPG")).toBe("image");
    expect(fileKindOf("a.numbers")).toBe("spreadsheet");
    expect(fileKindOf("legacy.bin")).toBe("other");
  });
});

describe("previews", () => {
  it("shows images and PDFs, never SVG or anything else", () => {
    expect(previewTypeOf("a.png")).toBe("image/png");
    expect(previewTypeOf("a.JPEG")).toBe("image/jpeg");
    expect(previewTypeOf("a.pdf")).toBe("application/pdf");
    expect(previewTypeOf("a.svg")).toBeNull();
    expect(previewTypeOf("a.docx")).toBeNull();
    expect(previewTypeOf("a.heic")).toBeNull();
  });

  it("only previews bytes that really are the named type", () => {
    expect(bytesMatchType("image/png", bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(true);
    expect(bytesMatchType("image/jpeg", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(bytesMatchType("image/gif", bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe(true);
    expect(bytesMatchType("image/webp", bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe(true);
    expect(bytesMatchType("application/pdf", bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31))).toBe(true);
    // An HTML page renamed to .png or .pdf is not shown.
    const html = new TextEncoder().encode("<html><script>alert(1)</script>");
    expect(bytesMatchType("image/png", html)).toBe(false);
    expect(bytesMatchType("application/pdf", html)).toBe(false);
    expect(bytesMatchType("image/webp", bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20))).toBe(false);
  });
});

describe("what a list includes", () => {
  it("leaves the library out once the list is about a customer or a shared state", () => {
    expect(includesLibrary({ view: "all" })).toBe(true);
    expect(includesLibrary({ view: "library" })).toBe(true);
    expect(includesLibrary({ view: "all", customerId: "c1" })).toBe(false);
    expect(includesLibrary({ view: "library", projectId: "p1" })).toBe(false);
    expect(includesLibrary({ view: "shared" })).toBe(false);
    expect(includesLibrary({ view: "from_customers" })).toBe(false);
  });

  it("leaves customers' files out of the library view", () => {
    expect(includesCustomerFiles({ view: "library" })).toBe(false);
    expect(includesCustomerFiles({ view: "private" })).toBe(true);
  });
});
