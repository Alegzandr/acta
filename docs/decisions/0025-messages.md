# 0025 - Messages for Outlook and Teams

Status: accepted (hand checks pending). Amends 0005 (a tool and a skill) and 0006 (a contact's e-mail address).
Date: 2026-12-25

## Context
A consultant asks, chases and reports all day by e-mail and in Teams. The agent knows the question, the person and where the work stands, so it can write; what was missing is the way from its words to the draft, without the user copying them out of a terminal.

The user works on machines of clients, often locked: no app registration, no administrator to ask, no add-in.

## Decision

**The agent writes, the person reads and sends.** `/acta:message` has the agent write; its tool `message` leaves the text on a page of Acta. The person reads and corrects it there, and one button opens it as a draft in their mail app, in Outlook on the web or in Teams. Acta and the agent never send, and nothing opens without that click.

**It leaves as an address**, by what Microsoft and the standards document:

| To | Address |
|----|---------|
| Mail app (classic and new Outlook, Outlook for Mac, any other) | `mailto:` (RFC 6068) |
| Outlook on the web | `https://outlook.office.com/mail/deeplink/compose?to=&subject=&body=` |
| Teams | `https://teams.microsoft.com/l/chat/0/0?users=&message=` ([deep links](https://learn.microsoft.com/microsoftteams/platform/concepts/build-and-test/deep-link-teams)) |

No sign-in, no permission, no file on the disk, and the same on the three systems. New lines are `%0D%0A`, spaces `%20`.

**Plain text, 2,048 characters of address.** That is Teams' limit on Windows, and Electron opens 2,081. An accent takes six. A longer message opens with its people and subject only, its text on the clipboard, and the dialog says so before and after. When the people and the subject alone do not fit, nothing opens and the dialog asks to shorten them. For Teams the text is always copied too: some versions were reported to leave `message` out.

**To only.** Outlook on the web does not take "Cc" reliably, and two fields that behave differently by app would mislead.

**The recipient is a contact.** `contacts.email` (schema 19) is typed by the person, once, in the message or on the contact. It is in backups. The agent is never told the address of a contact: only that one is missing. It may pass an address the user gave it in words.

**A message is not a record.** It is kept in `meta` as a draft is (`local.message.T-42.7`): encrypted, on this computer, in no backup, handover, search or export, gone with its page. 20 a page. `M-n` lets the agent read it back, with the person's corrections, and rewrite it. An agent that has not read those corrections is refused. When it rewrites a message that is open, what the person has just typed stays theirs, and the dialog says that the rest is new.

**What goes in.** The skill tells the agent to leave out rates, opinions, other clients and any secret; vault values never reach the agent in the first place (ADR 0014). The guarantee is the person's reading: hidden characters are removed, so what is read is what leaves.

## Alternatives
- **Microsoft Graph** (`POST /me/messages`, `Mail.ReadWrite`): a true draft in the mailbox, with formatting, attachments, copies and any length. It needs an app registered with Microsoft, a sign-in, tokens to keep, and in many companies the consent of an administrator; Teams has no drafts there. Not built: the user decides if it is ever worth it.
- **An `.eml` file with `X-Unsent: 1`**: any length and formatting in classic Outlook. New Outlook opened it read-only, then without its text or unable to save it, depending on the month; Outlook for Mac ignores it, Microsoft does not document it, and it writes the message in clear on the disk.
- **COM automation of Outlook**: classic Outlook on Windows only.
- **The agent browser**, driving Outlook on the web: slow, fragile, and one click from sending.

## Consequences
- `tools/list` is bounded at 7,800 characters instead of 7,500: the tool costs about 450.
- Acta cannot know that a message was sent: the person deletes it here, or leaves it.
- To check by hand: new lines, accents and long texts in classic and new Outlook, Outlook for Mac, on the web, and in Teams on each system.
