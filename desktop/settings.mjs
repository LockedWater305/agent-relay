/**
 * Settings bridge — the non-technical path.
 *
 * A BeeZilla user is not going to run `beezilla key set`. They open the window,
 * pick "our inference" or "my own key", paste it, and it works. This module is
 * that operation, kept Electron-free so it can be tested without a display:
 * `cipher` is injected (safeStorage in the app, nothing in tests).
 *
 * Saving a credential requires restarting the runtime, because the key is
 * injected into the child's environment at spawn. Doing that here — rather than
 * telling the user to "restart the app" — is the difference between a product
 * and a wrapper around a CLI.
 */
import { runtimeLib } from "./paths.mjs";
import { managedAccountConnectCapability } from "./connect.mjs";

// Loaded from the runtime tree, not by a relative path: inside app.asar a
// `../scripts/...` import resolves to <install>/resources/scripts, which the
// installer does not ship (it lives at resources/app/scripts). That import
// killed 0.2.0 on launch before this file ran. See paths.mjs.
const {
  loadInference,
  saveInference,
  clearInference,
  resolveInference,
  isExpired,
  redactKey,
  hasRemovableInference,
} = await runtimeLib("scripts/lib/inference.mjs");
const {
  resolveSearch,
  saveSearchKey,
  clearSearchKey,
  saveManagedSearch: saveManagedSearchStore,
  loadManagedSearch,
} = await runtimeLib("scripts/lib/search-keys.mjs");
const {
  resolveMusicKey,
  saveMusicKey,
  clearMusicKey,
  describeElevenKeyProblem,
} = await runtimeLib("scripts/lib/music-keys.mjs");

// Configuration, not a provider health check or an egress guarantee. Keep this
// display-only classification aligned with the runtime's llm.ts (tested below
// the real Settings bridge). In particular, an explicit loopback doesn't need
// a key and a LAN host is not eligible for Local Only.
function configuredChatDestination(inference) {
  const usableKey = Boolean(inference && !inference.expired);
  const base = ((usableKey ? inference.baseUrl : process.env.BZ_CHAT_BASE_URL) ?? "").trim();
  let endpoint;
  try {
    const url = new URL(base);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) endpoint = url;
  } catch { /* unknown configuration, not a request */ }
  const host = endpoint?.hostname ?? "";
  if (host === "localhost" || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host)) return "loopback";
  if (!usableKey) return inference?.expired ? "expired" : "unconfigured";
  if (!base) return "default-online";
  return endpoint ? "remote" : "invalid";
}

// Send actionable, fixed text to the renderer, not native errors (which may
// contain document responses, credentials, or private filesystem locations).
export function publicSettingsResult({ reason, restartFault, ...result }) {
  if (reason === undefined) return result;
  return {
    ...result,
    reason: restartFault === "document"
      ? "Library history or Sketch changes are not safely saved yet."
      : "The local runtime did not restart. Retry the change from Settings.",
  };
}

export function publicSettingsFailure(action, payload) {
  const key = typeof payload?.key === "string" ? payload.key : "";
  if (action === "saveInference" && !key.trim()) return "a key is required";
  if (action === "saveSearch" && !key.trim()) return "a search key is required";
  if (action === "saveMusic") {
    const problem = describeElevenKeyProblem(key);
    if (problem) return problem;
  }
  if (action === "clear" && !["search", "inference", "music"].includes(payload)) {
    return "Select a credential to remove.";
  }
  if (action === "get") return "BeeZilla could not read Settings. Reopen Settings to try again.";
  return "BeeZilla could not confirm the Settings change. Check that its local data folder is writable, then reopen Settings to check and retry.";
}

/**
 * @param {{ dataDir: () => string, supervisor?: any, cipher?: {encrypt?:Function, decrypt?:Function}, beforeRestart?: Function, afterRestart?: Function, afterRestartFinally?: Function, isStoredInferenceApplied?: Function, hasInjectedInferenceKey?: Function }} deps
 */
export function createSettingsHandlers({ dataDir, supervisor, cipher = {}, beforeRestart, afterRestart, afterRestartFinally, isStoredInferenceApplied = () => false, hasInjectedInferenceKey = () => false }) {
  const describe = () => {
    const dir = dataDir();
    const stored = loadInference(dir, cipher);
    let inf = resolveInference(dir, cipher);
    // The desktop injects decrypted keys before spawning the shared CLI runtime.
    // Only main's matching injection proof can restore their store provenance;
    // a genuine environment key must stay "env", even if equal to the store.
    if (inf?.source === "env" && stored && isStoredInferenceApplied(stored)) {
      inf = { ...inf, source: "store", provider: stored.provider, encrypted: stored.encrypted,
        expiresAt: stored.expiresAt ?? null, expired: isExpired(stored) };
    }
    const search = resolveSearch(dir, cipher);
    const music = resolveMusicKey(dir, cipher);
    return {
      // Additive, non-secret status for the UI. Enforcement remains in main.
      capabilities: { managedAccountConnect: managedAccountConnectCapability() },
      // Removal must not depend on successful decryption or provenance. A broken
      // store (or an owned injection whose file vanished) still needs an exit.
      inferenceRemovable: hasRemovableInference(dir) || hasInjectedInferenceKey(),
      inferenceDestination: configuredChatDestination(inf),
      inference: inf
        ? {
            provider: inf.provider,
            source: inf.source,
            key: redactKey(inf.key),
            baseUrl: inf.baseUrl || null,
            model: inf.model || null,
            encrypted: inf.encrypted,
            expiresAt: inf.expiresAt ?? null,
            expired: Boolean(inf.expired),
          }
        : null,
      search: search
        ? {
            provider: search.provider,
            source: search.source,
            // A managed credential has no user-visible key to redact.
            key: search.provider === "beezilla" ? null : redactKey(search.key),
            expiresAt: search.expiresAt ?? null,
          }
        : null,
      // Present only when we HAVE a BeeZilla search credential and it lapsed: the
      // difference between "off" and "reconnect", which the UI must not blur.
      searchNeedsReconnect: !search && Boolean(loadManagedSearch(dir, cipher)),
      // Music is a separate account (ElevenLabs) with its own plan, so the app must
      // be able to say "no key" and "key present, plan refuses" as different things.
      music: music ? { provider: music.provider, source: music.source, key: redactKey(music.key) } : null,
    };
  };

  const restart = async () => {
    if (!supervisor) return { restarted: false, reason: "no supervisor" };
    let restartFault = "document";
    try {
      // The runtime inherits credentials from the parent environment, so the new
      // key must be decrypted into process.env BEFORE the child is spawned.
      if (beforeRestart) await beforeRestart();
      restartFault = "runtime";
      // Always start afterwards, even if nothing was running: a user who saves a
      // key on a stopped (or crashed) runtime must end up with a working app, not
      // a "saved" dialog over a dead window.
      const wasRunning = await supervisor.isHealthy(supervisor.runtime);
      await supervisor.stop();
      const rt = await supervisor.start();
      restartFault = "document";
      if (afterRestart) await afterRestart(rt);
      return { restarted: wasRunning, started: !wasRunning, port: rt?.port ?? null };
    } catch (err) {
      return { restarted: false, restartFault, reason: err instanceof Error ? err.message : String(err) };
    } finally {
      if (afterRestartFinally) await afterRestartFinally();
    }
  };

  const handlers = {
    status: () => describe(),

    /** @param {{provider?: "beezilla"|"byok", key: string, baseUrl?: string, model?: string, expiresAt?: string}} cfg */
    async saveInference(cfg, adoption) {
      const key = (cfg?.key ?? "").trim();
      if (!key) throw new Error("a key is required");
      const provider = cfg.provider === "beezilla" ? "beezilla" : "byok";
      const dir = dataDir();
      const saved = saveInference(dir, {
        provider,
        key,
        baseUrl: cfg.baseUrl ?? "",
        model: cfg.model ?? "",
        expiresAt: cfg.expiresAt ?? "",
      }, cipher, adoption ? { connectedOwner: adoption.connectedOwner } : undefined);
      // The inference record above is the commit point. An older search token
      // no longer matches it, even if this optional mint could not be saved.
      let searchSaved = null;
      let searchError = null;
      if (provider === "beezilla" && adoption) {
        if (adoption.search) {
          try {
            const search = saveManagedSearchStore(dir, {
              ...adoption.search, managedConnectionId: saved.managedConnectionId,
            }, cipher);
            searchSaved = { gateway: search.gateway, expiresAt: search.expiresAt };
          } catch {
            searchError = "Managed search was not saved. Your own search key is unchanged.";
          }
        }
      }
      const restartInfo = await restart();
      return { saved: { provider: saved.provider, encrypted: saved.encrypted, key: redactKey(key) },
        ...(adoption ? { searchSaved, searchError } : {}), ...restartInfo, status: describe() };
    },

    /** @param {{key: string}} cfg  ElevenLabs key for the Music button */
    async saveMusic(cfg) {
      const saved = saveMusicKey(dataDir(), { key: cfg?.key ?? "" }, cipher);
      const restartInfo = await restart();
      return { saved: { provider: saved.provider, encrypted: saved.encrypted, key: redactKey(cfg?.key ?? "") }, ...restartInfo, status: describe() };
    },

    async saveSearch(cfg) {
      const key = (cfg?.key ?? "").trim();
      if (!key) throw new Error("a search key is required");
      const saved = saveSearchKey(dataDir(), { key }, cipher);
      const restartInfo = await restart();
      return { saved: { provider: saved.provider, encrypted: saved.encrypted }, ...restartInfo, status: describe() };
    },

    /**
     * Store the search-scoped token minted by our cloud. Kept separate from
     * saveSearch (a BYOK key) because they can coexist and BYOK wins.
     */
    async saveManagedSearch(cfg) {
      const saved = saveManagedSearchStore(dataDir(), cfg, cipher);
      const restarted = await restart();
      return { saved: { gateway: saved.gateway, expiresAt: saved.expiresAt }, ...restarted };
    },

    async clear(kind) {
      if (kind === "search") clearSearchKey(dataDir());
      else if (kind === "inference") clearInference(dataDir());
      else if (kind === "music") clearMusicKey(dataDir());
      else throw new Error(`unknown credential kind: ${String(kind)}`);
      const restartInfo = await restart();
      return { cleared: kind, ...restartInfo, status: describe() };
    },

    /** Exposed for doctor-style surfaces that need the raw state. */
    raw: () => loadInference(dataDir(), cipher),
    expired: () => isExpired(loadInference(dataDir(), cipher)),
  };
  // Serialize the entire write+restart transaction, not only start(): rapid
  // Save/Clear clicks must not overwrite the next child's environment mid-boot.
  let pending = Promise.resolve();
  for (const name of ["saveInference", "saveSearch", "saveMusic", "saveManagedSearch", "clear"]) {
    const operation = handlers[name];
    handlers[name] = (...args) => {
      const result = pending.then(() => operation(...args));
      pending = result.catch(() => {});
      return result;
    };
  }
  return handlers;
}
