# Meetings and dictation

Acta can take the transcript of a meeting and turn it into decisions, questions and topics. It can also write what you say.

## Meeting transcripts

Acta does not record meetings. It takes the text that another tool made, such as your video call app.

### Add one

1. Open the topic or the epic the meeting was about, or the project for a meeting about all of it.
2. Use File › Add a transcript.
3. Paste the text, drop a file, or choose one: `.vtt`, `.srt`, `.txt`, `.md` or `.docx`.
4. Check the title, the date and the people. Acta offers the day written at the top of the text or in the name of the file, and the speakers it finds.
5. Choose "Add".

A transcript can have up to 20,000 lines, and its file up to 10 MB.

### Read it

Press `Mod+F` on its page to find a word or a name. Select lines to copy them: each one keeps its time and who said it.

### Process it

Choose "Process with Claude Code" on its page. Claude Code starts in the terminal beside it, reads the whole text, then files what came out of it:

- decisions, in the timeline;
- questions put to someone, with the person and the date;
- actions, as new topics or next steps;
- facts worth keeping, as memories.

While a project has no topic, "Getting started" on its page takes you to the meeting to process.

The transcript's page then lists everything that came out of it. If the result is not right, use Page › Mark as not processed and process it again.

Claude Code never changes or deletes a transcript.

## Dictation

Dictation works in notes, and in the editors of descriptions, entries and documents. Your voice is turned into text on your computer. It is never sent anywhere, and never saved.

### Set it up

Press `Mod+Shift+Space` in a note, or choose the microphone. The first time, Acta offers to download a Whisper model that suits your computer. This is the only time dictation uses the internet.

On macOS, you can use the system's recogniser instead, with nothing to download.

### Dictate

Press `Mod+Shift+Space` to start, and again to stop. Or hold it while you speak. The text appears where your cursor is.

Dictation stops by itself after a minute of silence, and after 10 minutes.

### Settings

Tools › Voice settings has:

- **Model**: larger models are more accurate and slower. Each one shows its size, and can be deleted.
- **Use the graphics card**: faster with large models.
- **Language**: English or French, or detected. Choose one if dictation mixes them up.
- **Microphone**: the one to listen to.

If nothing is heard, check the microphone there, then check that your system lets Acta use it.
