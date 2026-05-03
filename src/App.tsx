import { AudioLines, Info, Lock, Radio, Shield, TowerControl } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import {
  fetchTrafficLiveCalls,
  fetchTrafficSummary,
} from "./api/emberlogApi";
import type { TrafficDecodeSite, TrafficLiveCall } from "./types/traffic";

type RecentCall = TrafficLiveCall & {
  isActive: boolean;
  lastSeenAt: string;
  endedAt: string | null;
};

type PollState = "loading" | "live" | "error";

type SystemCard = {
  key: string;
  sysName: string;
  group: string;
  decodeRatePct: number;
  liveCount: number;
  status: string;
  siteCount: number;
};

const POLL_INTERVAL_MS = 5000;
const RECENT_CALL_LIMIT = 80;

function toLocalDisplay(iso: string | null) {
  if (!iso) return "Unknown";

  const d = new Date(iso);
  if (Number.isNaN(d.valueOf())) return "Unknown";

  const date = d.toLocaleDateString(undefined, {
    month: "short",
    day: "2-digit",
  });
  const time = d.toLocaleTimeString(undefined, {
    hour12: true,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${date} ${time}`;
}

function formatElapsed(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function formatFrequency(freqMhz: number | null) {
  if (freqMhz === null) return "Unknown";
  return `${freqMhz.toFixed(4)} MHz`;
}

function formatPercent(value: number) {
  return `${Math.round(value * 10) / 10}%`;
}

function formatRawDecodeRate(value: number) {
  return (Math.round((value / 2.5) * 10) / 10).toString();
}

function averageDecodeRate(sites: TrafficDecodeSite[]) {
  if (sites.length === 0) return 0;
  const total = sites.reduce((sum, site) => sum + site.decode_rate_pct, 0);
  return total / sites.length;
}

function isRecorded(call: TrafficLiveCall | RecentCall) {
  return typeof call.rec_num === "number" && call.rec_num >= 0;
}

function matchesSearch(call: RecentCall, search: string) {
  const normalized = search.trim().toLowerCase();
  if (!normalized) return true;

  return [
    call.sys_name,
    call.group,
    call.talkgroup,
    call.description,
    call.category,
    call.tag,
    call.talkgroup_id?.toString(),
  ].some((value) => (value ?? "").toLowerCase().includes(normalized));
}

function sortRecentCalls(a: RecentCall, b: RecentCall) {
  if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;

  if (a.isActive && b.isActive) {
    const startedCompare =
      new Date(b.started_at ?? 0).valueOf() - new Date(a.started_at ?? 0).valueOf();
    if (startedCompare !== 0) return startedCompare;

    return b.elapsed_s - a.elapsed_s;
  }

  return new Date(b.lastSeenAt).valueOf() - new Date(a.lastSeenAt).valueOf();
}

function mergeRecentCalls(prev: RecentCall[], liveCalls: TrafficLiveCall[], snapshotAt: string) {
  const nextById = new Map<string, RecentCall>();

  liveCalls.forEach((call) => {
    const previous = prev.find((item) => item.id === call.id);
    nextById.set(call.id, {
      ...call,
      isActive: true,
      lastSeenAt: snapshotAt,
      endedAt: null,
      started_at: call.started_at ?? previous?.started_at ?? snapshotAt,
    });
  });

  prev.forEach((call) => {
    if (nextById.has(call.id)) return;

    nextById.set(call.id, {
      ...call,
      isActive: false,
      lastSeenAt: snapshotAt,
      endedAt: call.endedAt ?? snapshotAt,
    });
  });

  return Array.from(nextById.values()).sort(sortRecentCalls).slice(0, RECENT_CALL_LIMIT);
}

function Pill({ children }: { children: React.ReactNode }) {
  return <span className="pill">{children}</span>;
}

export default function EmberlogApp() {
  const [search, setSearch] = useState("");
  const [selectedSystem, setSelectedSystem] = useState<string | null>(null);
  const [hideEncrypted, setHideEncrypted] = useState(false);
  const [pollState, setPollState] = useState<PollState>("loading");
  const [systems, setSystems] = useState<TrafficDecodeSite[]>([]);
  const [liveCalls, setLiveCalls] = useState<TrafficLiveCall[]>([]);
  const [recentCalls, setRecentCalls] = useState<RecentCall[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (!cancelled) {
        setPollState((current: PollState) => (current === "loading" ? "loading" : current));
      }

      try {
        const [summary, live] = await Promise.all([
          fetchTrafficSummary(),
          fetchTrafficLiveCalls(),
        ]);

        if (cancelled) return;

        const snapshotAt = live.updated_at ?? new Date().toISOString();

        setSystems(summary.payload.decode_sites);
        setLiveCalls(live.calls);
        setUpdatedAt(snapshotAt);
        setRecentCalls((prev: RecentCall[]) => mergeRecentCalls(prev, live.calls, snapshotAt));
        setPollState("live");
        setError(null);
      } catch (err) {
        if (cancelled) return;

        console.error("Failed to fetch traffic dashboard data", err);
        setPollState("error");
        setError("Failed to load traffic data. Retrying automatically.");
      }
    };

    void load();
    const timer = window.setInterval(() => {
      void load();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const systemCards = useMemo<SystemCard[]>(() => {
    const liveCounts = liveCalls.reduce<Map<string, number>>(
      (counts, call: TrafficLiveCall) => {
      counts.set(call.sys_name, (counts.get(call.sys_name) ?? 0) + 1);
      return counts;
      },
      new Map()
    );

    const siteMap = systems.reduce<Map<string, TrafficDecodeSite[]>>(
      (grouped, site: TrafficDecodeSite) => {
        const next = grouped.get(site.sys_name) ?? [];
        next.push(site);
        grouped.set(site.sys_name, next);
        return grouped;
      },
      new Map()
    );

    liveCounts.forEach((_, sysName) => {
      if (!siteMap.has(sysName)) {
        siteMap.set(sysName, []);
      }
    });

    const rows: SystemCard[] = Array.from(siteMap.entries()).map(([sysName, sites]) => ({
      key: sysName,
      sysName,
      group: sites[0]?.group ?? "Unknown",
      decodeRatePct: averageDecodeRate(sites),
      liveCount: liveCounts.get(sysName) ?? 0,
      status: sites.some((site) => site.status === "ok") ? "ok" : sites[0]?.status ?? "unknown",
      siteCount: sites.length,
    }));

    rows.sort((a: SystemCard, b: SystemCard) => {
      if (a.liveCount !== b.liveCount) return b.liveCount - a.liveCount;
      return a.sysName.localeCompare(b.sysName);
    });

    return rows;
  }, [liveCalls, systems]);

  const selectedSystemSummary = useMemo(
    () => systemCards.find((card) => card.sysName === selectedSystem) ?? null,
    [selectedSystem, systemCards]
  );

  const visibleCalls = useMemo(() => {
    return recentCalls
      .filter((call: RecentCall) => (selectedSystem ? call.sys_name === selectedSystem : true))
      .filter((call: RecentCall) => (hideEncrypted ? !call.encrypted : true))
      .filter((call: RecentCall) => matchesSearch(call, search));
  }, [hideEncrypted, recentCalls, search, selectedSystem]);

  return (
    <div className="min-h-screen bg-surface text-primary-text">
      <header className="sticky top-0 z-20 backdrop-blur bg-engine">
        <div className="mx-auto max-w-7xl px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="h-9 w-15 rounded-2xl text-white grid place-items-center shadow">
                <AudioLines className="h-10 w-15 bg-safety rounded-2xl" />
              </div>
              <div>
                <div className="font-bold tracking-wide text-2xl text-white">Emberlog</div>
                <div className="text-xs text-white/75">Traffic monitor</div>
              </div>
            </div>
            <div className="flex-1" />
            <div className="hidden md:flex items-center gap-3 text-xs text-white/80">
              <Shield className="h-4 w-4" />
              <span>Status: {pollState}</span>
              <span>Updated: {toLocalDisplay(updatedAt)}</span>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">
        <section className="grid gap-3 md:grid-cols-[1fr_auto_auto]">
          <input
            value={search}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
            placeholder="Search talkgroup, category, tag, or system"
            className="input-ember w-full px-4"
          />
          <label className="inline-flex items-center gap-2 rounded-xl bg-white/10 border border-white/20 px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={hideEncrypted}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                setHideEncrypted(event.target.checked)
              }
            />
            Hide encrypted
          </label>
          <button
            className="inline-flex items-center justify-center rounded-xl border border-white/20 px-4 py-2 text-sm disabled:opacity-50"
            onClick={() => {
              setSelectedSystem(null);
              setSearch("");
              setHideEncrypted(false);
            }}
            disabled={!selectedSystem && !search && !hideEncrypted}
          >
            Clear filters
          </button>
        </section>

        {error && (
          <div className="rounded-xl border border-red-400/40 bg-red-900/30 px-4 py-3 text-sm text-red-100">
            {error}
          </div>
        )}

        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {systemCards.map((card) => {
            const selected = selectedSystem === card.sysName;

            return (
              <button
                key={card.key}
                type="button"
                onClick={() =>
                  setSelectedSystem((current: string | null) =>
                    current === card.sysName ? null : card.sysName
                  )
                }
                className={`card-surface p-4 text-left transition hover:-translate-y-0.5 ${
                  selected ? "ring-2 ring-[--color-safety]" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs uppercase tracking-[0.2em] text-muted">
                      {card.group}
                    </div>
                    <div className="text-lg font-semibold">{card.sysName}</div>
                  </div>
                  <Pill>{card.status}</Pill>
                </div>
                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <div className="text-3xl font-bold text-[--color-engine]">
                      {selected
                        ? formatRawDecodeRate(card.decodeRatePct)
                        : formatPercent(card.decodeRatePct)}
                    </div>
                    <div className="text-xs text-muted">
                      {selected ? "raw decode rate" : "decode rate"}
                    </div>
                  </div>
                  <div className="text-right text-sm text-muted">
                    <div className="text-lg font-semibold text-body">{card.liveCount}</div>
                    <div>active calls</div>
                    <div>{card.siteCount} site{card.siteCount === 1 ? "" : "s"}</div>
                  </div>
                </div>
              </button>
            );
          })}
        </section>

        <section className="card-surface overflow-hidden">
          <div className="border-b border-border bg-alt/40 px-4 py-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="font-semibold text-body">Recent Calls</div>
              <div className="text-sm text-muted">
                {selectedSystemSummary
                  ? `${selectedSystemSummary.sysName} selected`
                  : "All systems"}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              <span>{visibleCalls.length} visible</span>
              <span>{liveCalls.length} active now</span>
              {selectedSystemSummary && <span>{selectedSystemSummary.liveCount} on system</span>}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-black/5">
                <tr>
                  <th className="text-left px-4 py-2">State</th>
                  <th className="text-left px-4 py-2">Started</th>
                  <th className="text-left px-4 py-2">System</th>
                  <th className="text-left px-4 py-2">Talkgroup</th>
                  <th className="text-left px-4 py-2">Details</th>
                  <th className="text-left px-4 py-2">RF</th>
                  <th className="text-right px-4 py-2">Info</th>
                </tr>
              </thead>
              <tbody>
                {visibleCalls.map((call) => (
                  <tr key={call.id} className={`hover:bg-black/5 ${call.isActive ? "bg-orange-50/70" : ""}`}>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full ${
                            call.isActive ? "bg-[--color-safety]" : "bg-[--color-muted]"
                          }`}
                        />
                        <span className="font-medium">{call.isActive ? "Live" : "Ended"}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div>{toLocalDisplay(call.started_at)}</div>
                      <div className="text-xs text-muted">{formatElapsed(call.elapsed_s)}</div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSystem((current: string | null) =>
                            current === call.sys_name ? null : call.sys_name
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2 py-1 font-medium hover:bg-[--color-brass]/20"
                      >
                        <TowerControl className="h-4 w-4" />
                        {call.sys_name}
                      </button>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {call.talkgroup ?? call.talkgroup_id ?? "Unknown talkgroup"}
                        </span>
                        {call.encrypted && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-black/5 px-2 py-0.5 text-xs font-medium"
                            title="Encrypted talkgroup"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            ENC
                          </span>
                        )}
                        {isRecorded(call) && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800"
                            title={`Recorded by ${call.recorder_id ?? "unknown recorder"}`}
                          >
                            <Radio className="h-3.5 w-3.5" />
                            REC
                          </span>
                        )}
                        {call.emergency && <Pill>Emergency</Pill>}
                        {call.phase2_tdma && (
                          <Pill>TDMA{call.tdma_slot !== null ? ` ${call.tdma_slot}` : ""}</Pill>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="font-medium">{call.description ?? "No description"}</div>
                      <div className="text-xs text-muted">
                        {[call.category, call.tag].filter(Boolean).join(" • ") || "No category"}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div>{formatFrequency(call.freq_mhz)}</div>
                      <div className="text-xs text-muted">
                        SRC {call.src_num ?? "?"} • REC {call.rec_num ?? "?"}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <div className="inline-flex items-center gap-1 text-xs text-muted">
                        <Info className="h-4 w-4" />
                        <span>{call.group}</span>
                      </div>
                    </td>
                  </tr>
                ))}

                {visibleCalls.length === 0 && pollState !== "loading" && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-white/60">
                      No calls match the current filters.
                    </td>
                  </tr>
                )}

                {visibleCalls.length === 0 && pollState === "loading" && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-white/60">
                      Loading traffic dashboard…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="text-xs text-white/70 text-center py-6">
          Talkgroups marked with <Lock className="inline h-3.5 w-3.5" /> are encrypted. Calls
          marked with <Radio className="inline h-3.5 w-3.5" /> are the site instance currently
          being recorded.
        </footer>
      </main>
    </div>
  );
}
