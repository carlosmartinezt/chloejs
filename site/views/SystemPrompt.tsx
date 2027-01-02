import { useEffect, useState } from "react";

import { api, missing } from "../lib/api.ts";
import type { View } from "../lib/route.ts";
import type { PromptPart } from "../lib/types.ts";
import * as Icons from "./components/Icons.tsx";
import { Link } from "./components/Link.tsx";
import { Markdown } from "./components/Markdown.tsx";

/** Target route for an editable prompt part source. */
function targetFor(agent: string, link?: PromptPart["link"]): View | null {
  switch (link) {
    case "agent":
      return { at: "agent", agent };
    case "skills":
      return { at: "skills", agent };
    case "tools":
      return { at: "tools", agent };
    case "people":
      return { at: "people" };
    default:
      return null;
  }
}

/**
 * Everything a reply of an agent starts with, broken down into its dynamic
 * parts so it is clear where each line comes from (agent name, identity,
 * purpose, runtime, plugins, tools, skills, and clock).
 */
export function SystemPrompt({ agent }: { agent: string }) {
  const [said, setSaid] = useState<{ text: string; purpose: string; parts?: PromptPart[] } | null>(null);
  const [trouble, setTrouble] = useState("");
  const [raw, setRaw] = useState(false);

  useEffect(() => {
    let stale = false;
    setSaid(null);
    setTrouble("");
    api.prompt(agent).then(
      (found) => !stale && setSaid(found),
      (error: Error) => !stale && setTrouble(missing(error, "prompt")),
    );
    return () => void (stale = true);
  }, [agent]);

  const parts = said?.parts;

  return (
    <>
      <div className="head">
        <h1>System Prompt</h1>
        {parts && (
          <div className="modes" role="group" aria-label="View mode">
            <button type="button" className="mode" aria-pressed={!raw} onClick={() => setRaw(false)}>
              Parts
            </button>
            <button type="button" className="mode" aria-pressed={raw} onClick={() => setRaw(true)}>
              Raw
            </button>
          </div>
        )}
      </div>
      {trouble && <p className="empty frame bad">{trouble}</p>}
      {said === null && !trouble && <p className="dim">Loading</p>}
      {said !== null && (
        <>
          <p className="dim">
            What a reply to you on the dashboard starts with. Each section shows where it is pulled from; another
            channel, person, or set of tools changes only those parts.
          </p>

          {!raw && parts ? (
            <div className="prompt-parts">
              {parts.map((part, index) => {
                const to = targetFor(agent, part.link);
                const inline = part.about === "Name" || part.about === "Identity" || part.about === "Purpose" || part.about === "Date & time" || part.about === "Tools overview";
                return (
                  <section key={`${part.about}-${index}`} className="prompt-part">
                    {to ? (
                      <Link to={to} className="prompt-source linked" title={`Pulled from ${part.source} — click to edit`}>
                        <Icons.Dynamic />
                        <span>{part.source}</span>
                      </Link>
                    ) : (
                      <span className="prompt-source" title={`Pulled from ${part.source}`}>
                        <Icons.Dynamic />
                        <span>{part.source}</span>
                      </span>
                    )}
                    <div className="prompt-part-body prose">
                      {!inline && <h3 className="prompt-part-heading">{part.about}</h3>}
                      <PartBody agent={agent} part={part} purposePlaceholder={said.purpose} />
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <section className="told">
              <div className="prose">
                {said.text.split(said.purpose).map((part, n) => (
                  <div key={n}>
                    {n > 0 && (
                      <p>
                        <Link to={{ at: "agent", agent }} className="dyn-token" title="Pulled from Purpose (edit in Overview)">
                          <Icons.Dynamic />
                          <span>Purpose</span>
                        </Link>
                      </p>
                    )}
                    <Markdown text={part} />
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

/** Renders one prompt part, highlighting dynamic values pulled from agent fields with an inline icon badge. */
function PartBody({ agent, part, purposePlaceholder }: { agent: string; part: PromptPart; purposePlaceholder: string }) {
  const to = targetFor(agent, part.link);

  // Dynamic single-line fields like Name ("Your name is Chloe.") and Identity ("You are a Personal AI Assistant.").
  if (part.value && part.text.includes(part.value)) {
    const at = part.text.indexOf(part.value);
    const before = part.text.slice(0, at);
    const after = part.text.slice(at + part.value.length);
    const token = to ? (
      <Link to={to} className="dyn-token" title={`Pulled from ${part.source} — click to edit`}>
        <Icons.Dynamic />
        <span>{part.value}</span>
      </Link>
    ) : (
      <span className="dyn-token" title={`Pulled from ${part.source}`}>
        <Icons.Dynamic />
        <span>{part.value}</span>
      </span>
    );
    return (
      <p className="dyn-line">
        {before}
        {token}
        {after}
      </p>
    );
  }

  // Purpose placeholder pulled from the agent's Purpose (edited in Overview).
  if (part.about === "Purpose" && part.text.trim() === purposePlaceholder) {
    return (
      <p className="dyn-line">
        Your purpose is:{" "}
        <Link to={{ at: "agent", agent }} className="dyn-token" title="Pulled from Purpose — click to edit in Overview">
          <Icons.Dynamic />
          <span>Agent purpose</span>
        </Link>
      </p>
    );
  }

  return <Markdown text={part.text} />;
}
