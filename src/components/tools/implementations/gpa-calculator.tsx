"use client";

import { useMemo, useState } from "react";
import { ClipboardPaste, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ToolPanel, Field, Stat, ErrorNote } from "@/components/tools/tool-ui";
import { FileDrop } from "@/components/tools/file-drop";
import { describePdfError } from "@/lib/pdfjs";
import {
  gradeOnScale,
  isPdf,
  parseTranscript,
  readTranscriptLines,
} from "@/lib/transcript";

/**
 * Grade points differ by institution, so the scale is explicit rather than
 * assumed. The 5.0 scale is the common Nigerian university scheme; 4.0 is the
 * common US scheme, with plus and minus grades.
 */
const SCALES = {
  "5": {
    label: "5.0 scale (A=5)",
    grades: [
      { grade: "A", points: 5 },
      { grade: "B", points: 4 },
      { grade: "C", points: 3 },
      { grade: "D", points: 2 },
      { grade: "E", points: 1 },
      { grade: "F", points: 0 },
    ],
    classes: [
      { min: 4.5, label: "First Class" },
      { min: 3.5, label: "Second Class Upper" },
      { min: 2.4, label: "Second Class Lower" },
      { min: 1.5, label: "Third Class" },
      { min: 0, label: "Pass / Fail" },
    ],
  },
  "4": {
    label: "4.0 scale (A=4)",
    grades: [
      { grade: "A", points: 4 },
      { grade: "A-", points: 3.7 },
      { grade: "B+", points: 3.3 },
      { grade: "B", points: 3 },
      { grade: "B-", points: 2.7 },
      { grade: "C+", points: 2.3 },
      { grade: "C", points: 2 },
      { grade: "C-", points: 1.7 },
      { grade: "D+", points: 1.3 },
      { grade: "D", points: 1 },
      { grade: "D-", points: 0.7 },
      { grade: "F", points: 0 },
    ],
    classes: [
      { min: 3.7, label: "Excellent" },
      { min: 3.0, label: "Very good" },
      { min: 2.0, label: "Good" },
      { min: 1.0, label: "Pass" },
      { min: 0, label: "Fail" },
    ],
  },
} as const;

type ScaleKey = keyof typeof SCALES;

interface Course {
  id: number;
  name: string;
  units: string;
  grade: string;
}

let nextId = 1;
const blank = (grade: string): Course => ({
  id: nextId++,
  name: "",
  units: "3",
  grade,
});

export default function GpaCalculator() {
  const [scaleKey, setScaleKey] = useState<ScaleKey>("5");
  const scale = SCALES[scaleKey];
  const [courses, setCourses] = useState<Course[]>(() => [
    blank("A"),
    blank("B"),
    blank("C"),
  ]);
  const [previousGpa, setPreviousGpa] = useState("");
  const [previousUnits, setPreviousUnits] = useState("");

  /* Transcript import. `reading` holds the progress message while busy. */
  const [reading, setReading] = useState<string | null>(null);
  const [importError, setImportError] = useState("");
  const [imported, setImported] = useState<{
    source: string;
    count: number;
    skipped: number;
    detected: ScaleKey | null;
  } | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasted, setPasted] = useState("");

  const applyTranscript = (lines: string[], source: string) => {
    const found = parseTranscript(lines, SCALES);
    const detected = found.scale as ScaleKey | null;
    const target = detected ?? scaleKey;

    let skipped = found.skipped;
    const rows: Course[] = [];
    for (const c of found.courses) {
      const grade = gradeOnScale(SCALES[target], c.grade);
      if (!grade) {
        skipped++;
        continue;
      }
      rows.push({ id: nextId++, name: c.name, units: String(c.units), grade });
    }

    if (rows.length === 0) {
      setImportError(
        `No courses could be read from ${source}. Each row needs a course code, credit units and a letter grade. You can still enter your courses by hand below.`
      );
      return;
    }
    setScaleKey(target);
    setCourses(rows);
    setImported({ source, count: rows.length, skipped, detected });
  };

  const onTranscript = async (files: File[]) => {
    const file = files[0];
    setImportError("");
    setImported(null);
    setReading("Opening the file…");
    try {
      applyTranscript(await readTranscriptLines(file, setReading), file.name);
    } catch (err) {
      const name = (err as { name?: string })?.name ?? "";
      setImportError(
        isPdf(file) && /^(Password|InvalidPDF)Exception$/.test(name)
          ? describePdfError(err)
          : "That file couldn’t be read. Photos and scanned PDFs need an internet connection the first time, to load text recognition. You can also paste the transcript text instead."
      );
    } finally {
      setReading(null);
    }
  };

  const result = useMemo(() => {
    let points = 0;
    let units = 0;

    for (const c of courses) {
      const u = Number(c.units);
      if (!Number.isFinite(u) || u <= 0) continue;
      const g = scale.grades.find((x) => x.grade === c.grade);
      if (!g) continue;
      points += g.points * u;
      units += u;
    }

    if (units === 0) return null;
    const gpa = points / units;

    /* Optional CGPA: fold in a previous GPA weighted by its unit total. */
    const pg = Number(previousGpa);
    const pu = Number(previousUnits);
    let cgpa: number | null = null;
    if (Number.isFinite(pg) && Number.isFinite(pu) && pu > 0 && previousGpa !== "") {
      if (pg < 0 || pg > Number(scaleKey)) {
        return { error: `A previous GPA must be between 0 and ${scaleKey}.` };
      }
      cgpa = (pg * pu + points) / (pu + units);
    }

    const cls = scale.classes.find((c) => (cgpa ?? gpa) >= c.min)!;
    return { gpa, cgpa, units, points, cls };
  }, [courses, scale, scaleKey, previousGpa, previousUnits]);

  const hasError = result != null && "error" in result;

  const update = (id: number, patch: Partial<Course>) =>
    setCourses((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  return (
    <div className="space-y-4">
      <ToolPanel className="space-y-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            Fill in from a transcript (optional)
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a PDF, photo or screenshot of your transcript and the courses
            below are filled in for you to check. It is read in your browser and
            never uploaded.
          </p>
        </div>

        {reading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-background-subtle p-8 text-sm text-muted-foreground sm:p-10"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            {reading}
          </div>
        ) : (
          <FileDrop
            accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            extensions={[".pdf", ".png", ".jpg", ".jpeg", ".webp"]}
            mimePrefixes={["application/pdf", "image/png", "image/jpeg", "image/webp"]}
            maxBytes={25 * 1024 * 1024}
            hint="PDF, PNG, JPG or WebP. Text PDFs from your student portal read best."
            onFiles={onTranscript}
            onError={setImportError}
          />
        )}

        <Button
          variant="ghost"
          size="sm"
          disabled={reading != null}
          onClick={() => setShowPaste((s) => !s)}
          aria-expanded={showPaste}
        >
          <ClipboardPaste />
          {showPaste ? "Hide pasted text" : "Paste transcript text instead"}
        </Button>

        {showPaste && (
          <div className="space-y-2">
            <Textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={"Copy the results table from your student portal and paste it here, for example:\nCSC 101  Introduction to Computing  3  A\nMTH 101  Elementary Mathematics I  3  B"}
              aria-label="Transcript text"
              className="min-h-32 font-mono text-xs"
            />
            <Button
              variant="outline"
              disabled={!pasted.trim() || reading != null}
              onClick={() => {
                setImportError("");
                setImported(null);
                applyTranscript(pasted.split("\n"), "the pasted text");
              }}
            >
              Read courses
            </Button>
          </div>
        )}

        {importError && <ErrorNote>{importError}</ErrorNote>}

        {imported && (
          <div role="status" className="space-y-1 rounded-lg bg-brand/5 p-3 text-sm">
            <p className="font-medium text-foreground">
              Filled in {imported.count} {imported.count === 1 ? "course" : "courses"} from{" "}
              {imported.source}.
            </p>
            <p className="text-muted-foreground">
              {imported.detected
                ? `The grades match the ${SCALES[imported.detected].label}, so that scale is selected.`
                : "Check that the grading scale below matches your school."}{" "}
              If the transcript covers several semesters, the result is your CGPA
              across all of them.
            </p>
            {imported.skipped > 0 && (
              <p className="text-muted-foreground">
                {imported.skipped === 1
                  ? "1 course was left out because it had no letter grade (such as P or W) or its units could not be read."
                  : `${imported.skipped} courses were left out because they had no letter grade (such as P or W) or their units could not be read.`}
              </p>
            )}
            <p className="text-muted-foreground">
              Compare every row with your transcript before relying on the result.
            </p>
          </div>
        )}
      </ToolPanel>

      <ToolPanel className="space-y-4">
        <Field label="Grading scale" htmlFor="gpa-scale">
          <Select
            id="gpa-scale"
            value={scaleKey}
            onChange={(e) => {
              const next = e.target.value as ScaleKey;
              setScaleKey(next);
              /* Remap any grade that doesn't exist on the new scale, keeping
                 the letter when only the +/- is missing (B+ becomes B). */
              const fallback = SCALES[next].grades[0].grade;
              setCourses((list) =>
                list.map((c) => ({ ...c, grade: gradeOnScale(SCALES[next], c.grade) ?? fallback }))
              );
            }}
            className="sm:max-w-64"
          >
            {(Object.keys(SCALES) as ScaleKey[]).map((k) => (
              <option key={k} value={k}>
                {SCALES[k].label}
              </option>
            ))}
          </Select>
        </Field>

        <div className="space-y-2">
          <div className="hidden gap-2 px-1 text-xs font-medium text-muted-foreground sm:grid sm:grid-cols-[1fr_5rem_7rem_2.5rem]">
            <span>Course (optional)</span>
            <span>Units</span>
            <span>Grade</span>
            <span />
          </div>

          {courses.map((c) => (
            <div
              key={c.id}
              className="grid gap-2 sm:grid-cols-[1fr_5rem_7rem_2.5rem] sm:items-center"
            >
              <Input
                value={c.name}
                onChange={(e) => update(c.id, { name: e.target.value })}
                placeholder="e.g. Microeconomics"
                aria-label="Course name"
              />
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={12}
                value={c.units}
                onChange={(e) => update(c.id, { units: e.target.value })}
                aria-label="Credit units"
              />
              <Select
                value={c.grade}
                onChange={(e) => update(c.id, { grade: e.target.value })}
                aria-label="Grade"
              >
                {scale.grades.map((g) => (
                  <option key={g.grade} value={g.grade}>
                    {g.grade} ({g.points})
                  </option>
                ))}
              </Select>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove course"
                disabled={courses.length === 1}
                onClick={() => setCourses((l) => l.filter((x) => x.id !== c.id))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>

        <Button
          variant="outline"
          onClick={() => setCourses((l) => [...l, blank(scale.grades[0].grade)])}
        >
          <Plus />
          Add course
        </Button>
      </ToolPanel>

      <ToolPanel className="space-y-4">
        <h2 className="text-sm font-bold text-foreground">
          Cumulative GPA (optional)
        </h2>
        <p className="text-sm text-muted-foreground">
          Add your standing before this semester to get a CGPA.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Previous GPA" htmlFor="gpa-prev">
            <Input
              id="gpa-prev"
              type="number"
              inputMode="decimal"
              step="0.01"
              value={previousGpa}
              onChange={(e) => setPreviousGpa(e.target.value)}
              placeholder={scaleKey === "5" ? "3.80" : "3.20"}
            />
          </Field>
          <Field label="Previous total units" htmlFor="gpa-prevu">
            <Input
              id="gpa-prevu"
              type="number"
              inputMode="numeric"
              value={previousUnits}
              onChange={(e) => setPreviousUnits(e.target.value)}
              placeholder="48"
            />
          </Field>
        </div>
      </ToolPanel>

      {hasError && <ErrorNote>{(result as { error: string }).error}</ErrorNote>}

      {result && !("error" in result) && (
        <>
          <ToolPanel>
            <p className="text-sm font-medium text-muted-foreground">
              {result.cgpa != null ? "Semester GPA" : "Your GPA"}
            </p>
            <p className="mt-1 text-4xl font-extrabold tabular-nums text-foreground">
              {result.gpa.toFixed(2)}
              <span className="ml-2 text-lg font-semibold text-muted-foreground">
                / {scaleKey}.00
              </span>
            </p>
            {result.cgpa != null && (
              <p className="mt-3 text-lg font-bold text-foreground">
                CGPA{" "}
                <span className="tabular-nums">{result.cgpa.toFixed(2)}</span>
              </p>
            )}
            <p className="mt-2 text-sm font-semibold text-brand">{result.cls.label}</p>
          </ToolPanel>

          <div className="grid grid-cols-2 gap-3">
            <Stat label="Total units" value={result.units} />
            {/* Rounded because +/- points (3.7, 3.3…) leave float noise. */}
            <Stat label="Total grade points" value={Number(result.points.toFixed(2))} />
          </div>
        </>
      )}

      {!result && (
        <p className="text-sm text-muted-foreground">
          Enter credit units and grades to see your GPA.
        </p>
      )}
    </div>
  );
}
