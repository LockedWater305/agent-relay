import { createHash } from "node:crypto";
import { mp3DurationMs, musicRequestSeconds } from "./musicDuration";

/**
 * Music, from ElevenLabs.
 *
 * Two things this file refuses to do:
 *
 *  1. Pretend an account-level refusal is a code bug. A free ElevenLabs plan
 *     answers 402 `paid_plan_required` for the Music API, and a scoped key
 *     answers 401 `missing_permissions` naming the scope. Both are reported as
 *     they are, with the scope and the plan named, because "music failed" tells
 *     nobody anything.
 *  2. Write the key anywhere. It comes from BZ_ELEVEN_KEY, set on the service.
 */

const COMPOSE = "https://api.elevenlabs.io/v1/music?output_format=mp3_48000_192";
const KEY = () => (process.env.BZ_ELEVEN_KEY ?? "").trim();

export type MusicResult =
  | { ok: true; bytes: Buffer; contentType: "audio/mpeg"; durationMs: number }
  | { ok: false; code: string; error: string };

function durationRequestMs(prompt: string, lengthMs?: number): number {
  return Math.round(musicRequestSeconds(prompt, lengthMs === undefined ? undefined : lengthMs / 1000) * 1000);
}

async function verifiedAudio(response: Response, requestedMs: number): Promise<MusicResult> {
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) return { ok: false, code: "empty_audio", error: "The music service returned no audio." };
  const receivedMs = response.status === 206 ? null : mp3DurationMs(bytes);
  if (receivedMs === null) {
    return { ok: false, code: "invalid_audio", error: "The music service returned an unreadable or incomplete MP3." };
  }
  // A few MP3 frames or a small timing difference is fine; seconds missing from a
  // completed track are not. A 3-second jingle is fine when 3 seconds was requested.
  const allowanceMs = Math.max(150, Math.min(1500, requestedMs * .02));
  if (receivedMs + allowanceMs < requestedMs) {
    return {
      ok: false,
      code: "music_too_short",
      error: `The music service returned ${(receivedMs / 1000).toFixed(1)} seconds, but the requested track was ${requestedMs / 1000} seconds.`,
    };
  }
  return { ok: true, bytes, contentType: "audio/mpeg", durationMs: receivedMs };
}

/** Human sentences for the two account-level refusals that will actually happen. */
function explain(status: number, body: string): { code: string; error: string } {
  let detail: { code?: string; message?: string; status?: string } = {};
  try {
    const parsed = JSON.parse(body) as { detail?: { code?: string; message?: string; status?: string } };
    detail = parsed.detail || {};
  } catch {
    /* not JSON */
  }
  if (status === 402 || detail.code === "paid_plan_required") {
    return {
      code: "paid_plan_required",
      error:
        "The ElevenLabs account is on the free plan, which cannot use the Music API " +
        "(ElevenLabs: 'Music API is not available for free users'). Starter is $6/month " +
        "and includes music commercial use — upgrade at elevenlabs.io/app/subscription " +
        "and this works with no code change.",
    };
  }
  if (status === 401 && detail.code === "unauthorized") {
    const scope = /permission ([a-z_]+)/i.exec(detail.message || "")?.[1];
    return {
      code: "missing_permission",
      error: scope
        ? `The API key is valid but lacks the "${scope}" permission. Tick it on the key in ElevenLabs and retry.`
        : "The API key is valid but not permitted for this operation.",
    };
  }
  if (status === 429) return { code: "rate_limited", error: "ElevenLabs is rate-limiting this account — try again shortly." };
  return { code: "music_failed", error: detail.message || `ElevenLabs answered ${status}.` };
}

/** The tool the model calls to actually make a track. */
export const GENERATE_MUSIC_TOOL = {
  type: "function",
  function: {
    name: "generate_music",
    description:
      "Compose music and save it to the owner's Library as an audio file. " +
      "Use when the owner asks for a song, track, score, jingle or background music. " +
      "Put musical instructions (tempo, key, instrumentation and section timing) in `prompt`. " +
      "Only pass `seconds` when the owner specifies an overall track length. " +
      "Call it once per request — never claim a track without calling it.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "The production brief in prose: genre, instrumentation, tempo (BPM), key, and the section " +
            "structure with timings. Example: 'Orchestral-electronic, 96 BPM, A minor, solo cello 0:00-0:12, " +
            "strings enter 0:12, synth bass 0:30, full drop 0:55, strings outro to 2:00.'",
        },
        seconds: {
          type: "number",
          description: "Whole-track length (3–300 seconds), not the length of one section. If omitted, infer from the brief; full tracks default to 120s, short previews to 20s.",
        },
      },
      required: ["prompt"],
    },
  },
} as const;

/**
 * Managed mode: the local runtime has no provider key of its own, so music goes
 * through OUR gateway with the same short-lived token that already carries chat.
 * Set by the desktop shell (BZ_MUSIC_VIA_GATEWAY = the inference gateway base).
 */
const VIA_GATEWAY = () => (process.env.BZ_MUSIC_VIA_GATEWAY ?? "").trim().replace(/\/+$/, "");
const GATEWAY_TOKEN = () => (process.env.BZ_CHAT_KEY ?? "").trim();

export function musicConfigured(): boolean {
  return VIA_GATEWAY() ? Boolean(GATEWAY_TOKEN()) : Boolean(KEY());
}

// The hosted gateway itself must have a provider key, not route back to itself.
export function directMusicConfigured(): boolean {
  return Boolean(KEY()) && !VIA_GATEWAY();
}

export async function generateMusic(prompt: string, lengthMs?: number): Promise<MusicResult> {
  const via = VIA_GATEWAY(), key = KEY();
  if (!via && !key) {
    return {
      ok: false,
      code: "not_configured",
      error:
        "No music provider is configured — either connect a BeeZilla account (managed music) or add your own ElevenLabs key in Settings.",
    };
  }
  const text = prompt.trim().slice(0, 2000);
  if (!text) return { ok: false, code: "no_prompt", error: "Describe the music you want." };
  const ms = durationRequestMs(prompt, lengthMs);

  // Managed first: a connected account is the normal case, and it needs no key on
  // this machine at all. Quota, plan and revocation are enforced by the gateway.
  if (via) {
    const token = GATEWAY_TOKEN();
    if (!token) {
      return { ok: false, code: "not_configured", error: "BeeZilla music needs a signed-in account — reconnect from Settings." };
    }
    try {
      const res = await fetch(`${via}/music`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({ prompt: text, seconds: ms / 1000 }),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) {
        let parsed: { code?: string; error?: string; plan?: string; limit?: number; used?: number } = {};
        try {
          parsed = (await res.json()) as typeof parsed;
        } catch {
          /* not JSON */
        }
        return {
          ok: false,
          code: parsed.code || `gateway_${res.status}`,
          error:
            parsed.error ||
            (res.status === 402
              ? "Music is not included in this plan."
              : res.status === 429
                ? "Music quota reached — it resets on a rolling 24 h window."
                : `BeeZilla music answered ${res.status}.`),
        };
      }
      return await verifiedAudio(res, ms);
    } catch (e) {
      return { ok: false, code: "unreachable", error: `Could not reach BeeZilla music: ${(e as Error).message.slice(0, 120)}` };
    }
  }

  try {
    const res = await fetch(COMPOSE, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      // music_v2_5 is the current model; without model_id the API silently serves
      // music_v1, which is older and 128 kbps. Verified against the compose docs.
      body: JSON.stringify({ prompt: text, music_length_ms: ms, model_id: "music_v2_5" }),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) {
      const body = await res.text();
      const e = explain(res.status, body);
      return { ok: false, ...e };
    }
    return await verifiedAudio(res, ms);
  } catch (e) {
    return { ok: false, code: "unreachable", error: `Could not reach ElevenLabs: ${(e as Error).message.slice(0, 120)}` };
  }
}

/**
 * Music for a signed-in account, with the plan and the quota enforced HERE.
 *
 * The web app talks to ElevenLabs from OUR server, so it never passes through the
 * /api/inference gateway — which is exactly why a free account could still generate
 * audio from the web while the gateway refused the same account (measured:
 * plan=free, POST /api/buzzy/music → 200, 144,620 B). Every server-side call goes
 * through this function so there is one place that can spend our music quota.
 */
export async function gatedMusic(userId: string, prompt: string, lengthMs?: number): Promise<MusicResult> {
  const ms = durationRequestMs(prompt, lengthMs);
  const seconds = Math.ceil(ms / 1000);
  const { checkQuota, recordUsage } = await import("./entitlements");
  const verdict = await checkQuota({ userId, scope: "music", units: seconds });
  if (!verdict.ok) {
    await recordUsage({
      userId,
      scope: "music",
      units: 0,
      ms: 0,
      status: "refused",
      code: verdict.code ?? "quota",
      model: "music_v2_5",
    });
    return { ok: false, code: verdict.code ?? "quota_exhausted", error: verdict.error ?? "music quota reached" };
  }
  const started = Date.now();
  const made = await generateMusic(prompt, ms);
  await recordUsage({
    userId,
    scope: "music",
    units: made.ok ? seconds : 0,
    ms: Date.now() - started,
    status: made.ok ? "ok" : "failed",
    code: made.ok ? null : (made.code ?? "music_failed"),
    model: "music_v2_5",
  });
  return made;
}

/** Store generated audio in the same content-addressed shelf as any other upload. */
export async function storeAudio(
  userId: string,
  bytes: Buffer,
  filename: string,
  contentType: string,
): Promise<{ id: number; path: string; bytes: number; duplicate: boolean }> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const inserted = await sql<{ id: number; rel_path: string }>`
    INSERT INTO buzzy_assets (user_id, sha256, filename, rel_path, content_type, bytes, body)
    VALUES (${userId}, ${sha256}, ${filename}, ${filename}, ${contentType}, ${bytes.byteLength}, ${bytes})
    ON CONFLICT (user_id, sha256) DO NOTHING
    RETURNING id, rel_path
  `;
  if (inserted.length) {
    return { id: inserted[0]!.id, path: inserted[0]!.rel_path, bytes: bytes.byteLength, duplicate: false };
  }
  const prior = await sql<{ id: number; rel_path: string; bytes: number }>`
    SELECT id, rel_path, bytes FROM buzzy_assets WHERE user_id = ${userId} AND sha256 = ${sha256} LIMIT 1
  `;
  return { id: prior[0]!.id, path: prior[0]!.rel_path, bytes: prior[0]!.bytes, duplicate: true };
}
