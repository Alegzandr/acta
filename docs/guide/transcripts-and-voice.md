# Meetings and dictation

Acta can take the transcript of a meeting and turn it into decisions, questions and topics. It can also write what you say.

## Meeting transcripts

Acta does not record meetings. It takes the text that another tool made, such as Teams, Meet or Zoom.

### Add one

1. Open the topic or the epic the meeting was about, or the project for a meeting about all of it.
2. Use File › Add a transcript.
3. Paste the text, drop a file, or choose one: `.vtt`, `.srt`, `.txt`, `.md` or `.docx`.
4. Check the title, the date and the people. Acta offers what it finds in the text.
5. Choose "Add".

A transcript can have up to 20,000 lines and a million characters, and its file up to 10 MB for Word, 5 MB for the others. If you only have a recording, turn it into text first: Acta does not do it.

### Process it

Choose "Process with your agent" on its page. The agent reads the whole text, then files what came out of it:

- decisions, in the timeline;
- questions put to someone, with the person and the date;
- actions, as new topics or next steps;
- facts worth keeping, as memories.

For a written summary, ask for it afterwards: "write a one-page summary of this meeting in a document".

It writes these directly, and the transcript's page lists them all: read the list, open a line to correct or delete it, and check the current state of the topic too. Your agent never changes the transcript itself.

> [!NOTE]
> Adding a transcript sends nothing. Your agent then reads it when you process it, and may read it while it works on anything in the same project: what it reads goes to its provider. If the people in the meeting or your client do not allow that, do not add it. Check first whether your subscription [uses your conversations for training](privacy.md#is-it-used-to-train-models). See [What leaves this computer](privacy.md#what-leaves-this-computer).

### Process it again

1. Delete what is wrong, from the list on the transcript's page.
2. Use Page › Mark as not processed.
3. Choose "Process with your agent" again. It skips what is already in Acta. To start from nothing, delete everything in the list first.

### Read it

Press `Mod+F` on its page to find a word or a name. Select lines to copy them: each one keeps its time and who said it.

## Dictation

Dictation works in notes, and in the editors of descriptions, entries and documents. Your voice is turned into text on your computer. It is never sent anywhere, and never saved.

### Set it up

Choose the microphone in a note, or press `Mod+Shift+Space`. The first time, Acta offers to download a Whisper model that suits your computer. This is the only time dictation uses the internet.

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
