import { describe, expect, it } from "vitest";
import { DEFAULTS, encodingLimits, orderCodecs, parseSettings, stereoOpus, voiceOpus, withStartBitrate } from "../src/client/quality.ts";

describe("encodingLimits", () => {
  const s = { ...DEFAULTS, preset: "1080p60" as const };
  it("usa a qualidade cheia quando alguém assiste", () => {
    expect(encodingLimits("f", s, new Set(["f"]))).toEqual({
      active: true, maxBitrate: 6_000_000, maxFramerate: 60, scaleResolutionDownBy: 1,
    });
  });
  it("economiza sem espectadores, mas continua ativa para o SFU não descartar a track", () => {
    const idle = encodingLimits("f", s, new Set());
    expect(idle.active).toBe(true);
    expect(idle.maxFramerate).toBe(1);
    expect(idle.maxBitrate).toBeLessThanOrEqual(50_000);
  });
  it("só codifica a versão leve quando alguém a escolheu", () => {
    expect(encodingLimits("h", s, new Set(["f"])).active).toBe(false);
    expect(encodingLimits("h", s, new Set(["h"])).active).toBe(true);
  });
});

describe("orderCodecs", () => {
  const codecs = [
    { mimeType: "video/VP8" },
    { mimeType: "video/rtx" },
    { mimeType: "video/H264", sdpFmtpLine: "level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=640034" },
    { mimeType: "video/H264", sdpFmtpLine: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f" },
    { mimeType: "video/H264", sdpFmtpLine: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640034" },
    { mimeType: "video/VP9", sdpFmtpLine: "profile-id=2" },
    { mimeType: "video/VP9", sdpFmtpLine: "profile-id=0" },
  ];
  it("prefere o H.264 Constrained Baseline com packetization-mode=1, sem perder nenhum codec", () => {
    const out = orderCodecs(codecs, "H264");
    expect(out.slice(0, 3)).toEqual([codecs[3], codecs[4], codecs[2]]);
    expect(out).toHaveLength(codecs.length);
  });
  it("prefere o perfil 0 do VP9", () => {
    expect(orderCodecs(codecs, "VP9")[0]).toBe(codecs[6]);
  });
});

describe("stereoOpus", () => {
  const base = "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n";
  it("acrescenta stereo ao fmtp existente", () => {
    expect(stereoOpus(`${base}a=fmtp:111 minptime=10;useinbandfec=1\r\n`))
      .toContain("a=fmtp:111 minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1\r\n");
  });
  it("cria o fmtp quando falta", () => {
    expect(stereoOpus(base)).toBe(`${base}a=fmtp:111 stereo=1;sprop-stereo=1\r\n`);
  });
  it("não duplica nem toca em SDP sem opus", () => {
    const once = stereoOpus(`${base}a=fmtp:111 stereo=1\r\n`);
    expect(once).toBe(`${base}a=fmtp:111 stereo=1;sprop-stereo=1\r\n`);
    expect(stereoOpus(once)).toBe(once);
    expect(stereoOpus("v=0\r\n")).toBe("v=0\r\n");
  });
});

it("parseSettings ignora valores inválidos", () => {
  expect(parseSettings("{")).toEqual(DEFAULTS);
  expect(parseSettings("null")).toEqual(DEFAULTS);
  expect(parseSettings('{"preset":"8k","codec":"x"}')).toEqual(DEFAULTS);
});

it("withStartBitrate só mexe nos codecs de vídeo", () => {
  const sdp = "v=0\r\nm=audio 9 X 111\r\na=fmtp:111 minptime=10\r\nm=video 9 X 96 97\r\na=fmtp:96 profile-id=0\r\na=fmtp:97 apt=96\r\n";
  expect(withStartBitrate(sdp, DEFAULTS)).toBe(sdp.replace("profile-id=0", "profile-id=0;x-google-start-bitrate=2500"));
});

describe("voiceOpus", () => {
  it("liga o DTX e limita a taxa, mantendo os parâmetros existentes", () => {
    const sdp = "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n";
    expect(voiceOpus(sdp)).toContain("a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=40000\r\n");
  });
});
