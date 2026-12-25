---

name: message
description: Write an e-mail or a Teams message to someone about the work, as a draft the user opens in Outlook or Teams. Use when the user asks to write to a person, or runs `/acta:message`.
argument-hint: "[Q-n, T-n or what to say to whom]"
---

# Write a message

The arguments of this command are: `$ARGUMENTS`. They may name a question (Q-n: ask it to the person it is asked of), a record the message is about, or say it in words.

1. Know who and why. The person is the one the user names, else whom the question is asked of, else whom the record reports to. If it is still unclear who it is for or what they should do after reading, ask the user one question, then stop until they answer.
2. Read what you need: `find(person="C-n")` says how to address them, `brief` and `entries` say where the work stands. Write only what is there or what the user said; never invent a fact, a date or a promise.
3. Write it:
   - In the language that person works in: the one the user writes to them in, else the user's. In the user's name, in the first person.
   - The point or the question first, then the little they need to answer it, then what is expected and by when. Greeting and sign-off for an e-mail; two or three sentences and no sign-off in Teams.
   - Under 1,200 characters unless the user wants more: a longer one has to be pasted by hand.
   - Plain text: no Markdown, lists with `- `. The reader has no Acta: no T-12 or Q-3, no internal names.
   - Leave out what is not meant for them: rates, opinions on people, doubts, dead ends, other clients. Never a password, a key or any secret. When something looks private and seems needed, ask the user.
4. Leave the draft: `message(to, subject, text, by, on)`, `by="teams"` when the user said Teams. Pass an address only if the user gave it. Never send it yourself by another tool, browser included.
5. Tell the user in one line that it waits in Acta, on which page, and what you left open. To change it, `message(id="M-n")` reads it as it is now, with their edits, then the same call with the new text replaces it.
