# Networks and proxies

Acta works offline. It uses the internet for a few things only, and this chapter says which, and what happens behind a company proxy.

## What Acta connects to

| When | Where |
|---|---|
| At each start, to look for an update and download it | `github.com`, then `release-assets.githubusercontent.com` |
| When you download a dictation model | `huggingface.co`, then a host of `hf.co`, such as `us.aws.cdn.hf.co` |
| When you pull, fetch or push | Your git remote, through git |
| When you install a tool from "Ready for Claude Code" | The address in the command Acta shows |

GitHub and Hugging Face choose the second host, where the file itself is. They can change it, and it can differ from one country to another. These are the ones seen in December 2026.

Claude Code, the chat and the agent browser connect by themselves: Claude Code and the chat to Anthropic, the agent browser to the pages it opens.

Without a connection, everything else works: your projects, notes, knowledge, search and dictation.

## Behind a proxy

Acta has no proxy setting. Each part finds the proxy its own way:

| Part | How |
|---|---|
| Updates and dictation models | The environment variables `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` |
| Chat and agent browser (Windows) | The system's proxy settings |
| Claude Code | The variables of its environment. See [its documentation](https://code.claude.com/docs/en/network-config). |
| Pull, fetch and push | Git's own settings |

So if your proxy is set only in the system's settings, Acta's updates and model downloads do not see it. On Windows, set the variable for your account in PowerShell, then restart Acta:

```powershell
[Environment]::SetEnvironmentVariable("HTTPS_PROXY", "http://proxy.example.com:8080", "User")
```

On macOS and Linux, the variable must be set in the environment Acta starts from.

> [!CAUTION]
> Do not put a password in this address. Environment variables can be read by every program you run.

A proxy that asks for a Windows sign-in (NTLM or Kerberos) does not work for updates and models.

## When your company inspects traffic

Some companies open encrypted traffic with their own certificate. Acta's updates and model downloads accept only public certificates, so they fail there. The rest of Acta works.

To update by hand, download the installer from the [releases page](https://github.com/Alegzandr/acta/releases) with your browser and run it.

## When something fails

- **An update does not arrive.** Acta opens as usual and tries again at the next start. Your version is in Settings › About: compare it with the latest one on the releases page.
- **A model does not download.** Try again: the download continues where it stopped.
- **Claude Code does not answer.** Its own message is in the terminal.
