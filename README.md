# Weyland Chat Organizer

Replaces SillyTavern's character list and Recent Chats with an organizer built for Weyland:
pinned and hidden characters, a story timeline, a sortable chat list, chat renames that keep
memory books connected, and a browser for SillyTavern's automatic chat backups.

## Characters

The right-hand drawer shows your characters in a **grid**, a **list** or a **timeline**.

- Search by name, and sort by name, last update or tokens.
- **Pin or hide characters** (the pin button) to keep favourites at the top or tuck others away.
  Hidden characters stay hidden in every view and search.
- Kressa is SillyTavern's assistant; the default assistant character is hidden.
- The **timeline** lays out every starting scenario in story order, by school year and month,
  following the official Weyland Timeline. Select one to start a new chat on that greeting.
  The year menu jumps between school years.
- Characters installed or updated through the Character Downloader are placed automatically.
- Creating and importing characters is hidden: the roster comes from the Downloader.

## Chats on the home screen

With no chat open, the home screen lists your character chats in place of Recent Chats.

- Sort by date or length, or turn on **Grouped** to list them by character.
- Previews skip the scene header and the expression footer.
- Each chat has **Rename** and **Delete**. **Backups** opens the backup browser.
- Group chats appear only if you turn them on in the settings.

## Renaming a chat

Rename from a chat's row on the home screen, or with **☰ → Rename chat** while it is open.

- **Also rename its memory book** renames the chat's automatically named memory book with it.
- Branches and checkpoints that share the book follow it, and their links back to the parent
  keep working.

## Memory books

A chat's memory book is the lorebook Long Term Memory writes into.

- The chat carries a copy of its memory book, so every backup holds the book as it was then.
- **Restoring a backup** gives the restored chat its own copy of its memory book the first time
  you open it. Backups made before this offer a copy of the current book, or none.
- **If a chat's memory book is missing** when you open it, choose: restore it from the chat's
  copy, attach another book, or continue without one. Closing the dialog asks again next time.
- **Deleting a chat** offers to delete its memory book too, whether you delete it here, in
  Manage chat files or with `/delchat`. The box starts ticked only for the chat's own,
  automatically named book that no other chat uses.
- **Deleting or renaming a memory book** in the World Info editor offers to delete its chat with
  it, or keeps its chats connected to the new name.
- Renaming a chat renames only its own, automatically named book. A book you attach by hand is
  never renamed with a chat, and never offered for deletion while it's selected globally or
  attached to a character.

## Backups

- Pick a character to see its backups grouped by original chat, tagged **Deleted**,
  **Exists** or **Restored**.
- **Preview** shows a snapshot's messages as plain text.
- **Restore** adds the snapshot to the character's chat list as a new chat through
  SillyTavern's own import. Existing chats are never changed.
- After a restore, **Open** jumps into the restored chat.
- A restored copy carries the original chat's variables. Restoring a chat that still exists, or
  one you already restored this session, asks for confirmation first.

## Settings

Under **Extensions → Weyland Chat Organizer**:

- **Rebuild character list** re-reads the characters and the timeline.
- **Copy new timeline entries** copies scenarios that aren't in the Weyland Timeline yet.
- **Show group chats on the home screen.**
- **Rebuild memory book links** re-reads which chats use which memory books.

## Limits

- **Backups are a rolling window.** SillyTavern keeps the latest 50 saves per character,
  shared by all of that character's chats. Chatting, or just opening a chat, pushes the oldest
  ones out. Restore everything you need before opening any of them.
- Renaming a chat with branches, or deleting a book other chats use, updates those chats' files,
  and SillyTavern saves a backup for each.
- Memory books are handled for character chats only. Group chats keep SillyTavern's own rename
  and delete.
- `/renamechat` and the pencil in Manage chat files rename only the chat, as before.
- While a reply or a memory is being written, renaming the open chat waits until it finishes.
- Backups are read through SillyTavern's Data Maid (User Settings → Clean-Up). Keep the Clean-Up
  dialog and the backup browser from being open at the same time: whichever opens second takes
  over the single Data Maid token.

## Safety

- Nothing is deleted without asking, and backups are never deleted.
- Chat messages are never changed. A closed chat is changed only in its memory book link, its
  book copy and its branch or checkpoint links, and never while it's open in this tab. If it's
  open in another tab or on another device, that copy's next save can bring the old book name
  back. Opening the chat then usually follows the renamed book; if it can't, the missing-book
  dialog lets you pick it.
- Chat headers contain Weyland's prompt variables. Only names, dates, the memory book and branch
  links and the book copy are ever read from them. Nothing else is shown, logged, cached or
  downloadable.

## Development

```bash
timeout 120 node --max-old-space-size=512 --test
```

Pure logic lives in `lib/` and is unit-tested. The panels and dialogs in `lib/ui/` and
`index.js` are verified live. Design: `docs/specs/`.
