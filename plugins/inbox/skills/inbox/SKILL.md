---
name: inbox
description: "Settle, unsettle, snooze, or list parked threads in the Inbox sidebar, or pin a project's row emoji, with bb inbox."
---

# Inbox

The Inbox sidebar parks threads in two shelves:

- **Settled**: you are done with the thread for now. Archive is separate and
  unchanged.
- **Snoozed**: hidden until a time.

A parked thread returns to the Inbox when a turn starts or finishes, it fails,
it asks for an approval or input, a background command it runs finishes, or
(for a snooze) its time comes. Returning marks it unread. While a background
command runs, a parked thread also shows in the Inbox, and it goes back to its
shelf only if you settle or snooze it again after the command ends.

```sh
bb inbox list                                   # thread id, settled|snoozed, time
bb inbox settle [thread-id]                     # defaults to the current thread
bb inbox unsettle [thread-id]                   # also wakes a snoozed thread
bb inbox snooze [thread-id] <1h|tomorrow|monday|ISO time>
```

Each row's project icon is a pinned emoji, else the GitHub organization
avatar, else an emoji assigned automatically from the project id:

```sh
bb inbox emoji list                     # emoji, pinned|avatar|auto, project id, name
bb inbox emoji set <project> <emoji>    # project id or unique name; one emoji
bb inbox emoji reset <project>          # back to the avatar or automatic emoji
```

Pinned threads cannot be settled; `bb inbox settle` fails on one until it
is unpinned. `tomorrow` and `monday` mean 9am local time on the server. Settle or snooze
only when the user asks; never settle threads on your own.
