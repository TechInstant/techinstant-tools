/**
 * Reads course rows out of an academic transcript for the GPA calculator.
 *
 * Everything runs in the browser. Text-based PDFs are read with pdf.js; photos,
 * screenshots and scanned PDFs go through Tesseract OCR. Only the OCR engine
 * and its English model are downloaded — the transcript itself never leaves
 * the device.
 *
 * Transcripts differ by institution, so parsing is deliberately strict: a line
 * only counts as a course when it has a course code, a credit-unit number and
 * a letter grade. Which column holds the units is decided once for the whole
 * document by voting across rows, because a single line ("3 65 B 12") is
 * ambiguous on its own while a whole table rarely is.
 */
import { loadPdfJs } from "@/lib/pdfjs";

export interface GradeScale {
  grades: readonly { grade: string; points: number }[];
}

export interface TranscriptCourse {
  name: string;
  units: number;
  /** As printed, e.g. "B+". Map it onto a scale with `gradeOnScale`. */
  grade: string;
}

export interface TranscriptResult {
  courses: TranscriptCourse[];
  /** Course rows left out: no letter grade (P, W…) or no readable units. */
  skipped: number;
  /** Scale key the grades and points point to, or null when unclear. */
  scale: string | null;
}

/* ------------------------------------------------------------- reading */

/** Below this many letters and digits per page, a PDF is treated as scanned. */
const MIN_TEXT_PER_PAGE = 40;

/** Render scale for OCR. Roughly 150 dpi, which Tesseract reads reliably. */
const OCR_RENDER_SCALE = 2;

export const isPdf = (file: File) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

/** Returns the transcript's text as lines, one table row per line. */
export async function readTranscriptLines(
  file: File,
  onProgress: (message: string) => void
): Promise<string[]> {
  if (!isPdf(file)) return recognise([file], onProgress);

  onProgress("Opening the PDF…");
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });

  try {
    const doc = await task.promise;
    const lines: string[] = [];

    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      lines.push(...groupIntoLines(content.items));
    }

    const textChars = lines.join("").replace(/[^A-Za-z0-9]/g, "").length;
    if (textChars >= MIN_TEXT_PER_PAGE * doc.numPages) return lines;

    /* No usable text layer, so this is a scan. Render each page and OCR it. */
    const canvases: HTMLCanvasElement[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      onProgress(`Preparing page ${n} of ${doc.numPages}…`);
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: OCR_RENDER_SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      canvases.push(canvas);
    }
    return recognise(canvases, onProgress);
  } finally {
    await task.destroy();
  }
}

interface PdfTextItem {
  str: string;
  transform: number[];
}

/**
 * pdf.js returns each table cell as a separate item, so cells are regrouped
 * into rows by their baseline and then ordered left to right.
 */
function groupIntoLines(items: readonly object[]): string[] {
  const rows: { y: number; tolerance: number; cells: { x: number; str: string }[] }[] = [];

  for (const item of items) {
    if (!("str" in item)) continue;
    const { str, transform } = item as PdfTextItem;
    if (!str.trim()) continue;

    const x = transform[4];
    const y = transform[5];
    const height = Math.abs(transform[3]) || 10;
    let row = rows.find((r) => Math.abs(r.y - y) <= r.tolerance);
    if (!row) {
      row = { y, tolerance: height / 2, cells: [] };
      rows.push(row);
    }
    row.cells.push({ x, str: str.trim() });
  }

  /* PDF coordinates grow upwards, so the top of the page has the largest y. */
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.cells.sort((a, b) => a.x - b.x).map((c) => c.str).join(" "));
}

async function recognise(
  images: (File | HTMLCanvasElement)[],
  onProgress: (message: string) => void
): Promise<string[]> {
  onProgress("Loading text recognition. The first time, this downloads a few megabytes…");
  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng");

  try {
    /* Treat each page as one block so a table row stays on one line. The
       automatic mode tends to read tables column by column instead. */
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });

    const lines: string[] = [];
    for (let i = 0; i < images.length; i++) {
      onProgress(
        images.length > 1
          ? `Reading page ${i + 1} of ${images.length}…`
          : "Reading the transcript…"
      );
      const { data } = await worker.recognize(images[i]);
      lines.push(...data.text.split("\n"));
    }
    return lines;
  } finally {
    await worker.terminate();
  }
}

/* ------------------------------------------------------------- parsing */

const CODE_JOINED = /^([A-Z]{2,5})-?(\d{3,4}[A-Z]?)$/;
const CODE_SUBJECT = /^[A-Z]{2,5}$/;
const CODE_NUMBER = /^\d{3,4}[A-Z]?$/;
const LETTER_GRADE = /^[A-F][+-]?$/;
const NUMBER = /^\d{1,3}(\.\d{1,2})?$/;

/** Marks that sit in the grade column but carry no grade points. */
const UNGRADED = new Set([
  "P", "NP", "S", "U", "W", "WF", "WP", "NR", "IP", "AU", "CR", "NC", "EX", "TR", "INC", "NG",
]);

/** Units are whole or half numbers in a believable range. */
const isUnits = (n: number) => n > 0 && n <= 12 && Number.isInteger(n * 2);

interface Row {
  name: string;
  grade: string;
  /** Numbers in the run just before the grade, nearest first. */
  before: number[];
  /** Numbers after the grade, nearest first. */
  after: number[];
}

function parseLine(line: string): Row | "ungraded" | null {
  const tokens = line
    .replace(/[|│]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[(\[,;:]+|[)\],;:]+$/g, ""))
    .filter(Boolean);

  let code = "";
  let codeEnd = -1;
  for (let i = 0; i < tokens.length && codeEnd < 0; i++) {
    const joined = CODE_JOINED.exec(tokens[i]);
    if (joined) {
      code = `${joined[1]} ${joined[2]}`;
      codeEnd = i;
    } else if (CODE_SUBJECT.test(tokens[i]) && CODE_NUMBER.test(tokens[i + 1] ?? "")) {
      code = `${tokens[i]} ${tokens[i + 1]}`;
      codeEnd = i + 1;
    }
  }
  if (codeEnd < 0) return null;

  /* The grade is the last grade-like mark, since titles come before it and
     can themselves contain a lone letter ("Programming in C"). */
  let mark = -1;
  for (let i = tokens.length - 1; i > codeEnd; i--) {
    if (LETTER_GRADE.test(tokens[i]) || UNGRADED.has(tokens[i])) {
      mark = i;
      break;
    }
  }
  if (mark < 0) return null;
  if (UNGRADED.has(tokens[mark])) return "ungraded";

  let runStart = mark;
  while (runStart - 1 > codeEnd && NUMBER.test(tokens[runStart - 1])) runStart--;

  const before = tokens.slice(runStart, mark).map(Number).reverse();
  const after = tokens.slice(mark + 1).filter((t) => NUMBER.test(t)).map(Number);
  const title = tokens.slice(codeEnd + 1, runStart).join(" ");

  return {
    name: title ? `${code} ${title}` : code,
    grade: tokens[mark],
    before,
    after,
  };
}

/** Column keys in tie-break order: nearest the grade first, before beats after. */
function slotKeys(rows: Row[]): string[] {
  const depth = Math.max(0, ...rows.map((r) => Math.max(r.before.length, r.after.length)));
  const keys: string[] = [];
  for (let i = 0; i < depth; i++) keys.push(`b${i}`, `a${i}`);
  return keys;
}

const valueAt = (row: Row, key: string) =>
  (key[0] === "b" ? row.before : row.after)[Number(key.slice(1))];

/** Grade points for a printed grade, ignoring a +/- the scale doesn't have. */
export function gradeOnScale(scale: GradeScale, grade: string): string | null {
  if (scale.grades.some((g) => g.grade === grade)) return grade;
  const base = grade[0];
  return scale.grades.some((g) => g.grade === base) ? base : null;
}

function pointsOn(scale: GradeScale, grade: string): number | undefined {
  const g = gradeOnScale(scale, grade);
  return scale.grades.find((x) => x.grade === g)?.points;
}

/**
 * True when another number on the row equals units × grade points. The units
 * value itself is set aside first, or a 1-point grade would match itself.
 */
function hasMatchingPoints(row: Row, units: number, points: number | undefined) {
  if (!points) return false;
  const others = [...row.before, ...row.after];
  others.splice(others.indexOf(units), 1);
  const total = units * points;
  return others.some((n) => Math.abs(n - total) < 0.011);
}

export function parseTranscript(
  lines: string[],
  scales: Record<string, GradeScale>
): TranscriptResult {
  const rows: Row[] = [];
  let skipped = 0;

  for (const line of lines) {
    const parsed = parseLine(line);
    if (parsed === "ungraded") skipped++;
    else if (parsed) rows.push(parsed);
  }

  /* Vote for the units column. A believable value earns a point, and a value
     that multiplies with the grade into another number on the row (the grade
     points column) earns another. */
  const keys = slotKeys(rows);
  const scaleList = Object.values(scales);
  let best = keys[0];
  let bestScore = -1;
  for (const key of keys) {
    let score = 0;
    for (const row of rows) {
      const v = valueAt(row, key);
      if (v === undefined || !isUnits(v)) continue;
      score++;
      if (scaleList.some((s) => hasMatchingPoints(row, v, pointsOn(s, row.grade)))) score++;
    }
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }

  const courses: TranscriptCourse[] = [];
  const matches: Record<string, number> = {};
  for (const row of rows) {
    let units = best ? valueAt(row, best) : undefined;
    if (units === undefined || !isUnits(units)) {
      units = keys.map((k) => valueAt(row, k)).find((v) => v !== undefined && isUnits(v));
    }
    if (units === undefined) {
      skipped++;
      continue;
    }

    courses.push({ name: row.name, units, grade: row.grade });
    for (const [key, scale] of Object.entries(scales)) {
      if (hasMatchingPoints(row, units, pointsOn(scale, row.grade))) {
        matches[key] = (matches[key] ?? 0) + 1;
      }
    }
  }

  return { courses, skipped, scale: detectScale(courses, matches, scales) };
}

/**
 * An E grade, or a +/- grade, only fits a scale that has one. Failing that, a
 * grade-points column settles it: 3 units of A is 15 points on a 5.0 scale and
 * 12 on a 4.0 scale.
 */
function detectScale(
  courses: TranscriptCourse[],
  matches: Record<string, number>,
  scales: Record<string, GradeScale>
): string | null {
  const has = (test: (grade: string) => boolean) => ({
    printed: courses.some((c) => test(c.grade)),
    scales: Object.keys(scales).filter((k) => scales[k].grades.some((g) => test(g.grade))),
  });
  const e = has((g) => g[0] === "E");
  const signed = has((g) => g.length > 1);
  if (e.printed && !signed.printed && e.scales.length === 1) return e.scales[0];
  if (signed.printed && !e.printed && signed.scales.length === 1) return signed.scales[0];

  const ranked = Object.entries(matches).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0 || ranked[0][1] === ranked[1]?.[1]) return null;
  return ranked[0][0];
}
