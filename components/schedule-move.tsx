"use client";

import { useRef, useState, type DragEvent, type PointerEvent } from "react";
import { GripVertical } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { addDays } from "@/lib/operations";
import { displayDate } from "@/lib/display-date";
import { hourLabel, installAppointments, movedInstallEnd } from "@/lib/install-calendar";

type Visit = {
  id: string; version: number; customer: string; number: string;
  date: string; install: string; installEnd?: string; scheduleCompletedOn?: string;
  serviceId?: string; service?: boolean; workType?: string;
  installerId?: string; crew?: string; time?: string; period?: string; stopNumber?: number;
};
type Move = { from: string; date: string; serviceId?: string };
type MoveOptions = {
  save?: (data: Move, job: Visit) => Promise<void>;
  daysOff: { date: string; installerId: string }[];
  day: string;
  setDay: (day: string) => void;
  dates: string[];
};
const shortDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const startOf = (v: Visit) => v.serviceId ? v.date : v.install;
const range = (start: string, end?: string | null) =>
  displayDate(start) + (end && end !== start ? " – " + displayDate(end) : "");

export function useScheduleMove({ save, daysOff, day, setDay, dates }: MoveOptions) {
  const drag = useRef<Visit | null>(null);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [hover, setHover] = useState("");
  const [visit, setVisit] = useState<Visit | null>(null);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const movable = (v: Visit) => !!save && !busy && !!(v.serviceId || !v.scheduleCompletedOn);
  const from = visit ? startOf(visit) : "";
  const oldEnd = visit?.serviceId ? from : visit?.installEnd || from;
  const end = date && visit ? movedInstallEnd(from, oldEnd, date) : "";
  const unavailable = visit?.installerId && end && daysOff.some(off =>
    off.installerId === visit.installerId &&
    installAppointments({ install: date, installEnd: end }, [off.date]).length > 0
  );
  const warning = end === null ? "Choose a weekday to start a multi-day job."
    : unavailable ? "This crew is marked not working on the selected dates. Choose another date." : "";
  function propose(v: Visit, destination: string) {
    setError("");
    setNotice("");
    setDate(destination);
    setVisit(v);
  }
  function finish(destination?: string) {
    const source = drag.current;
    drag.current = null;
    setHover("");
    if (source && destination && destination !== source.date && destination !== startOf(source)) {
      propose(source, destination);
    }
  }
  function dragProps(v: Visit) {
    if (!movable(v)) return {};
    return {
      draggable: true,
      onDragStart(e: DragEvent) {
        drag.current = v;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "Scheduled appointment");
      },
      onDragEnd: () => finish(),
    };
  }
  function target(d: string) {
    if (!save) return {};
    return {
      "data-move-date": d,
      "data-drop-active": hover === d || undefined,
      onDragOver(e: DragEvent) {
        if (!drag.current) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setHover(d);
      },
      onDragLeave(e: DragEvent) {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setHover(old => old === d ? "" : old);
      },
      onDrop(e: DragEvent) {
        if (!drag.current) return;
        e.preventDefault();
        finish(d);
      },
    };
  }
  // Capture touch only on the grip so swiping the rest of a job still scrolls the calendar.
  function touchDate(e: PointerEvent) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-move-date]")?.dataset.moveDate;
  }
  function handle(v: Visit) {
    if (!movable(v)) return null;
    return <button type="button" className="schedule-move-grip" {...dragProps(v)}
      aria-label={"Move " + v.customer + " scheduled " + displayDate(v.date)}
      title="Drag to a date or choose a new date"
      onPointerDown={e => {
        touch.current = null;
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        touch.current = { x: e.clientX, y: e.clientY, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const point = touch.current;
        if (!point || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (!point.moved && Math.hypot(e.clientX - point.x, e.clientY - point.y) < 7) return;
        point.moved = true;
        drag.current = v;
        const grid = e.currentTarget.closest(".op-calendar-grid");
        if (grid) {
          const rect = grid.getBoundingClientRect();
          if (e.clientX < rect.left + 28) grid.scrollLeft -= 14;
          if (e.clientX > rect.right - 28) grid.scrollLeft += 14;
        }
        setHover(touchDate(e) || "");
      }}
      onPointerUp={e => {
        if (touch.current?.moved) finish(touchDate(e));
      }}
      onPointerCancel={() => { if (touch.current) finish(); touch.current = null; }}
      onClick={e => {
        if (!e.detail || !touch.current?.moved) propose(v, startOf(v));
        touch.current = null;
      }}
    ><GripVertical aria-hidden size={15} />Move</button>;
  }
  async function submit() {
    if (!visit || !save || busy || !end || date === from || warning) return;
    setBusy(true);
    setError("");
    try {
      await save({ from, date, serviceId: visit.serviceId }, visit);
      setVisit(null);
      if (!dates.includes(date)) setDay(date);
      setNotice(visit.customer + " moved to " + range(date, end) + ".");
    } catch (err) {
      setError((err as Error).message || "Could not move the appointment. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const controls = save && <>
    {dates.length === 1 && <div className="schedule-day-strip" aria-label="Nearby dates">
      {Array.from({ length: 7 }, (_, i) => addDays(day, i - 1)).map(d => (
        <button type="button" key={d} {...target(d)} aria-pressed={d === day}
          aria-label={"Show " + displayDate(d)} onClick={() => setDay(d)}>
          <span>{shortDay.format(new Date(d + "T12:00Z"))}</span>
          <strong>{displayDate(d).slice(0, 5)}</strong>
        </button>
      ))}
    </div>}
    {notice && <p className="schedule-move-notice" role="status">{notice}</p>}
    {visit && <Dialog open onOpenChange={open => { if (!open && !busy) setVisit(null); }}>
      <DialogContent className="schedule-move-dialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Move appointment</DialogTitle>
          <DialogDescription>{visit.customer} · CID #{visit.number}</DialogDescription>
        </DialogHeader>
        <div className="schedule-move-summary">
          <strong>{visit.workType === "Completion" ? "Completion" : visit.service ? "Service" : "Installation"} · {visit.crew || "Unassigned"}</strong>
          <span>{range(from, oldEnd)} · {visit.time ? hourLabel(visit.time) : visit.period}
            {!visit.serviceId && " · Stop " + (visit.stopNumber || 1)}</span>
        </div>
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label>{oldEnd > from ? "New start date" : "New date"}
            <input type="date" value={date} required disabled={busy} onChange={e => {
              setError(""); setDate(e.target.value);
            }} />
          </label>
          {oldEnd > from && end && <p>New dates <strong>{range(date, end)}</strong>. Weekends are skipped.</p>}
          {(warning || error) && <p role="alert">{warning || error}</p>}
          <div>
            <button type="button" className="live-button" disabled={busy} onClick={() => setVisit(null)}>Cancel</button>
            <button type="submit" className="op-primary" disabled={busy || !end || !!warning || date === from}>
              {busy ? "Moving…" : "Move job"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>}
  </>;
  return { target, dragProps, handle, controls };
}
