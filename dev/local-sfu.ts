/**
 * SFU mínimo em Node que imita os endpoints da Cloudflare Realtime usados pelo
 * projeto. Serve só para desenvolvimento e testes: roda sem conta e offline,
 * mas não tem a performance nem o controle de banda do SFU de verdade.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  MediaStreamTrack, RTCPeerConnection, RTCRtpCodecParameters,
  useAV1, useH264, useNACK, useOPUS, usePLI, useREMB, useSdesMid, useSdesRTPStreamId,
  useTransportWideCC, useTWCC, useVP8, useVP9, type RTCRtpTransceiver,
} from "werift";

interface Published { transceiver: RTCRtpTransceiver; layers: Map<string, MediaStreamTrack> }
interface Pulled { source: Published; out: MediaStreamTrack; rid: string; current?: MediaStreamTrack; stop?: () => void }
interface Session { pc?: RTCPeerConnection; published: Map<string, Published>; pulled: Map<string, Pulled> }

const feedback = [useNACK(), usePLI(), useREMB(), useTWCC()];
const h264 = (profile: string) =>
  useH264({ rtcpFeedback: feedback, parameters: `level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profile}` });
const VIDEO = [
  h264("640034"), h264("42e01f"), useVP8({ rtcpFeedback: feedback }),
  useVP9({ rtcpFeedback: feedback }), useAV1({ rtcpFeedback: feedback }),
];
const headerExtensions = {
  video: [useSdesMid(), useSdesRTPStreamId(), useTransportWideCC()],
  audio: [useSdesMid(), useTransportWideCC()],
};

const newPc = (video: RTCRtpCodecParameters[]) =>
  new RTCPeerConnection({
    codecs: { video, audio: [useOPUS()] }, headerExtensions,
    iceServers: [], iceUseDefaultStunServer: false, bundlePolicy: "max-bundle",
  });

export async function startLocalSfu(port: number) {
  const sessions = new Map<string, Session>();

  const drop = (id: string) => {
    const s = sessions.get(id);
    sessions.delete(id);
    s?.pulled.forEach((p) => p.stop?.());
    void s?.pc?.close();
  };

  const attach = (id: string, s: Session, pc: RTCPeerConnection) => {
    s.pc = pc;
    pc.connectionStateChange.subscribe((state) => {
      if (state === "closed" || state === "failed") drop(id);
    });
  };

  /** Liga a saída à camada pedida, caindo para a cheia se a outra não existir. */
  const connect = (p: Pulled) => {
    const track = p.source.layers.get(p.rid) ?? p.source.layers.get("f") ?? [...p.source.layers.values()][0];
    if (!track || track === p.current) return;
    p.stop?.();
    const first = !p.current;
    p.current = track;
    let announced = first;
    const { unSubscribe } = track.onReceiveRtp.subscribe((rtp) => {
      if (!announced) {
        announced = true;
        p.out.notifySourceChanged(rtp.header);
      }
      p.out.writeRtp(rtp.clone());
    });
    p.stop = unSubscribe;
    askKeyframe(p);
  };

  const askKeyframe = (p: Pulled) => {
    // Em simulcast o werift não preenche track.ssrc; o último pacote tem o valor.
    const ssrc = p.current?.ssrc ?? p.current?.header?.ssrc;
    if (ssrc && p.current?.kind === "video") {
      void p.source.transceiver.receiver.sendRtcpPLI(ssrc).catch(() => {});
    }
  };

  async function push(id: string, s: Session, body: any) {
    const pc = newPc(VIDEO);
    attach(id, s, pc);
    const byMid = new Map<string, Published>();
    const add = (track: MediaStreamTrack, transceiver: RTCRtpTransceiver) => {
      const pub = byMid.get(transceiver.mid!) ?? { transceiver, layers: new Map() };
      byMid.set(transceiver.mid!, pub);
      pub.layers.set(track.rid ?? "f", track);
    };
    pc.onRemoteTransceiverAdded.subscribe((t) => t.onTrack.subscribe((track) => add(track, t)));
    await pc.setRemoteDescription(body.sessionDescription);
    await pc.setLocalDescription(await pc.createAnswer());
    for (const t of body.tracks) {
      const transceiver = pc.getTransceivers().find((x) => x.mid === t.mid);
      if (!transceiver) throw new Error(`mid ${t.mid} não encontrado`);
      const pub = byMid.get(t.mid) ?? { transceiver, layers: new Map() };
      byMid.set(t.mid, pub);
      s.published.set(t.trackName, pub);
    }
    return { sessionDescription: pc.localDescription, tracks: body.tracks };
  }

  async function pull(id: string, s: Session, body: any) {
    const sources = body.tracks.map((t: any) => {
      const source = sessions.get(t.sessionId)?.published.get(t.trackName);
      if (!source) throw new Error(`Track ${t.trackName} não encontrada`);
      return { ...t, source };
    });
    const video = sources.find((t: any) => t.source.transceiver.kind === "video")?.source.transceiver.codecs[0];
    const pc = newPc(video ? [video] : VIDEO);
    attach(id, s, pc);
    const pulls = sources.map((t: any) => {
      const source: Published = t.source;
      const out = new MediaStreamTrack({ kind: source.transceiver.kind });
      const transceiver = pc.addTransceiver(out, { direction: "sendonly" });
      const p: Pulled = { source, out, rid: t.simulcast?.preferredRid ?? "f" };
      transceiver.sender.onPictureLossIndication.subscribe(() => askKeyframe(p));
      return { t, p, transceiver };
    });
    await pc.setLocalDescription(await pc.createOffer());
    for (const { p, transceiver } of pulls) s.pulled.set(transceiver.mid!, p);
    pc.connectionStateChange.subscribe((state) => {
      if (state === "connected") s.pulled.forEach(connect);
    });
    return {
      requiresImmediateRenegotiation: true,
      sessionDescription: pc.localDescription,
      tracks: pulls.map(({ t, transceiver }: any) => ({
        sessionId: t.sessionId, trackName: t.trackName, mid: transceiver.mid,
      })),
    };
  }

  async function handle(path: string, body: any) {
    const [, id, action] = path.match(/^\/v1\/apps\/[^/]+\/sessions\/([^/]+)\/?(.*)$/) ?? [];
    if (id === "new") {
      const sessionId = randomUUID();
      sessions.set(sessionId, { published: new Map(), pulled: new Map() });
      return { sessionId };
    }
    const s = id ? sessions.get(id) : undefined;
    if (!id || !s) throw new Error("Sessão não encontrada");
    switch (action) {
      case "tracks/new":
        return body.tracks[0].location === "local" ? push(id, s, body) : pull(id, s, body);
      case "renegotiate":
        await s.pc!.setRemoteDescription(body.sessionDescription);
        return {};
      case "tracks/update":
        for (const t of body.tracks) {
          const p = s.pulled.get(t.mid);
          if (!p) throw new Error(`mid ${t.mid} não encontrado`);
          p.rid = t.simulcast.preferredRid;
          // A camada pode levar um instante para começar a chegar.
          for (const ms of [0, 500, 1500]) setTimeout(() => connect(p), ms);
        }
        return { tracks: body.tracks };
      default:
        throw new Error(`Rota desconhecida: ${path}`);
    }
  }

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const reply = (status: number, data: unknown) =>
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    try {
      reply(200, await handle(req.url ?? "", raw ? JSON.parse(raw) : undefined));
    } catch (e) {
      console.error("[sfu local]", e);
      reply(400, { errorCode: "local_sfu", errorDescription: String(e instanceof Error ? e.message : e) });
    }
  });
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(port, "127.0.0.1", ok));

  return {
    close() {
      [...sessions.keys()].forEach(drop);
      server.close();
    },
  };
}
