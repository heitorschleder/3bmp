import { useEffect, useState } from "preact/hooks";

export interface Stats {
  size: string;
  fps: number;
  mbps: number;
  codec: string;
  hardware: boolean | null;
  engine: string;
  rtt: number | null;
  limited: string;
}

const LIMITS: Record<string, string> = { cpu: "processador", bandwidth: "internet", other: "outro motivo" };
const EVERY = 2000;

/** Só consulta o WebRTC enquanto o painel está visível. */
export function useStats(pc: () => RTCPeerConnection | null | undefined, on: boolean): Stats | null {
  const [stats, set] = useState<Stats | null>(null);
  useEffect(() => {
    if (!on) return set(null);
    let last: { bytes: number; time: number; pc: RTCPeerConnection } | null = null;
    let stopped = false;
    const read = async () => {
      const conn = pc();
      if (!conn || conn.connectionState !== "connected") return set(null);
      const report = await conn.getStats();
      if (stopped) return;
      const rows: any[] = [...(report as unknown as Map<string, any>).values()];
      const videos = rows.filter((r) => (r.type === "inbound-rtp" || r.type === "outbound-rtp") && r.kind === "video");
      const v = videos.sort((a, b) => (b.frameWidth ?? 0) - (a.frameWidth ?? 0))[0];
      if (!v) return set(null);
      const bytes = videos.reduce((n, r) => n + (r.bytesReceived ?? r.bytesSent ?? 0), 0);
      const seconds = last?.pc === conn ? (v.timestamp - last.time) / 1000 : 0;
      const mbps = seconds > 0 ? Math.max(0, ((bytes - last!.bytes) * 8) / seconds / 1e6) : 0;
      last = { bytes, time: v.timestamp, pc: conn };
      const pair = rows.find((r) => r.type === "candidate-pair" && r.nominated && r.state === "succeeded");
      set({
        size: v.frameWidth ? `${v.frameWidth}×${v.frameHeight}` : "",
        fps: Math.round(v.framesPerSecond ?? 0),
        mbps,
        codec: rows.find((r) => r.id === v.codecId)?.mimeType?.replace("video/", "") ?? "",
        hardware: v.powerEfficientEncoder ?? v.powerEfficientDecoder ?? null,
        engine: v.encoderImplementation ?? v.decoderImplementation ?? "",
        rtt: pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null,
        limited: LIMITS[v.qualityLimitationReason] ?? "",
      });
    };
    void read();
    const timer = setInterval(() => void read(), EVERY);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [on]);
  return stats;
}
