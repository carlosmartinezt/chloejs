import type { ReactNode } from "react";

/** Small line icons, sized by the text beside them and coloured by it. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** More that can be done with something, in a menu. */
export const More = () => (
  <Icon>
    <circle cx="8" cy="3.5" r=".6" fill="currentColor" />
    <circle cx="8" cy="8" r=".6" fill="currentColor" />
    <circle cx="8" cy="12.5" r=".6" fill="currentColor" />
  </Icon>
);

/** Looking closely at one agent. */
export const Inspect = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2 L14 14" />
  </Icon>
);

/** Changing what it is: its purpose, its skills, its jobs. */
export const Edit = () => (
  <Icon>
    <path d="M2.6 13.4h3.1l7-7a1.6 1.6 0 0 0 0-2.2l-.9-.9a1.6 1.6 0 0 0-2.2 0l-7 7Z" />
    <path d="M9 4.4 11.6 7" />
  </Icon>
);

/** Saying something to it. */
export const Chat = () => (
  <Icon>
    <path d="M13.5 9.2a1.8 1.8 0 0 1-1.8 1.8H6l-3 2.4V4.3a1.8 1.8 0 0 1 1.8-1.8h6.9a1.8 1.8 0 0 1 1.8 1.8Z" />
  </Icon>
);

/** Starting a conversation, above the list of them. */
export const NewConversation = () => (
  <Icon>
    <path d="M7.5 3H4.2C3.5 3 3 3.500 3 4.200v7.600c0 .7.5 1.200 1.200 1.200h7.600c.7 0 1.200-.5 1.200-1.200V8.500" />
    <path d="m11.700 2.300 2 2L8.300 9.700l-2.600.6.6-2.600 5.400-5.400Z" />
  </Icon>
);

/** What it has been doing: line after line. */
export const Log = () => (
  <Icon>
    <path d="M2.4 4h11.2M2.4 8h11.2M2.4 12h7" />
  </Icon>
);

/** A folder, shut. */
export const Folder = () => (
  <Icon>
    <path d="M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3A1 1 0 0 0 2 4.5Z" />
  </Icon>
);

/** A folder, open. */
export const FolderOpen = () => (
  <Icon>
    <path d="M2 12V4.5a1 1 0 0 1 1-1h3.5L8 5h4a1 1 0 0 1 1 1v1" />
    <path d="M2 12l1.6-4.2a1 1 0 0 1 .9-.6h9.3a.6.6 0 0 1 .6.8L13 12.4a1 1 0 0 1-.9.6H3a1 1 0 0 1-1-1Z" />
  </Icon>
);

/** A file. */
export const File = () => (
  <Icon>
    <path d="M4 2h5l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z" />
    <path d="M9 2v3h3" />
  </Icon>
);

/** The files in a memory, as a tree. */
export const Files = () => (
  <Icon>
    <path d="M5 1.8h4.5L12 4.3v7.2a.8.8 0 0 1-.8.8H5a.8.8 0 0 1-.8-.8V2.6a.8.8 0 0 1 .8-.8Z" />
    <path d="M2.4 4.4v8.9c0 .5.4.9.9.9h6.5" />
  </Icon>
);

/** What runs on a clock. */
export const Clock = () => (
  <Icon>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 4.6V8l2.4 1.6" />
  </Icon>
);

/** What an agent can do: a tool it picks up. */
export const Tool = () => (
  <Icon>
    <path d="M10.3 1.9a3.4 3.4 0 0 0-4 4.5l-4 4a1.3 1.3 0 0 0 1.8 1.8l4-4a3.4 3.4 0 0 0 4.5-4L10.8 6 8.8 5.6 8.4 3.6Z" />
  </Icon>
);

/** What changed, in a memory that is a git repository. */
export const Branch = () => (
  <Icon>
    <circle cx="4.5" cy="3.5" r="1.4" />
    <circle cx="4.5" cy="12.5" r="1.4" />
    <circle cx="11.5" cy="5.5" r="1.4" />
    <path d="M4.5 4.9v6.2M11.5 6.9c0 2.4-3 2.1-6.2 4.3" />
  </Icon>
);

/** Shut a tab. */
export const Close = () => (
  <Icon>
    <path d="m4.5 4.5 7 7m0-7-7 7" />
  </Icon>
);

/** What a memory has served, and to whom. */
export const Record = () => (
  <Icon>
    <path d="M3 3.5h10M3 8h10M3 12.5h6" />
  </Icon>
);

/** How the memory view looks. */
export const Look = () => (
  <Icon>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8M3.6 3.6l1.3 1.3M11.1 11.1l1.3 1.3M3.6 12.4l1.3-1.3M11.1 4.9l1.3-1.3" />
  </Icon>
);

/** A password shown as it was typed. */
export const Eye = () => (
  <Icon>
    <path d="M1.5 8s2.4-4.3 6.5-4.3S14.5 8 14.5 8s-2.4 4.3-6.5 4.3S1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="1.9" />
  </Icon>
);

/** The same, hidden again. */
export const EyeOff = () => (
  <Icon>
    <path d="M1.5 8s2.4-4.3 6.5-4.3S14.5 8 14.5 8s-2.4 4.3-6.5 4.3S1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="1.9" />
    <path d="M2.6 2.6l10.8 10.8" />
  </Icon>
);

/** Opens in a new window, after a link to another site. */
export const NewWindow = () => (
  <Icon>
    <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
  </Icon>
);

/** A site with no mark of its own. */
export const Globe = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.6" />
    <path d="M2.4 8h11.2M8 2.4c1.6 1.6 2.4 3.4 2.4 5.6S9.6 12 8 13.6C6.4 12 5.6 10.2 5.6 8S6.4 4 8 2.4Z" />
  </Icon>
);

/** A menu inside a menu, opening to the side. */
export const Right = () => (
  <Icon>
    <path d="M6.5 4 10.5 8l-4 4" />
  </Icon>
);

/** The way a menu opens, beside the thing that opens it. */
export const Down = () => (
  <Icon>
    <path d="M4 6.5 8 10.5l4-4" />
  </Icon>
);

/** Looking through a list by words. */
export const Search = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.2" />
    <path d="m10.2 10.2 3.3 3.3" />
  </Icon>
);

/** A list of places, folded away until it is asked for: three lines. */
export const Menu = () => (
  <Icon>
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
  </Icon>
);

/** One agent as a whole: what it is, what it runs, what it has done. */
export const Card = () => (
  <Icon>
    <rect x="2.4" y="3" width="11.2" height="10" rx="1.6" />
    <path d="M2.4 6.4h11.2M5.6 9.2h5.2M5.6 11h3" />
  </Icon>
);

/** A way in: something arriving from outside. */
export const In = () => (
  <Icon>
    <path d="M9.4 2.6h2.8a1.4 1.4 0 0 1 1.4 1.4v8a1.4 1.4 0 0 1-1.4 1.4H9.4" />
    <path d="M2.6 8h6.6M6.8 5.4 9.4 8l-2.6 2.6" />
  </Icon>
);

/** A way out: something leaving for somewhere else. */
export const Out = () => (
  <Icon>
    <path d="M6.6 2.6H3.8a1.4 1.4 0 0 0-1.4 1.4v8a1.4 1.4 0 0 0 1.4 1.4h2.8" />
    <path d="M6.8 8h6.6M10.8 5.4 13.4 8l-2.6 2.6" />
  </Icon>
);

/** What an agent remembers: a book, held open. */
export const Memory = () => (
  <Icon>
    <path d="M8 4.3C6.8 3.3 5.3 2.9 3 2.9v8.5c2.3 0 3.8.4 5 1.4 1.2-1 2.7-1.4 5-1.4V2.9c-2.3 0-3.8.4-5 1.4Z" />
    <path d="M8 4.3v9.5" />
  </Icon>
);

/** Starting a conversation that has nothing in it yet. */
export const Plus = () => (
  <Icon>
    <path d="M8 3.4v9.2M3.4 8h9.2" />
  </Icon>
);

/** Sending what has been typed. */
export const Send = () => (
  <Icon>
    <path d="M8 13V3.6M4.2 7.4 8 3.4l3.8 4" />
  </Icon>
);

/** Down to the newest, at the end of a conversation. */
export const ToEnd = () => (
  <Icon>
    <path d="M8 3v9.4M4.2 8.6 8 12.6l3.8-4" />
  </Icon>
);

/** An agent's own pages: its settings, its memory and its log. Drawn on a 24 grid, so the stroke is scaled up to match the rest. */
export const Settings = () => (
  <Icon>
    <g transform="scale(.6667)" strokeWidth="2.15">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  </Icon>
);

/** Handing something to somebody else: out of a box. */
export const Share = () => (
  <Icon>
    <path d="M5.4 6.2H4.2a1.4 1.4 0 0 0-1.4 1.4v4.6a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4V7.6a1.4 1.4 0 0 0-1.4-1.4h-1.2" />
    <path d="M8 9.4V2.4M5.6 4.6 8 2.2l2.4 2.4" />
  </Icon>
);

/** An address: two links of a chain. */
export const Link = () => (
  <Icon>
    <path d="M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.9.9" />
    <path d="M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.2 9.1a2.6 2.6 0 0 0 3.7 3.7l.9-.9" />
  </Icon>
);

/** Taking a copy of something, onto the clipboard. */
export const Copy = () => (
  <Icon>
    <rect x="5.6" y="5.6" width="8" height="8" rx="1.6" />
    <path d="M10.4 3.4H3.9a1.6 1.6 0 0 0-1.6 1.6v6.5" />
  </Icon>
);

/** It worked. */
export const Tick = () => (
  <Icon>
    <path d="m3.2 8.4 3.2 3.2 6.4-7" />
  </Icon>
);

/** Loading the page again. */
export const Reload = () => (
  <Icon>
    <path d="M13 8a5 5 0 1 1-1.5-3.6" />
    <path d="M13 2.6v2.6h-2.6" />
  </Icon>
);

/** Going back to where you came from. */
export const ArrowLeft = () => (
  <Icon>
    <path d="M12.5 8H3.5M7 4.2 3.2 8 7 11.8" />
  </Icon>
);

/** Leaving a session. */
export const SignOut = () => (
  <Icon>
    <path d="M6.4 2.6H3.8a1.4 1.4 0 0 0-1.4 1.4v8a1.4 1.4 0 0 0 1.4 1.4h2.6" />
    <path d="M10.4 5.2 13.4 8l-3 2.8M13.2 8H6.2" />
  </Icon>
);

/** One person's own account. */
export const User = () => (
  <Icon>
    <circle cx="8" cy="5.2" r="2.6" />
    <path d="M3 13.4c.7-2.4 2.6-3.6 5-3.6s4.3 1.2 5 3.6" />
  </Icon>
);

/** People invited to this copy. */
export const People = () => (
  <Icon>
    <circle cx="6" cy="5.4" r="2.2" />
    <path d="M2 13.2c.6-2 2.1-3 4-3s3.4 1 4 3" />
    <circle cx="11.4" cy="6" r="1.8" />
    <path d="M11.4 9.8c1.3.2 2.3 1 2.7 2.4" />
  </Icon>
);

/** A token for another system. */
export const Key = () => (
  <Icon>
    <circle cx="5.4" cy="8" r="2.8" />
    <path d="M8.2 8h5.6M11.6 8v2.2M13.6 8v1.6" />
  </Icon>
);

/** Questions and documentation. */
export const Help = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M6.2 6.2a1.8 1.8 0 0 1 3.4.6c0 1.2-1.6 1.4-1.6 2.6" />
    <circle cx="8" cy="11.8" r=".5" fill="currentColor" />
  </Icon>
);

/** An agent's purpose: a shooting star. */
export const ShootingStar = () => (
  <Icon>
    <path d="M10.5 2.5 11.4 5 14 5.8 11.4 6.6 10.5 9.2 9.6 6.6 7 5.8 9.6 5Z" />
    <path d="M6.5 9.5 2.4 13.6M5 7.4 2.4 10M8.6 11 6 13.6" />
  </Icon>
);

/** A dynamic value pulled from an agent field or runtime setting. */
export const Dynamic = () => (
  <Icon>
    <path d="M9.2 1.8 4 8.8h4l-1.2 5.4L12 7.2H8Z" />
  </Icon>
);
