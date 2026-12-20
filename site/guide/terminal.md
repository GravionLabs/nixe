# The terminal

The panel below your note is a real shell in the folder of your vault. Use it for Git, for the `nixe` command or to let an agent such as Claude work on your notes while you read them.

<Screenshot src="terminal-dark.png" light="terminal-light.png" alt="The note Ideas with the terminal panel below it: a tab Terminal 1, the buttons for a new terminal and for Claude on the right, and the output of the commands ls and nixe tasks" caption="The terminal below a note (demo vault)." />

## Turn it on

The terminal is off at first, because it can run anything you can run.

1. Press `` Ctrl/Cmd+` `` or run **Toggle terminal**.
2. Read the warning and choose **Enable**.

You are asked once. To turn it off again: **Settings → Sync & Tools → Terminal**.

:::caution[WARNING]
A command you paste runs with your rights. Be careful with commands from other people's notes.
:::

## Use it

| To | Do this |
|---|---|
| Show or hide the panel | `` Ctrl/Cmd+` ``. What runs in it goes on |
| Open another terminal | The terminal button on the right of the tabs |
| Start an agent | **+ Claude**. The first terminal of a vault is already your main agent |
| Start another agent | The arrow beside **+ Claude** |
| Give the agent the open note | `Ctrl/Cmd+Alt+R`, or **Reference in terminal** on a file or tab |
| Change the size | Drag the upper edge |
| End a terminal | **×** on its tab |

## Let an agent work on your notes

1. Install the agent, for example [Claude Code](https://claude.com/claude-code), and sign in to it once. GitHub Copilot CLI works too.
2. Press `` Ctrl/Cmd+` ``. The first terminal runs the agent in your vault, so it can read and change all your notes. Later, **+ Claude** opens another one.
3. Say what you want:

   > Read the notes in Projects/ and write an overview with links into Projects/Overview.md.

To point the agent at the note you are reading, press `Ctrl/Cmd+Alt+R`. It types `@` and the path of the note into the terminal, for example `@Projects/Plan.md`, and puts the cursor there. Nothing is sent: add your request and press `Enter`. The right-click menu of a file in the file tree and of a tab has the same entry, **Reference in terminal**. A path with spaces is put in quotes.

The open note reloads when the agent changes it. Look at the result under [Changes](./changes), where you can also take it back.

Set the agent under **Settings → Sync & Tools → Terminal → Main agent**; an agent that is not installed is marked there. If it is missing, the first terminal runs another installed agent, or a plain shell. To always start with a plain shell, set **Open the terminal with** to **Shell**. If you use the same prompt often, make it an [agent script](./agent-scripts); if you want a ready-made one, look at the [skills](./skills/).

## Useful commands

```bash
nixe search "sourdough"       # search the vault
nixe tasks                    # open tasks
nixe backlinks "Ideas.md"     # who links here
nixe tags                     # all tags, most used first
git log --oneline -5          # the last five saves
```

On macOS, *Nixe → Install Command Line Tool…* adds the `nixe` command.

## When something goes wrong

| What you see | What to do |
|---|---|
| A plain shell opens instead of the agent | The agent is not installed. After **+ Claude** the message says how to install it |
| There is no terminal button | The terminal is off, or no vault is open |
| The shell has ended | Press any key to start a new one |

There is no terminal on the iPhone or on Android.
