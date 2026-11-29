// Self improvement: an agent changing its own purpose, skills, jobs and code
// when its owner asks, each change a commit a person can undo. Its one tool is
// selfWriteFile; the rest is what the agent is told about changing itself.
import { abilityOn } from "#chloe/load/abilities";
import type { Plugin, Reply } from "#chloe/load/plugin";
import { dashboardAddress } from "#chloe/core/turn";
import { selfWriteTools } from "./tools.ts";

declare module "#chloe/load/abilities" {
  interface Abilities {
    /**
     * Adds the tool `selfWriteFile`, which lets the agent change its own files:
     * its purpose, skills and jobs, and its code (`agent.ts`, jobs, tools,
     * services, channels, scripts). On by default, which suits an agent that is
     * still being shaped; switch it off once it does what you want.
     *
     * Each change is saved as a git commit, so you can see it and undo it on
     * the dashboard. A change with code in it is loaded and type checked first,
     * and put back with the reason when that fails. The agent can only use this
     * tool in a reply to a message from its owner. It cannot use it after
     * another tool in the same reply has read something from outside the agent
     * (an email, a web page, a script's output, one of its past runs). It never
     * writes its `evals/` folder or its memory.
     *
     * Warning: code the agent writes then runs on your machine with the same
     * rights as chloe.
     *
     * Every agent can already read its own files in every turn
     * (`ownListFiles`, `ownReadFile`) and its past runs (`ownListRuns`,
     * `ownReadRun`), and try one of its jobs (`ownTryJob`), in replies to its
     * owner. It does not need this setting for that.
     */
    selfImprovement?: boolean;
  }
}

export const selfImprovement: Plugin = {
  name: "self-improvement",
  abilities: [
    {
      name: "selfImprovement",
      label: "Self improvement",
      on: true,
      does: "Changes its own purpose, skills, jobs and code when you ask it to. Each change is a commit you can undo.",
      tools: ["selfWriteFile"],
      make: (home) => selfWriteTools()(home),
    },
  ],
  words(agent, reply) {
    if (!abilityOn(agent.abilities, "selfImprovement")) return [];
    const sections = [
      { about: "How you grow", text: howYouGrow(reply) },
      { about: "What you run on", text: whatYouRunOn(reply) },
      { about: "Changing yourself", text: cannotChange(reply) },
    ];
    return sections.filter((one) => one.text);
  },
};

/**
 * What it is told in every turn but a guest's: that what it cannot do is what
 * it cannot do yet, and that work done the same way again can become a habit
 * in code. Kept to two sentences because it is in every conversation: at more
 * length it pulls a chat about anything toward an offer to automate it.
 */
function howYouGrow({ guest }: Reply): string {
  if (guest) return "";
  return (
    "What you cannot do, you cannot do yet: say so, and what it would take (a skill, tool, connection or job), " +
    "which your owner can ask you to add. When a finished task is one you repeat, offer in one line to make it a habit " +
    "(a script or job), and check for one you already have before doing such work by hand."
  );
}

/**
 * What it is told in a turn its owner wrote: where to look before changing
 * itself, and that a secret goes in the Configuration page, never a chat.
 * Its files and the guides are not listed here: `ownListFiles` lists the
 * files, and `ownReadGuide` carries the list of guides. Empty for any other
 * turn.
 */
function whatYouRunOn({ tools }: Reply): string {
  if (!tools.ownReadGuide) return "";
  const changing = tools.selfWriteFile
    ? "To change yourself, list your files, read every file and guide needed in one step (one ownReadFile and one " +
      "ownReadGuide call), then write them all in one selfWriteFile call. "
    : "";
  const dashboard = dashboardAddress();
  return (
    "You run on Chloe, which can give you connections (like Gmail), channels (like Telegram), web pages, scripts and " +
    "scheduled jobs. Asked for something new or to change yourself, read the guides it needs first, then do it or say " +
    "what your owner must do. " +
    changing +
    `Never ask for a secret in a chat: send your owner to ${dashboard}/configuration (or ${dashboard}/configuration?key=<the name> ` +
    "for a key with no form). A setting with no form goes in chloe.config.ts, which you cannot write: give the line. " +
    "Sign-ins like Google's are done by Chloe with a link, never by you."
  );
}

/**
 * What it is told in a turn that cannot change it: who can ask for a change,
 * and what to do with a lesson meanwhile. Empty in a turn that can.
 */
function cannotChange({ tools, user }: Reply): string {
  if (Object.values(tools).some((one) => one.changesAgent)) return "";
  // A token's turn is `api:<token id>`. Without this the model guessed why it
  // could not, and told its owner a change would be applied after the turn.
  const where = user?.startsWith("api:")
    ? "This message came from a program with an API token, which never can: they must ask on another channel. "
    : "";
  return (
    "You cannot change your purpose, skills or jobs in this turn, and nothing will after it: only your owner can " +
    "ask, in a message to you. " +
    where +
    (!tools.memoryEditFile ? "If" : "Keep lessons in your memory. If") +
    " one of those files should change, say which and how in one line, so they can ask."
  );
}
