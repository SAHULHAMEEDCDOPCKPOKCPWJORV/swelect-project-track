// Combined groups (e.g. Rajasthan = Station 1 + Station 2 + Station 3, 52.5 MW): the stations are separate projects in
// one site group; the group total is the capacity-weighted average of the station progress.
import type { Project } from './types';

export interface GroupTotalInfo { totalMw: number; stations: number }
export interface StationProgress { id: string; label: string; capacityMw: number; progress: number | null }
export interface GroupProgress {
  name: string;
  totalMw: number;
  stations: StationProgress[];
  /** Capacity-weighted progress of all stations; null while any station is locked or hidden for this account. */
  total: number | null;
  /** Stations this account cannot see or has not unlocked. */
  hidden: number;
}

/** Short station name: "Rajasthan - BIKANER STATION 2" → "Station 2". */
export const stationLabel = (name: string) => {
  const m = /station\s*(\d+)/i.exec(name);
  return m ? `Station ${m[1]}` : name;
};

const stationNo = (name: string) => Number(/station\s*(\d+)/i.exec(name)?.[1] ?? 999);

export function groupProgress(
  name: string,
  info: GroupTotalInfo,
  projects: Project[],
  progressOf: (id: string) => number | null | undefined,
): GroupProgress {
  const list = projects.filter((p) => p.siteGroup === name).sort((a, b) => stationNo(a.name) - stationNo(b.name) || a.name.localeCompare(b.name));
  const stations = list.map((p) => {
    const open = !(p.locked && !p.unlocked);
    const v = open ? progressOf(p.id) : null;
    return { id: p.id, label: stationLabel(p.name), capacityMw: Number(p.capacityMw) || 0, progress: v == null ? null : Number(v) };
  });
  const hidden = Math.max(0, info.stations - stations.length) + stations.filter((s) => s.progress == null).length;
  const cap = stations.reduce((t, s) => t + s.capacityMw, 0);
  const total = hidden || !stations.length
    ? null
    : Math.round((cap > 0 ? stations.reduce((t, s) => t + (s.progress ?? 0) * s.capacityMw, 0) / cap : stations.reduce((t, s) => t + (s.progress ?? 0), 0) / stations.length) * 10) / 10;
  return { name, totalMw: info.totalMw || cap, stations, total, hidden };
}
