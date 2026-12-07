import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import type { RoutePlan, Segment, Stop } from "@shared/types";
import { DRIVER_BREAK_MINUTES } from "@shared/constants";
import { formatDurationMinutes } from "@shared/timeFormat";
import { accountRepLabel, manifestRepLabel, repsOnStops } from "@shared/accountRepDirectory";
import { formatDeliveryDriver, stopListTitle } from "@shared/orderLines";
import { generateRoutePdf } from "../lib/generateRoutePdf";
import { generatePrintableHtml } from "../lib/printableHtml";
import { repForStop, useAccountReps } from "../lib/accountReps";
import ContactDisplay from "./ContactDisplay";

interface RoutePrintModalProps {
  plan: RoutePlan;
  segment: Segment;
  stops: Stop[];
  onClose: () => void;
  onDeliveryDriverChange?: (segmentId: string, name: string, phone: string) => Promise<void> | void;
}

export default function RoutePrintModal({
  plan,
  segment,
  stops,
  onClose,
  onDeliveryDriverChange,
}: RoutePrintModalProps) {
  const savedDriver = plan.deliveryDrivers?.[segment.id];
  const [driverName, setDriverName] = useState(savedDriver?.name ?? "");
  const [driverPhone, setDriverPhone] = useState(savedDriver?.phone ?? "");
  const [driverError, setDriverError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [printHtmlUrl, setPrintHtmlUrl] = useState<string | null>(null);
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [showEtas, setShowEtas] = useState(false);
  const didAutoDownload = useRef(false);

  const manifestPlan = useMemo(() => {
    const name = driverName.trim();
    const phone = driverPhone.trim();
    const deliveryDrivers = { ...(plan.deliveryDrivers ?? {}) };
    if (!name && !phone) delete deliveryDrivers[segment.id];
    else deliveryDrivers[segment.id] = { name, phone };
    return {
      ...plan,
      deliveryDrivers: Object.keys(deliveryDrivers).length > 0 ? deliveryDrivers : undefined,
    };
  }, [plan, segment.id, driverName, driverPhone]);
  const driverLine = formatDeliveryDriver(manifestPlan.deliveryDrivers?.[segment.id]);
  const { reps, ready: repsReady } = useAccountReps();
  const manifestStops = useMemo(
    () =>
      stops.map((stop) => {
        const label = repForStop(stop, reps);
        const teamMembers = label === "—" ? undefined : label;
        if ((stop.teamMembers ?? undefined) === teamMembers) return stop;
        return { ...stop, teamMembers };
      }),
    [stops, reps]
  );
  const sheetReps = repsOnStops(manifestStops);

  async function persistDriver() {
    if (!onDeliveryDriverChange) return;
    const name = driverName.trim();
    const phone = driverPhone.trim();
    const saved = plan.deliveryDrivers?.[segment.id];
    if ((saved?.name ?? "") === name && (saved?.phone ?? "") === phone) return;
    setDriverError(null);
    try {
      await onDeliveryDriverChange(segment.id, name, phone);
    } catch (e) {
      setDriverError(e instanceof Error ? e.message : "Failed to save driver");
    }
  }

  const v = segment.validation;
  const breakAfterStopId =
    v.driverBreakAfterStopId ?? plan.driverBreakAfterStop?.[segment.id];
  const breakAfterStop = breakAfterStopId
    ? stops.find((s) => s.id === breakAfterStopId)
    : undefined;

  useEffect(() => {
    if (!repsReady) return;
    let htmlUrl: string | null = null;
    let nextPdfUrl: string | null = null;

    try {
      const html = generatePrintableHtml(manifestPlan, segment, manifestStops, { includeEtas: showEtas });
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      htmlUrl = URL.createObjectURL(blob);
      setPrintHtmlUrl(htmlUrl);
    } catch (e) {
      console.error("Failed to generate printable HTML:", e);
    }

    try {
      const shouldDownload = !didAutoDownload.current;
      const res = generateRoutePdf(manifestPlan, segment, manifestStops, {
        autoDownload: shouldDownload,
        includeEtas: showEtas,
      });
      nextPdfUrl = res.blobUrl;
      if (shouldDownload) {
        didAutoDownload.current = true;
        setDownloaded(true);
      }
    } catch (err) {
      console.error("Failed to generate PDF:", err);
    }

    return () => {
      if (htmlUrl) URL.revokeObjectURL(htmlUrl);
      if (nextPdfUrl) URL.revokeObjectURL(nextPdfUrl);
    };
  }, [manifestPlan, segment, manifestStops, showEtas, repsReady]);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleDownload = () => {
    void persistDriver();
    generateRoutePdf(manifestPlan, segment, manifestStops, { autoDownload: true, includeEtas: showEtas });
    setDownloaded(true);
  };

  const handlePrint = () => {
    void persistDriver();
    try {
      const html = generatePrintableHtml(manifestPlan, segment, manifestStops, { includeEtas: showEtas });
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      setPrintHtmlUrl(url);

      const printWin = window.open(url, "_blank");
      if (printWin) {
        setPrintNotice("print-opened");
      } else {
        // Fallback if window.open was blocked
        setPrintNotice("popup-blocked");
      }
    } catch (err) {
      console.error("Error initiating print:", err);
      setPrintNotice("popup-blocked");
    }
  };

  return (
    <div className="route-print-modal-overlay" onClick={onClose}>
      <div
        className="route-print-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-modal-title"
      >
        <div className="route-print-modal__top-bar">
          <div className="route-print-modal__title-area">
            <h2 id="print-modal-title">
              Delivery Manifest — {segment.label}
            </h2>
            <span className="route-print-modal__subtitle">
              {plan.territoryName} · {segment.deliveryDate} · {v.stopCount} stops
            </span>
          </div>

          <div className="route-print-modal__actions">
            <label className="route-print-modal__eta-toggle">
              <input
                type="checkbox"
                checked={showEtas}
                onChange={(e) => setShowEtas(e.target.checked)}
              />
              Show ETAs
            </label>
            <button
              type="button"
              className="btn btn--primary btn--compact"
              onClick={handlePrint}
              title="Open print window with automatic print dialog"
            >
              🖨️ Print
            </button>

            {printHtmlUrl && (
              <a
                href={printHtmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn--secondary btn--compact"
                title="Open clean printable manifest in a new browser tab"
              >
                Open in New Tab ↗
              </a>
            )}

            <button
              type="button"
              className="btn btn--secondary btn--compact"
              onClick={handleDownload}
              title="Save a PDF file to your computer"
            >
              {downloaded ? "✓ Downloaded PDF" : "Download PDF"}
            </button>

            <button
              type="button"
              className="btn btn--secondary btn--compact route-print-modal__close-btn"
              onClick={onClose}
              aria-label="Close modal"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="route-print-modal__driver">
          <label>
            Driver name
            <input
              type="text"
              value={driverName}
              maxLength={80}
              placeholder="Name"
              onChange={(e) => setDriverName(e.target.value)}
              onBlur={() => void persistDriver()}
            />
          </label>
          <label>
            Phone
            <input
              type="tel"
              value={driverPhone}
              maxLength={40}
              placeholder="Phone number"
              onChange={(e) => setDriverPhone(e.target.value)}
              onBlur={() => void persistDriver()}
            />
          </label>
          {driverError && <p className="route-print-modal__driver-error">{driverError}</p>}
        </div>

        {printNotice === "print-opened" && (
          <div className="route-print-modal__notice route-print-modal__notice--success">
            ✓ Print window opened in a new tab. If the print prompt didn&apos;t appear automatically, click &quot;Print Manifest&quot; in the new tab.
          </div>
        )}

        {printNotice === "popup-blocked" && (
          <div className="route-print-modal__notice route-print-modal__notice--warn">
            ⚠️ Pop-up window was blocked by your browser. Please{" "}
            <a
              href={printHtmlUrl ?? "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="route-print-modal__notice-link"
            >
              click here to open the printable sheet in a new tab ↗
            </a>
          </div>
        )}

        <div className="route-print-modal__scroll-body">
          <div className="route-print-sheet__preview">
            <header className="route-print-sheet__header">
              <h1>
                F Magnotta Wines — Delivery Manifest
              </h1>
              <h2 className="route-print-sheet__segment-title">
                {plan.territoryName} — {segment.label}
              </h2>
              <p className="route-print-sheet__meta">
                Delivery {segment.deliveryDate} · {v.stopCount} stop
                {v.stopCount !== 1 ? "s" : ""} · {v.totalMiles} mi
              </p>
              {driverLine && <p className="route-print-sheet__meta route-print-sheet__driver-line">{driverLine}</p>}
              <p className="route-print-sheet__meta route-print-sheet__locked">
                {plan.status === "locked" ? "LOCKED ROUTE · " : ""}
                {v.departureTime ? `Depart: ${v.departureTime}` : ""}
                {v.completionTime ? ` · Done by: ${v.completionTime}` : ""}
                {v.totalRouteMinutes ? ` · Total time: ${formatDurationMinutes(v.totalRouteMinutes)}` : ""}
              </p>
              {sheetReps.length > 0 && (
                <ul className="route-print-sheet__reps">
                  {sheetReps.map((rep) => (
                    <li key={rep.name}>
                      <span>{accountRepLabel(rep)}</span>
                      <span>{rep.phone}</span>
                    </li>
                  ))}
                </ul>
              )}
              {breakAfterStop && (
                <p className="route-print-segment__break route-print-sheet__preview-break">
                  Driver break ({DRIVER_BREAK_MINUTES} min) after {stopListTitle(breakAfterStop)}
                </p>
              )}
            </header>

            {stops.length === 0 ? (
              <p className="route-print-segment__empty">No stops assigned to this route segment.</p>
            ) : (
              <table className="route-print-table">
                <thead>
                  <tr>
                    <th style={{ width: "32px", textAlign: "center" }}>#</th>
                    <th>Account</th>
                    <th>Address</th>
                    <th>Contact</th>
                    <th>Rep</th>
                    {showEtas && (
                      <th style={{ width: "65px", textAlign: "center" }}>ETA</th>
                    )}
                    <th>Instructions</th>
                  </tr>
                </thead>
                <tbody>
                  {manifestStops.map((stop, idx) => (
                    <Fragment key={stop.id}>
                      <tr className="route-print-stop">
                        <td style={{ textAlign: "center", fontWeight: "bold" }}>{idx + 1}</td>
                        <td style={{ fontWeight: 600 }}>{stopListTitle(stop)}</td>
                        <td className="route-print-table__address">
                          {stop.address}, {stop.city}
                        </td>
                        <td>
                          <ContactDisplay
                            contactName={stop.contactName}
                            contactPhone={stop.contactPhone}
                          />
                        </td>
                        <td>{manifestRepLabel(stop.teamMembers)}</td>
                        {showEtas && (
                          <td className="route-print-table__eta" style={{ textAlign: "center", fontWeight: "bold" }}>
                            {v.stopEtas[stop.id] ?? "—"}
                          </td>
                        )}
                        <td className="route-print-table__instructions">
                          {stop.deliveryInstructions || "—"}
                        </td>
                      </tr>
                      {breakAfterStopId === stop.id && (
                        <tr
                          className="route-print-break"
                          style={{ background: "#fef3c7", color: "#92400e", fontWeight: "bold" }}
                        >
                          <td style={{ textAlign: "center" }}>—</td>
                          <td colSpan={showEtas ? 6 : 5}>
                            *** {DRIVER_BREAK_MINUTES} MIN DRIVER BREAK ***
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
