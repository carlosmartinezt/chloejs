import { useEffect, useState, type FormEvent } from "react";

import { api, missing } from "../lib/api.ts";
import { ago, nameOf } from "../lib/format.ts";
import type { Skill } from "../lib/types.ts";
import * as Icons from "./components/Icons.tsx";
import { Markdown } from "./components/Markdown.tsx";

function toSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Every skill in an agent's skills folder, shown as a grid of cards. Clicking
 * a card opens a popup to read, edit, or delete its markdown file.
 */
export function Skills({ agent }: { agent: string }) {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [again, setAgain] = useState(0);
  const [hunt, setHunt] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [trouble, setTrouble] = useState("");

  useEffect(() => {
    let stale = false;
    setTrouble("");
    api.agentSkills(agent).then(
      (all) => !stale && setSkills(all),
      (error: Error) => !stale && setTrouble(missing(error, "skills")),
    );
    return () => void (stale = true);
  }, [agent, again]);

  useEffect(() => {
    setSkills(null);
    setHunt("");
    setSelected(null);
    setCreating(false);
  }, [agent]);

  const word = hunt.trim().toLowerCase();
  const shown = skills?.filter(
    (skill) => !word || `${skill.name} ${skill.description} ${skill.body}`.toLowerCase().includes(word),
  );
  const active = selected ? skills?.find((one) => one.path === selected) ?? null : null;

  return (
    <>
      <div className="head">
        <h1>Skills</h1>
        <button type="button" className="save-primary" onClick={() => setCreating(true)}>
          <Icons.Plus />
          <span>New skill</span>
        </button>
      </div>
      {skills && skills.length > 1 && (
        <div className="filters">
          <input
            className="word"
            type="search"
            value={hunt}
            placeholder="Find a skill"
            onChange={(event) => setHunt(event.target.value)}
          />
          <span className="num dim">
            {word ? `${shown?.length ?? 0} of ${skills.length}` : `${skills.length} skills`}
          </span>
        </div>
      )}
      {trouble && <p className="empty frame bad">{trouble}</p>}
      {skills === null && !trouble && <p className="dim">Loading</p>}
      {skills?.length === 0 && (
        <div className="empty frame">
          <p>{nameOf(agent)} has no skills yet. Create one to teach it a repeatable workflow.</p>
        </div>
      )}
      {skills?.length && shown?.length === 0 ? <p className="empty frame">No skill says that.</p> : null}

      {shown && shown.length > 0 && (
        <div className="skill-grid">
          {shown.map((skill) => (
            <button
              key={skill.path}
              type="button"
              className="skill-card"
              onClick={() => setSelected(skill.path)}
            >
              <span className="skill-card-head">
                <span className="skill-card-name">{skill.name}</span>
                {skill.shared && <span className="skill-shared-tag">Shared</span>}
              </span>
              <span className="skill-card-desc">
                {skill.description || "No description."}
              </span>
              <span className="skill-card-path num">{skill.path}</span>
            </button>
          ))}
        </div>
      )}

      {creating && (
        <CreateSkillModal
          agent={agent}
          close={() => setCreating(false)}
          created={(next, path) => {
            setSkills(next);
            setCreating(false);
            setSelected(path);
          }}
        />
      )}

      {active && (
        <SkillModal
          agent={agent}
          skill={active}
          close={() => setSelected(null)}
          saved={() => setAgain((n) => n + 1)}
          deleted={(next) => {
            setSkills(next);
            setSelected(null);
          }}
        />
      )}
    </>
  );
}

/** Popup modal to create a new skill in this agent's skills/ folder. */
function CreateSkillModal({
  agent,
  close,
  created,
}: {
  agent: string;
  close: () => void;
  created: (skills: Skill[], path: string) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState("");

  const slug = toSlug(name);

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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!slug || saving) return;
    setSaving(true);
    setTrouble("");
    try {
      const res = await api.createSkill(agent, {
        name: slug,
        description: description.trim(),
        body,
      });
      created(res.skills, res.path);
    } catch (error) {
      setTrouble((error as Error).message);
      setSaving(false);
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
        aria-label="New skill"
        onSubmit={(event) => void submit(event)}
      >
        <header className="skill-modal-head">
          <div className="skill-modal-title">
            <h2>New skill</h2>
            <span className="dim num">
              {slug ? `skills/${slug}/SKILL.md` : "skills/<name>/SKILL.md"}
            </span>
          </div>
          <div className="skill-modal-controls">
            <button type="button" className="plain close" aria-label="Close" onClick={close}>
              <Icons.Close />
            </button>
          </div>
        </header>

        <div className="skill-modal-body skill-create-form">
          {trouble && <p className="bad">{trouble}</p>}
          <label className="skill-field">
            <span>Name</span>
            <input
              type="text"
              autoFocus
              required
              value={name}
              placeholder="e.g. weekly-review"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="skill-field">
            <span>Description</span>
            <input
              type="text"
              value={description}
              placeholder="When should the agent use this skill?"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="skill-field skill-field-grow">
            <span>Instructions (Markdown)</span>
            <textarea
              className="skill-editor"
              spellCheck={false}
              value={body}
              placeholder="Write step-by-step instructions for this skill…"
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
        </div>

        <footer className="skill-modal-foot">
          <span className="dim">Saved directly to {nameOf(agent)}&apos;s skills folder.</span>
          <div className="skill-modal-actions">
            <button type="button" className="plain" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="save-primary" disabled={!slug || saving}>
              {saving ? "Creating…" : "Create skill"}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}

/** Popup modal to view, edit, or delete a single skill's markdown file. */
function SkillModal({
  agent,
  skill,
  close,
  saved,
  deleted,
}: {
  agent: string;
  skill: Skill;
  close: () => void;
  saved: () => void;
  deleted: (skills: Skill[]) => void;
}) {
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [text, setText] = useState<string | null>(null);
  const [onDisk, setOnDisk] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [kept, setKept] = useState<string | null>(null);
  const [trouble, setTrouble] = useState("");

  const dirty = text !== null && text !== onDisk;

  const tryClose = () => {
    if (dirty && !window.confirm("Discard unsaved changes to this skill?")) return;
    close();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        tryClose();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && mode === "edit") {
        event.preventDefault();
        void keep();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function openEdit() {
    if (skill.shared) return;
    setMode("edit");
    setConfirmDelete(false);
    setTrouble("");
    if (text !== null) return;
    try {
      const found = await api.file(agent, skill.path);
      if (found.dir) throw new Error(`${skill.path} is a folder.`);
      setText(found.content);
      setOnDisk(found.content);
    } catch (error) {
      setTrouble((error as Error).message);
      setMode("preview");
    }
  }

  async function keep() {
    if (text === null || !dirty || saving) return;
    setSaving(true);
    setTrouble("");
    try {
      await api.save(agent, skill.path, text);
      setOnDisk(text);
      setKept(new Date().toISOString());
      saved();
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (deleting || skill.shared) return;
    setDeleting(true);
    setTrouble("");
    try {
      const res = await api.deleteSkill(agent, skill.path);
      deleted(res.skills);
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
        if (event.target === event.currentTarget) tryClose();
      }}
    >
      <div className="modal skill-modal" role="dialog" aria-modal="true" aria-label={skill.name}>
        <header className="skill-modal-head">
          <div className="skill-modal-title">
            <div className="skill-modal-title-row">
              <h2>{skill.name}</h2>
              {skill.shared && <span className="skill-shared-tag">Shared</span>}
            </div>
            <span className="dim num">{skill.path}</span>
          </div>
          <div className="skill-modal-controls">
            {!skill.shared && (
              <div className="modes" role="group" aria-label="Skill view mode">
                <button
                  type="button"
                  className="mode"
                  aria-pressed={mode === "preview"}
                  onClick={() => setMode("preview")}
                >
                  Preview
                </button>
                <button
                  type="button"
                  className="mode"
                  aria-pressed={mode === "edit"}
                  onClick={() => void openEdit()}
                >
                  Edit
                </button>
              </div>
            )}
            <button type="button" className="plain close" aria-label="Close" onClick={tryClose}>
              <Icons.Close />
            </button>
          </div>
        </header>

        <div className="skill-modal-body">
          {trouble && <p className="bad">{trouble}</p>}
          {mode === "preview" ? (
            <>
              {skill.description && <p className="skill-modal-desc">{skill.description}</p>}
              <div className="prose">
                <Markdown text={skill.body} />
              </div>
            </>
          ) : text === null ? (
            <p className="dim">Loading…</p>
          ) : (
            <textarea
              className="skill-editor"
              autoFocus
              spellCheck={false}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </div>

        <footer className="skill-modal-foot">
          <div className="skill-modal-foot-left">
            {skill.shared ? (
              <span className="dim">Shared skill from global skills folder.</span>
            ) : confirmDelete ? (
              <div className="skill-delete-confirm">
                <span className="bad">Delete {skill.name}?</span>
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
              <>
                <button
                  type="button"
                  className="danger-link"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </button>
                <span className="dim">
                  {mode === "edit"
                    ? dirty
                      ? "Unsaved changes."
                      : kept
                        ? `Saved ${ago(kept)}.`
                        : ""
                    : ""}
                </span>
              </>
            )}
          </div>
          {!skill.shared && (
            <div className="skill-modal-actions">
              {mode === "edit" ? (
                <button
                  type="button"
                  className="save-primary"
                  disabled={!dirty || saving}
                  onClick={() => void keep()}
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>
              ) : (
                <button type="button" className="save-primary" onClick={() => void openEdit()}>
                  Edit skill
                </button>
              )}
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
