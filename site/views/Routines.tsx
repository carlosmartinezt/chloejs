import { useState } from "react";

import { api } from "../lib/api.ts";
import { kindOf, nameOf } from "../lib/format.ts";
import { go } from "../lib/route.ts";
import type { AgentSummary } from "../lib/types.ts";
import { Link } from "./components/Link.tsx";

/**
 * What an agent runs on a clock or when asked: when each routine goes, what it
 * is written in, and the way to start one by hand, or to try one (run for real,
 * sending nothing, and opened on its run when it ends). A routine with no cron
 * line runs only when somebody or something asks for it.
 */
export function Routines({
  agent,
  id,
  running,
  fire,
  cannot,
  owner = true,
}: {
  agent?: AgentSummary;
  id: string;
  running: string[];
  fire: (agent: string, routine: string) => Promise<void>;
  /** Why whoever is signed in may not start a routine here, when they may not: somebody invited who was not given that. */
  cannot?: string;
  /** Only the owner can open the files a routine is made of. */
  owner?: boolean;
}) {
  const [trying, setTrying] = useState("");
  const [trouble, setTrouble] = useState("");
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
      </div>
      <p className="empty">What {nameOf(id)} runs on a clock, and what it will run when asked.</p>
      {trouble && <p className="bad">{trouble}</p>}
      {agent.routines.length === 0 ? (
        <p className="empty frame">
          Nothing on a clock.{owner && " Add a routine or workflow folder to routines in its definition."}
        </p>
      ) : (
        <ul className="ways">
          {agent.routines.map((routine) => {
            const now = running.includes(`${id}/${routine.id}`);
            return (
              <li key={routine.id}>
                <span className="line">
                  <b className="num">{routine.id}</b>
                  {routine.channels ? (
                    <span className="dim">answers {routine.channels.join(" and ")}</span>
                  ) : (
                    <button className="small" onClick={() => fire(id, routine.id)} disabled={now || Boolean(cannot)} title={cannot}>
                      {now ? "Running" : "Run now"}
                    </button>
                  )}
                  {owner && (
                    <button
                      className="small"
                      onClick={() => tryOut(routine.id)}
                      disabled={now || Boolean(trying)}
                      title="Run it for real, sending nothing: what it would have sent is listed on its run"
                    >
                      {trying === routine.id ? "Trying" : "Try"}
                    </button>
                  )}
                </span>
                {routine.description && <span className="does">{routine.description}</span>}
                <span className="num dim needs">
                  {routine.channels ? `each message on ${routine.channels.join(" and ")}` : (routine.when ?? routine.cron ?? "when started")} · {routine.timezone} · {routine.code ? "code" : routine.model}
                </span>
                {owner && routine.files.length ? (
                  <span className="num needs made">
                    {routine.files.map((path) => (
                      <Link key={path} to={{ at: "file", agent: id, path }} className={kindOf(path)}>
                        {path}
                      </Link>
                    ))}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
