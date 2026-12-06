"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardPaste, Loader2, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { ToolPanel, Field, Stat, ErrorNote } from "@/components/tools/tool-ui";
import { FileDrop } from "@/components/tools/file-drop";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { describePdfError } from "@/lib/pdfjs";
import { isPdf, parseTranscript, readTranscriptLines } from "@/lib/transcript";
import {
  COUNTRIES,
  DEFAULT_SCALE_ID,
  SCALES,
  averageRange,
  classify,
  isOwnFourPoint,
  isUsNative,
  markSpec,
  matchGrade,
  nativePoints,
  scaleById,
  scaleRows,
  usGradeLabel,
  usPoints,
  type GradingScale,
  type LetterGrade,
} from "@/lib/grading-scales";

/*
 * Grade points differ by country and institution, so the scale is explicit
 * rather than assumed. The scales themselves, and how each converts to the US
 * 4.0 scale, live in lib/grading-scales.
 */

interface Course {
  id: number;
  name: string;
  units: string;
  /** A grade from the scale, or a mark out of 100 on percentage scales. */
  grade: string;
}

let nextId = 1;
const blank = (grade = ""): Course => ({
  id: nextId++,
  name: "",
  units: "3",
  grade,
});

/** Numeric grades (Germany's 1.3) need no points beside them. */
const gradeLabel = (g: LetterGrade) =>
  String(g.points) === String(Number(g.grade)) ? g.grade : `${g.grade} (${g.points})`;

/** A course's converted grade: China's own 4.0 points, or a US letter. */
const convertedLabel = (scale: GradingScale, points: number) =>
  isOwnFourPoint(scale) ? points.toFixed(1) : usGradeLabel(points);

/** "the United States", but "Nigeria". */
const countryInSentence = (country: string) =>
  /^United /.test(country) ? `the ${country}` : country;

/** Every grade on the scale, opened from "View all" beside the picker. */
function ScaleDialog({ scale, onClose }: { scale: GradingScale; onClose: () => void }) {
  useBodyScrollLock(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rows = scaleRows(scale);
  const has = {
    grade: rows.some((r) => r.grade),
    marks: rows.some((r) => r.marks),
    description: rows.some((r) => r.description),
    points: rows.some((r) => r.points !== undefined),
  };
  const showUs = !isUsNative(scale);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-16 sm:px-4 sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gpa-scale-title"
    >
      <button
        type="button"
        aria-label="Close grading scale"
        className="absolute inset-0 cursor-default bg-foreground/25 backdrop-blur-sm dark:bg-black/60"
        onClick={onClose}
      />

      <div className="relative flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 id="gpa-scale-title" className="font-bold text-foreground">
              {scale.country}: {scale.name}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{scale.detail}</p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Close grading scale" onClick={onClose} autoFocus>
            <X />
          </Button>
        </div>

        <div className="overflow-y-auto p-4">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr>
                {has.grade && <th className="py-1 pr-3 font-medium">Grade</th>}
                {has.marks && <th className="py-1 pr-3 font-medium">Marks</th>}
                {has.description && <th className="py-1 pr-3 font-medium">Description</th>}
                {has.points && <th className="py-1 pr-3 font-medium">Points</th>}
                {showUs && (
                  <th className="py-1 font-medium">
                    {isOwnFourPoint(scale) ? "4.0 points" : "US grade"}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="text-foreground">
              {rows.map((r, i) => (
                <tr key={r.grade ?? r.marks ?? i} className="border-t border-border">
                  {has.grade && <td className="py-1.5 pr-3 font-semibold">{r.grade}</td>}
                  {has.marks && (
                    <td className="py-1.5 pr-3 text-muted-foreground">{r.marks ?? "—"}</td>
                  )}
                  {has.description && <td className="py-1.5 pr-3">{r.description ?? "—"}</td>}
                  {has.points && <td className="py-1.5 pr-3">{r.points}</td>}
                  {showUs && <td className="py-1.5">{convertedLabel(scale, r.us)}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          {showUs && !isOwnFourPoint(scale) && (
            <p className="mt-3 text-xs text-muted-foreground">
              There is no official conversion between countries. Universities
              and credential evaluators such as WES use their own tables, so
              treat the US grade as a guide.
            </p>
          )}
          {scale.note && <p className="mt-2 text-xs text-muted-foreground">{scale.note}</p>}
        </div>
      </div>
    </div>
  );
}

export default function GpaCalculator() {
  const [scaleId, setScaleId] = useState(DEFAULT_SCALE_ID);
  const scale = scaleById(scaleId);
  const isScore = scale.kind === "score";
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
    offScale: number;
  } | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasted, setPasted] = useState("");
  const [showScale, setShowScale] = useState(false);

  const scaleName = `the ${scale.name} scale for ${countryInSentence(scale.country)}`;
  const showUs = !isUsNative(scale);
  const averageLabel = scale.averageLabel;
  /* "GPA" stays as is mid-sentence; "Average mark" becomes "average mark". */
  const averageInSentence = /^[A-Z]+$/.test(averageLabel) ? averageLabel : averageLabel.toLowerCase();

  const switchScale = (id: string) => {
    const next = scaleById(id);
    setScaleId(id);
    /* Keep grades the new scale shares (B+ becomes B); clear the rest rather
       than guess. The previous standing was on the old scale, so it goes too. */
    setCourses((list) => list.map((c) => ({ ...c, grade: matchGrade(next, c.grade) ?? "" })));
    setPreviousGpa("");
    setImported(null);
    setImportError("");
  };

  const result = useMemo(() => {
    let native = 0;
    let us = 0;
    let units = 0;
    let counted = 0;

    for (const c of courses) {
      const u = Number(c.units);
      if (!Number.isFinite(u) || u <= 0) continue;
      const n = nativePoints(scale, c.grade);
      const p = usPoints(scale, c.grade);
      if (n === undefined || p === undefined) continue;
      native += n * u;
      us += p * u;
      units += u;
      counted++;
    }

    if (units === 0) return null;
    const average = native / units;

    /* Optional cumulative: fold in a previous average weighted by its units. */
    const pg = Number(previousGpa);
    const pu = Number(previousUnits);
    let cumulative: number | null = null;
    if (Number.isFinite(pg) && Number.isFinite(pu) && pu > 0 && previousGpa !== "") {
      const [lo, hi] = averageRange(scale);
      if (pg < lo || pg > hi) {
        return { error: `A previous ${averageInSentence} must be between ${lo} and ${hi}.` };
      }
      cumulative = (pg * pu + native) / (pu + units);
    }

    return {
      average,
      cumulative,
      usGpa: us / units,
      units,
      points: native,
      counted,
      cls: classify(scale, cumulative ?? average),
    };
  }, [courses, scale, averageInSentence, previousGpa, previousUnits]);

  const hasError = result != null && "error" in result;
  const fmt = (v: number) => (isScore ? v.toFixed(1) : v.toFixed(2));
  const outOf = isScore
    ? " / 100"
    : scale.kind === "letter" && !scale.lowerIsBetter
      ? ` / ${scale.max.toFixed(2)}`
      : "";

  const converted = (grade: string) => {
    const p = usPoints(scale, grade);
    return p === undefined ? "—" : convertedLabel(scale, p);
  };

  const update = (id: number, patch: Partial<Course>) =>
    setCourses((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const applyTranscript = (lines: string[], source: string) => {
    const found = parseTranscript(lines, markSpec(scale));

    if (found.courses.length === 0) {
      setImportError(
        found.offScale > 0
          ? `The grades in ${source} don’t match ${scaleName}. Choose the right country and grading scale above, then try again.`
          : `No courses could be read from ${source}. Each course row needs its credit units and its grade or mark. You can still enter your courses by hand below.`
      );
      return;
    }
    setCourses(
      found.courses.map((c) => ({ id: nextId++, name: c.name, units: String(c.units), grade: c.grade }))
    );
    setImported({
      source,
      count: found.courses.length,
      skipped: found.skipped,
      offScale: found.offScale,
    });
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

  return (
    <div className="space-y-4">
      <ToolPanel className="grid gap-4 sm:grid-cols-2">
        <Field label="Country" htmlFor="gpa-country">
          <Select
            id="gpa-country"
            value={scale.country}
            onChange={(e) => switchScale(SCALES.find((s) => s.country === e.target.value)!.id)}
          >
            {COUNTRIES.map((country) => (
              <option key={country} value={country}>
                {country}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Grading scale" htmlFor="gpa-scale" hint={scale.detail}>
          <div className="flex gap-2">
            <Select id="gpa-scale" value={scaleId} onChange={(e) => switchScale(e.target.value)}>
              {SCALES.filter((s) => s.country === scale.country).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Button variant="outline" className="shrink-0" onClick={() => setShowScale(true)}>
              View all
            </Button>
          </div>
        </Field>
      </ToolPanel>

      {showScale && <ScaleDialog scale={scale} onClose={() => setShowScale(false)} />}

      <ToolPanel className="space-y-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            Fill in from a transcript (optional)
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a PDF, photo or screenshot of your transcript and the courses
            below are filled in for you to check. Choose your country and
            grading scale first so the grades are read correctly. The file is
            read in your browser and never uploaded.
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
              {imported.source}, read on {scaleName}.
            </p>
            <p className="text-muted-foreground">
              If the transcript covers several semesters, the result is your
              cumulative average across all of them.
            </p>
            {imported.offScale > 0 && (
              <p className="text-muted-foreground">
                {imported.offScale === 1
                  ? "1 course had a grade that isn’t on this scale, so it was left out."
                  : `${imported.offScale} courses had grades that aren’t on this scale, so they were left out.`}{" "}
                If that seems wrong, check the country and grading scale above.
              </p>
            )}
            {imported.skipped > 0 && (
              <p className="text-muted-foreground">
                {imported.skipped === 1
                  ? "1 course was left out because it had no grade (such as P or W) or its units could not be read."
                  : `${imported.skipped} courses were left out because they had no grade (such as P or W) or their units could not be read.`}
              </p>
            )}
            <p className="text-muted-foreground">
              Compare every row with your transcript before relying on the result.
            </p>
          </div>
        )}
      </ToolPanel>

      <ToolPanel className="space-y-4">
        <div className="space-y-2">
          <div
            className={`hidden gap-2 px-1 text-xs font-medium text-muted-foreground sm:grid ${showUs ? "sm:grid-cols-[1fr_5rem_7rem_6rem_2.5rem]" : "sm:grid-cols-[1fr_5rem_7rem_2.5rem]"}`}
          >
            <span>Course (optional)</span>
            <span>Units</span>
            <span>{isScore ? "Mark (0–100)" : "Grade"}</span>
            {showUs && <span>{isOwnFourPoint(scale) ? "4.0 points" : "US grade"}</span>}
            <span />
          </div>

          {courses.map((c) => (
            <div
              key={c.id}
              className={`grid gap-2 sm:items-center ${showUs ? "sm:grid-cols-[1fr_5rem_7rem_6rem_2.5rem]" : "sm:grid-cols-[1fr_5rem_7rem_2.5rem]"}`}
            >
              <Input
                value={c.name}
                onChange={(e) => update(c.id, { name: e.target.value })}
                placeholder="e.g. Microeconomics"
                aria-label="Course name"
              />
              <Input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={scale.maxUnits}
                step="any"
                value={c.units}
                onChange={(e) => update(c.id, { units: e.target.value })}
                aria-label="Credit units"
              />
              {scale.kind === "letter" ? (
                <Select
                  value={c.grade}
                  onChange={(e) => update(c.id, { grade: e.target.value })}
                  aria-label="Grade"
                >
                  <option value="" disabled>
                    Grade
                  </option>
                  {scale.grades.map((g) => (
                    <option key={g.grade} value={g.grade}>
                      {gradeLabel(g)}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step="any"
                  value={c.grade}
                  onChange={(e) => update(c.id, { grade: e.target.value })}
                  placeholder="Mark"
                  aria-label="Mark out of 100"
                />
              )}
              {showUs && (
                <p className="px-1 text-sm tabular-nums text-muted-foreground">
                  <span className="sm:hidden">
                    {isOwnFourPoint(scale) ? "4.0 points: " : "US grade: "}
                  </span>
                  {converted(c.grade)}
                </p>
              )}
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

        <Button variant="outline" onClick={() => setCourses((l) => [...l, blank()])}>
          <Plus />
          Add course
        </Button>
      </ToolPanel>

      <ToolPanel className="space-y-4">
        <h2 className="text-sm font-bold text-foreground">
          Cumulative {averageInSentence} (optional)
        </h2>
        <p className="text-sm text-muted-foreground">
          Add your standing before this semester to include it in the result.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`Previous ${averageInSentence}`} htmlFor="gpa-prev">
            <Input
              id="gpa-prev"
              type="number"
              inputMode="decimal"
              step="0.01"
              value={previousGpa}
              onChange={(e) => setPreviousGpa(e.target.value)}
              placeholder={isScore ? "65" : scale.kind === "letter" && scale.lowerIsBetter ? "2.3" : (scale.max * 0.75).toFixed(2)}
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
              {result.cumulative != null ? `${averageLabel} this semester` : averageLabel}
            </p>
            <p className="mt-1 text-4xl font-extrabold tabular-nums text-foreground">
              {fmt(result.average)}
              {outOf && (
                <span className="ml-2 text-lg font-semibold text-muted-foreground">{outOf}</span>
              )}
            </p>
            {result.cumulative != null && (
              <p className="mt-3 text-lg font-bold text-foreground">
                Cumulative{" "}
                <span className="tabular-nums">{fmt(result.cumulative)}</span>
              </p>
            )}
            {result.cls && (
              <p className="mt-2 text-sm font-semibold text-brand">{result.cls}</p>
            )}

            {showUs && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="text-sm font-medium text-muted-foreground">
                  {scale.kind === "score" ? scale.gpaLabel : "US 4.0 equivalent"}
                  {(scale.kind === "letter" || scale.approximate) && " (approximate)"}
                  {result.cumulative != null && ", courses listed above"}
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                  {result.usGpa.toFixed(2)}
                  <span className="ml-2 text-base font-semibold text-muted-foreground">/ 4.00</span>
                </p>
              </div>
            )}

            {scale.note && (
              <p className="mt-3 text-xs text-muted-foreground">{scale.note}</p>
            )}
          </ToolPanel>

          <div className="grid grid-cols-2 gap-3">
            <Stat label="Total units" value={Number(result.units.toFixed(2))} />
            {isScore ? (
              <Stat label="Courses counted" value={result.counted} />
            ) : (
              /* Rounded because fractional points (3.7, 3.25…) leave float noise. */
              <Stat label="Total grade points" value={Number(result.points.toFixed(2))} />
            )}
          </div>
        </>
      )}

      {!result && (
        <p className="text-sm text-muted-foreground">
          Enter credit units and {isScore ? "marks" : "grades"} to see your result.
        </p>
      )}
    </div>
  );
}
