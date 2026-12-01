/* Browser interview fields are not part of the durable work product. A clear
 * gets an independent per-job watermark, so an older full-catalog save (or a
 * queued save) cannot make its copy of the interview authoritative again.
 * Keep new answers in the existing catalog, never in the watermark store.
 */
(function () {
  if (window.BZRememberDetails) return;
  const CATALOG = "beezilla-jobs-v1", LEGACY = "beezilla-dana-v1";
  const PREFIX = "beezilla-remember-clear-v1:", STAMP = "_bzRememberRevision";
  const read = (key) => {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Unreadable browser work");
    return value;
  };
  const readCatalog = () => {
    const catalog = read(CATALOG);
    if (catalog && !Array.isArray(catalog.jobs)) throw Error("Unreadable browser work list");
    return catalog;
  };
  const find = (catalog, id) => catalog?.jobs.find((job) => job?.id === id);
  const revision = (id) => id ? localStorage.getItem(PREFIX + id) : null;
  const objectOrEmpty = (value) => value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};

  function apply(job, generation, source) {
    const fresh = source?.[STAMP] === generation ? source : null;
    job.answers = objectOrEmpty(fresh?.answers);
    job.skipped = objectOrEmpty(fresh?.skipped);
    job.q = Number.isInteger(fresh?.q) && fresh.q >= 0 ? fresh.q : 0;
    const pause = fresh?.pause;
    if (pause && typeof pause === "object" && !Array.isArray(pause)) job.pause = { ...pause };
    else if (Object.hasOwn(job, "pause")) job.pause = null;
    // The old pause may contain an interpolated answer. Keep the work, but
    // return to the next question rather than redisplay that cached prompt.
    if (job.screen === "pause" && !job.pause) job.screen = "ask";
    job[STAMP] = generation;
  }

  function authoritative(catalog, jobId, generation) {
    const job = find(catalog, jobId);
    if (job?.[STAMP] === generation) return job;
    // A migrated legacy job can exist without a modern catalog copy yet.
    return jobId === "job_legacy" ? read(LEGACY) : null;
  }

  function refresh(job) {
    const generation = revision(job?.id);
    if (generation === null) return false;
    apply(job, generation, authoritative(readCatalog(), job.id, generation));
    return true;
  }

  function writeCatalog(catalog) {
    // Every record needs checking: even changing a different job writes the
    // whole catalog. Only the remembered fields use this new conflict rule.
    let fresh;
    for (const job of catalog.jobs) {
      const generation = revision(job?.id);
      if (generation === null) continue;
      if (fresh === undefined) fresh = readCatalog();
      apply(job, generation, authoritative(fresh, job.id, generation));
    }
    localStorage.setItem(CATALOG, JSON.stringify(fresh ? { ...fresh, ...catalog } : catalog));
  }

  function prepareRequest(job) {
    const generation = revision(job?.id);
    const data = { ...job };
    if (generation !== null) apply(data, generation, authoritative(readCatalog(), job.id, generation));
    // The independent watermark is local metadata, not another account field.
    delete data[STAMP];
    return { data, stillCurrent: () => revision(job?.id) === generation };
  }

  function clear(job) {
    if (!job?.id) return false;
    const id = job.id;
    const generation = window.crypto?.randomUUID?.() || `clear-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Publish the clear intent first; if a subsequent write fails, upgraded
    // pages still ignore any older copy. Never overwrite unreadable work.
    localStorage.setItem(PREFIX + id, generation);
    apply(job, generation, null);
    let found = false;
    const catalog = readCatalog();
    const active = find(catalog, id);
    if (active) {
      apply(active, generation, null);
      localStorage.setItem(CATALOG, JSON.stringify(catalog));
      found = true;
    }
    if (id === "job_legacy") {
      const legacy = read(LEGACY);
      if (legacy) {
        apply(legacy, generation, null);
        localStorage.setItem(LEGACY, JSON.stringify(legacy));
        found = true;
      }
    }
    return found;
  }

  function edit(job, change) {
    const generation = revision(job?.id);
    if (generation === null) return change(job, false);
    const previousGeneration = job[STAMP];
    const catalog = readCatalog();
    const stored = authoritative(catalog, job.id, generation);
    // Apply the explicit user edit to the latest memory, not to the old tab's
    // object. If the write fails, the caller still has its typed input.
    const updated = { ...job };
    apply(updated, generation, stored);
    const answer = change(updated, previousGeneration !== generation);
    const active = find(catalog, job.id);
    if (revision(job.id) !== generation) throw Error("Cleared during the edit");
    if (active) {
      apply(active, generation, updated);
      localStorage.setItem(CATALOG, JSON.stringify(catalog));
    } else if (job.id === "job_legacy" && stored) {
      apply(stored, generation, updated);
      localStorage.setItem(LEGACY, JSON.stringify(stored));
    } else {
      // A deliberate edit can create this job's first saved row. Never invent
      // a job for a background save or clear on its own.
      const fresh = catalog || { currentId: job.id, hideCompleted: true, jobs: [] };
      fresh.jobs.push(updated);
      localStorage.setItem(CATALOG, JSON.stringify(fresh));
    }
    apply(job, generation, updated);
    return answer;
  }

  window.BZRememberDetails = Object.freeze({ refresh, writeCatalog, prepareRequest, clear, edit });
})();
