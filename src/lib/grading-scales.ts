/**
 * Grading scales for the GPA calculator.
 *
 * Each country's widely used scales are listed under "Common"; rarer ones are
 * marked `uncommon` and only appear when someone picks "All". A scale says
 * how its own average is worked out and how each grade maps onto the US 4.0
 * scale. There is no official conversion between countries: universities and
 * credential evaluators such as WES each keep their own tables, so the US
 * figures here are approximate and shown as such. Where a scale is already a
 * 4.0 GPA its points are used as they are.
 *
 * Kept free of React and browser APIs so the transcript parser can share it.
 */
import type { MarkSpec } from "@/lib/transcript";

export interface LetterGrade {
  grade: string;
  /** Points on the scale's own system. */
  points: number;
  /** Approximate US 4.0 equivalent. */
  us: number;
  /** Typical mark range, where the scale has a fixed one. */
  range?: string;
  description?: string;
}

export interface ScoreBand {
  /** Lowest mark in the band, out of 100. */
  min: number;
  us: number;
  label?: string;
}

interface BaseScale {
  id: string;
  country: string;
  name: string;
  /** Only listed when someone picks "All" rather than "Common". */
  uncommon?: boolean;
  /** One line under the picker saying what the scale is. */
  detail: string;
  /** What the scale's own average is called, e.g. "GPA" or "Average mark". */
  averageLabel: string;
  /** Largest believable credit value for one course. */
  maxUnits: number;
  /** Best first. A class applies when the average reaches `at`. */
  classes?: { at: number; label: string }[];
  note?: string;
}

export interface LetterScale extends BaseScale {
  kind: "letter";
  grades: LetterGrade[];
  /** Best possible average, for "/ 5.00". */
  max: number;
  /** For scales such as Germany's, where 1.0 is the top grade. */
  lowerIsBetter?: boolean;
  /** The points are already a US-style 4.0 GPA, so no separate equivalent. */
  usIsNative?: boolean;
}

export interface ScoreScale extends BaseScale {
  kind: "score";
  /** Highest band first. */
  bands: ScoreBand[];
  /** Heading for the 4.0 result. */
  gpaLabel: string;
  approximate: boolean;
}

export type GradingScale = LetterScale | ScoreScale;

const g = (
  grade: string,
  points: number,
  us: number,
  range?: string,
  description?: string
): LetterGrade => ({ grade, points, us, range, description });

/** Five-mark bands for British-style percentage marking. */
const britishBands = (first: string, upper: string, lower: string, third: string): ScoreBand[] => [
  { min: 70, us: 4.0, label: first },
  { min: 65, us: 3.7, label: upper },
  { min: 60, us: 3.3, label: upper },
  { min: 55, us: 3.0, label: lower },
  { min: 50, us: 2.7, label: lower },
  { min: 45, us: 2.3, label: third },
  { min: 40, us: 2.0, label: third },
  { min: 0, us: 0, label: "Fail" },
];

const GERMAN_DESCRIPTIONS: Record<string, string> = {
  "1": "Sehr gut (very good)",
  "2": "Gut (good)",
  "3": "Befriedigend (satisfactory)",
  "4": "Ausreichend (sufficient)",
  "5": "Nicht ausreichend (fail)",
};

/** German grades convert with the modified Bavarian formula, inverted. */
const GERMAN_GRADES = [1.0, 1.3, 1.7, 2.0, 2.3, 2.7, 3.0, 3.3, 3.7, 4.0, 5.0].map((v) =>
  g(
    v.toFixed(1),
    v,
    v >= 5 ? 0 : Math.round((5 - v) * 10) / 10,
    undefined,
    GERMAN_DESCRIPTIONS[String(Math.round(v))]
  )
);

/** The common US plus/minus table. `aPlus` is 4.0 at most schools. */
const usPlusMinus = (aPlus: number): LetterGrade[] => [
  g("A+", aPlus, aPlus, "97–100", "Excellent"),
  g("A", 4.0, 4.0, "93–96", "Excellent"),
  g("A-", 3.7, 3.7, "90–92", "Excellent"),
  g("B+", 3.3, 3.3, "87–89", "Good"),
  g("B", 3.0, 3.0, "83–86", "Good"),
  g("B-", 2.7, 2.7, "80–82", "Good"),
  g("C+", 2.3, 2.3, "77–79", "Satisfactory"),
  g("C", 2.0, 2.0, "73–76", "Satisfactory"),
  g("C-", 1.7, 1.7, "70–72", "Satisfactory"),
  g("D+", 1.3, 1.3, "67–69", "Poor"),
  g("D", 1.0, 1.0, "63–66", "Poor"),
  g("D-", 0.7, 0.7, "60–62", "Poor"),
  g("F", 0, 0, "0–59", "Fail"),
];

const US_CLASSES = [
  { at: 3.7, label: "Excellent" },
  { at: 3.0, label: "Very good" },
  { at: 2.0, label: "Good" },
  { at: 1.0, label: "Pass" },
  { at: 0, label: "Fail" },
];

const CHINA_NOTE =
  "Chinese universities convert marks in different ways, so check which method yours uses.";

const INDIA_NOTE =
  "The US equivalent counts First Division work (60% and above) as an A, which is the common practice when Indian grades are converted.";

export const SCALES: GradingScale[] = [
  {
    id: "bd-4",
    country: "Bangladesh",
    name: "UGC uniform grading (4.0)",
    detail: "University Grants Commission uniform grading, A+ = 4.0",
    kind: "letter",
    averageLabel: "CGPA",
    max: 4,
    maxUnits: 12,
    usIsNative: true,
    grades: [
      g("A+", 4.0, 4.0, "80–100"),
      g("A", 3.75, 3.75, "75–79"),
      g("A-", 3.5, 3.5, "70–74"),
      g("B+", 3.25, 3.25, "65–69"),
      g("B", 3.0, 3.0, "60–64"),
      g("B-", 2.75, 2.75, "55–59"),
      g("C+", 2.5, 2.5, "50–54"),
      g("C", 2.25, 2.25, "45–49"),
      g("D", 2.0, 2.0, "40–44"),
      g("F", 0, 0, "0–39"),
    ],
  },
  {
    id: "cn-standard",
    country: "China",
    name: "Standard 4.0 method",
    detail: "Marks out of 100, converted with the standard 4.0 method",
    kind: "score",
    averageLabel: "Average mark",
    gpaLabel: "GPA (standard 4.0 method)",
    approximate: false,
    maxUnits: 12,
    bands: [
      { min: 90, us: 4.0, label: "Excellent" },
      { min: 80, us: 3.0, label: "Good" },
      { min: 70, us: 2.0, label: "Average" },
      { min: 60, us: 1.0, label: "Pass" },
      { min: 0, us: 0, label: "Fail" },
    ],
    note: CHINA_NOTE,
  },
  {
    id: "cn-pku",
    country: "China",
    name: "Peking University 4.0 method",
    uncommon: true,
    detail: "Marks out of 100, converted with Peking University’s 4.0 bands",
    kind: "score",
    averageLabel: "Average mark",
    gpaLabel: "GPA (Peking University method)",
    approximate: false,
    maxUnits: 12,
    bands: [
      { min: 90, us: 4.0 },
      { min: 85, us: 3.7 },
      { min: 82, us: 3.3 },
      { min: 78, us: 3.0 },
      { min: 75, us: 2.7 },
      { min: 72, us: 2.3 },
      { min: 68, us: 2.0 },
      { min: 64, us: 1.5 },
      { min: 60, us: 1.0 },
      { min: 0, us: 0 },
    ],
    note: CHINA_NOTE,
  },
  {
    id: "de",
    country: "Germany",
    name: "1.0–5.0 scale",
    detail: "1.0 is the best grade and 4.0 is the lowest pass",
    kind: "letter",
    averageLabel: "Average grade",
    max: 1,
    maxUnits: 30,
    lowerIsBetter: true,
    grades: GERMAN_GRADES,
    classes: [
      { at: 1.5, label: "Sehr gut (very good)" },
      { at: 2.5, label: "Gut (good)" },
      { at: 3.5, label: "Befriedigend (satisfactory)" },
      { at: 4.0, label: "Ausreichend (sufficient)" },
      { at: 5.0, label: "Nicht ausreichend (fail)" },
    ],
    note: "The US equivalent uses the modified Bavarian formula, which German universities use to convert grades the other way.",
  },
  {
    id: "in-10",
    country: "India",
    name: "10-point letter grades (UGC)",
    detail: "UGC 10-point letter grades, O = 10",
    kind: "letter",
    averageLabel: "CGPA",
    max: 10,
    maxUnits: 12,
    grades: [
      g("O", 10, 4.0, undefined, "Outstanding"),
      g("A+", 9, 4.0, undefined, "Excellent"),
      g("A", 8, 4.0, undefined, "Very good"),
      g("B+", 7, 4.0, undefined, "Good"),
      g("B", 6, 3.0, undefined, "Above average"),
      g("C", 5, 2.0, undefined, "Average"),
      g("P", 4, 2.0, undefined, "Pass"),
      g("F", 0, 0, undefined, "Fail"),
    ],
    note: INDIA_NOTE,
  },
  {
    id: "in-pct",
    country: "India",
    name: "Percentage marks (divisions)",
    detail: "Marks out of 100, with First and Second Division",
    kind: "score",
    averageLabel: "Average mark",
    gpaLabel: "US 4.0 equivalent",
    approximate: true,
    maxUnits: 12,
    bands: [
      { min: 60, us: 4.0, label: "First Division" },
      { min: 50, us: 3.0, label: "Second Division" },
      { min: 40, us: 2.0, label: "Pass" },
      { min: 0, us: 0, label: "Fail" },
    ],
    classes: [
      { at: 60, label: "First Division" },
      { at: 50, label: "Second Division" },
      { at: 40, label: "Pass" },
      { at: 0, label: "Fail" },
    ],
    note: INDIA_NOTE,
  },
  {
    id: "ke",
    country: "Kenya",
    name: "Percentage marks (honours class)",
    detail: "Marks out of 100, with honours class",
    kind: "score",
    averageLabel: "Average mark",
    gpaLabel: "US 4.0 equivalent",
    approximate: true,
    maxUnits: 12,
    bands: britishBands(
      "First Class Honours",
      "Second Class Honours (Upper Division)",
      "Second Class Honours (Lower Division)",
      "Pass"
    ),
    classes: [
      { at: 70, label: "First Class Honours" },
      { at: 60, label: "Second Class Honours (Upper Division)" },
      { at: 50, label: "Second Class Honours (Lower Division)" },
      { at: 40, label: "Pass" },
      { at: 0, label: "Fail" },
    ],
  },
  {
    id: "ng-5",
    country: "Nigeria",
    name: "Universities (5.0 scale)",
    detail: "Universities, A = 5 points",
    kind: "letter",
    averageLabel: "GPA",
    max: 5,
    maxUnits: 12,
    grades: [
      g("A", 5, 4.0, "70–100", "Excellent"),
      g("B", 4, 3.0, "60–69", "Very good"),
      g("C", 3, 2.0, "50–59", "Good"),
      g("D", 2, 1.0, "45–49", "Fair"),
      g("E", 1, 0.7, "40–44", "Pass"),
      g("F", 0, 0, "0–39", "Fail"),
    ],
    classes: [
      { at: 4.5, label: "First Class" },
      { at: 3.5, label: "Second Class Upper" },
      { at: 2.4, label: "Second Class Lower" },
      { at: 1.5, label: "Third Class" },
      { at: 1.0, label: "Pass" },
      { at: 0, label: "Fail" },
    ],
  },
  {
    id: "ng-poly",
    country: "Nigeria",
    name: "Polytechnics (4.0 scale)",
    detail: "4.0 scale with AB, BC and CD grades, used for ND and HND",
    kind: "letter",
    averageLabel: "GPA",
    max: 4,
    maxUnits: 12,
    usIsNative: true,
    grades: [
      g("A", 4.0, 4.0, "75–100"),
      g("AB", 3.5, 3.5, "70–74"),
      g("B", 3.25, 3.25, "65–69"),
      g("BC", 3.0, 3.0, "60–64"),
      g("C", 2.75, 2.75, "55–59"),
      g("CD", 2.5, 2.5, "50–54"),
      g("D", 2.25, 2.25, "45–49"),
      g("E", 2.0, 2.0, "40–44"),
      g("F", 0, 0, "0–39"),
    ],
    classes: [
      { at: 3.5, label: "Distinction" },
      { at: 3.0, label: "Upper Credit" },
      { at: 2.5, label: "Lower Credit" },
      { at: 2.0, label: "Pass" },
      { at: 0, label: "Fail" },
    ],
  },
  {
    id: "uk",
    country: "United Kingdom",
    name: "Percentage marks (degree class)",
    detail: "Marks out of 100, with degree class",
    kind: "score",
    averageLabel: "Average mark",
    gpaLabel: "US 4.0 equivalent",
    approximate: true,
    maxUnits: 60,
    bands: britishBands("First Class", "Upper Second (2:1)", "Lower Second (2:2)", "Third Class"),
    classes: [
      { at: 70, label: "First Class" },
      { at: 60, label: "Upper Second (2:1)" },
      { at: 50, label: "Lower Second (2:2)" },
      { at: 40, label: "Third Class" },
      { at: 0, label: "Fail" },
    ],
    note: "Universities weight years differently when awarding the final class, so this is a guide to the courses entered.",
  },
  {
    id: "us",
    country: "United States",
    name: "A–F with plus and minus",
    detail: "A–F with plus and minus, A = 4.0",
    kind: "letter",
    averageLabel: "GPA",
    max: 4,
    maxUnits: 12,
    usIsNative: true,
    grades: usPlusMinus(4.0),
    classes: US_CLASSES,
    note: "Mark ranges vary by school. If yours counts an A+ as 4.33, choose All and then that scale.",
  },
  {
    id: "us-433",
    country: "United States",
    name: "A+ counts 4.33",
    uncommon: true,
    detail: "A–F with plus and minus, where an A+ counts 4.33",
    kind: "letter",
    averageLabel: "GPA",
    max: 4.33,
    maxUnits: 12,
    usIsNative: true,
    grades: usPlusMinus(4.33),
    classes: US_CLASSES,
    note: "Mark ranges vary by school.",
  },
  {
    id: "us-nopm",
    country: "United States",
    name: "A–F without plus or minus",
    detail: "A, B, C, D and F only",
    kind: "letter",
    averageLabel: "GPA",
    max: 4,
    maxUnits: 12,
    usIsNative: true,
    grades: [
      g("A", 4.0, 4.0, "90–100", "Excellent"),
      g("B", 3.0, 3.0, "80–89", "Good"),
      g("C", 2.0, 2.0, "70–79", "Satisfactory"),
      g("D", 1.0, 1.0, "60–69", "Poor"),
      g("F", 0, 0, "0–59", "Fail"),
    ],
    classes: US_CLASSES,
    note: "Mark ranges vary by school.",
  },
];

export const DEFAULT_SCALE_ID = "ng-5";

export const COUNTRIES = [...new Set(SCALES.map((s) => s.country))];

export const scaleById = (id: string) => SCALES.find((s) => s.id === id) ?? SCALES[0];

/** A country's scales: the common ones, or every one with `all`. */
export const scalesFor = (country: string, all: boolean) =>
  SCALES.filter((s) => s.country === country && (all || !s.uncommon));

const NUMERIC = /^\d+(\.\d+)?$/;

/**
 * The scale's grade for something printed on a transcript or carried over
 * from another scale, or null when it has none. A +/- the scale doesn't use is
 * dropped (B+ becomes B), and numeric grades match by value ("2" is "2.0").
 */
export function matchGrade(scale: GradingScale, printed: string): string | null {
  const p = printed.trim();
  if (p === "") return null;

  if (scale.kind === "score") {
    const n = Number(p);
    return NUMERIC.test(p) && n <= 100 ? String(n) : null;
  }

  const found =
    scale.grades.find((x) => x.grade === p) ??
    scale.grades.find((x) => x.grade === p.replace(/[+-]$/, "")) ??
    (NUMERIC.test(p) ? scale.grades.find((x) => Number(x.grade) === Number(p)) : undefined);
  return found?.grade ?? null;
}

/** Points on the scale's own system: grade points, or the mark itself. */
export function nativePoints(scale: GradingScale, grade: string): number | undefined {
  if (scale.kind === "letter") return scale.grades.find((x) => x.grade === grade)?.points;
  const n = matchGrade(scale, grade);
  return n === null ? undefined : Number(n);
}

export function usPoints(scale: GradingScale, grade: string): number | undefined {
  if (scale.kind === "letter") return scale.grades.find((x) => x.grade === grade)?.us;
  const n = nativePoints(scale, grade);
  return n === undefined ? undefined : scale.bands.find((b) => n >= b.min)?.us;
}

/** The lowest and highest average the scale can produce. */
export function averageRange(scale: GradingScale): [number, number] {
  if (scale.kind === "score") return [0, 100];
  const points = scale.grades.map((x) => x.points);
  return [Math.min(...points), Math.max(...points)];
}

export function classify(scale: GradingScale, average: number): string | undefined {
  const lower = scale.kind === "letter" && scale.lowerIsBetter;
  return scale.classes?.find((c) => (lower ? average <= c.at : average >= c.at))?.label;
}

/** True when the scale needs no separate US figures because it already is one. */
export const isUsNative = (scale: GradingScale) =>
  scale.kind === "letter" && scale.usIsNative === true;

/** China's methods give 4.0 points of their own rather than US letter grades. */
export const isOwnFourPoint = (scale: GradingScale) =>
  scale.kind === "score" && !scale.approximate;

const US_LETTERS: [number, string][] = [
  [4.0, "A"], [3.7, "A-"], [3.3, "B+"], [3.0, "B"], [2.7, "B-"], [2.3, "C+"],
  [2.0, "C"], [1.7, "C-"], [1.3, "D+"], [1.0, "D"], [0.7, "D-"], [0, "F"],
];

/** "B+ (3.3)" for a US point value, or the number alone between letters. */
export function usGradeLabel(points: number): string {
  const letter = US_LETTERS.find(([p]) => Math.abs(p - points) < 0.001)?.[1];
  return letter ? `${letter} (${points.toFixed(1)})` : points.toFixed(2);
}

export interface ScaleRow {
  grade?: string;
  marks?: string;
  description?: string;
  /** Points on the scale's own system, for letter scales. */
  points?: number;
  us: number;
}

/** Every grade on the scale, for the "View all" table. */
export function scaleRows(scale: GradingScale): ScaleRow[] {
  if (scale.kind === "letter") {
    return scale.grades.map((x) => ({
      grade: x.grade,
      marks: x.range,
      description: x.description,
      points: x.points,
      us: x.us,
    }));
  }
  return scale.bands.map((b, i) => ({
    marks: i === 0 ? `${b.min}–100` : `${b.min}–${scale.bands[i - 1].min - 1}`,
    description: b.label,
    us: b.us,
  }));
}

/** What the transcript parser needs to know about the selected scale. */
export function markSpec(scale: GradingScale): MarkSpec {
  const numeric = scale.kind === "score" || scale.grades.every((x) => NUMERIC.test(x.grade));
  return {
    kind: numeric ? "number" : "letter",
    toGrade: (printed) => matchGrade(scale, printed),
    pointsOf: (grade) => nativePoints(scale, grade),
    maxUnits: scale.maxUnits,
  };
}
