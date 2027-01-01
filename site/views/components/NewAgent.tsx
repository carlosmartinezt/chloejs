import { useState } from "react";

import { api } from "../../lib/api.ts";

/** An id out of a name: lower case, dashes between words, a letter first. */
const idOf = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, 40);

/**
 * The card for making an agent: its name, its id, and its model. The runtime
 * writes its files and lists it, with no model asked, and answers once it is
 * there, so `made` gets an agent that can be talked to.
 */
export function NewAgent({ done, made }: { done: () => void; made: (id: string) => unknown }) {
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [idTyped, setIdTyped] = useState(false);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState("");

  const shownId = idTyped ? id : idOf(name);

  async function make(event: React.FormEvent) {
    event.preventDefault();
    if (!shownId || busy) return;
    setBusy(true);
    setTrouble("");
    try {
      await api.makeAgent({ id: shownId, name: name.trim(), ...(model.trim() && { model: model.trim() }) });
      await made(shownId);
    } catch (error) {
      setTrouble((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="ready">
      <h2>New agent</h2>
      <p className="dim">It starts with a purpose and nothing else. Talk to it and it changes itself into what you ask for.</p>
      {trouble && <p className="bad">{trouble}</p>}
      <form onSubmit={make}>
        <div className="fields">
          <label>
            Name
            <input value={name} autoFocus placeholder="Inbox" onChange={(event) => setName(event.target.value)} />
          </label>
          <label>
            Id, which never changes
            <input
              value={shownId}
              placeholder="inbox"
              onChange={(event) => {
                setIdTyped(true);
                setId(event.target.value);
              }}
            />
          </label>
          <label>
            Model, if not the default
            <input value={model} placeholder="provider/model" onChange={(event) => setModel(event.target.value)} />
          </label>
        </div>
        <div className="buttons">
          <button className="go small" type="submit" disabled={busy || !shownId}>
            {busy ? "Making it" : "Make it"}
          </button>
          <button className="plain small" type="button" onClick={done} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
