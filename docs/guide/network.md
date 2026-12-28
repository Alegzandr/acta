# Networks and proxies

Acta works offline. It uses the internet for a few things only, and this chapter says which, and what happens behind a company proxy.

## What Acta connects to

| When | Where |
|---|---|
| At each start, to look for an update and download it | `github.com`, then `release-assets.githubusercontent.com` |
| At each start, to update Claude Code, if you use it | [The addresses Claude Code needs](https://code.claude.com/docs/en/network-config), or those of winget or Homebrew if you installed it that way |
| When you download a dictation model | `huggingface.co`, then a host of `hf.co`, such as `us.aws.cdn.hf.co` |
| When you pull, fetch or push | Your git remote, through git |
| When you install a tool from "Ready for your agent" | The address in the command Acta shows: `claude.ai` for Claude Code, winget, Homebrew or your Linux system's packages, Apple for Git on macOS |
| When you allow your agent to call a service with a [vault entry](vault.md#your-agent-and-the-vault) | The hosts you listed in that entry |

GitHub and Hugging Face choose the second host, where the file itself is. They can change it, and it can differ from one country to another. These are the ones seen in December 2026.

Your agent, the chat and the agent browser connect by themselves: the agent and the chat to their provider, such as Anthropic for Claude Code, the agent browser to the pages it opens. With extensions, Acta asks the Chrome Web Store (`clients2.google.com`, then the host it names) for new versions, once a day at most.

Without a connection, everything else works: your projects, notes, knowledge, search and dictation.

<!-- only with: codex gemini -->
### With Codex or Gemini

Codex and the ChatGPT chat connect to OpenAI: `chatgpt.com` to work and `auth.openai.com` to sign in. Gemini connects to Google: `cloudcode-pa.googleapis.com` to work and `accounts.google.com` to sign in. These programs can use other hosts of the same companies: ask your IT department to look at what the proxy refused after a first try. To install them, Acta uses `chatgpt.com` for Codex and `antigravity.google` for Gemini. After a Codex session has worked, Acta asks Codex how much of your plan is used, and Codex asks OpenAI.

## Behind a proxy

Most of the time there is nothing to do. Each part finds the proxy its own way:

| Part | How |
|---|---|
| Updates and dictation models | Settings › Network. By default, the system's proxy. |
| Your agent in Acta's terminal | The same proxy, which Acta gives it |
| Chat and agent browser | The system's proxy settings |
| Pull, fetch and push | Git's own settings |

Settings › Network has three choices:

- **System**: the proxy in the variables `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` if they are set, or else the one in your system's settings. A PAC file works on Windows and macOS. On Linux, Acta reads GNOME's manual proxy, not its PAC file.
- **None**: Acta connects directly.
- **Manual**: the address you type, the hosts to reach without it, and a user name if your proxy asks for one.

The line under the choice says what applies now. A change applies at once, without a restart.

The password of a manual proxy is kept in [the vault](vault.md), in an entry named "Proxy" that your agent cannot use. While the vault is locked, Acta does not sign in to the proxy. Acta looks for updates when it starts, before you can unlock the vault: behind a proxy that always asks for a password, update from the [releases page](https://github.com/Alegzandr/acta/releases).

If your account's environment already sets a proxy, in `HTTPS_PROXY`, `HTTP_PROXY` or `ALL_PROXY`, Acta passes it to your agent as it is. Do not write a password in it: every program you run can read it.

Your agent in the terminal never receives this user name or password. Behind a proxy that asks for one, it works only if your IT department lets it through. For Claude Code, see [its documentation](https://code.claude.com/docs/en/network-config).

A proxy that takes only a Windows sign-in (NTLM or Kerberos) does not work for updates and models yet.

## When your company inspects traffic

Some companies open encrypted traffic with their own certificate. Acta accepts the certificates your system accepts, so updates and models work once your IT department has installed that certificate on your computer.

Claude Code in Acta's terminal accepts them too. For the sessions you start in another terminal, Settings › Network shows the lines to add to your environment.

> [!CAUTION]
> Do not add a password to these lines. Environment variables can be read by every program you run.

<!-- only with: codex -->
### A certificate for Codex

If Codex refuses the connection because of a certificate, ask your IT department for it as a `.pem` file, then set `CODEX_CA_CERTIFICATE` to its path in the environment of your account, and restart Acta. If it is not set, Codex reads `SSL_CERT_FILE`. See [its documentation](https://learn.chatgpt.com/docs/config-file/environment-variables.md).

## Test the connection

In Settings › Network, "Test connection" tries the places Acta needs: updates, dictation models and your agent's provider. Each line says "Connected", or why it failed. When a certificate is not trusted, the line names who issued it, which is what your IT department will ask.

## When something fails

- **An update does not arrive.** Acta opens as usual and tries again at the next start. Your version is in Settings › About: compare it with the latest one on the [releases page](https://github.com/Alegzandr/acta/releases). You can download the installer there and run it.
- **A model does not download.** Try again: the download continues where it stopped. If the message is about the network, test the connection.
- **Your agent does not answer.** Its own message is in the terminal.
