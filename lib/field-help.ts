// In-app help for the Mellerick Field phone app (Justin, 2 Dec 2026: "a help
// function to show the boys how to do anything they ask"). One list of how-to
// topics, searched on the phone with no signal, and handed to Claude by
// /api/help/ask so a typed question gets an answer in the app's own words.
//
// Mirrored byte for byte from the first export at mobile/lib/fieldHelp.ts
// (tests/unit/field-help.test.ts) — change this file first, then copy.
// NO MONEY: technicians read every word of this, so it never mentions a price,
// rate or cost (the test checks).

export interface HelpTopic {
  id: string;
  title: string;
  keywords: string[];
  steps: string[];
  tip?: string;
}

const STOP_WORDS = new Set(
  "a an and are at be can do does for from get have how i if in is it its me my of on or the this to up what when where which why with you your".split(" ")
);

/** Lower-case words with punctuation removed and filler words dropped. */
export function helpWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

// "photos" finds "photo", "clocking" finds "clock".
function stem(word: string): string {
  return word.replace(/(ing|es|s|ed)$/, "") || word;
}

/** How well a topic answers a question; 0 = not at all. */
export function scoreHelpTopic(topic: HelpTopic, query: string): number {
  const q = query.toLowerCase().trim();
  const words = helpWords(q).map(stem);
  if (words.length === 0) return 0;
  let score = 0;
  for (const kw of topic.keywords) {
    const k = kw.toLowerCase();
    if (k.includes(" ") && q.includes(k)) score += 6;
  }
  const title = new Set(helpWords(topic.title).map(stem));
  const keys = new Set(topic.keywords.flatMap((k) => helpWords(k)).map(stem));
  const body = new Set(helpWords(`${topic.steps.join(" ")} ${topic.tip ?? ""}`).map(stem));
  for (const w of words) {
    if (title.has(w)) score += 3;
    if (keys.has(w)) score += 3;
    else if (body.has(w)) score += 1;
  }
  return score;
}

/** The best topics for a question, best first. An empty question lists them all. */
export function searchHelp(query: string, topics: readonly HelpTopic[] = HELP_TOPICS, limit = 8): HelpTopic[] {
  if (helpWords(query).length === 0) return [...topics];
  return topics
    .map((t, i) => ({ t, i, s: scoreHelpTopic(t, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.t);
}

/** The whole guide as plain text, for the AI's instructions. */
export function helpGuideText(topics: readonly HelpTopic[] = HELP_TOPICS): string {
  return topics
    .map((t) => [`## ${t.title} [${t.id}]`, ...t.steps.map((s, i) => `${i + 1}. ${s}`), ...(t.tip ? [`Tip: ${t.tip}`] : [])].join("\n"))
    .join("\n\n");
}

/** A question the help box accepts: 3–300 characters once trimmed. */
export const HELP_QUESTION_MAX = 300;
export function cleanHelpQuestion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const q = raw.replace(/\s+/g, " ").trim();
  return q.length >= 3 && q.length <= HELP_QUESTION_MAX ? q : null;
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "sign-in",
    title: "How do I sign in?",
    keywords: ["sign in", "log in", "login", "logon", "password", "email", "account", "can't get in"],
    steps: [
      "Open Mellerick Field.",
      "Type your work email in \"Email\" and your password in \"Password\".",
      "Tap \"Sign In\".",
      "No account yet? Accounts are set up by the Mellerick office — ask them.",
    ],
    tip: "Signing in needs signal. After that, your jobs are kept on the phone.",
  },
  {
    id: "forgot-password",
    title: "How do I reset my password?",
    keywords: ["forgot password", "reset password", "lost password", "locked out", "new password", "can't log in"],
    steps: [
      "On the sign-in screen, type your email in \"Email\" first.",
      "Tap \"Forgot password?\".",
      "Check your email and open the link.",
      "Set a new password, then sign in with it.",
    ],
    tip: "Needs signal. If the email doesn't come, check junk mail or ask the office.",
  },
  {
    id: "sign-out",
    title: "How do I sign out?",
    keywords: ["sign out", "log out", "logout", "switch user", "shared phone", "hand phone over"],
    steps: [
      "Go to the \"My Jobs\" tab.",
      "Tap \"Sign out\" at the top.",
      "If it says items haven't synced, tap Cancel, get signal and wait for them to send.",
      "Only tap \"Sign out anyway\" if you're happy to lose those changes.",
    ],
    tip: "Signing out with unsynced items deletes them from the phone for good.",
  },
  {
    id: "my-jobs",
    title: "Where are my jobs for today?",
    keywords: ["my jobs", "today", "jobs list", "schedule", "what am i doing", "where am i going", "booked", "upcoming"],
    steps: [
      "Tap \"My Jobs\" at the bottom.",
      "Jobs are split into \"Today\", \"Upcoming\" and \"Earlier — not finished\".",
      "Tap \"Navigate\" on a card for directions.",
      "Tap a card to open the job.",
      "Pull down on the list to refresh it.",
    ],
    tip: "Works offline once the jobs have synced to the phone.",
  },
  {
    id: "job-dropped-off",
    title: "Why did a job drop off My Jobs?",
    keywords: ["job gone", "job disappeared", "missing job", "dropped off", "can't find job", "not on my jobs"],
    steps: [
      "A job leaves My Jobs once you tap \"Finish for today\" or sign it off, unless you're booked on it again on a later day.",
      "If you're back there tomorrow, the office books you and it comes back.",
      "To open it now, go to the \"Search\" tab and type the job number, customer or address.",
    ],
  },
  {
    id: "search-job",
    title: "How do I find a job?",
    keywords: ["search", "find job", "look up", "job number", "address", "customer", "plans for another job"],
    steps: [
      "Tap \"Search\" at the bottom.",
      "Type a job number, customer or address (at least a couple of letters).",
      "Tap the job to open it, or \"Navigate\" for directions.",
    ],
    tip: "Search needs signal. On a job you're not booked on you can see the Overview, Documents and Photos.",
  },
  {
    id: "start-work-on-job",
    title: "How do I start work on a job I'm not booked on?",
    keywords: ["start work", "not booked", "pop in", "add myself", "clock onto other job", "unscheduled job", "drop in"],
    steps: [
      "Find the job in the \"Search\" tab and open it.",
      "On the Overview, tap \"Start work on this job\".",
      "Tap the cost centre you're doing — your hours go against it.",
      "Tap \"Clock on\" to confirm.",
      "The job now shows on the office schedule as added by you, and you have the full job screen.",
    ],
    tip: "Needs signal. If there's no open cost centre, ask the office to add one first.",
  },
  {
    id: "job-screen",
    title: "How do I get around the job screen?",
    keywords: ["job screen", "tabs", "menu", "extras", "all", "today", "where is", "find tab"],
    steps: [
      "\"Today\" shows the big buttons: Clock on/off, Photo, Note, Finish and Extra work, with the job details below.",
      "\"Extras ▾\" opens Day Works, Orders, Extra work and Mistakes.",
      "\"All ▾\" lists every section of the job, such as Time, Photos, Documents, Notes and Signature.",
      "Tap \"Cancel\" to close a menu.",
    ],
  },
  {
    id: "today-checklist",
    title: "What should I do next on a job?",
    keywords: ["next step", "checklist", "today card", "what next", "steps", "order of things"],
    steps: [
      "Open the job and look at the \"Today\" card.",
      "It walks you through: Clock on, Order materials, Confirm deliveries, Record progress, then Finish for today or Complete the job.",
      "Done steps are ticked. The next one is highlighted — tap its button.",
    ],
  },
  {
    id: "clock-on",
    title: "How do I clock on?",
    keywords: ["clock on", "clock in", "punch on", "start time", "start", "sign in to job", "log hours"],
    steps: [
      "Open the job.",
      "Tap \"Clock on\" on the Today screen (or \"Clock In\" on the Time tab).",
      "If it asks \"Which are you working on?\", tap the stage you're doing.",
      "You'll see the \"Clocked on at …\" banner at the top.",
    ],
    tip: "Works offline — it sends when you get signal.",
  },
  {
    id: "clock-off",
    title: "How do I clock off?",
    keywords: ["clock off", "clock out", "punch off", "finish time", "stop clock", "end of day"],
    steps: [
      "Tap \"Clock off\" on the \"Clocked on at …\" banner, or",
      "open the job and tap \"Clock off\" on the Today screen or the Time tab.",
      "Confirm when it asks.",
    ],
    tip: "Finishing for the day or signing a job off also clocks you off that job. Works offline.",
  },
  {
    id: "pick-stage",
    title: "How do I pick the right stage / cost centre when I clock on?",
    keywords: ["stage", "cost centre", "cost center", "which stage", "wrong stage", "assign to stage", "sewer", "stormwater"],
    steps: [
      "If you're booked on a stage, the app uses that one.",
      "If the job has more than one open stage, a list pops up — tap the one you're doing, then \"Clock on\".",
      "To change an entry later, go to the Time tab and use the stage picker on that entry (\"Assign to stage...\").",
    ],
    tip: "Getting the stage right keeps each stage's hours honest.",
  },
  {
    id: "repairs-stage",
    title: "How do I clock on for repairs on a finished stage?",
    keywords: ["repairs", "back for repairs", "go back", "fix", "finished stage", "callback"],
    steps: [
      "Tap \"Clock on\" on the job.",
      "In the list, look under \"Back for repairs\".",
      "Tap \"Repairs — …\" for the stage you're fixing.",
    ],
    tip: "Repair time doesn't count against the finished stage's hours.",
  },
  {
    id: "fix-time",
    title: "How do I fix a wrong clock time?",
    keywords: ["wrong time", "edit time", "fix hours", "change time", "correct", "timesheet", "mistake in hours"],
    steps: [
      "Open the job and go to the Time tab.",
      "Tap the entry in the \"Time Log\".",
      "Change \"Start\" and \"End\" in \"Edit Time Entry\".",
      "Tap \"Save\".",
    ],
    tip: "An entry can't be longer than 24 hours — split it into a day each.",
  },
  {
    id: "forgot-clock",
    title: "I forgot to clock on or off — what do I do?",
    keywords: ["forgot", "forgot to clock", "missed clock", "didn't sign out", "add time", "manual entry", "still clocked on"],
    steps: [
      "Forgot to clock off: open the job's Time tab, tap the open entry, set the real \"End\" time and tap \"Save\".",
      "Forgot to clock on: tap \"Add manual entry\" on the Time tab.",
      "Pick \"Work\" or \"Travel\", set \"Start\" and \"End\", then tap \"Save\".",
      "If you get a morning \"You didn't sign out\" notification, tap it — it opens the entry to fix.",
    ],
  },
  {
    id: "auto-clock",
    title: "How does auto clock on/off work?",
    keywords: ["auto clock", "automatic", "geofence", "gps", "location", "clocked me on", "clocked me off"],
    steps: [
      "When you arrive at a job site that has a map pin, the app clocks you on by itself.",
      "When you leave the site, it clocks you off.",
      "Check the line on the Time tab — e.g. \"Auto clock is on.\"",
      "If it says auto clock is off or only works while the app is open, tap \"Settings\" and fix the location setting.",
    ],
    tip: "It sleeps outside work hours — clock on by hand if you're working late or early.",
  },
  {
    id: "location-always",
    title: "How do I set location to \"Always\" for auto clock?",
    keywords: ["location", "always", "permission", "allow all the time", "background", "gps settings", "precise"],
    steps: [
      "When the app explains \"Automatic clock in and out\", tap \"Continue\".",
      "On the next screens choose \"Allow all the time\" (iPhone: \"Always\").",
      "Missed it? On the job's Time tab tap \"Settings\" and set Location to Always, with Precise Location on.",
    ],
    tip: "\"No thanks — I'll clock in by hand\" turns auto clock off; you then clock on and off yourself.",
  },
  {
    id: "set-site-location",
    title: "How do I fix a site that has no map pin?",
    keywords: ["map pin", "site location", "no location", "pin wrong", "gps", "set location", "site not found"],
    steps: [
      "Stand on the site.",
      "Open the job's Overview.",
      "Tap \"📍 Set site location here\" (or \"📍 Pin wrong? Set it here\").",
      "Confirm when it asks.",
    ],
    tip: "Needs signal and a good GPS fix. With a pin set, auto clock works there next time.",
  },
  {
    id: "clock-prompts",
    title: "Why is the app asking me to clock on or off?",
    keywords: ["prompt", "stopped here", "are you at", "left the site", "still clocked on", "notification", "pop up"],
    steps: [
      "Stopped at a site with no map pin for 15 min? It asks if you're at the job — tap \"Yes — clock on\" or \"No, I'm not on site\".",
      "Left the site? It asks to clock you off — tap \"Yes — clock off\" or \"Still working\".",
      "Still clocked on at 5 pm (and 7 pm)? Tap \"Clock off now\" or \"Still working\".",
    ],
    tip: "The app only asks — it never clocks you on or off by itself for these sites.",
  },
  {
    id: "take-photo",
    title: "How do I take a photo on a job?",
    keywords: ["photo", "picture", "camera", "pic", "snap", "timestamp", "take photo"],
    steps: [
      "Open the job and tap \"Photo\" (or open the Photos section).",
      "Tap \"📷 Timestamp Camera\".",
      "Pick the folder and Before / After / General.",
      "Tap \"Use Photo\", or \"Retake\" to try again.",
    ],
    tip: "Works offline — photos upload when you get signal.",
  },
  {
    id: "gallery-photo",
    title: "How do I add a photo from my camera roll?",
    keywords: ["gallery", "camera roll", "photo library", "existing photo", "upload photo", "old photo"],
    steps: [
      "Open the job's Photos section.",
      "Tap \"🖼️ Gallery\".",
      "Pick the photo, then pick Before, After or General.",
    ],
    tip: "Works offline — it uploads when you get signal.",
  },
  {
    id: "photo-folders",
    title: "How do I put photos in the right folder?",
    keywords: ["folder", "photo folder", "drains", "soil", "rough in", "fit off", "r1", "r2", "repairs", "plans", "camera inspections", "move photo"],
    steps: [
      "On the Photos section, tap a folder under \"New photos go in\" before you take photos.",
      "The phone remembers that folder for this job.",
      "To move a photo, tap it, tap the folder button, then pick the folder under \"Move photo to\".",
    ],
    tip: "Folders: Plans, Drains, Soil & Rock, R1, R2, Rough In, Fit Off, Camera Inspections, Repairs, Other.",
  },
  {
    id: "before-after",
    title: "How do I mark a photo Before or After?",
    keywords: ["before", "after", "general", "tag", "repair photos", "before and after"],
    steps: [
      "Take or pick the photo.",
      "Tap \"Before\", \"After\" or \"General\" on the preview.",
      "For repairs, put it in the Repairs folder and tag it Before or After.",
    ],
  },
  {
    id: "photos-waiting",
    title: "Why does a photo say \"Waiting to upload\"?",
    keywords: ["waiting to upload", "photo not uploading", "uploading", "stuck photo", "didn't load", "photos waiting"],
    steps: [
      "The photo is saved on your phone and waiting for signal.",
      "Get signal and keep the app open for a moment — it shows \"Uploading …%\".",
      "Don't delete the app or sign out until they've gone.",
    ],
    tip: "A failed upload retries by itself.",
  },
  {
    id: "documents",
    title: "How do I upload a camera report or document?",
    keywords: ["document", "camera report", "cctv", "pdf", "upload file", "plans", "certificate", "permit"],
    steps: [
      "Open the job and go to Documents (under \"All ▾\").",
      "Tap \"Take photo\", \"Add photo\" or \"Choose file (PDF, photo)\".",
      "Give it a \"Name\" and pick the \"Folder\" (camera reports go in Camera Inspections).",
      "Tap \"Upload\".",
    ],
    tip: "Needs signal. Up to 50 MB, PDF or photo. Videos go by Google Drive or Dropbox link, not the app.",
  },
  {
    id: "plans",
    title: "Where are the plans for a job or site?",
    keywords: ["plans", "drawings", "site plans", "documents", "specs", "layout"],
    steps: [
      "Open the job and go to Documents.",
      "Open the \"Plans\" folder.",
      "Scroll down to \"Plans from other jobs at this site\" for plans saved on other jobs there.",
      "Tap a document to open it.",
    ],
    tip: "Opening documents needs signal.",
  },
  {
    id: "notes",
    title: "How do I add a note to a job?",
    keywords: ["note", "notes", "comment", "message", "log", "write"],
    steps: [
      "Open the job and tap \"Note\" (or open Notes).",
      "Under \"Stage Notes\", pick the stage first.",
      "Type your note, or tap \"Record note\" and talk.",
      "Tap \"Add\".",
    ],
    tip: "Works offline — it sends when you get signal.",
  },
  {
    id: "voice-note",
    title: "How do I record a note by voice and tidy it up?",
    keywords: ["voice", "dictate", "talk", "record note", "speech", "polish", "ai", "spelling"],
    steps: [
      "On Notes, pick the stage, then tap \"Record note\".",
      "Talk — the words appear as you speak. Tap \"Stop\" when done.",
      "Tap \"Polish with AI\" to tidy the wording.",
      "Check it, then tap \"Add\".",
    ],
    tip: "Polish needs signal. Offline you can still add the note as typed.",
  },
  {
    id: "edit-note",
    title: "How do I change or delete a note?",
    keywords: ["edit note", "delete note", "wrong note", "change note", "remove note", "typo"],
    steps: [
      "Open the job's Notes.",
      "Find your stage note and tap the pencil to edit, or the bin to delete.",
      "Tap \"Save\", or confirm the delete.",
    ],
    tip: "You can only change your own notes. Works offline.",
  },
  {
    id: "finish-for-today",
    title: "How do I finish for the day but come back tomorrow?",
    keywords: ["finish for today", "end of day", "going home", "coming back", "not finished", "day finish", "knock off"],
    steps: [
      "Open the job and tap \"Finish\" (or go to Signature).",
      "Tap \"Finish for today\".",
      "Type what got done today and what's left.",
      "Tap \"Finish for today\" to save — you're clocked off.",
    ],
    tip: "This never closes the stage or the job. Works offline.",
  },
  {
    id: "complete-job",
    title: "How do I sign off a job or stage with the customer?",
    keywords: ["complete", "sign off", "signature", "job done", "finished", "customer sign", "stage complete"],
    steps: [
      "Open the job and tap \"Finish\".",
      "Tap \"Stage / job complete\".",
      "If it asks \"Which stages are complete?\", tick the ones you finished.",
      "Under \"Who is signing off?\" tap \"The customer\".",
      "Enter the \"Customer Name\", get them to sign, then tap \"Confirm\".",
    ],
    tip: "If other stages are still open, only the ticked stages close and the job stays open. You're clocked off.",
  },
  {
    id: "customer-not-on-site",
    title: "How do I sign off when the customer isn't there?",
    keywords: ["customer not on site", "no customer", "sign as me", "nobody home", "complete as technician"],
    steps: [
      "Open the job, tap \"Finish\", then \"Stage / job complete\".",
      "Tap \"Me (customer not here)\".",
      "Tick the stages if asked, then confirm.",
    ],
    tip: "No customer name or signature needed — the office sees you signed it off.",
  },
  {
    id: "voice-report",
    title: "How do I record a voice report for the job?",
    keywords: ["voice report", "completion report", "job report", "talk through", "record"],
    steps: [
      "Open the job's Signature section.",
      "Under \"Voice Report (optional)\" tap \"Start Recording\".",
      "Talk through the job, then tap \"Stop\".",
      "Fix anything misheard, then tap \"Save report\".",
    ],
    tip: "Saves offline and sends when you're back online.",
  },
  {
    id: "didnt-make-it",
    title: "I couldn't get to a booked job — how do I tell the office?",
    keywords: ["didn't make it", "couldn't get there", "missed job", "no access", "rain", "weather", "ran out of time", "sick"],
    steps: [
      "On the job card in My Jobs, or the job's \"Couldn't get to it?\" card, tap \"Didn't make it\".",
      "Pick why: Ran out of time, Previous job ran over, Site not ready / no access, Weather, Sick / unavailable or Other.",
      "Add a note (needed for Other).",
      "Tap \"Confirm\". Changed your mind? Tap \"Undo\".",
    ],
    tip: "The booking stays where it is and the office reschedules it. Works offline.",
  },
  {
    id: "sent-back",
    title: "What does \"Sent back by the office\" mean?",
    keywords: ["sent back", "rejected", "red banner", "office sent back", "not approved", "redo"],
    steps: [
      "The office has looked at the job and something needs fixing.",
      "Read their note in the red banner on the job.",
      "Sort it out, then sign the job off again — it goes back to the office for approval.",
    ],
    tip: "If there's no note, ask the office what's needed.",
  },
  {
    id: "scheduling-note",
    title: "Where do I see the office's note for my booking?",
    keywords: ["scheduling note", "booking note", "instructions", "office note", "message from office"],
    steps: [
      "Open the job.",
      "The \"Scheduling note\" banner shows the office's note for your booking.",
      "Tap \"Got it\" to tuck it away.",
    ],
  },
  {
    id: "extra-work",
    title: "How do I record extra work (something I wasn't sent to do)?",
    keywords: ["extra work", "extra", "hit rock", "not in quote", "not in scope", "something else", "broken", "change", "additional work", "variation"],
    steps: [
      "Open the job and tap \"Extra work\" on the Today screen (or \"Extras ▾\" then Extra work).",
      "Tap \"Record extra work\".",
      "Take the before photo, then tap \"Next\".",
      "Say what needs doing — type it, or tap \"Speak instead\" — and tap \"Save and carry on\".",
      "Tap \"Start\" when you begin and \"Finish\" when it's done.",
      "Take the after photo, add any materials used (or a photo of the docket), then tap \"Send\".",
    ],
    tip: "Works offline — each step is saved on your phone the moment you do it. You don't decide what it's called; the office sorts out the rest.",
  },
  {
    id: "extra-work-ok-first",
    title: "How do I get the office's OK before doing extra work?",
    keywords: ["ok first", "get the ok", "approval", "ask the office", "permission", "wait for office", "do not start"],
    steps: [
      "Record the extra work as usual (Extras ▾ → Extra work → Record extra work).",
      "On \"What needs doing?\" tick \"Get the OK first\", then tap \"Save and ask the office\".",
      "The office is told straight away. The screen says \"Do not start. Wait for the office to reply.\"",
      "When they reply you get a notification. \"OK to go ahead\" — tap Start. \"Don't do this\" — close it off and send it.",
    ],
    tip: "Tap \"Check for a reply\" to look again.",
  },
  {
    id: "extra-work-time",
    title: "Does extra work come off my job time?",
    keywords: ["extra work time", "start", "finish", "clock", "hours", "time on extra work", "counted twice"],
    steps: [
      "Pressing \"Start\" on extra work moves your clock onto the extra work.",
      "Pressing \"Finish\" puts you back on the stage you were on (or clocks you off if you weren't clocked on before).",
      "So the time is never counted twice.",
    ],
    tip: "You can still clock off at any time.",
  },
  {
    id: "extra-work-unsent",
    title: "Why can't I finish for today or complete the job?",
    keywords: ["can't finish", "blocked", "extra work not sent", "unsent", "finish for today", "complete job", "won't let me"],
    steps: [
      "If it says you have extra work that hasn't been sent, open Extras ▾ → Extra work.",
      "Tap the one marked \"Not sent yet\" and go to \"Send to the office\".",
      "Tap \"Send\" — or \"Send as still open…\" and say why (e.g. waiting on a part).",
    ],
    tip: "Clocking off is never blocked.",
  },
  {
    id: "log-mistake",
    title: "How do I log a mistake?",
    keywords: ["mistake", "rework", "damage", "wrong material", "stuff up", "callback", "broke"],
    steps: [
      "Open the job, tap \"Extras ▾\" then Mistakes.",
      "Tap \"Log mistake\".",
      "Pick what kind of mistake, the stage, and the cause if you know.",
      "Say what went wrong and add photos (\"Take photo\" or \"From library\").",
      "Tick your time that went on fixing it, then tap \"Log mistake\".",
    ],
    tip: "Needs signal.",
  },
  {
    id: "supplier-po",
    title: "How do I order materials from a supplier?",
    keywords: ["order", "po", "purchase order", "supplier", "materials", "reece", "plumbers co-op", "quarry", "po number"],
    steps: [
      "Open the job, tap \"Extras ▾\" then Orders.",
      "Tap \"+ Raise Purchase Order\".",
      "Pick the cost centre, then \"Choose a supplier\".",
      "Add the items, delivery address and date if needed.",
      "Choose \"Email the supplier\" or \"Phone / counter\", then send to get the PO number.",
    ],
    tip: "Needs signal. Quote the PO number to the supplier so the bill comes back to this job.",
  },
  {
    id: "delivered",
    title: "How do I mark an order delivered?",
    keywords: ["delivered", "delivery", "docket", "goods arrived", "received", "materials arrived"],
    steps: [
      "Open the job's Orders.",
      "Tap \"✓ Delivered\" on the order.",
      "Take a photo of the delivery docket when it asks.",
    ],
    tip: "Needs signal.",
  },
  {
    id: "day-works",
    title: "How do I log a Day Works / hire day?",
    keywords: ["day works", "hire", "machine", "excavator", "wet hire", "dry hire", "float", "engine hours"],
    steps: [
      "Open the job, tap \"Extras ▾\" then Day Works.",
      "Tap \"+ Add day\".",
      "Pick the machine and how it's hired.",
      "Fill in the hours, days or meter readings, and what the machine did today.",
      "Tap \"Save\".",
    ],
    tip: "Needs signal. Machines with no setup are greyed out — ask the office.",
  },
  {
    id: "builder-signs-day-works",
    title: "How do I get the builder to sign Day Works?",
    keywords: ["builder sign", "sign off", "day works signature", "rep sign", "lock"],
    steps: [
      "On the Day Works entry, tap \"Get builder to sign\".",
      "Hand the phone over. They type their name and sign in the box.",
      "Tap \"Sign\".",
    ],
    tip: "Once signed, the line is locked and can't be edited. Needs signal.",
  },
  {
    id: "truck-loads",
    title: "How do I log a truck load (material in / spoil out)?",
    keywords: ["truck load", "load", "cartage", "spoil", "material in", "dirt", "tip", "quarry", "rock", "docket"],
    steps: [
      "Open the job's Day Works and scroll to \"Truck loads\" (or use Today's run).",
      "Tap \"+ Material in\" or \"+ Spoil out\".",
      "Pick the truck, the quarry or tip, the material and how much.",
      "Pick \"Included in quote\" or \"Extra — charged\", and add the docket number and photo.",
      "Tap \"Save\".",
    ],
    tip: "New loads save offline and show \"Waiting to send\". Editing, docket photos and signing need signal.",
  },
  {
    id: "builder-signs-loads",
    title: "How do I get the builder to sign extra loads?",
    keywords: ["sign loads", "builder sign", "extras", "truck sign off", "spoil sign"],
    steps: [
      "Tap \"Get builder to sign (N extras)\" under the day's loads.",
      "Hand the phone over. They type their name and sign.",
      "Tap \"Sign\".",
    ],
    tip: "Signed loads are locked. Needs signal.",
  },
  {
    id: "todays-run",
    title: "How do I use Today's run as a truck driver?",
    keywords: ["today's run", "run sheet", "truck driver", "cartage", "driver", "loads today"],
    steps: [
      "On My Jobs, tap the \"Today's run\" card.",
      "Each cartage job shows with \"Navigate\", \"+ Material in\", \"+ Spoil out\" and \"Open job\".",
      "Get extras signed with \"Get builder to sign\".",
      "Going somewhere not on the list? Tap \"+ Add a job\".",
      "Day totals are at the bottom.",
    ],
    tip: "The card only shows when you're booked on cartage today.",
  },
  {
    id: "work-out-km",
    title: "How do I work out the km for a load or float?",
    keywords: ["km", "kilometres", "distance", "work out km", "how far", "float km"],
    steps: [
      "In the load or Day Works form, fill in where it's from and to (blank means the job site).",
      "Tap \"Work out km\" beside the km box.",
      "Check the answer — you can still type over it.",
    ],
    tip: "Needs signal. \"Approximate\" means one end only matched a street or suburb.",
  },
  {
    id: "truck-plant",
    title: "How do I log the truck or plant I used?",
    keywords: ["truck", "plant", "machine", "equipment", "tools used", "loads carted", "hours on truck"],
    steps: [
      "Open the job's Time section and scroll to \"Truck & plant\".",
      "Tap \"+ Log truck / plant\".",
      "Pick the truck or machine and the cost centre.",
      "Enter the hours, the loads, or both, then tap \"Save\".",
    ],
    tip: "Needs signal.",
  },
  {
    id: "backflow-register",
    title: "How do I add a backflow device?",
    keywords: ["backflow", "register device", "new device", "data plate", "valve", "rpz"],
    steps: [
      "Tap \"Backflow\" at the bottom.",
      "Tap the \"+\" button.",
      "Tap \"Scan Data Plate\" to fill in make, model and serial from a photo, or type them.",
      "Fill in the customer, water authority and device details.",
      "Tap \"Register Device\".",
    ],
    tip: "Scanning the plate needs signal.",
  },
  {
    id: "backflow-test",
    title: "How do I log a backflow test?",
    keywords: ["backflow test", "test", "check valve", "kpa", "submit", "water authority", "certificate"],
    steps: [
      "Tap \"Backflow\" and open the device.",
      "Tap \"Log Test\".",
      "Fill in the readings, \"Pass\" or \"Fail\", and your test kit and licence details.",
      "Sign in the box.",
      "Tap \"Save & Submit to Water Authority\".",
    ],
    tip: "Saves offline and sends when you're back online.",
  },
  {
    id: "sync-pill",
    title: "What does \"Syncing\" or \"not synced\" mean?",
    keywords: ["sync", "syncing", "not synced", "red", "pending", "upload", "sending"],
    steps: [
      "\"Syncing N…\" means changes are on their way to the office — keep going.",
      "A red \"N not synced\" means the office refused some changes.",
      "Tap it to see which ones and why.",
    ],
  },
  {
    id: "retry-discard",
    title: "How do I fix changes that didn't sync?",
    keywords: ["retry", "discard", "failed", "not synced", "stuck", "error", "refused"],
    steps: [
      "Tap the red \"not synced\" pill.",
      "Read the reason, sort it out (or ask the office), then tap \"Retry\".",
      "Only tap \"Discard\" if you're sure you don't need that change — it's gone for good.",
      "If unsure, tap \"Keep it\" and ask the office.",
    ],
    tip: "Don't discard hours or photos without checking with the office.",
  },
  {
    id: "offline",
    title: "What works with no signal?",
    keywords: ["offline", "no signal", "no reception", "no internet", "dead zone", "basement", "remote"],
    steps: [
      "Works offline: My Jobs, opening jobs, clock on/off, photos, notes, finish for today, sign-off, extra work, Didn't make it, new truck loads and backflow tests.",
      "Needs signal: search, Start work, documents, orders, Day Works, signing loads, mistakes, Work out km and polishing notes.",
      "Offline changes send by themselves when you get signal.",
    ],
    tip: "Don't sign out while things are still waiting to send.",
  },
  {
    id: "notifications",
    title: "What notifications will I get?",
    keywords: ["notification", "push", "alert", "message", "new job", "reminder"],
    steps: [
      "\"New job assigned\" when the office puts you on a job — tap it to open the job.",
      "A job sent back by the office.",
      "Clock prompts: stopped at a site, left a site, still clocked on at 5 pm.",
      "\"You didn't sign out\" in the morning if a clock was left running.",
    ],
    tip: "Allow notifications for Mellerick Field in your phone's settings.",
  },
  {
    id: "back-button",
    title: "How do I get back or get unstuck?",
    keywords: ["back", "stuck", "go back", "close", "exit", "frozen", "home"],
    steps: [
      "Tap \"‹ Back\" at the top left.",
      "On a pop-up, tap \"✕\", \"Close\" or \"Cancel\".",
      "Still stuck? Close the app fully and open it again — your work is saved on the phone.",
    ],
  },
  {
    id: "office-stuff",
    title: "What about pricing, invoices and the schedule?",
    keywords: ["invoice", "price", "schedule", "approve", "office", "quote", "pay"],
    steps: [
      "The office handles pricing, invoices, approvals and the schedule on the website.",
      "If something needs changing there, call or message the office.",
    ],
  },
];
