/**
 * Reads course rows out of an academic transcript for the GPA calculator.
 *
 * Everything runs in the browser. Text-based PDFs are read with pdf.js; photos,
 * screenshots and scanned PDFs go through Tesseract OCR. Only the OCR engine
 * and its English model are downloaded — the transcript itself never leaves
 * the device.
 *
 * Marks are read against the grading scale the person has chosen, so a "P"
 * is a grade on India's scale but a pass/fail mark on the US one. Which column
 * holds the units (and, for numeric marks, the mark) is decided once for the
 * whole document by voting across rows, because a single line ("3 65 B 12")
 * is ambiguous on its own while a whole table rarely is.
 */
import { loadPdfJs } from "@/lib/pdfjs";

/** What the parser needs to know about the selected grading scale. */
export interface MarkSpec {
  /** "letter": marks are words like B+ or AB. "number": marks like 68 or 1.3. */
  kind: "letter" | "number";
  /** The scale's grade for a printed mark, or null when it isn't one. */
  toGrade: (printed: string) => string | null;
  /** Grade points, used to recognise a grade-points column. */
  pointsOf: (grade: string) => number | undefined;
  maxUnits: number;
}

export interface TranscriptCourse {
  /** The term heading the course sat under, when one was found. */
  term?: string;
  name: string;
  units: number;
  /** Already mapped onto the selected scale. */
  grade: string;
}

export interface TranscriptResult {
  courses: TranscriptCourse[];
  /** Course rows left out: no grade (P, W…) or no readable units. */
  skipped: number;
  /** Rows whose letter grade isn't on the selected scale. */
  offScale: number;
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

const CODE_JOINED = /^([A-Z]{1,5})-?(\d{3,8}[A-Z]?)$/;
const CODE_SUBJECT = /^[A-Z]{2,5}$/;
const CODE_NUMBER = /^\d{3,4}[A-Z]?$/;
/** Purely numeric course codes, as many Chinese universities use. */
const CODE_DIGITS = /^\d{5,10}$/;
const LETTER_LIKE = /^[A-F][+-]?$/;
const NUMBER = /^\d{1,3}(\.\d{1,2})?$/;

/** Marks that sit in the grade column but carry no grade points. */
const UNGRADED = new Set([
  "P", "NP", "S", "U", "W", "WF", "WP", "NR", "IP", "AU", "CR", "NC", "EX", "TR", "INC", "NG",
]);

/** Summary lines that look like rows once there is no course code to anchor on. */
const SUMMARY =
  /\b(total|average|avg|gpa|cgpa|sgpa|wam|semester|term|session|year|level|page|student|matric|date|credits? (earned|attempted))\b/i;

const TERM_WORDS =
  /\b(first|second|third|1st|2nd|3rd|harmattan|rain)\s+(semester|term|quarter)\b|\bsemester\s*[1-3]\b|\byear\s*[1-6]\b|\b(fall|spring|summer|winter|autumn)\s+(19|20)\d{2}\b|\b[1-7]00\s*level\b/i;
const YEAR_RANGE = /\b((?:19|20)\d{2})\s*[/-]\s*((?:19|20)?\d{2})\b/;
const TERM_SUMMARY = /\b(gpa|cgpa|sgpa|total|average|tcu|tgp|tnu)\b/i;

/**
 * A heading such as "Fall 2023", "2019/2020 First Semester" or "200 Level".
 * A year range only counts when the years run on ("2019/2020", "2023-24"),
 * so a printed date like "2024-01-15" isn't taken for a session.
 */
function termHeading(line: string): string | null {
  const text = line.replace(/\s+/g, " ").trim();
  if (!text || TERM_SUMMARY.test(text)) return null;

  const range = YEAR_RANGE.exec(text);
  const runsOn =
    range !== null && Number(range[2].slice(-2)) === (Number(range[1]) + 1) % 100;
  if (!runsOn && !TERM_WORDS.test(text)) return null;
  return text.replace(/[:\-–]+$/, "").trim().slice(0, 40);
}

function tokenize(line: string): string[] {
  return line
    .replace(/[|│]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[(\[,;:]+|[)\],;:]+$/g, ""))
    /* Decimal commas, as in German grades ("1,3") and ECTS ("7,5"). */
    .map((t) => (/^\d+,\d{1,2}$/.test(t) ? t.replace(",", ".") : t))
    .filter(Boolean);
}

function findCode(tokens: string[]): { code: string; end: number } | null {
  if (CODE_DIGITS.test(tokens[0] ?? "")) return { code: tokens[0], end: 0 };
  for (let i = 0; i < tokens.length; i++) {
    const joined = CODE_JOINED.exec(tokens[i]);
    /* "CSC101" reads better as "CSC 101"; "B0911010" is kept as printed. */
    if (joined) {
      return { code: joined[1].length > 1 ? `${joined[1]} ${joined[2]}` : tokens[i], end: i };
    }
    if (CODE_SUBJECT.test(tokens[i]) && CODE_NUMBER.test(tokens[i + 1] ?? "")) {
      return { code: `${tokens[i]} ${tokens[i + 1]}`, end: i + 1 };
    }
  }
  return null;
}

const nameOf = (code: string, title: string) =>
  [code, title].filter(Boolean).join(" ");

interface Row {
  term?: string;
  name: string;
  /** Grade on the selected scale. Numeric rows set it once columns are known. */
  grade: string;
  /** Letter rows: numbers before the grade, nearest first. Numeric rows:
      the trailing numbers, last first. */
  before: number[];
  /** Letter rows: numbers after the grade, nearest first. */
  after: number[];
}

type LineResult = Row | "ungraded" | "offScale" | null;

function parseLetterLine(line: string, spec: MarkSpec): LineResult {
  const tokens = tokenize(line);
  const found = findCode(tokens);
  if (!found) return null;

  /* The grade is the last grade-like mark, since titles come before it and
     can themselves contain a lone letter ("Programming in C"). */
  let mark = -1;
  for (let i = tokens.length - 1; i > found.end; i--) {
    const t = tokens[i];
    if (spec.toGrade(t) !== null || LETTER_LIKE.test(t) || UNGRADED.has(t)) {
      mark = i;
      break;
    }
  }
  if (mark < 0) return null;

  const grade = spec.toGrade(tokens[mark]);
  if (grade === null) return UNGRADED.has(tokens[mark]) ? "ungraded" : "offScale";

  let runStart = mark;
  while (runStart - 1 > found.end && NUMBER.test(tokens[runStart - 1])) runStart--;

  return {
    name: nameOf(found.code, tokens.slice(found.end + 1, runStart).join(" ")),
    grade,
    before: tokens.slice(runStart, mark).map(Number).reverse(),
    after: tokens.slice(mark + 1).filter((t) => NUMBER.test(t)).map(Number),
  };
}

function parseNumberLine(line: string): LineResult {
  const tokens = tokenize(line);
  const found = findCode(tokens);
  const start = found ? found.end + 1 : 0;

  let last = -1;
  for (let i = tokens.length - 1; i >= start; i--) {
    if (NUMBER.test(tokens[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) {
    return found && tokens.slice(start).some((t) => UNGRADED.has(t)) ? "ungraded" : null;
  }

  let runStart = last;
  while (runStart - 1 >= start && NUMBER.test(tokens[runStart - 1])) runStart--;

  const title = tokens.slice(start, runStart).join(" ");
  if (!/\p{L}/u.test(title)) return null;
  if (!found && SUMMARY.test(title)) return null;

  const nums = tokens.slice(runStart, last + 1).map(Number).reverse();
  if (nums.length < 2) return found ? "ungraded" : null;

  return { name: nameOf(found?.code ?? "", title), grade: "", before: nums, after: [] };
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

export function parseTranscript(lines: string[], spec: MarkSpec): TranscriptResult {
  const isUnits = (n: number | undefined): n is number =>
    n !== undefined && n > 0 && n <= spec.maxUnits && Number.isInteger(n * 2);

  const rows: Row[] = [];
  let skipped = 0;
  let offScale = 0;
  let term: string | undefined;

  for (const line of lines) {
    const parsed = spec.kind === "letter" ? parseLetterLine(line, spec) : parseNumberLine(line);
    if (parsed === "ungraded") skipped++;
    else if (parsed === "offScale") offScale++;
    else if (parsed) rows.push({ ...parsed, term });
    else term = termHeading(line) ?? term;
  }

  const courses =
    spec.kind === "letter"
      ? pickLetterUnits(rows, spec, isUnits)
      : pickNumberColumns(rows, spec, isUnits);

  return { courses, skipped: skipped + rows.length - courses.length, offScale };
}

/**
 * Letter rows: vote for the units column among the numbers either side of the
 * grade. A believable value earns a point, and one that multiplies with the
 * grade into another number on the row (the grade-points column) earns another.
 */
function pickLetterUnits(
  rows: Row[],
  spec: MarkSpec,
  isUnits: (n: number | undefined) => n is number
): TranscriptCourse[] {
  /* Keys in tie-break order: nearest the grade first, before beats after. */
  const depth = Math.max(0, ...rows.map((r) => Math.max(r.before.length, r.after.length)));
  const keys: string[] = [];
  for (let i = 0; i < depth; i++) keys.push(`b${i}`, `a${i}`);
  const at = (row: Row, key: string) =>
    (key[0] === "b" ? row.before : row.after)[Number(key.slice(1))];

  let best = keys[0];
  let bestScore = -1;
  for (const key of keys) {
    let score = 0;
    for (const row of rows) {
      const v = at(row, key);
      if (!isUnits(v)) continue;
      score += hasMatchingPoints(row, v, spec.pointsOf(row.grade)) ? 2 : 1;
    }
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }

  const courses: TranscriptCourse[] = [];
  for (const row of rows) {
    const preferred = best ? at(row, best) : undefined;
    const units = isUnits(preferred)
      ? preferred
      : keys.map((k) => at(row, k)).find(isUnits);
    if (units !== undefined) courses.push({ term: row.term, name: row.name, units, grade: row.grade });
  }
  return courses;
}

/**
 * Numeric rows have no letter to anchor on, so vote for a pair of columns,
 * counted from the end of the row: one holding believable units and one
 * holding a valid mark. Counting from the end keeps a number in the course
 * title ("Physics 2") from shifting the columns.
 */
function pickNumberColumns(
  rows: Row[],
  spec: MarkSpec,
  isUnits: (n: number | undefined) => n is number
): TranscriptCourse[] {
  const depth = Math.min(5, Math.max(0, ...rows.map((r) => r.before.length)));
  const pairs: { u: number; m: number; score: number }[] = [];
  const fits = (row: Row, u: number, m: number) =>
    isUnits(row.before[u]) &&
    row.before[m] !== undefined &&
    spec.toGrade(String(row.before[m])) !== null;

  for (let u = 0; u < depth; u++) {
    for (let m = 0; m < depth; m++) {
      if (u === m) continue;
      /* Ties: credits usually sit left of the mark, and a mark that couldn't
         pass for units (92, or 1.3) beats a grade-points column (4.0). */
      let score = u > m ? 0.01 : 0;
      for (const row of rows) {
        if (!fits(row, u, m)) continue;
        score += isUnits(row.before[m]) ? 1 : 1.001;
      }
      pairs.push({ u, m, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const courses: TranscriptCourse[] = [];
  for (const row of rows) {
    const pair = pairs.find((p) => fits(row, p.u, p.m));
    if (!pair) continue;
    courses.push({
      term: row.term,
      name: row.name,
      units: row.before[pair.u],
      grade: spec.toGrade(String(row.before[pair.m]))!,
    });
  }
  return courses;
}
