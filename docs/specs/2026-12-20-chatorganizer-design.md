# Weyland Chat Organizer: design

Status: draft for operator review, 2026-12-20. It supersedes parts of
`2026-09-23-backup-browser-design.md`, as noted where they apply.

Companion files in `2026-12-20-chatorganizer/`:
- `timeline-data.json`: the approved timeline. It holds 80 placements with summaries, plus chains, forks, OR pairs, tiles and the end text.
- `reference-wco.css`: the theme-tested stylesheet from the mockups. It is a reference, not production code.
- `reference-mockup-logic.js`: the mockup's rendering, sorting, grouping, scroll-tracking and preview-cleaning logic. Also a reference.

## 1. Intent

Weyland Tavern players live in two places that stock SillyTavern serves poorly:
- **The character list:** cluttered with tools the platform doesn't use, with favourites that break on every update.
- **Recent Chats on the home screen:** a flat list with no way to sort or group, and no route to backups.

The **Chat Organizer** extension replaces both. Characters, timelines, chats, backups and memory books are organised in one place, and the extension follows whatever theme the player uses.

Two problems motivated the newest features:
- **Renaming is painful.** Renaming a chat after Weyland-LTM has made its memory book is inconvenient, because the book keeps the old name. Players need a rename that carries the book along and keeps the link.
- **Backups don't protect memories.** Core's chat backups don't include the memory book. A backup restored after the book was renamed or deleted comes back without memories. New backups must carry the book with them.

It is built by extending and renaming **Weyland-BackupBrowser** (`aerosplat-dev/Weyland-BackupBrowser`). The folder and repo become **Weyland-ChatOrganizer**, and the display name **Weyland Chat Organizer**. The backup browser stays, as one feature among several.

## 2. Goals, non-goals, anti-goals

**Goals**
- **Character panel:** replace core's character list in the right drawer with a cleaner panel. It has three views (grid, list, timeline), pins instead of favourites, hiding, search, and sorting.
- **Assistant:** core's default assistant card is hidden, and Kressa is locked as the system assistant (§6).
- **Automatic placement:** new and updated characters from the Downloader appear in the list and timeline automatically, in the right place. A manual Rebuild button backs this up.
- **Home-screen chat panel:** replace Recent Chats with a sortable chat panel that can be grouped by character and that opens the backup browser.
- **Chat rename:** reachable from the ☰ menu inside a chat and from the home-screen chat list. It takes the chat's LTM book along when the player chooses, plus any branches and checkpoints.
- **Book snapshots:** every chat with an LTM book carries a copy of that book. Every new backup therefore includes it, and restores rebuild it.
- **The chat–book link stays correct.** A link registry, safer delete and rename dialogs, and a missing-book repair keep it true.
- **It follows the player's theme:** colours, font, avatar style, theme custom CSS, Streamlined UI on and off, on phone and desktop.

**Non-goals**
- Nothing about old backups can be repaired. Backups made before installation hold no snapshot.
- No folders, tag filter row, Manage Tags, random sort, chat-size sort, hotswap, create or import, bulk edit, creator notes, version display, or pagination in the character panel.
- No change to core, to bundled extensions (Weyland-LTM, quick-reply-ext, WeyPhone…), or to the `/renamechat` slash command.

**Anti-goals** (failure even if it "works")
- A theme other than Weyland looks broken: bands, boxes inside boxes, unreadable accents.
- Any path that silently orphans a chat's memories, or splits one chat's memories across two books.
- Showing or logging chat-header content. Headers carry the decoded master prompt.
- Writing to the live `chat` array.
- Extra chat saves that eat the 50-per-character backup window for no reason.

## 3. Constraints

- **Platform:** SillyTavern 1.13.3 fork. This is a user-data extension (`data/default-user/extensions/`), in a nested repo. Core and bundled extensions are read-only; diagnose and trigger them, never edit. Use `SillyTavern.getContext()` first. Never hardcode an extension location (`third-party/…`). Templates resolve relative to the module.
- **Git:** never commit in the parent WeylandTavern repo. Push only on the operator's explicit OK.
- **Header privacy (hard rule):** a chat header (`chat_metadata`) holds `variables.ravteg`, the decoded master prompt, plus about 256 variables.
  - Code may read and write named keys it owns: `world_info`, the snapshot key, the restore mark (§11), `main_chat` (§9, rename only), and `integrity`.
  - It must never read, log or display `variables`.
  - Round-tripping a header to change one key must preserve everything else exactly.
- **Never mutate the live `chat` array.**
- **`settings.json` is shared by every tab, with no merge.** A stale tab can write an old copy back, which happened to LTM on 2026-09-25. Anything kept in `extension_settings` must be rebuildable from the chat files. Exceptions, accepted (my call): pins and the one-time favourites import marker. If a stale tab wipes them, pins revert and the import re-runs from whatever stars remain; that's the same exposure every extension's settings have.
- **Backups:** core keeps 50 per character, shared across that character's chats. Every chat save makes one, throttled to one per 10 s, and at the cap it removes the oldest.
- **Testing:** test UI on Chromium, WebKit and Firefox. Test themes against Weyland, Aesthetica, Aesthetica Light and Azure (`avatar_style: 1`). Test with Streamlined UI on and off, and at phone and desktop widths. Drawer widths go down to 268 px: a 58 % chat width on a 1280 screen.

## 4. Approaches considered (decided with the operator)

| Decision | Options weighed | Chosen |
|---|---|---|
| Base | A new extension, or extend and rename BackupBrowser | **Extend and rename BackupBrowser** (operator) |
| Character list | Restyle core's list, or render our own panel | **Our own panel** in the right drawer (operator) |
| Favourites | Core's card `fav` flag, or our own storage | **Pins in `extension_settings`**, keyed by avatar file. The Downloader overwrites PNGs, which wipes `fav`, and the size change triggers false update prompts. |
| Book snapshot location | Inside the chat file, or a separate snapshot folder | **Inside the chat file.** Every core backup carries it automatically, it is pruned with its backup, and LTM's coverage mirror is precedent. Cost: chats grow by the book's size (11 KB on the operator's LTM chat, whose header alone is 500 KB). |
| Restore of a chat that has a book | Re-link the existing book, or give it its own copy | **Its own copy, always**, rebuilt from the snapshot as a separate lorebook linked to the restored chat. This supersedes the 2026-09-23 decision to keep the original link. |
| Rename entry points | Ours only, or also Manage chat files' pencil | **The ☰ menu and the home-screen chat list.** Manage chat files' pencil stays core's plain rename. The link survives there; only the book's name goes stale. |
| Renaming a closed chat | Rewrite its files now, or fix links on the next open | **Rewrite now:** the chat, its book and its branches and checkpoints |
| Keeping the link correct | Intercepting editor buttons, after-the-fact repair, a registry | **All three, as specified in §10–§13:** a registry built on install, dialogs at delete and rename time, and a missing-book dialog on open |
| Timeline year headers | Sticky opaque bands, or plain dividers plus a toolbar year pill | **Dividers plus a pill.** No band can match a glass drawer (Aesthetica); Weyland hid the problem. |

## 5. Identity and migration

- **Rename (done 2026-12-20):**
  - the operator renamed the GitHub repo to `aerosplat-dev/Weyland-ChatOrganizer`;
  - the local folder is `Weyland-ChatOrganizer`, with the remote updated;
  - `display_name` "Weyland Chat Organizer", `homePage` and the README title are on branch `rename-chatorganizer` (commit cb79d96), ready to fast-forward into `main`.
- **Left for the build:** the `MODULE_NAME` storage key and code identifiers (`LOG_PREFIX`, `wbb-` classes, `openBackupBrowser`).
- **Migration:** on first load, copy BackupBrowser's settings (if any) into the new key. Keep BackupBrowser's restored-chat bookkeeping.
- **Version and author:** `version` 2.0.0, `author` weyland-tavern, `auto_update: false`, `minimum_client_version` 1.13.3.
- **Installs:** the operator's account is the only install (operator, 2026-12-20), renamed in place. No old-folder handling or farewell release is needed.

## 6. Character panel (right drawer)

It replaces the display of core's `#rm_characters_block` list. Core's elements stay in the DOM, hidden, because core code depends on them.
- **Core's header goes too:** hide all of `#charListFixedTop` with Streamlined on or off. That covers Create character, Import from file, Import from URL, New group, sort, search, pagination, the grid toggle and bulk edit.
  - **Why (operator, 2026-12-20):** Weyland's roster is locked. Characters are made and released by the devs and installed only through the Downloader; community characters arrive as World Info books. So these buttons are unused chuff.
  - Only Streamlined's stylesheet touches this header today; no extension injects into it.
- **Never reuse `.character_select`:** core binds clicks to it.
- **Prefix every class `wco-`:** core styles a global `.tag`.

**Rows, top to bottom**
1. **Search row:** a search box covering the name plus the species tag, from `getContext().tags` / `tagMap`, as core's search uses them. Next to it, the **Character Downloader** button, which calls the Downloader's existing entry point. It is hidden when Streamlined UI is on, because Streamlined provides its own.
2. **Toolbar:**
   - a three-way view switch: grid, list, timeline;
   - the **sort pill** (grid and list) or the **year pill** (timeline);
   - the **edit** button (pins and hiding), hidden in timeline view.
3. **Edit bar:** shown only while editing, with "Done".
4. **Scrolling body.**

**Sort:** Name, Updated (`date_added`) or Tokens (`data_size`), each ascending or descending.
- Switching the field keeps the current direction.
- Defaults: Name, ascending.
- Pinned characters always come first, whatever the sort.

**Pills:** the `<select class="text_pole">` itself is the themed box, exactly like core's `#character_sort_order`, so theme rules apply once.
- The icon is drawn inside its left padding.
- The direction arrow is a sibling `.menu_button`.
- Don't wrap the select in a `.text_pole`. Aesthetica Light forces a boxed look on every `select` with `!important`, which made a box inside a box.

**Click a character:** opens its latest chat, or a new one, as core does.

**Group chats:** hidden by default. An extension setting turns them on. Group chats are experimental and not officially supported on Weyland (operator), so they get listing only: no memory-book handling (§9–§13).

**Pins**
- **Editing:** the edit button enters edit mode. Tapping a card toggles its pin, and Done saves. The order is frozen while editing so cards don't jump.
- **Look:** a gold outline on the avatar, the name in gold (core's favourite colour, `--golden`), and a thumbtack. Pin badges show only while editing.
- **Light themes:** gold switches to darker variants (§14).
- **Storage:** `extension_settings[MODULE].pins = { [avatarFile]: true }`.
- **First run:** a one-time import of every card's existing `fav` star. The operator has 34 favourites today.
- **Core's star:** hidden in the character editor (CSS on `#favorite_button`).

**Hiding** (operator, 2026-12-20)
- **What it does:** a hidden character leaves the grid, list and timeline, including its timeline starts. Cross-character links that point at a hidden start are dropped.
- **Editing:** the same edit mode as pins (my call). Each card shows a small eye-slash toggle beside the pin.
  - While editing, hidden characters appear dimmed with an eye-slash, so they can be unhidden.
  - A character can be pinned or hidden, not both: hiding removes the pin.
  - The edit bar shows "N hidden".
- **Search:** finds hidden characters only while editing.
- **Scope** (my call): only this panel. The home-screen chat panel still lists a hidden character's chats, because those are the player's own data. Core, other extensions and the card files are untouched.
- **Storage:** `extension_settings[MODULE].hidden = { [avatarFile]: true }`, the same stale-tab exposure as pins (§3).
- **Default:** on first run, seed it with core's default assistant card, `default_Assistant.png` (the default name in core's `welcome-screen.js`), so it's hidden whenever it exists.
  - It exists on accounts upgraded from stock SillyTavern, not on the operator's.
  - A one-time seed marker means a player who unhides it isn't overruled.

**Kressa locked as the system assistant** (operator, 2026-12-20)
- **Core's mechanism:** Weyland's fork removed core's home-screen assistant feature (the Temporary Chat button and the assign-assistant actions). What remains is the account-storage key `assistant`, read by `getPermanentAssistantAvatar()`. Without a stored value it falls back to `default_Assistant.png`. Core uses it today only for the "assistant" badge in its own character list, and keeps it in sync when the card is renamed.
- **The lock:** on `APP_READY` and every `CHARACTER_PAGE_LOADED`, find the one card named exactly `Kressa`. If the key isn't her avatar file, set it through `getContext().accountStorage`.
  - **If Kressa isn't installed yet:** do nothing until she is. Core clears a value whose card is missing.
  - **No UI to change it:** Weyland has none, and the extension adds none.
- **Panel:** Kressa keeps her "Assistant" tile and label. The lock keeps core's own notion in step, for any core or Weyland feature that reads it later.

**Grid view:** cards with the avatar and the name under it.
- Square, rounded and rectangular avatar styles get 2:3 portrait cards; the round style gets circles.
- A thin divider separates pinned from unpinned.

**List view:** one row per character: the avatar (46 px wide, round or 46×69), the name, then every dated start, each as "Freshman · August" plus its summary.
- No semester appears anywhere.
- The two alternatives of a switch group share one date: the second shows without repeating it.
- A single "OR" on its own line separates alternatives: the two OR starts, or the two options of a switch group, alike.
- Mirror Weyland's start is tinted like its timeline branch.
- Kressa and Weybot show just "Assistant" and "Sandbox".
- Characters with no indexed starts show only their name.

## 7. Timeline view

The data and its rules are in `timeline-data.json`. In short:

**What's shown:** installed characters only. Each dated greeting is one start.
- **Tiles at the top:** Kressa "Assistant" and Weybot "Sandbox".
- **Structure:** a vertical line with school years (Freshman, Sophomore, Junior; Senior when content exists), then months with ringed markers.
- **No semester markers.**
- **Within a month:** ordered by day, then time.
- **End text:** "To be continued...".

**Start rows:** avatar on the line, name, summary, and a chevron.
- Tapping starts a **new chat on that greeting**: open the character, start a new chat, and switch to that greeting before the first message. That's the moment Weyland reads which scenario was picked. Not yet verified live; the builder confirms it in Playwright.

**Chains:** consecutive starts of the same character, plus the listed cross-character pairs.
- **Adjacent in the same month:** a solid teal line between the avatars, as with Blake's festival → hilltop.
- **Otherwise:** a teal "↑ After <Year> · <Month>" tag that jumps to the earlier start and flashes it.

**Other exceptions:**
- **Independent starts:** Summer #12, Fawne #24, Neshe #25, Astrid.
- **OR pairs:** Rosa and Eve. Each start shows "OR <Year> · <Month> ↓/↑" in the theme's quote colour.
- **Switch groups:** Belle Apr 8 (Rivera's party / The hot tub), Belle May 14 (Missing / Came Back), and Lurkle (7-Eleven / Chatroom). These use the red branching fork, style A: one press per option, no separate start button. These segment names are the only labels shown anywhere.
- **Side branch:** Mirror Weyland, at Sophomore · March, with a dashed connector and diamond marker in a cool tint.
- **Lentyl** is Junior · April; **Kinsbane Manor** is Junior · October.

**Year headings are plain dividers:** text at 0.95× the base size, letter-spaced, with a 1 px line filling the rest of the row.
- No background, not sticky, no negative margins.
- Month labels stay at 0.87×, so years read a step above them (operator).

**The year pill** sits in the toolbar where the sort pill is. It shows the year whose heading was scrolled past last, updated on scroll and throttled with rAF. Choosing a year scrolls to its heading. It lists only years with visible entries, so it follows search. It replaced the chip row.

**The line stops at each year's last avatar.** Set `--wco-tail` per year after render, filter, and resize (ResizeObserver).

**Avatars follow the avatar style** everywhere (§14), including markers, tiles and mini icons. Rings, diamonds and teal segments stay aligned in all four styles. The mockup verified offsets of 0–1 px.

**Search** filters the timeline in place, hiding months and years left empty.

### 7.1 Keeping the list and timeline current (automatic, plus a manual Rebuild)

New characters and greetings must appear **automatically, in the right place**, whenever the Downloader installs or updates a card. The operator then adds summaries in a follow-up extension update.

**Triggers**
- **Automatic:** core's `CHARACTER_PAGE_LOADED`.
  - The Downloader calls core's `getCharacters()` after every install or update (`reloadCharactersAfterDownload`). That reloads the full list and ends in `printCharacters(true)`, which emits the event.
  - So it covers Downloader installs and updates, Repair re-downloads, manual imports, deletions and startup.
  - The Downloader's own event only announces *pending* updates, so it's not used.
  - The event also fires on ordinary list redraws, so debounce it. Only re-index cards whose greetings hash changed, memoized per card by avatar plus that hash.
- **Manual:** a **Rebuild character list** button in the extension settings. It re-indexes every card, ignoring the memo, and refreshes the grid, list and timeline. It's a safety valve for anything the automatic path missed.
- **Card data:** `/api/characters/all` returns full cards while `performance.lazyLoadCharacters` is false, which is this deployment's setting. If it's true, fetch the full card only for cards whose shallow data changed.

**What gets indexed:**
- **A start:** each greeting, an index into `[first_mes, ...alternate_greetings]`. Its date (month, day, time) and location come from the greeting's first line, the scene header, when present.
- **Skipped:** `[CS]` custom-scenario greetings, and characters with no dates. The exceptions are the tiles and Mirror Weyland, whose placement is in the bundled data.

**The official Weyland Timeline doc is the source for every start's summary, and for date and year wherever the greeting lacks them** (operator decision, applied to **all** characters, including the 80 already placed).
- It's the published Google Doc that core's home-screen Timeline tab fetches from the browser (`welcomeinfo.js`, same URL).
- It is written in chronological order. Each entry is a title, then subpoint (a), a date in inconsistent formats, then (b) and sometimes (c), a description.
- **Validated against the live doc on 2026-12-20:**
  - 80 doc entries;
  - 75 of the 80 installed starts matched, with no date conflicts;
  - the doc's year section agrees with `scenarios.js` in every match;
  - Kinsbane Manor (Oct 30) and Lentyl (Apr 5) get their dates from it, because their greetings carry none.
- The parsed copy is in `timeline-doc-snapshot.json`, and each entry's expected match is in `timeline-data.json` (`docTitle`). Use both as test fixtures.

#### Parsing the doc (structure first, text second)

Use `DOMParser` on the fetched HTML, then walk `.doc-content`'s children in order. Google's generated class names (`c5`, `c6`, …) change when the doc is edited, so never key on them.

1. **Year sections:** a paragraph (`p`, or any heading) whose text matches `^(Freshman|Sophomore|Junior|Senior)\b.*\bYear\b` (case-insensitive) sets the current year. Other paragraphs, such as the title "Weyland University - Chronological Order", are ignored.
2. **Entries:** list items. The nesting level comes from the list's `lst-kix_<id>-<N>` class suffix: that naming is Google's stable list convention, unlike the style classes. If it's absent, use the DOM nesting depth.
   - A level-0 `li` starts an entry; its text is the **title**.
   - Level-1 `li`s that follow are its **subpoints**, in order.
   - Deeper levels append to the last subpoint.
   - Text is the `li`'s `textContent`, whitespace-collapsed. Google splits runs into arbitrary `<span>`s.
3. **Subpoint (a) is the date line** if it looks like one:
   - a month-and-day match (below), or
   - any of `semester|winter|spring|summer|fall|break|unknown`, or
   - `day N`, `week N`, `month N`.

   Otherwise the entry has no date line, and every subpoint is description.
4. **Exact date:** the **last** match in the date line of

   ```
   \b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b
   ```

   (case-insensitive). This handles "Day 1, Aug 24th", "Week 3, Sept 19th", "Month 2, Oct 6th", "October 7th", "Winter, Feb 20th", "Fall Semester, Month 3 of Sophomore year, Nov 1st" and "Both May 14th".
5. **Fuzzy date** ("Spring Semester", "Winter Break", "Mid/Late Spring Semester", "Start of Summer between school years.", "Unknown 'Event'"): no month or day of its own. The entry takes its **position from the doc's order**: it sorts directly after the nearest preceding entry in the same year that has an exact date, using that month.
6. **"Both <date>"** at the start of the date line: the entry applies to **every** greeting of its character on that date. Belle's May 14 pair shares one entry.
7. **Summary:** subpoints (b) and (c) (everything after the date line), joined with a space. Add ". " after a subpoint that doesn't end in `.`, `!`, `?` or a closing quote, so "Help drunk Jenn" + "Later receive…" doesn't run together. Insert as text only.

#### Matching doc entries to greetings

The doc names more than what's installed. Some entries are greetings that don't exist yet: new characters (Fasti, Gem, Aethal, The "Event"), new greetings for installed characters ("Summer - Vindica"), and combined cards ("Drunk Jenn & Lucy"). Those must match **nothing** until the card or greeting arrives. A combined entry must never fall back to one of its characters: "Drunk Blake and Serra - Festival" is the "Blake & Serra" card, never Blake or Serra, and "Drunk Jenn & Lucy" is neither Jenn nor Lucy (operator rule).

**Step 1. Title → card.** Each doc entry resolves to at most one installed card.
1. **Exceptions first.** If the title is in the bundled `docMatching.titleToCard` table (below), use that card. A `null` value means the entry never matches.
2. **Normalise** the title and the card names:
   - NFKD;
   - strip combining marks, so Nara's decorated name matches;
   - `&` → `and`;
   - drop punctuation;
   - lower-case;
   - collapse spaces.
3. **Split the raw title** at the first spaced dash (` - `, ` – `, ` — `) into a **subject** and a **variant**. Split before normalising, because normalising removes the dash.
4. **Resolve the subject:**
   - **A join** (`and`, after `&` became `and`) means a combined card. It matches only an installed card whose own name has a join and both of whose halves appear in the subject: "Drunk Blake and Serra" → "Blake & Serra", "Lyris & Vesper" → "Lyris & Vesper". If there is no such card, the entry is a **future combined card** and matches nothing.
   - **Otherwise**, find installed single-character card names in the subject as whole words or phrases, longest first. Skip a name that sits inside one already found, and never match a combined card here.
     - Exactly one → that card: "Betrayed Blake" → Blake, "Cheer Summer" → Summer, "Lurkle - Main Start" → Lurkle.
     - More than one → ambiguous; the entry matches nothing and is listed in the settings' timeline check.
5. **No card in the subject** → resolve the variant the same way. "Astrid - Cerberus Sisters" → Cerberus Sisters, because Astrid isn't a card.
6. **Nothing found** → not installed (yet). Ignored, but kept, so a later install matches it automatically.

**Step 2. Entry → greeting**, within one card. Earlier rules win.
1. **Bundled pins.** A start in `timeline-data.json` carries `docTitle`:
   - a title pins that start to that doc entry, matched by year plus title;
   - `null` pins "no doc entry": that start never auto-pairs;
   - if a pinned title is no longer in the doc (Weyland renamed it), fall back to the rules below.
2. **Exact date.** Pair greetings whose header date (month + day) equals the entry's exact date.
   - **Several on either side** (Belle's two Apr 8 starts, Blake's Sept 18 festival and hilltop): pair in order, doc order against greetings sorted by time then greeting index. Leftovers on either side stay unmatched.
   - **A "Both" entry** applies to every greeting of that card on that date.
3. **Dateless greeting.** If a card has exactly one greeting with no header date and exactly one unmatched entry, pair them (Lurkle's chatroom start).
4. **Vague-date entry.** If a card has exactly one unmatched greeting and exactly one unmatched entry, and that entry's date is vague, pair them only if:
   - **the year agrees:** the greeting's `scenarios.js` year, when known, equals the entry's year section;
   - **the season agrees:** a season named in the date line contains the greeting's month (fall Aug–Dec, spring Jan–May, winter Dec–Feb, summer May–Aug).

   Two different exact dates never pair.
5. **No match** → the start keeps its own date and year. Its summary is the bundled `summaryFallback` if present, otherwise empty.

**Exceptions** (`docMatching` in `timeline-data.json`, shipped with extension updates, operator decision):
- `titleToCard: { "<doc title>": "<card name>" | null }`, for a title that names its character differently from the card (a nickname, a typo, a new combined name). `null` blocks a title from matching.
- The per-start `docTitle` pins above, for pairings the rules can't decide.
- **Today both are empty or redundant.** The live doc needs no exceptions: the rules alone reproduce all 80 expected matches. Kept for the cases the rules can't see coming.

**Validated 2026-12-20** against the live doc, using installed cards' real header dates only:
- 80/80 expected matches with no exceptions;
- Kinsbane Manor and Lentyl get their year from the doc, because `scenarios.js` has none for them;
- Lurkle's chatroom start gets its year and vague position from the doc;
- six doc entries correctly match nothing: Fasti, Gem, Aethal, The "Event", "Drunk Jenn & Lucy", "Summer - Vindica".

**Simulated future installs** behave as intended:
- a "Jenn & Lucy" card dated Jun 2 → "Drunk Jenn & Lucy";
- a Summer greeting dated Apr 28 → "Summer - Vindica";
- a new Fasti card dated Mar 3 → "Fasti";
- a new Gem card dated Dec 22 → "Gem";
- an Aethal greeting dated Oct 3 is **refused** ("Spring Semester");
- a third Sept 18 Blake greeting and a "Kai & Mika" card get no doc entry and are placed by their own headers.

The builder should turn these cases into tests.

**Today's starts with no doc entry** keep their operator-approved text as `summaryFallback`, with `docTitle: null`: Blake's hilltop, Lyris & Vesper Oct 31, Mirror Weyland, and both Loona starts. The doc's wording replaces the v2 hand-condensed summaries everywhere else (operator decision).

**Summary exceptions** (operator decision, 2026-12-20): an entry's optional `summaryOverride` replaces the doc's summary. Used where two alternatives share one doc entry: Belle May 14, "Missing" ("Belle gets into a fight with you and leaves.") and "Came Back" ("Dash returns Belle to you, drunk.").

**Timeline check** (settings, my call): two short lists that tell the operator when an exception or a data update is due.
- Installed starts with no doc entry.
- Doc entries that resolved to an installed card but matched no greeting. These are future greetings, or a mismatch needing an exception.

#### Placement (the essential part)

Each start is sorted into the timeline by:
1. school year (Freshman → Sophomore → Junior → Senior);
2. academic month (August first, through July);
3. day;
4. time;
5. Weyland's scenario tier;
6. greeting index.

This is how the bundled data was ordered, so new starts interleave correctly with existing ones.
- **Month and day:** the greeting's scene header first. Failing that, the matched doc entry's exact date. Failing that, the doc-order position of a vague-date entry (parsing rule 5).
- **School year:** comes **only** from authoritative sources (operator rule), the first that has it:
  1. the bundled data (its years came from these same sources: 76 from `scenarios.js`, 3 from the doc, plus Mirror Weyland's operator placement);
  2. the greeting's `StartingYear` record in quick-reply-ext's `src/scenarios.js`, a read-only import (read the school year only; never read or display other fields);
  3. the matched doc entry's year section.
- **Never infer the year or date from the greeting's own prose.** A regex can't read prose reliably.
- **Unplaceable starts:** a start whose year or date can't be found from those sources goes in a **"Not yet placed"** group after the last year, before "To be continued...". It is listed in the settings with a count (my call). It is never guessed into a wrong spot.
- **Curated relations win over doc order.** Lurkle's chatroom start is fuzzy ("Spring Semester") in the doc, but the bundled switch group keeps it as an alternative on Lurkle's November start.

**Matching the bundled data:** by character plus date (month, day, minutes), not by greeting index, because updates can reorder greetings. A bundled entry with no matching greeting on the installed card is not shown.

**Fetching and caching the doc:**
- **When it's fetched:** at each automatic re-index that found changed or new greetings, at Rebuild, and once a day at most otherwise.
- **Cache:** keep the parsed result per device.
- **Fallback:** if the fetch fails, use the cached copy, then the bundled `timeline-doc-snapshot.json`. Failures are silent apart from a line in the settings ("Timeline doc last read <date>").
- **Rendering:** summaries are recomputed from whichever copy is current, so Weyland's doc edits flow in without an extension update.

**Relations for new starts:** the defaults in `timeline-data.json` apply automatically.
- A new start of an existing character chains to that character's previous start (teal line or "↑ After" tag).
- A new character's starts chain among themselves.
- Cross-character links, OR pairs, switch groups and exceptions come only from bundled data.

**Storage:** auto-created entries are kept per device (storage is the builder's choice) and merged with the bundled data at render. They're derived data rebuilt by Rebuild, so stale-tab overwrites don't matter.

**Operator helper** (my call): a **Copy new timeline entries** button in the settings. It copies, as JSON in `timeline-data.json`'s entry shape, every start that has no bundled entry: its placement, the doc title it matched (or none), and an empty `summaryFallback`. It's ready to paste into the next update; only starts the doc doesn't cover need text.

**Settings panel:** an inline drawer in `#extensions_settings2` using native classes. It contains:
- Rebuild character list;
- Copy new timeline entries;
- the "Not yet placed" count;
- Show group chats;
- Rebuild links (§10).

## 8. Home-screen chat panel (replaces Recent Chats)

It mounts in the welcome panel in place of core's `.welcomeRecent`, never inside it. Every core, Streamlined and MobileTweaks rule for `.recentChat` is scoped under `.welcomeRecent`, and core's welcome code only queries its own fragment.

**What's listed:** only characters with at least one chat. Group chats appear only when the setting is on: their own cards after characters when grouped, mixed in when flat.

**Header:** "Chats", then a **Grouped** checkbox (core `.checkbox_label`, default off), then **Backups**, which opens the existing backup browser. It moves here from the shortcut row.
- Core's hide/show-recent-chats control keeps working on the panel.
- The version line above stays core's.

**Sort pills, side by side, always on one row:**
- **Chats:** Date or Length, each ascending or descending. Default: newest first.
- **Characters** (shown only when grouped): Name, Updated or Tokens. Default: Name ascending. Pinned characters come first.

**Chat row:**
- avatar;
- "Name – title" (grouped: just the title);
- a relative date;
- a two-line preview;
- the message count;
- Rename and Delete buttons.

Default-named chats (`Name - YYYY-MM-DD@HHhMMmSSs`) show "Started Dec 12, 7:40 PM", taken from the file name.

**Grouped:** one card per character, holding its avatar, name, pin mark, "N chats", and a collapse chevron. Chat rows sit inside the card, indented to line up under the name on desktop (container ≥ 560 px) and nearly flush on phones.

**Preview:** core's `/api/chats/recent` returns the full last message. Strip the scene header and the footer before display (operator-approved).
- **Header:** one or more leading `¦¦ … ¦¦` lines. Delimiters are any of `¦`, `|`, `│`. Also strip a legacy `~…~` header line.
- **Footer:** 2–4 trailing bracket groups, e.g. `[Pouting] [E3] [2]`.
- **Placeholder:** if nothing is left, show one.
- **Coverage:** the rules (`cleanPreview` in the reference logic) strip every header and footer across 1,920 real chats and backups (counts only checked).
- **Text only:** previews are always inserted as text.

**Borrowed class:** each row also carries core's bare `recentChat` class, so theme CSS written for Recent Chats (Aesthetica's glass rows and hover ring) applies. It is safe for the reasons above; operator decision pending (§18).

**Rename and Delete** use the dialogs in §9 and §12.

## 9. Chat rename

**Entry points**
1. **☰ menu:** an item "Rename chat" in `#options`, placed next to "Manage chat files".
   - **Markup:** an `<a>` without an `id`, because core's switch binds `#options [id]`. BulkHideChat is precedent.
   - **Closing:** close the menu through `#options_button` so core's visibility flag stays in sync.
   - **Visibility:** shown only while a chat is open.
   - **Generating:** disabled while a reply is generating.
   - **Groups:** in a group chat the item does core's plain rename, with no book toggle or link handling. Memory-book handling is for character chats only (operator, 2026-12-20).
2. **Home-screen chat list:** the row's Rename button.

**Dialog:** core `Popup`, type INPUT, prefilled with the current name (reusing core's `chatRename` template text), plus `customInputs`:
- **Book toggle:** "Also rename its memory book", default **on**. Shown only when the chat has an automatically named LTM book: the registry marks it managed, or its name equals `Chat Book <chatId>` sanitized as LTM and core do.

  ```
  `Chat Book ${id}`.replace(/[^a-z0-9]/gi,'_').replace(/_{2,}/g,'_').substring(0,64)
  ```

- **Branch warning:** when the registry knows other chats on the same book, show a warning line: "N branches/checkpoints use this book. They'll be updated to stay connected."
- **Which books qualify:** only memory books (§10), never a shared or hand-attached book.

**Steps** (order matters; each step verifies before the next)
1. **Rename the chat file.**
   - The open chat goes through core's rename.
   - A closed chat goes through `/api/chats/rename`, mirroring core's welcome flow. Only move the character's `chat` pointer if it pointed at the old name. Core's welcome rename always moves it, which is a quirk not to copy.
   - Core swallows failures into a popup and returns nothing, and no-ops on case-only changes. So **confirm the new file exists and the old one is gone** before continuing.
2. **If the toggle is on:** compute the new book name from the new chat id.
   - **Name taken:** if `world_names` already has that name (sanitizing can collide), skip the book rename, keep the old name, and say so.
   - **Otherwise:**
     1. save a copy under the new name;
     2. point every linked chat at it (the renamed chat plus its branches and checkpoints);
     3. only then delete the old book.

     Repointing works like this:
     - **open chat:** set `world_info`, then `saveMetadata`, then read the file back to confirm it saved (core's metadata save swallows failures);
     - **closed chats:** fetch the file, change only `world_info` and the snapshot's name in the header, and save with the same integrity, unforced. Core's integrity value is a fixed id per chat, so it doesn't detect a concurrent edit: right before each write, check the chat hasn't been opened meanwhile, and fail that chat if it has.
   - **Before deleting the old book,** check it still matches the copy. If memories reached it after the copy was taken, keep both books and say so.
   - **Remember the move** (old name → new). A device that still had the chat open can write the old name back on its next save; opening that chat later follows the move instead of reporting the book missing.
   - **Mirror core's lorebook-rename bookkeeping:** `selected_world_info`, `world_info.charLore[].extraBooks`.
   - **Partial failure:** restore the old links where possible. If some chats can't be moved, keep both books and report which chat uses which. Never leave a chat pointing at a deleted book.
3. **Move LTM's own leftovers** to the new chat id: `extension_settings['Weyland-LTM'].__chatState` and `__drafts`.
   - Mutate in place: LTM holds a live reference.
   - This couples us to LTM's internal settings shape. Guard every access, and skip silently if the shape differs.
   - LTM's coverage cursor is also mirrored in the chat's metadata, so it survives regardless.
4. **Keep branch and checkpoint navigation working** (my call; operator: rename handles "any branches/checkpoints"). Core's own rename breaks both directions: "Back to parent" does nothing when `main_chat` names a missing file, and a checkpoint flag opens the old name. This step runs whether or not the book toggle is on.
   - **Renaming a chat that has branches or checkpoints:** set `main_chat` to the new name in each of their headers. They are closed files, written through `chatFileWriter`.
   - **Renaming a branch or a checkpoint:** in the parent chat file, rename the entry on the message that created it:
     - `extra.branches[]` for a branch;
     - `extra.bookmark_link` for a checkpoint.
   - **The parent is never open** in either entry point: the home screen has no chat open, and ☰ renames the open chat, never its parent. If it is open anyway (a race), skip that write and say so. Never write the live `chat`.
   - **Failures** are reported per chat and don't roll back the rename; navigation links are recoverable by hand, book links are not.
5. **Update the registry** (§10).

**Gaps:**
- Renaming while an LTM draft is generating could misfile that job's coverage, which is keyed by the old id. Refuse the rename if LTM visibly has a job running. LTM exposes no API, so the builder finds the most reliable signal.
- `/renamechat` and Manage chat files' pencil keep core's behaviour.

## 10. Chat–book registry

A map of **character** chats to their attached LTM book, so delete and rename flows know the links without opening each chat. Group chats are out of scope (operator): their files have no header, so they can't carry a snapshot, and their metadata lives in the group's JSON.

**Memory book (definition used everywhere: rename toggle, snapshots, restores, delete offers, WI-editor interception, missing-book dialog)** (my call, from the operator's "LTM book" wording):
- A chat-bound book (`chat_metadata.world_info`) counts as a memory book when **any** of these holds:
  - its name is the automatic name of this chat, or of the chat its `main_chat` chain leads to;
  - the registry recorded it as managed (we renamed or restored it);
  - it contains at least one entry with an `automationId` starting `ltm:`;
  - the chat carries our snapshot of it.
- Other chat-bound books, attached through `/setchatlorebook` or core's chat-lore button, are often shared world books. They are never snapshotted, copied, offered for deletion or intercepted. A missing one gets no dialog. Core's behaviour is unchanged for them.

**Storage:** `extension_settings[MODULE].links`. It is a **cache**; the chat files' `world_info` stays the source of truth.

**Entry shape (builder):** `{ avatar, file, book, managed, state }`.
- `managed`: the book has the automatic name, or we created it (restores).
- `state`: `linked` or `restore-pending` (§11). The restore mark in the chat file is the source of truth; this field only caches it.

**First install:** scan existing chats in the background, without blocking the UI. It is resumable, shows a progress toast, and has a "Rebuild links" button in settings.
- **Cheap pass first:** match automatic book names (`Chat_Book_…` in `world_names`) against the chat file names from each character's chat list.
- **Read files only where needed:** download a chat file only to settle what names can't, such as branches, checkpoints and chats renamed earlier.
- **Why reading is needed:** there's no metadata-only listing in 1.13.3; `getChatInfo` returns only the name, size, count and last message.
- **Privacy:** reading a header touches `world_info` only.

**Maintenance:**
- **On every chat open:** reconcile the open chat from its in-memory metadata. This catches branches, which open after creation, and books attached by LTM or `/getchatbook`.
- **On the open chat's messages:** checkpoints are created without opening. Register the checkpoint and branch names found in the open chat's messages (`extra.bookmark_link` for checkpoints, `extra.branches[]` for branches; core's bookmarks.js) as sharing its book.
- **Events:**
  - `CHAT_CREATED`: a new chat starts with no book.
  - `CHAT_DELETED` (fires on every delete path, after deletion; includes character deletion with chats): remove entries.
  - Our own renames, restores and deletes update it directly.

**Stale tabs:** a stale-tab overwrite only loses cache entries. They're rebuilt on open, or with "Rebuild links".

## 11. Book snapshots in chats and restores

**Snapshot:** stored under the key `chat_metadata.weyland_chatorganizer_book` as `{ name, savedAt, data }`, where `data` is the full lorebook JSON.
- **Refresh:**
  - on `WORLDINFO_UPDATED(name, data)` when the name is the open chat's `world_info`;
  - on chat open when the book differs from the snapshot (compare by hash).
- **Persistence:** update the in-memory metadata only; **don't force a save**. The next natural save carries it, since every message saves the chat. So snapshots never add backups. Editing a book in the World Info editor fires many updates, so debounce.
- **Inheritance:** branches and checkpoints inherit the snapshot through core's metadata copy.
- **Detaching:** when a chat is detached (§12, §13), remove the snapshot with the link.

**Restore from the backup browser.** Restore still imports the backup through `/api/chats/import`, never `/api/chats/save`.
- **Restore mark** (my call): before uploading, add one header key to the uploaded copy, `weyland_chatorganizer_restore: { from: <backup file>, at, book: "copy" | "none" }`.
  - The messages and every other header key go up unchanged; the backup file on disk is untouched.
  - **Why:** "pending" must survive a stale tab wiping the registry (§3). Without the mark, the restored chat's header still names the original book, so on first open it would silently join it, the exact outcome the operator ruled out.
  - The 2026-09-23 design's byte-identical restore check becomes "identical except the mark".
  - The mark is removed when the first open completes it.
- **With a snapshot** (new backups): the restored chat always gets **its own copy** of the book in its pre-backup state, linked to it, even if the original book still exists.
  - The new chat's file name is known only after import.
  - So (my call) **on its first open**, when the header carries the restore mark, before anything else the extension creates `Chat Book <restored id>` (sanitized) from the header's snapshot, points `world_info` at it, removes the mark, and saves the metadata, which is a normal open-time save.
  - Until then the restored chat is not counted as a user of the original book.
  - The restore result row says "Its memory book will be restored when you open it." The builder may find a way to do it at restore time without `/api/chats/save`. Acceptable either way.
- **Old backups, no snapshot:**
  - **Book still exists, or the registry knows its rename:** at restore time, offer to attach a copy. Warn that it may contain memories from after the backup. The copy is taken at restore time and carried in the uploaded header like a snapshot; first open makes the book from it. Escape or Cancel cancels the restore.
  - **Book gone:** restore without memories and say so. The link is removed on first open.
  - **Player declines the copy:** the same as book gone (my call): no book, never the shared original. Recorded as `book: "none"` in the restore mark.

## 12. Delete flows

**Deleting a chat**
- **From our chat panel:** one dialog: "Delete <chat>?" plus a checkbox "Also delete its memory book" (shown only when it has an LTM book).
- **From core's paths** (Manage chat files, `/delchat`, deleting a character with chats): on `CHAT_DELETED`, look the chat up in the registry. If it had a book, ask right after: "<chat> had a memory book. Delete it too?" For a character deletion, make it one dialog listing all its books.
- **Book shared with other chats** (my call): still offer, default **off**, with the warning "N other chats use this book and will lose it". If chosen, detach those chats (closed ones by file write).

**Deleting a book in the World Info editor:** intercept `#world_popup_delete` with a document-level capture listener, then `stopImmediatePropagation`. A capture listener beats core's jQuery handler in all three engines; verified with core's jQuery 3.5.1.
- **When to intercept:** only when the edited book (the selected option of `#world_editor_select`) is in the registry. Other books get core's button untouched.
- **Dialog:** "This book holds the memories of <chat> (and N branches/checkpoints)."
  - **Delete the chat and the book:** delete the owning chat through core's own chat-delete path, so open-chat handling matches core, then the book. Branches are detached, not deleted (my call).
  - **Delete only the book:** delete it, detach every linked chat (remove `world_info` plus the snapshot), and drop the registry entries.
  - **Cancel.**
- **Programmatic deletions** (scripts calling jQuery `.trigger('click')`) bypass this. §13 catches the result.

**Renaming a book in the World Info editor:** intercept `#world_popup_name_button` the same way when the book is in the registry.
- **Dialog:** a name input. On OK, run §9 step 2's book move: copy, repoint all linked chats, then delete the old book.
- **Name check:** if the new name isn't the automatic name for the owning chat, the book becomes unmanaged. Its link is kept, but the rename toggle won't show for it later.

## 13. Missing book when a chat opens

**When:** on opening a character chat (`CHAT_CHANGED`), if `world_info` names a memory book not in `world_names`, show a dialog before anything else. LTM would otherwise create a fresh empty book on its next save.

**With a snapshot:** "This chat's memory book is missing." The options:
- **Restore it.** Recreate it under the same name from the snapshot, which is the newest copy in existence: backups are older copies of this same file. The dialog shows the snapshot's date.
- **Choose a book to attach.** Pick from `world_names`, then attach and register it. The snapshot follows the new book from then on.
- **Continue without a book.** Remove `world_info`, the snapshot and the registry entry. The dialog won't return for this chat.

**Without a snapshot:** the same dialog minus Restore. It says the book is missing.

**Dismissing (Escape) doesn't count as a choice.** The dialog returns next open.

## 14. Theming rules (verified in the mockup)

Full rules and measurements: memory `feedback_follow_user_theme`, and the mockup checks.

**Variables and font**
- Consume only `--SmartTheme*`, never declare them.
- Never set a font family; inherit it. Aesthetica forces Figtree with `!important`.

**Surfaces**
- Tint them with the theme's em colour (`color-mix(in srgb, var(--SmartThemeEmColor) 12%, transparent)`), not white alphas.
- Put any background a theme should be able to restyle inside `:where()`. Extension CSS loads after the theme's `#custom-style` and would otherwise win every tie.
- **Never paint a band that must match the drawer.** No opaque sticky headers, no full-width strips.

**Core classes to reuse:** `.menu_button`, `.text_pole` (a select is its own text_pole), `.info_button`, core checkboxes, `.checkbox_label`, `.interactable`. Never `.character_select`.

**Avatars:** shapes come from core's body classes `big-avatars` / `square-avatars` / `rounded-avatars` (default round) and the `--avatar-base-*` / `--big-avatar-*-factor` variables. Rectangular is a 1.2 × 1.8 portrait with a 10 px radius.

**Light themes:**
- **Detection:** body text darker than the blur tint composited over mid-grey. Run it after `APP_READY` and on a debounced MutationObserver of `<html>`'s `style`.
- **Effect:** switch gold, teal, mirror blue and OR text to darker variants. On Aesthetica Light they measure 3.8–5.4 : 1.
- **Weyland's red text:** about 3 : 1 against its own panels, the same as core's own text in that theme. That's parity, not a regression.

**Streamlined UI:**
- Nothing in its stylesheet targets our classes, and the panel looks identical with it on or off (verified with its real CSS).
- Our Downloader button hides when it's on.
- Our Backups button lives in the panel header, so Streamlined can't hide it.

**Width:** the drawer can be as narrow as 268 px, with no overflow at 268 / 287 / 339 / 382 / 509 px.

## 15. Safety invariants (update `test/invariants.test.js`)

The new features need three things the current scan forbids. Each relaxation is confined to one named module, with the scan allowing it there only:
- **`chats/save`:** only a `chatFileWriter` module, for changes to a **closed** chat. It saves unforced, with the existing integrity value, and re-checks right before each write that the chat isn't open. It's allowed exactly two kinds of change:
  - named header keys: `world_info`, the snapshot, `main_chat`;
  - in a parent chat, the renamed entry in one message's `extra.branches[]` or `extra.bookmark_link` (§9 step 4).
- **`chats/delete`:** only through core's own delete path, from the §12 "delete the chat and the book" option. Prefer calling core's function over the raw endpoint.
- **`chatMetadata` / `saveMetadata`:** only a `chatLinks` module, for `world_info` and the snapshot key on the open chat.

Everything else stays forbidden:
- reading `variables`;
- `innerHTML` (build DOM with the existing `ui/dom.js` helpers);
- `position: fixed`;
- `third-party/`;
- `console.log`;
- writing the live `chat`;
- deleting backups.

Add `.claude` to the scan's skipped directories, because worktrees live there.

**Locks:** any "in progress" Set or lock (scan, rename, repoint, restore-pending materialization) is added as the **first statement inside `try`** and removed in `finally`. This bug class has bitten this codebase three times.

## 16. Testing

- **Unit tests** (`node --test`, bounded with a timeout and heap cap) cover the pure logic:
  - `cleanPreview` (header and footer variants);
  - the auto-book-name function;
  - registry reconciliation;
  - the rename step planner, including partial-failure rollback;
  - snapshot hash and refresh decisions;
  - timeline indexing (date parsing, matching to bundled data, year sources, chains, OR pairs, switch groups);
  - placement order, including a new greeting landing between existing starts and the "Not yet placed" fallback;
  - summary-source precedence;
  - the "Copy new timeline entries" output shape;
  - sorting and grouping;
  - default-name formatting;
  - the doc parser and matcher against `timeline-doc-snapshot.json` (80 expected `docTitle` matches, six unmatched future entries, the simulated installs listed in §7.1);
  - hiding (excluded from every view, shown while editing, hiding removes a pin, the assistant seed and its one-time marker) and the Kressa lock's decision (set, already set, Kressa missing);
  - rename's branch and checkpoint link updates (`main_chat`, `extra.branches[]`, `extra.bookmark_link`).
- **Playwright live tests** on Chromium, WebKit and Firefox, against the LAN server (HTTPS, login with CSRF), using `/tempchat` or throwaway chats. Snapshot `settings.json` first, and restore only the keys the test touched. Cover:
  - rename with and without a book, with a branch;
  - delete flows;
  - the World Info editor intercepts;
  - the missing-book dialog;
  - restore with and without a snapshot;
  - the ☰ item;
  - core's panel header hidden and Kressa's assistant key set after a character-list reload;
  - Streamlined on and off;
  - the four themes injected by `page.evaluate` (never through the theme dropdown, which saves).
- **Browser-only wiring** is the accepted untested area, covered by the live tests. State this in reports.
- **Final review:** an independent whole-branch review at the end, even when every task review is clean.

## 17. Build order

1. **Rename to Chat Organizer**, migration, pins, grid and list views.
2. **Home-screen chat panel**, Backups move, previews, the registry (§10) and book snapshots (§11, including restore).
3. **Chat rename** (§9), delete flows (§12), the World Info editor intercepts, and the missing-book dialog (§13).
4. **Timeline** (§7), including automatic indexing, placement, Rebuild and the operator export (§7.1).

## 18. Left to the builder, and open points

**Builder:**
- module layout;
- DOM structure, as long as it uses the classes and rules in §14;
- the exact LTM-busy signal;
- whether restore-time materialization is possible without `/api/chats/save` (the restore mark makes first-open materialization safe either way);
- caching for timeline indexing (per-device storage is fine).

**Operator decisions still pending from the theme test:**
1. Do chat rows borrow core's `recentChat` class? Recommended: yes.
2. Should chat rows follow core's "hide chat avatars" setting, which the Weyland theme turns on? Recommended: follow it.
3. Grid and list portraits versus core's squares under the square and rounded styles. Recommended: portraits.

**Decided after the builder check (operator, 2026-12-20):**
4. **Group chats:** memory-book handling covers character chats only. Group chats are experimental and unsupported; they keep core's plain rename and delete.
5. **Create character and Import:** hidden along with all of core's panel header (§6). The roster comes only from the Downloader.
6. **Distribution:** the operator's account is the only install. The operator renamed the GitHub repo; the folder, remote and display name are renamed locally (§5).
