import { useCallback, useEffect, useState } from "react";

import { api, type Key } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import type { ConfigTab } from "../lib/route.ts";
import type { AgentSummary, Field, Sections } from "../lib/types.ts";
import { PANELS } from "../plugins.ts";
import { CodeEditor } from "./components/CodeEditor.tsx";
import { type Ask, Fields } from "./components/Fields.tsx";

const TITLES: Record<ConfigTab, { title: string; subtitle: string }> = {
  general: {
    title: "General",
    subtitle: "Core settings for this Chloe instance, saved in chloe.config.ts.",
  },
  models: {
    title: "Models",
    subtitle: "Default model, routing order, API keys, and gateway settings.",
  },
  connections: {
    title: "Connections",
    subtitle: "Email delivery and outside services that tools and channels work through.",
  },
  keys: {
    title: "Keys (.env)",
    subtitle: "Secrets kept in .env. Values are written once and never shown again.",
  },
  file: {
    title: "Config file",
    subtitle: "Edit chloe.config.ts directly. If a save breaks something, the previous file is restored.",
  },
};

/**
 * System configuration, split into focused sub-pages (General, Models,
 * Connections, Keys, Config file), each with its own primary Save CTA.
 */
export function Configuration({
  tab = "general",
  agents = [],
  onSaved,
}: {
  tab?: ConfigTab;
  agents?: AgentSummary[];
  onSaved?: () => void;
}) {
  const [fields, setFields] = useState<Field[] | null>(null);
  const [sections, setSections] = useState<Sections | null>(null);
  const [trouble, setTrouble] = useState("");
  const [round, setRound] = useState(0);

  const refresh = useCallback(() => {
    api.fields().then(setFields, (error: Error) => setTrouble(error.message));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    api.sections().then(setSections, (error: Error) => setTrouble(error.message));
  }, []);

  const saved = (all: Field[]) => {
    setFields(all);
    setRound((n) => n + 1);
    onSaved?.();
  };

  const { title, subtitle } = TITLES[tab];

  return (
    <div className="overview">
      <div className="head">
        <h1>{title}</h1>
      </div>
      <p className="empty">{subtitle}</p>
      {trouble && <p className="empty frame bad">{trouble}</p>}

      {tab === "general" && fields && (
        <section className="overview-section">
          <Fields fields={fields} saved={saved} asks={general(agents)} />
        </section>
      )}

      {tab === "models" && fields && (
        <section className="overview-section">
          <Fields fields={fields} saved={saved} asks={model(sections)} />
        </section>
      )}

      {tab === "connections" && fields && (
        <>
          <section className="overview-section">
            <h2>Email</h2>
            <Fields fields={fields} saved={saved} asks={email(sections)} />
          </section>

          {sections?.sections.map((one) => {
            const Panel = PANELS[one.id];
            return (
              <div key={one.id}>
                <hr className="section-rule" />
                <section className="overview-section" id={one.id}>
                  <h2>{one.title}</h2>
                  {one.about && <p className="empty">{one.about}</p>}
                  {one.fields.length > 0 && <Fields fields={fields} saved={saved} asks={one.fields} />}
                  {Panel && (
                    <Panel
                      done={() => {
                        refresh();
                        setRound((n) => n + 1);
                      }}
                    />
                  )}
                </section>
              </div>
            );
          })}
        </>
      )}

      {tab === "keys" && (
        <section className="overview-section">
          <Keys key={round} />
        </section>
      )}

      {tab === "file" && (
        <section className="overview-section">
          <Config key={round} loaded={refresh} />
        </section>
      )}
    </div>
  );
}

/** General instance settings: default agent, public URL, and owner address. */
const general = (agents: AgentSummary[]): Ask[] => [
  {
    path: "defaultAgent",
    label: "Default agent",
    kind: "choice",
    choices: [["", "First agent"], ...agents.map((one): [string, string] => [one.id, nameOf(one.id)])],
    about: "The agent opened when you go to the dashboard.",
  },
  {
    path: "serve.url",
    label: "Address of this page",
    placeholder: "https://chloe.example.com",
    about:
      "Where this page is opened from other machines, so an agent can send a link to a file. Host and port are changed in chloe.config.ts.",
  },
  {
    path: "owner",
    label: "Owner",
    placeholder: "telegram:123456789",
    about: "Who a job asks when it needs an answer. Leave empty to use the first person each channel allows.",
  },
];

/** The model's settings, with the ways to reach a model this copy has. */
const model = (sections: Sections | null): Ask[] => [
  {
    path: "model.defaultModel",
    label: "Default model",
    placeholder: "anthropic/claude-sonnet-5.5",
    about: "Used by any agent that does not pick its own.",
  },
  {
    path: "model.preferredRoute",
    label: "Ways to reach a model, in order",
    kind: "list",
    placeholder: (sections?.routes ?? ["direct", "gateway"]).join(", "),
    about: `Each call takes the first one that can run the model and is set up here. Any of ${(sections?.routes ?? ["direct", "gateway"]).join(", ")}. Empty is all of them, in that order.`,
  },
  {
    path: "model.models",
    label: "Models to pick from",
    kind: "list",
    placeholder: "anthropic/claude-sonnet-5.5, openai/gpt-5.5",
    about: "What a chat's menu and /models offer, and all that somebody invited may pick. Empty lists every model this machine can reach, for the owner alone.",
  },
  {
    path: "model.keys.anthropic",
    label: "Anthropic API key",
    kind: "secret",
    about: "Use Anthropic models with your own key, paid per call.",
  },
  {
    path: "model.keys.openai",
    label: "OpenAI API key",
    kind: "secret",
    about: "The same for OpenAI models.",
  },
  { path: "model.key", label: "Gateway key", kind: "secret", about: "For a gateway that reaches any model." },
  {
    path: "model.gatewayUrl",
    label: "Gateway address",
    placeholder: "https://ai-gateway.vercel.sh/v1/chat/completions",
    about: "Any gateway that takes OpenAI-style requests. It ends in /chat/completions.",
  },
  {
    path: "model.timeLimit",
    label: "Longest call, in minutes",
    kind: "number",
    about: "A call still going then is stopped and its run fails. 0 is no limit.",
  },
  {
    path: "model.quickModel",
    label: "Quick model",
    placeholder: "the quick one of each agent's route",
    about: "What Auto hands an easy message, and what names a new chat. Empty takes the quick model of the way each agent's own model is reached.",
  },
  {
    path: "model.judgeModel",
    label: "Model that grades evals",
    placeholder: "anthropic/claude-sonnet-5.5",
  },
];

/** How mail is sent, from the services this copy's plugins send through. */
const email = (sections: Sections | null): Ask[] => [
  {
    path: "email.provider",
    label: "Send mail with",
    kind: "choice",
    choices: sections?.emailProviders ?? [["none", "Nothing: only write it to the log"]],
    about: "For a job that sends mail without naming a service.",
  },
];

/**
 * What .env sets, by name, and a box to paste NAME=value lines into it. A
 * value is sent once and never shown again. `?key=NAME` in the address starts
 * the box with that name, which is how an agent sends its owner here.
 */
function Keys() {
  const [names, setNames] = useState<Key[] | null>(null);
  const [lines, setLines] = useState(() => {
    const name = new URLSearchParams(window.location.search).get("key");
    return name && /^CHLOE_[A-Z0-9_]+$/.test(name) ? `${name}=` : "";
  });
  const [trouble, setTrouble] = useState("");
  const [saved, setSaved] = useState(false);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    api.keys().then(setNames, () => setRefused(true));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setTrouble("");
    setSaved(false);
    try {
      setNames(await api.setKeys(lines));
      setLines("");
      setSaved(true);
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  async function remove(name: string) {
    if (!window.confirm(`Take ${name} out of .env?`)) return;
    try {
      setNames(await api.removeKey(name));
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  if (refused) return null;
  return (
    <>
      <p className="empty">
        Paste lines like <code>CHLOE_SOMETHING=value</code>. For Chloe to use one, <code>chloe.config.ts</code> must
        name it as <code>process.env.CHLOE_SOMETHING</code>.
      </p>
      <form className="overview-form" onSubmit={save}>
        <textarea
          rows={4}
          spellCheck={false}
          autoComplete="off"
          value={lines}
          onChange={(event) => {
            setLines(event.target.value);
            setSaved(false);
          }}
          placeholder="CHLOE_SOMETHING=..."
          aria-label="Lines for .env"
        />
        <div className="overview-actions">
          <button className="save-primary" type="submit" disabled={!lines.includes("=")}>
            Save to .env
          </button>
          {saved && <span className="dim">Saved. Settings reloaded.</span>}
        </div>
      </form>
      {trouble && <p className="bad">{trouble}</p>}
      {names && names.length === 0 && <p className="empty">.env sets nothing yet.</p>}
      {names && names.length > 0 && (
        <>
          <hr className="section-rule" />
          <table className="tight">
            <tbody>
              {names.map(({ name, inConfig }) => (
                <tr key={name}>
                  <td>
                    <code>{name}</code>
                  </td>
                  <td className="dim aside">{inConfig ? "" : "not referenced in chloe.config.ts"}</td>
                  <td className="right">
                    {name.startsWith("CHLOE_") && (
                      <button className="small" onClick={() => void remove(name)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/**
 * chloe.config.ts as text, for the settings, the default model and the
 * process.env lines that hand keys over.
 */
function Config({ loaded }: { loaded: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.config().then(
      (said) => {
        setText(said.text);
        setSaved(said.text);
      },
      () => setText(null),
    );
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (text === null) return;
    setTrouble("");
    setDone(false);
    setBusy(true);
    try {
      await api.saveConfig(text);
      setSaved(text);
      loaded();
      setDone(true);
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (text === null) return null;
  return (
    <form onSubmit={save}>
      <CodeEditor
        text={text}
        language="chloe.config.ts"
        onChange={(next) => {
          setText(next);
          setDone(false);
        }}
        label="chloe.config.ts"
      />
      <div className="overview-actions">
        <button className="save-primary" type="submit" disabled={busy || text === saved}>
          {busy ? "Checking…" : "Save config"}
        </button>
        {done && <span className="dim">Saved and loaded.</span>}
      </div>
      {trouble && <pre className="bad">{trouble}</pre>}
    </form>
  );
}
