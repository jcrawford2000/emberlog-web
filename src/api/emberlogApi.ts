import { API_BASE } from "../config";
import type { Incident } from "../types/incident";
import type {
  TrafficLiveCallsResponse,
  TrafficSummaryEnvelope,
} from "../types/traffic";

export interface IncidentListResponse {
  items: Incident[];
  total: number;
  page: number;
  page_size: number;
}

export interface IncidentQueryParams {
  from_dispatched_at?: string;
  to_dispatched_at?: string;
  incident_type?: string;
  channel?: string;
  units?: string[];
  address_search?: string;
  page?: number;
  page_size?: number;
}

export interface TrafficLiveCallsParams {
  instance_id?: string;
  sys_name?: string[];
  q?: string;
  hide_encrypted?: boolean;
}

export async function fetchIncidents(
  params: IncidentQueryParams = {}
): Promise<IncidentListResponse> {
  const url = new URL("/api/v1/incidents", API_BASE);
  const searchParams = url.searchParams;

  const page = params.page ?? 1;
  const pageSize = params.page_size ?? 50;

  searchParams.set("page", String(page));
  searchParams.set("page_size", String(pageSize));

  if (params.incident_type) {
    searchParams.set("incident_type", params.incident_type);
  }

  if (params.address_search?.trim()) {
    searchParams.set("address_search", params.address_search.trim());
  }

  if (params.from_dispatched_at) {
    searchParams.set("from_dispatched_at", params.from_dispatched_at);
  }

  if (params.to_dispatched_at) {
    searchParams.set("to_dispatched_at", params.to_dispatched_at);
  }

  if (params.channel) {
    searchParams.set("channel", params.channel);
  }

  if (params.units?.length) {
    params.units.forEach((unit) => searchParams.append("units", unit));
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Failed to fetch incidents (${response.status})`);
  }

  const data = (await response.json()) as IncidentListResponse;
  if (!data?.items || !Array.isArray(data.items)) {
    throw new Error("Invalid response from incidents API");
  }

  return data;
}

export async function fetchTrafficSummary(
  instanceId = "trunk-recorder"
): Promise<TrafficSummaryEnvelope> {
  const url = new URL("/api/v1/traffic/summary", API_BASE);
  url.searchParams.set("instance_id", instanceId);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Failed to fetch traffic summary (${response.status})`);
  }

  return (await response.json()) as TrafficSummaryEnvelope;
}

export async function fetchTrafficLiveCalls(
  params: TrafficLiveCallsParams = {}
): Promise<TrafficLiveCallsResponse> {
  const url = new URL("/api/v1/traffic/live-calls", API_BASE);
  const searchParams = url.searchParams;

  searchParams.set("instance_id", params.instance_id ?? "trunk-recorder");

  if (params.q?.trim()) {
    searchParams.set("q", params.q.trim());
  }

  if (params.hide_encrypted) {
    searchParams.set("hide_encrypted", "true");
  }

  if (params.sys_name?.length) {
    params.sys_name.forEach((systemName) => searchParams.append("sys_name", systemName));
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`Failed to fetch live calls (${response.status})`);
  }

  return (await response.json()) as TrafficLiveCallsResponse;
}
