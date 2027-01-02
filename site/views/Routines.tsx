import { useEffect, useState, type FormEvent } from "react";

import { api } from "../lib/api.ts";
import { kindOf, nameOf } from "../lib/format.ts";
import { go } from "../lib/route.ts";
import type { AgentSummary } from "../lib/types.ts";
import * as Icons from "./components/Icons.tsx";
import { Link } from "./components/Link.tsx";

type RoutineItem = AgentSummary["routines"][number];

const BROWSER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const CRON_PRESETS: { label: string; value: string }[] = [
  { label: "Manual only (no schedule)", value: "" },
  { label: "Every 5 minutes", value: "*/5 * * * *" },
  { label: "Every 15 minutes", value: "*/15 * * * *" },
  { label: "Every 30 minutes", value: "*/30 * * * *" },
  { label: "Every hour", value: "0 * * * *" },
  { label: "Daily at 7:00 AM", value: "0 7 * * *" },
  { label: "Daily at 7:30 AM", value: "30 7 * * *" },
  { label: "Daily at 8:00 AM", value: "0 8 * * *" },
  { label: "Daily at 9:00 AM", value: "0 9 * * *" },
  { label: "Daily at 6:00 PM", value: "0 18 * * *" },
  { label: "Weekdays at 8:00 AM", value: "0 8 * * 1-5" },
  { label: "Weekdays at 9:00 AM", value: "0 9 * * 1-5" },
  { label: "Weekly (Mondays at 9:00 AM)", value: "0 9 * * 1" },
  { label: "Monthly (1st at 9:00 AM)", value: "0 9 1 * *" },
];

const CUSTOM_CRON = "__custom__";

function isPresetCron(value: string): boolean {
  return CRON_PRESETS.some((one) => one.value === value);
}

function toSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * What an agent runs on a clock or when asked: clean cards with aligned actions
 * to run, try, create, edit (prompt or code), or delete routines.
 */
export function Routines({
  agent,
  id,
  running,
  fire,
  cannot,
  owner = true,
  onUpdated,
}: {
  agent?: AgentSummary;
  id: string;
  running: string[];
  fire: (agent: string, routine: string) => Promise<void>;
  /** Why whoever is signed in may not start a routine here, when they may not: somebody invited who was not given that. */
  cannot?: string;
  /** Only the owner can create, edit, delete, or open routine files. */
  owner?: boolean;
  onUpdated?: () => void;
}) {
  const [trying, setTrying] = useState("");
  const [trouble, setTrouble] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<RoutineItem | null>(null);

  useEffect(() => {
    setCreating(false);
    setEditing(null);
    setTrouble("");
  }, [id]);

  if (!agent) return <p className="dim">Loading</p>;

  function tryOut(routine: string) {
    setTrying(routine);
    setTrouble("");
    api
      .tryOut(id, routine)
      .then((done) => go({ at: "log", agent: id, run: done.run }), (error: Error) => setTrouble(error.message))
      .finally(() => setTrying(""));
  }

  return (
    <>
      <div className="head">
        <h1>Routines</h1>
        {owner && (
          <button type="button" className="save-primary" onClick={() => setCreating(true)}>
            <Icons.Plus />
            <span>New routine</span>
          </button>
        )}
      </div>
      <p className="empty">What {nameOf(id)} runs on a clock, and what it will run when asked.</p>
      {trouble && <p className="bad">{trouble}</p>}
      {agent.routines.length === 0 ? (
        <p className="empty frame">
          No routines yet.{owner && " Click New routine to schedule one or run it on demand."}
        </p>
      ) : (
        <div className="routine-list">
          {agent.routines.map((routine) => {
            const now = running.includes(`${id}/${routine.id}`);
            const canEdit = owner && routine.editable !== false;
            return (
              <article key={routine.id} className="routine-card">
                <div className="routine-card-top">
                  <div className="routine-card-title">
                    <h3>{routine.id}</h3>
                    <span className="skill-shared-tag">{routine.code ? "Code" : "Prompt"}</span>
                  </div>
                  <div className="routine-card-actions">
                    {canEdit && (
                      <button
                        type="button"
                        className="routine-action-btn"
                        onClick={() => setEditing(routine)}
                      >
                        Edit
                      </button>
                    )}
                    {owner && (
                      <button
                        type="button"
                        className="routine-action-btn"
                        onClick={() => tryOut(routine.id)}
                        disabled={now || Boolean(trying)}
                        title="Run it for real, sending nothing: what it would have sent is listed on its run"
                      >
                        {trying === routine.id ? "Trying…" : "Try"}
                      </button>
                    )}
                    {routine.channels ? (
                      <span className="dim num">answers {routine.channels.join(" & ")}</span>
                    ) : (
                      <button
                        type="button"
                        className="routine-run-btn"
                        onClick={() => fire(id, routine.id)}
                        disabled={now || Boolean(cannot)}
                        title={cannot}
                      >
                        {now ? "Running…" : "Run now"}
                      </button>
                    )}
                  </div>
                </div>

                {routine.description && <p className="routine-card-desc">{routine.description}</p>}

                <div className="routine-card-meta">
                  <span className="routine-meta-item">
                    <Icons.Clock />
                    <span>
                      {routine.channels
                        ? `each message on ${routine.channels.join(" and ")}`
                        : (routine.when ?? routine.cron ?? "Manual only")}
                    </span>
                  </span>
                  <span className="routine-meta-dot" aria-hidden="true">·</span>
                  <span className="num">{routine.timezone}</span>
                  {!routine.code && (
                    <>
                      <span className="routine-meta-dot" aria-hidden="true">·</span>
                      <span className="num">{routine.model}</span>
                    </>
                  )}
                  {owner && routine.files.length > 0 && (
                    <span className="routine-meta-files">
                      {routine.files.map((path) => (
                        <Link key={path} to={{ at: "file", agent: id, path }} className={`num ${kindOf(path)}`}>
                          {path}
                        </Link>
                      ))}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {creating && (
        <RoutineModal
          agent={id}
          close={() => setCreating(false)}
          done={() => {
            setCreating(false);
            onUpdated?.();
          }}
        />
      )}

      {editing && (
        <RoutineModal
          agent={id}
          existing={editing}
          close={() => setEditing(null)}
          done={() => {
            setEditing(null);
            onUpdated?.();
          }}
        />
      )}
    </>
  );
}

/** Popup modal to create, edit, or delete a prompt, code, or workflow routine. */
function RoutineModal({
  agent,
  existing,
  close,
  done,
}: {
  agent: string;
  existing?: RoutineItem;
  close: () => void;
  done: () => void;
}) {
  const [kind, setKind] = useState<"prompt" | "code" | "workflow">(existing?.code ? "code" : "prompt");
  const [name, setName] = useState(existing?.id ?? "");
  const [filePath, setFilePath] = useState("");
  const [deletable, setDeletable] = useState(false);
  const [description, setDescription] = useState(existing?.description ?? "");
  const [cron, setCron] = useState(existing?.cron ?? "");
  const [customCron, setCustomCron] = useState(Boolean(existing?.cron && !isPresetCron(existing.cron)));
  const [timezone, setTimezone] = useState(existing?.timezone ?? BROWSER_TZ);
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [prompt, setPrompt] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(Boolean(existing));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [trouble, setTrouble] = useState("");

  const slug = toSlug(name);

  useEffect(() => {
    if (!existing) return;
    let stale = false;
    setLoading(true);
    setTrouble("");
    api.readRoutine(agent, existing.id).then(
      (data) => {
        if (stale) return;
        setKind(data.kind);
        setName(data.id);
        setFilePath(data.path);
        setDeletable(data.deletable);
        setDescription(data.description);
        setCron(data.cron);
        setCustomCron(Boolean(data.cron && !isPresetCron(data.cron)));
        setTimezone(data.timezone || BROWSER_TZ);
        setModel(data.model);
        setEffort(data.effort);
        setPrompt(data.prompt);
        setCode(data.code);
        setLoading(false);
      },
      (error: Error) => {
        if (stale) return;
        setTrouble(error.message);
        setLoading(false);
      },
    );
    return () => void (stale = true);
  }, [agent, existing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const presetValue = customCron ? CUSTOM_CRON : isPresetCron(cron) ? cron : CUSTOM_CRON;
  const canSubmit = !loading && Boolean(slug) && !saving && (kind === "prompt" ? Boolean(prompt.trim()) : true);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setTrouble("");
    try {
      if (existing) {
        await api.updateRoutine(agent, {
          routine: existing.id,
          id: slug,
          description: description.trim(),
          cron: cron.trim(),
          timezone: timezone.trim(),
          ...(kind === "prompt"
            ? { model: model.trim(), effort: effort.trim(), prompt }
            : { code }),
        });
      } else {
        await api.createRoutine(agent, {
          id: slug,
          kind: kind === "code" ? "code" : "prompt",
          description: description.trim(),
          cron: cron.trim(),
          timezone: timezone.trim(),
          ...(kind === "prompt"
            ? { model: model.trim(), effort: effort.trim(), prompt }
            : { code }),
        });
      }
      done();
    } catch (error) {
      setTrouble((error as Error).message);
      setSaving(false);
    }
  }

  async function remove() {
    if (!existing || !deletable || !filePath || deleting) return;
    setDeleting(true);
    setTrouble("");
    try {
      await api.deleteRoutine(agent, filePath);
      done();
    } catch (error) {
      setTrouble((error as Error).message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form
        className="modal skill-modal"
        role="dialog"
        aria-modal="true"
        aria-label={existing ? `Edit ${existing.id}` : "New routine"}
        onSubmit={(event) => void submit(event)}
      >
        <header className="skill-modal-head">
          <div className="skill-modal-title">
            <div className="skill-modal-title-row">
              <h2>{existing ? `Edit ${existing.id}` : "New routine"}</h2>
              {existing && (
                <span className="skill-shared-tag">
                  {kind === "workflow" ? "Workflow" : kind === "code" ? "Code" : "Prompt"}
                </span>
              )}
            </div>
            <span className="dim num">
              {existing
                ? filePath || existing.files[0] || ""
                : slug
                  ? `routines/${slug}.${kind === "code" ? "ts" : "md"}`
                  : `routines/<name>.${kind === "code" ? "ts" : "md"}`}
            </span>
          </div>
          <div className="skill-modal-controls">
            {!existing && (
              <div className="modes" role="group" aria-label="Routine type">
                <button
                  type="button"
                  className="mode"
                  aria-pressed={kind === "prompt"}
                  onClick={() => setKind("prompt")}
                >
                  Prompt
                </button>
                <button
                  type="button"
                  className="mode"
                  aria-pressed={kind === "code"}
                  onClick={() => setKind("code")}
                >
                  Code
                </button>
              </div>
            )}
            <button type="button" className="plain close" aria-label="Close" onClick={close}>
              <Icons.Close />
            </button>
          </div>
        </header>

        <div className="skill-modal-body skill-create-form">
          {trouble && <p className="bad">{trouble}</p>}
          {loading ? (
            <p className="dim">Loading…</p>
          ) : (
            <>
              <div className="routine-form-row">
                <label className="skill-field">
                  <span>Name</span>
                  <input
                    type="text"
                    autoFocus={!existing}
                    required
                    value={name}
                    placeholder="e.g. morning-brief"
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="skill-field">
                  <span>Description</span>
                  <input
                    type="text"
                    autoFocus={Boolean(existing)}
                    value={description}
                    placeholder="What does this routine do?"
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </label>
              </div>

              <div className="routine-form-row">
                <label className="skill-field">
                  <span>Schedule</span>
                  <select
                    value={presetValue}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next === CUSTOM_CRON) {
                        setCustomCron(true);
                      } else {
                        setCustomCron(false);
                        setCron(next);
                      }
                    }}
                  >
                    {CRON_PRESETS.map((preset) => (
                      <option key={preset.label} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                    <option value={CUSTOM_CRON}>Custom cron…</option>
                  </select>
                </label>
                <label className="skill-field">
                  <span>Timezone</span>
                  <input
                    type="text"
                    className="num"
                    value={timezone}
                    placeholder="America/New_York"
                    onChange={(event) => setTimezone(event.target.value)}
                  />
                </label>
              </div>

              {customCron && (
                <label className="skill-field">
                  <span>Custom cron expression</span>
                  <input
                    type="text"
                    className="num"
                    value={cron}
                    placeholder="e.g. 30 7 * * 1-5"
                    onChange={(event) => setCron(event.target.value)}
                  />
                </label>
              )}

              {kind === "prompt" ? (
                <>
                  <div className="routine-form-row">
                    <label className="skill-field">
                      <span>Model (optional)</span>
                      <input
                        type="text"
                        className="num"
                        value={model}
                        placeholder="Leave blank for agent default"
                        onChange={(event) => setModel(event.target.value)}
                      />
                    </label>
                    <label className="skill-field">
                      <span>Effort</span>
                      <select value={effort} onChange={(event) => setEffort(event.target.value)}>
                        <option value="">Agent default</option>
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                      </select>
                    </label>
                  </div>
                  <label className="skill-field skill-field-grow">
                    <span>Prompt (Markdown)</span>
                    <textarea
                      className="skill-editor"
                      required
                      spellCheck={false}
                      value={prompt}
                      placeholder="Write what the agent should do when this routine runs…"
                      onChange={(event) => setPrompt(event.target.value)}
                    />
                  </label>
                </>
              ) : (
                <label className="skill-field skill-field-grow">
                  <span>{kind === "workflow" ? "Workflow definition (YAML)" : "Code (TypeScript)"}</span>
                  <textarea
                    className="skill-editor"
                    spellCheck={false}
                    value={code}
                    placeholder={
                      kind === "code"
                        ? 'return await work.step("run", async () => {\n  return "Done";\n});'
                        : ""
                    }
                    onChange={(event) => setCode(event.target.value)}
                  />
                </label>
              )}
            </>
          )}
        </div>

        <footer className="skill-modal-foot">
          <div className="skill-modal-foot-left">
            {existing ? (
              deletable ? (
                confirmDelete ? (
                  <div className="skill-delete-confirm">
                    <span className="bad">Delete {existing.id}?</span>
                    <button
                      type="button"
                      className="danger-btn"
                      disabled={deleting}
                      onClick={() => void remove()}
                    >
                      {deleting ? "Deleting…" : "Confirm delete"}
                    </button>
                    <button
                      type="button"
                      className="plain"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="danger-link"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </button>
                )
              ) : (
                <span className="dim">
                  {kind === "workflow" ? "External workflow — edit saved to workflow.yaml." : "Defined in agent.ts — edit saved directly to disk."}
                </span>
              )
            ) : (
              <span className="dim">Saved directly to {nameOf(agent)}&apos;s routines folder.</span>
            )}
          </div>
          <div className="skill-modal-actions">
            <button type="button" className="plain" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="save-primary" disabled={!canSubmit}>
              {saving ? (existing ? "Saving…" : "Creating…") : existing ? "Save changes" : "Create routine"}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
