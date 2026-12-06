"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ClipboardPaste, Loader2, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { ToolPanel, Field, Stat, ErrorNote } from "@/components/tools/tool-ui";
import { FileDrop } from "@/components/tools/file-drop";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { describePdfError } from "@/lib/pdfjs";
import { isPdf, parseTranscript, readTranscriptLines } from "@/lib/transcript";
import {
  COUNTRIES,
  averageRange,
  classify,
  isOwnFourPoint,
  isUsNative,
  markSpec,
  matchGrade,
  nativePoints,
  scaleById,
  scaleRows,
  scalesFor,
  usGradeLabel,
  usPoints,
  type GradingScale,
  type LetterGrade,
} from "@/lib/grading-scales";
import { cn } from "@/lib/utils";

/*
 * Grade points differ by country and institution, so the scale is explicit
 * rather than assumed. The scales themselves, and how each converts to the US
 * 4.0 scale, live in lib/grading-scales.
 */

interface Course {
  id: number;
  term: string;
  name: string;
  units: string;
  /** A grade from the scale, or a mark out of 100 on percentage scales. */
  grade: string;
}

const STARTING_ROWS = 5;
const MAX_ROWS_PER_ADD = 20;

let nextId = 1;
const blank = (): Course => ({ id: nextId++, term: "", name: "", units: "", grade: "" });
const blanks = (n: number) => Array.from({ length: n }, blank);

/** Numeric grades (Germany's 1.3) need no points beside them. */
const gradeLabel = (g: LetterGrade) =>
  String(g.points) === String(Number(g.grade)) ? g.grade : `${g.grade} (${g.points})`;

/** A course's converted grade: China's own 4.0 points, or a US letter. */
const convertedLabel = (scale: GradingScale, points: number) =>
  isOwnFourPoint(scale) ? points.toFixed(1) : usGradeLabel(points);

/** "the United States", but "Nigeria". */
const countryInSentence = (country: string) =>
  /^United /.test(country) ? `the ${country}` : country;

/** Weighted totals for a set of courses on the given scale. */
function summarise(scale: GradingScale, list: Course[]) {
  let native = 0;
  let us = 0;
  let units = 0;
  let counted = 0;
  for (const c of list) {
    const u = Number(c.units);
    if (c.units === "" || !Number.isFinite(u) || u <= 0) continue;
    const n = nativePoints(scale, c.grade);
    const p = usPoints(scale, c.grade);
    if (n === undefined || p === undefined) continue;
    native += n * u;
    us += p * u;
    units += u;
    counted++;
  }
  return { native, us, units, counted };
}

/** Every grade on the scale, opened from "View scale" beside the picker. */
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

/** Label on the left, control on the right, as one settings row. */
function SettingRow({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[9rem_minmax(0,26rem)] sm:items-center sm:gap-4">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-foreground">
        {label}
      </label>
      <div>{children}</div>
    </div>
  );
}

/* Desktop column layouts, written out in full so Tailwind can see them. */
const COLS_WITH_US = "sm:grid-cols-[2.25rem_8rem_minmax(0,1fr)_6rem_7rem_6.5rem_2.5rem]";
const COLS_PLAIN = "sm:grid-cols-[2.25rem_8rem_minmax(0,1fr)_6rem_7rem_2.5rem]";

/** Inputs sit flush inside table cells on desktop and keep a border on phones. */
const CELL_INPUT =
  "sm:h-11 sm:rounded-none sm:border-0 sm:bg-transparent sm:focus-visible:ring-inset";

export default function GpaCalculator() {
  /* Nothing is chosen until the person picks a country and then a scale, as
     on Scholaro. */
  const [country, setCountry] = useState<string | null>(null);
  const [scaleId, setScaleId] = useState<string | null>(null);
  const scale = scaleId ? scaleById(scaleId) : null;
  const isScore = scale?.kind === "score";
  const [showAllScales, setShowAllScales] = useState(false);
  const [convert, setConvert] = useState<"us" | "none">("us");

  const [courses, setCourses] = useState<Course[]>(() => blanks(STARTING_ROWS));
  const [rowsToAdd, setRowsToAdd] = useState("1");
  const [calculated, setCalculated] = useState(false);
  const [previousGpa, setPreviousGpa] = useState("");
  const [previousUnits, setPreviousUnits] = useState("");
  const [showScale, setShowScale] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  const [scrollToResults, setScrollToResults] = useState(0);

  /* Transcript import. `reading` holds the progress message while busy. */
  const [reading, setReading] = useState<string | null>(null);
  const [importError, setImportError] = useState("");
  const [imported, setImported] = useState<{
    source: string;
    count: number;
    skipped: number;
    offScale: number;
    terms: number;
  } | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasted, setPasted] = useState("");

  const scaleName = scale ? `the ${scale.name} scale for ${countryInSentence(scale.country)}` : "";
  const showUs = convert === "us" && scale !== null && !isUsNative(scale);
  const averageLabel = scale?.averageLabel ?? "GPA";
  /* "GPA" stays as is mid-sentence; "Average mark" becomes "average mark". */
  const averageInSentence = /^[A-Z]+$/.test(averageLabel) ? averageLabel : averageLabel.toLowerCase();

  useEffect(() => {
    if (scrollToResults) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [scrollToResults]);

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

  /* A new country empties the scale until one is picked. Grades are kept, so
     choosing a scale that shares them (A, B, C…) carries them over. */
  const switchCountry = (next: string) => {
    if (next === country) return;
    setCountry(next);
    setScaleId(null);
    setPreviousGpa("");
    setImported(null);
    setImportError("");
  };

  const result = useMemo(() => {
    if (!scale) return null;
    const all = summarise(scale, courses);
    if (all.units === 0) return null;
    const average = all.native / all.units;

    /* Optional cumulative: fold in a previous average weighted by its units. */
    const pg = Number(previousGpa);
    const pu = Number(previousUnits);
    let cumulative: number | null = null;
    if (Number.isFinite(pg) && Number.isFinite(pu) && pu > 0 && previousGpa !== "") {
      const [lo, hi] = averageRange(scale);
      if (pg < lo || pg > hi) {
        return { error: `A previous ${averageInSentence} must be between ${lo} and ${hi}.` };
      }
      cumulative = (pg * pu + all.native) / (pu + all.units);
    }

    /* One line per term, in the order the terms first appear. */
    const terms: { term: string; units: number; average: number; us: number }[] = [];
    if (courses.some((c) => c.term.trim())) {
      const order = [...new Set(courses.map((c) => c.term.trim()))];
      for (const term of order) {
        const s = summarise(scale, courses.filter((c) => c.term.trim() === term));
        if (s.units > 0) {
          terms.push({ term: term || "No term", units: s.units, average: s.native / s.units, us: s.us / s.units });
        }
      }
    }

    return {
      average,
      cumulative,
      usGpa: all.us / all.units,
      units: all.units,
      points: all.native,
      counted: all.counted,
      terms,
      cls: classify(scale, cumulative ?? average),
    };
  }, [courses, scale, averageInSentence, previousGpa, previousUnits]);

  /* Rows someone started filling in but that can't be counted yet. */
  const incomplete = scale
    ? courses.filter(
        (c) => (c.term || c.name || c.units || c.grade) && summarise(scale, [c]).counted === 0
      ).length
    : 0;

  const hasError = result != null && "error" in result;
  const fmt = (v: number) => (isScore ? v.toFixed(1) : v.toFixed(2));
  const outOf = isScore
    ? " / 100"
    : scale?.kind === "letter" && !scale.lowerIsBetter
      ? ` / ${scale.max.toFixed(2)}`
      : "";

  const converted = (grade: string) => {
    const p = scale ? usPoints(scale, grade) : undefined;
    return scale && p !== undefined ? convertedLabel(scale, p) : "—";
  };

  const update = (id: number, patch: Partial<Course>) =>
    setCourses((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const move = (from: number, to: number) =>
    setCourses((list) => {
      if (to < 0 || to >= list.length || from === to) return list;
      const next = [...list];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });

  const addRows = () => {
    const n = Math.min(MAX_ROWS_PER_ADD, Math.max(1, Math.floor(Number(rowsToAdd)) || 1));
    setCourses((list) => [...list, ...blanks(n)]);
  };

  const applyTranscript = (lines: string[], source: string) => {
    if (!scale) return;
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
      found.courses.map((c) => ({
        id: nextId++,
        term: c.term ?? "",
        name: c.name,
        units: String(c.units),
        grade: c.grade,
      }))
    );
    setImported({
      source,
      count: found.courses.length,
      skipped: found.skipped,
      offScale: found.offScale,
      terms: new Set(found.courses.map((c) => c.term).filter(Boolean)).size,
    });
    setCalculated(true);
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

  const cols = showUs ? COLS_WITH_US : COLS_PLAIN;
  const scaleOptions = country
    ? scalesFor(country, showAllScales).map((s) => ({ value: s.id, label: s.name }))
    : [];

  return (
    <div className="space-y-4">
      <ToolPanel className="space-y-5">
        <SettingRow label="Country" htmlFor="gpa-country">
          <Combobox
            id="gpa-country"
            value={country ?? ""}
            options={COUNTRIES.map((c) => ({ value: c, label: c }))}
            onChange={switchCountry}
            placeholder="Type or select a country"
          />
        </SettingRow>

        <SettingRow label="Grading scale" htmlFor="gpa-scale">
          <div className="space-y-2">
            <div role="radiogroup" aria-label="Which scales to list" className="flex gap-4 text-sm text-foreground">
              {([false, true] as const).map((all) => (
                <label key={String(all)} className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="gpa-scale-filter"
                    checked={showAllScales === all}
                    onChange={() => {
                      setShowAllScales(all);
                      /* Narrowing to Common drops a rarer scale that was chosen. */
                      if (!all && scale?.uncommon) setScaleId(null);
                    }}
                    className="accent-brand"
                  />
                  {all ? "All" : "Common"}
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <Combobox
                id="gpa-scale"
                className="min-w-0 flex-1"
                value={scaleId ?? ""}
                options={scaleOptions}
                onChange={switchScale}
                placeholder="Type or select a grading scale"
                disabled={!country}
              />
              <Button
                variant="outline"
                className="shrink-0"
                disabled={!scale}
                onClick={() => setShowScale(true)}
              >
                View scale
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {scale
                ? scale.detail
                : country
                  ? "Choose the scale your institution uses. Choose All to see rarer scales."
                  : "Choose a country first to see its grading scales."}
            </p>
          </div>
        </SettingRow>

        <SettingRow label="Convert grades" htmlFor="gpa-convert">
          <Select
            id="gpa-convert"
            value={convert}
            onChange={(e) => setConvert(e.target.value as "us" | "none")}
            className="sm:max-w-48"
          >
            <option value="us">to US</option>
            <option value="none">Don’t convert</option>
          </Select>
          {scale && isUsNative(scale) && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              This scale is already a US-style 4.0 scale, so grades stay as they are.
            </p>
          )}
        </SettingRow>
      </ToolPanel>

      {showScale && scale && <ScaleDialog scale={scale} onClose={() => setShowScale(false)} />}

      <ToolPanel className="space-y-3">
        <div>
          <h2 className="text-sm font-bold text-foreground">
            Import your transcript (optional)
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a PDF, photo or screenshot of your transcript and the table
            below is filled in for you to check, with terms where the transcript
            shows them. Choose your country and grading scale first so the grades
            are read correctly. The file is read in your browser and never uploaded.
          </p>
        </div>

        {!scale ? (
          <p className="rounded-xl border-2 border-dashed border-border bg-background-subtle p-8 text-center text-sm text-muted-foreground sm:p-10">
            Choose your country and grading scale above, then upload your transcript here.
          </p>
        ) : reading ? (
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
          disabled={reading != null || !scale}
          onClick={() => setShowPaste((s) => !s)}
          aria-expanded={showPaste}
        >
          <ClipboardPaste />
          {showPaste ? "Hide pasted text" : "Paste transcript text instead"}
        </Button>

        {showPaste && scale && (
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
            {imported.terms > 0 && (
              <p className="text-muted-foreground">
                {imported.terms === 1
                  ? "1 term was found, so the result also shows its GPA."
                  : `${imported.terms} terms were found, so the result shows a GPA for each one as well as overall.`}
              </p>
            )}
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
        <div className="space-y-3 sm:space-y-0 sm:overflow-hidden sm:rounded-lg sm:border sm:border-border">
          <div
            className={cn(
              "hidden bg-muted/60 text-xs font-medium text-muted-foreground sm:grid sm:items-end",
              cols
            )}
          >
            <span />
            <span className="border-l border-border px-3 py-2">Term</span>
            <span className="border-l border-border px-3 py-2">Course</span>
            <span className="border-l border-border px-3 py-2">Credits or hours</span>
            <span className="border-l border-border px-3 py-2">
              {isScore ? "Mark (0–100)" : "Grade"}
            </span>
            {showUs && scale && (
              <span className="border-l border-border px-3 py-2">
                {isOwnFourPoint(scale) ? "4.0 points" : "US grade"}
              </span>
            )}
            <span className="border-l border-border" />
          </div>

          {courses.map((c, index) => (
            <div
              key={c.id}
              data-row
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const from = Number(e.dataTransfer.getData("text/plain"));
                if (!Number.isNaN(from)) move(from, index);
              }}
              className={cn(
                "grid grid-cols-2 gap-2 rounded-lg border border-border p-3",
                "sm:gap-0 sm:rounded-none sm:border-0 sm:border-t sm:p-0",
                cols
              )}
            >
              <button
                type="button"
                draggable
                aria-label={`Move row ${index + 1}. Drag, or use the up and down arrow keys.`}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", String(index));
                  const row = e.currentTarget.closest("[data-row]");
                  if (row) e.dataTransfer.setDragImage(row, 16, 16);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    move(index, index + (e.key === "ArrowUp" ? -1 : 1));
                  }
                }}
                className="hidden cursor-grab items-center justify-center text-muted-foreground hover:text-foreground sm:flex"
              >
                <Menu className="h-4 w-4" />
              </button>
              <Input
                value={c.term}
                onChange={(e) => update(c.id, { term: e.target.value })}
                placeholder="Term"
                aria-label={`Term, row ${index + 1}`}
                className={cn(CELL_INPUT, "sm:border-l sm:border-border")}
              />
              <Input
                value={c.name}
                onChange={(e) => update(c.id, { name: e.target.value })}
                placeholder="Course"
                aria-label={`Course, row ${index + 1}`}
                className={cn(CELL_INPUT, "sm:border-l sm:border-border")}
              />
              <Input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={scale?.maxUnits}
                step="any"
                value={c.units}
                onChange={(e) => update(c.id, { units: e.target.value })}
                placeholder="Credits"
                aria-label={`Credits or hours, row ${index + 1}`}
                className={cn(CELL_INPUT, "sm:border-l sm:border-border")}
              />
              {!scale ? (
                <Select
                  disabled
                  value=""
                  aria-label={`Grade, row ${index + 1}. Choose a grading scale first.`}
                  className={cn(CELL_INPUT, "sm:border-l sm:border-border text-muted-foreground")}
                >
                  <option value="">Grade</option>
                </Select>
              ) : scale.kind === "letter" ? (
                <Select
                  value={c.grade}
                  onChange={(e) => update(c.id, { grade: e.target.value })}
                  aria-label={`Grade, row ${index + 1}`}
                  className={cn(CELL_INPUT, "sm:border-l sm:border-border", !c.grade && "text-muted-foreground")}
                >
                  <option value="">Grade</option>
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
                  aria-label={`Mark out of 100, row ${index + 1}`}
                  className={cn(CELL_INPUT, "sm:border-l sm:border-border")}
                />
              )}
              {showUs && scale && (
                <p className="flex items-center px-1 text-sm tabular-nums text-muted-foreground sm:border-l sm:border-border sm:px-3">
                  <span className="mr-1 sm:hidden">
                    {isOwnFourPoint(scale) ? "4.0 points:" : "US grade:"}
                  </span>
                  {converted(c.grade)}
                </p>
              )}
              <div className="col-start-2 flex items-center justify-end sm:col-start-auto sm:justify-center sm:border-l sm:border-border">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove row ${index + 1}`}
                  disabled={courses.length === 1}
                  onClick={() => setCourses((l) => l.filter((x) => x.id !== c.id))}
                >
                  <X />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <label htmlFor="gpa-add-rows">Number of rows to add</label>
          <Input
            id="gpa-add-rows"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_ROWS_PER_ADD}
            value={rowsToAdd}
            onChange={(e) => setRowsToAdd(e.target.value)}
            className="w-20"
          />
          <Button variant="outline" onClick={addRows}>
            Add
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Button
            onClick={() => {
              setCalculated(true);
              setScrollToResults((n) => n + 1);
            }}
          >
            Calculate GPA
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => setCourses((list) => list.map((c) => ({ ...c, term: "" })))}
            >
              Clear terms
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setCourses(blanks(STARTING_ROWS));
                setPreviousGpa("");
                setPreviousUnits("");
                setCalculated(false);
                setImported(null);
                setImportError("");
              }}
            >
              Clear all
            </Button>
          </div>
        </div>
      </ToolPanel>

      <ToolPanel className="space-y-4">
        <h2 className="text-sm font-bold text-foreground">
          Previous standing (optional)
        </h2>
        <p className="text-sm text-muted-foreground">
          If you don’t want to enter every earlier course, add your cumulative{" "}
          {averageInSentence} so far and the units it covers.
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
              placeholder={
                !scale || scale.kind === "score"
                  ? isScore ? "65" : ""
                  : scale.lowerIsBetter ? "2.3" : (scale.max * 0.75).toFixed(2)
              }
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

      <div ref={resultsRef} className="scroll-mt-24 space-y-4">
        {calculated && hasError && <ErrorNote>{(result as { error: string }).error}</ErrorNote>}

        {calculated && !scale && (
          <ErrorNote>Choose a country and grading scale above to calculate your GPA.</ErrorNote>
        )}

        {calculated && scale && result && !("error" in result) && (
          <>
            <ToolPanel>
              <p className="text-sm font-medium text-muted-foreground">
                {result.cumulative != null ? `${averageLabel} of the courses above` : averageLabel}
              </p>
              <p className="mt-1 text-4xl font-extrabold tabular-nums text-foreground">
                {fmt(result.average)}
                {outOf && (
                  <span className="ml-2 text-lg font-semibold text-muted-foreground">{outOf}</span>
                )}
              </p>
              {result.cumulative != null && (
                <p className="mt-3 text-lg font-bold text-foreground">
                  Cumulative with previous standing{" "}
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

            {result.terms.length > 0 && (
              <ToolPanel>
                <h2 className="mb-2 text-sm font-bold text-foreground">By term</h2>
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3 font-medium">Term</th>
                      <th className="py-1 pr-3 font-medium">Credits</th>
                      <th className="py-1 pr-3 font-medium">{averageLabel}</th>
                      {showUs && (
                        <th className="py-1 font-medium">
                          {isOwnFourPoint(scale) ? "4.0 GPA" : "US GPA"}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="text-foreground">
                    {result.terms.map((t) => (
                      <tr key={t.term} className="border-t border-border">
                        <td className="py-1.5 pr-3">{t.term}</td>
                        <td className="py-1.5 pr-3">{Number(t.units.toFixed(2))}</td>
                        <td className="py-1.5 pr-3 font-semibold">{fmt(t.average)}</td>
                        {showUs && <td className="py-1.5">{t.us.toFixed(2)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ToolPanel>
            )}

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

        {calculated && incomplete > 0 && (
          <p className="text-sm text-muted-foreground">
            {incomplete === 1
              ? "1 row was left out because it is missing its credits or its grade."
              : `${incomplete} rows were left out because they are missing their credits or their grade.`}
          </p>
        )}

        {calculated && scale && !result && (
          <p className="text-sm text-muted-foreground">
            Enter the credits and {isScore ? "mark" : "grade"} for at least one course to see your result.
          </p>
        )}
      </div>
    </div>
  );
}
