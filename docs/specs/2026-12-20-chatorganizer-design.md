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
- **Character panel:** replace core's character list in the right drawer with a cleaner panel. It has three views (grid, list, timeline), pins instead of favourites, search, and sorting.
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
  - Code may read and write named keys it owns: `world_info`, the snapshot key, and `integrity`.
  - It must never read, log or display `variables`.
  - Round-tripping a header to change one key must preserve everything else exactly.
- **Never mutate the live `chat` array.**
- **`settings.json` is shared by every tab, with no merge.** A stale tab can write an old copy back, which happened to LTM on 2026-09-25. Anything kept in `extension_settings` must be rebuildable from the chat files.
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

- **Rename:** the folder, repo, `manifest.json` `display_name` ("Weyland Chat Organizer"), `homePage`, and the `MODULE_NAME` storage key.
- **Migration:** on first load, copy BackupBrowser's settings (if any) into the new key. Keep BackupBrowser's restored-chat bookkeeping.
- **Version and author:** `version` 2.0.0, `author` weyland-tavern, `auto_update: false`, `minimum_client_version` 1.13.3.
- **Old folder:** the builder decides how the folder rename reaches installs. Old `Weyland-BackupBrowser` folders must not load alongside the new one, because the Backups button would appear twice. Ask the operator how they distribute.

## 6. Character panel (right drawer)

It replaces the display of core's `#rm_characters_block` list. Core's elements stay in the DOM, hidden, because core code depends on them.
- **Never reuse `.character_select`:** core binds clicks to it.
- **Prefix every class `wco-`:** core styles a global `.tag`.

**Rows, top to bottom**
1. **Search row:** a search box covering the name plus the species tag, from `getContext().tags` / `tagMap`, as core's search uses them. Next to it, the **Character Downloader** button, which calls the Downloader's existing entry point. It is hidden when Streamlined UI is on, because Streamlined provides its own.
2. **Toolbar:**
   - a three-way view switch: grid, list, timeline;
   - the **sort pill** (grid and list) or the **year pill** (timeline);
   - the **pin-edit** button, hidden in timeline view.
3. **Edit bar:** shown only while editing pins, with "Done".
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

**Group chats:** hidden by default. An extension setting turns them on.

**Pins**
- **Editing:** the pin button enters edit mode. Tapping a card toggles its pin, and Done saves. The order is frozen while editing so cards don't jump.
- **Look:** a gold outline on the avatar, the name in gold (core's favourite colour, `--golden`), and a thumbtack. Pin badges show only while editing.
- **Light themes:** gold switches to darker variants (§14).
- **Storage:** `extension_settings[MODULE].pins = { [avatarFile]: true }`.
- **First run:** a one-time import of every card's existing `fav` star. The operator has 34 favourites today.
- **Core's star:** hidden in the character editor (CSS on `#favorite_button`).

**Grid view:** cards with the avatar and the name under it.
- Square, rounded and rectangular avatar styles get 2:3 portrait cards; the round style gets circles.
- A thin divider separates pinned from unpinned.

**List view:** one row per character: the avatar (46 px wide, round or 46×69), the name, then every dated start, each as "Freshman · August" plus its summary.
- No semester appears anywhere.
- The two alternatives of a switch group share one date: the second shows without repeating it.
- OR starts carry a small "or" before the summary.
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
- **A start:** each greeting, an index into `[first_mes, ...alternate_greetings]`. Its date (month, day, time) and location come from the greeting's first line, the scene header.
- **Skipped:** `[CS]` custom-scenario greetings, and characters with no dates. The exceptions are the tiles and Mirror Weyland, whose placement is in the bundled data.

**Placement (the essential part).** Each start gets a school year and is sorted into the timeline by:
1. school year (Freshman → Sophomore → Junior → Senior);
2. academic month (August first, through July);
3. day;
4. time;
5. Weyland's scenario tier;
6. greeting index.

This is exactly how the bundled data was ordered, so new starts interleave correctly with existing ones.

The school year comes **only** from authoritative sources (operator rule), the first that has it:
1. **the bundled data** (`timeline-data.json`, matched below). Its years were taken from these same two sources: 76 from `scenarios.js`, 3 from the doc, plus Mirror Weyland's operator placement.
2. **the greeting's `StartingYear` record** in quick-reply-ext's `src/scenarios.js`, a read-only import (read the school year only; never read or display other fields);
3. **the official Weyland Timeline doc**, the same fetch as in the summary sources below. Use the year section its matching entry sits under, matched by character plus date.

**Never infer the year from the greeting's own text.** A regex can't read prose reliably, and a wrong year puts the start in the wrong place.

A start whose year or date can't be found from those sources goes in a **"Not yet placed"** group after the last year, before "To be continued...". It is listed in the settings with a count (my call). It is never guessed into a wrong spot.

**Matching the bundled data:** by character plus date (month, day, minutes), not by greeting index, because updates can reorder greetings.
- A greeting whose text changed but whose date didn't keeps its approved summary.
- A bundled entry with no matching greeting on the installed card is simply not shown.

**Summary and label for new starts:** the first available source wins.
1. **The bundled, operator-approved summary.**
2. **Weyland's scenario switcher**, `quick-reply-ext/src/introTimelines.js` (`INTRO_TIMELINES[character].intros[] = {id, tier, label, description, matches}`), matched to the greeting by its `matches` rule: its `description` as the summary, its `label` as the label. Read-only import.
3. **The official timeline doc.** Core's home-screen Timeline tab fetches it from the browser (`welcomeinfo.js`); reuse that URL and match the doc's entries by character plus date. Fetch failures are silent.
4. **Empty.** The row shows the name and date only, and the list view shows "Year · Month" with no text.

Pulled text is stored with its source, so a later bundled summary always replaces it.

**Relations for new starts:** the defaults in `timeline-data.json` apply automatically.
- A new start of an existing character chains to that character's previous start (teal line or "↑ After" tag).
- A new character's starts chain among themselves.
- Cross-character links, OR pairs, switch groups and exceptions come only from bundled data, so new starts get none until the operator ships them.

**Storage:** auto-created entries are kept per device (storage is the builder's choice) and merged with the bundled data at render.
- They're derived data, rebuilt by Rebuild, so stale-tab overwrites don't matter.
- The operator's follow-up update ships them in `timeline-data.json`, with summaries and any relations.

**Operator helper** (my call): a **Copy new timeline entries** button in the settings. It copies, as JSON in `timeline-data.json`'s entry shape, every start that has no bundled entry: placement, label and pulled text with its source, and an empty `summary`. It's ready to paste into the next update.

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
   - **Groups:** works for group chats.
2. **Home-screen chat list:** the row's Rename button.

**Dialog:** core `Popup`, type INPUT, prefilled with the current name (reusing core's `chatRename` template text), plus `customInputs`:
- **Book toggle:** "Also rename its memory book", default **on**. Shown only when the chat has an automatically named LTM book: the registry marks it managed, or its name equals `Chat Book <chatId>` sanitized as LTM and core do.

  ```
  `Chat Book ${id}`.replace(/[^a-z0-9]/gi,'_').replace(/_{2,}/g,'_').substring(0,64)
  ```

- **Branch warning:** when the registry knows other chats on the same book, show a warning line: "N branches/checkpoints use this book. They'll be updated to stay connected."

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
     - **open chat:** set `world_info`, then `saveMetadata`;
     - **closed chats:** fetch the file, change only `world_info` and the snapshot's name in the header, and save with the same integrity, unforced. Treat an integrity error as a failure for that chat.
   - **Mirror core's lorebook-rename bookkeeping:** `selected_world_info`, `world_info.charLore[].extraBooks`.
   - **Partial failure:** restore the old links where possible. If some chats can't be moved, keep both books and report which chat uses which. Never leave a chat pointing at a deleted book.
3. **Move LTM's own leftovers** to the new chat id: `extension_settings['Weyland-LTM'].__chatState` and `__drafts`.
   - Mutate in place: LTM holds a live reference.
   - This couples us to LTM's internal settings shape. Guard every access, and skip silently if the shape differs.
   - LTM's coverage cursor is also mirrored in the chat's metadata, so it survives regardless.
4. **Update the registry** (§10).

**Gaps:**
- Renaming while an LTM draft is generating could misfile that job's coverage, which is keyed by the old id. Refuse the rename if LTM visibly has a job running. LTM exposes no API, so the builder finds the most reliable signal.
- `/renamechat` and Manage chat files' pencil keep core's behaviour.

## 10. Chat–book registry

A map of chats to their attached LTM book, so delete and rename flows know the links without opening each chat.

**Storage:** `extension_settings[MODULE].links`. It is a **cache**; the chat files' `world_info` stays the source of truth.

**Entry shape (builder):** `{ avatar | groupId, file, book, managed, state }`.
- `managed`: the book has the automatic name, or we created it (restores).
- `state`: `linked` or `restore-pending` (§11).

**First install:** scan existing chats in the background, without blocking the UI. It is resumable, shows a progress toast, and has a "Rebuild links" button in settings.
- **Cheap pass first:** match automatic book names (`Chat_Book_…` in `world_names`) against the chat file names from each character's chat list.
- **Read files only where needed:** download a chat file only to settle what names can't, such as branches, checkpoints and chats renamed earlier.
- **Why reading is needed:** there's no metadata-only listing in 1.13.3; `getChatInfo` returns only the name, size, count and last message.
- **Privacy:** reading a header touches `world_info` only.

**Maintenance:**
- **On every chat open:** reconcile the open chat from its in-memory metadata. This catches branches, which open after creation, and books attached by LTM or `/getchatbook`.
- **On the open chat's messages:** checkpoints are created without opening. Register the checkpoint and branch names found in the open chat's messages (`extra.bookmark_link`) as sharing its book.
- **Events:**
  - `CHAT_CREATED`: a new chat starts with no book.
  - `CHAT_DELETED` (fires on every delete path, after deletion; includes character deletion with chats) and `GROUP_CHAT_DELETED`: remove entries.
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

**Restore from the backup browser.** Restore still imports the backup through `/api/chats/import`, unchanged, never `/api/chats/save`.
- **With a snapshot** (new backups): the restored chat always gets **its own copy** of the book in its pre-backup state, linked to it, even if the original book still exists.
  - The new chat's file name is known only after import.
  - So (my call) the registry marks the chat `restore-pending`. **On its first open**, before anything else, the extension creates `Chat Book <restored id>` (sanitized) from the header's snapshot, points `world_info` at it, and saves the metadata, which is a normal open-time save.
  - Until then the restored chat is not counted as a user of the original book.
  - The restore result row says "Its memory book will be restored when you open it." The builder may find a way to do it at restore time without `/api/chats/save`. Acceptable either way.
- **Old backups, no snapshot:**
  - **Book still exists, or the registry knows its rename:** at restore time, offer to attach a copy. Warn that it may contain memories from after the backup. The copy is made on first open.
  - **Book gone:** restore without memories and say so. The link is removed on first open.

## 12. Delete flows

**Deleting a chat**
- **From our chat panel:** one dialog: "Delete <chat>?" plus a checkbox "Also delete its memory book" (shown only when it has an LTM book).
- **From core's paths** (Manage chat files, `/delchat`, deleting a character with chats): on `CHAT_DELETED` / `GROUP_CHAT_DELETED`, look the chat up in the registry. If it had a book, ask right after: "<chat> had a memory book. Delete it too?" For a character deletion, make it one dialog listing all its books.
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

**When:** on chat open (`CHAT_CHANGED`), if `world_info` names a book not in `world_names`, show a dialog before anything else. LTM would otherwise create a fresh empty book on its next save.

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
- **`chats/save`:** only a `chatFileWriter` module, for changing named header keys of a **closed** chat (`world_info`, the snapshot). It saves unforced, with the existing integrity value.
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
  - default-name formatting.
- **Playwright live tests** on Chromium, WebKit and Firefox, against the LAN server (HTTPS, login with CSRF), using `/tempchat` or throwaway chats. Snapshot `settings.json` first, and restore only the keys the test touched. Cover:
  - rename with and without a book, with a branch;
  - delete flows;
  - the World Info editor intercepts;
  - the missing-book dialog;
  - restore with and without a snapshot;
  - the ☰ item;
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
- how the folder rename ships (ask the operator about distribution);
- the exact LTM-busy signal;
- whether restore-time materialization is possible without `/api/chats/save`;
- caching for timeline indexing (per-device storage is fine).

**Operator decisions still pending from the theme test:**
1. Do chat rows borrow core's `recentChat` class? Recommended: yes.
2. Should chat rows follow core's "hide chat avatars" setting, which the Weyland theme turns on? Recommended: follow it.
3. Grid and list portraits versus core's squares under the square and rounded styles. Recommended: portraits.
