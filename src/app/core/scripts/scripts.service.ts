import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import type { Command } from "../commands/command-registry";
import { CommandRegistry } from "../commands/command-registry";
import type { ScriptInfo, ScriptRunResult, VaultChange } from "../file/backend";
import { backend } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import type { ScriptTemplate } from "./scripts-core";
import { scriptReasonText } from "./script-reason";
import {
  SCRIPTS_FOLDER,
  isScriptName,
  nameRule,
  replaceSelection,
  scriptDetail,
  scriptFile,
  scriptTemplate,
  startRefusal,
  touchesScripts,
} from "./scripts-core";
import type { Context, Run, ScriptOutcome, ScriptRequest, TrustAnswer } from "./scripts-types";
import { scriptsSupported } from "./scripts-platform";
import { mindMapTemplate } from "./templates/mind-map";
import { commandErrorMessage } from "../i18n/command-error";

export type { ScriptOutcome, ScriptRequest, TrustAnswer } from "./scripts-types";

/** A trusted script without all grants: the trust dialog can give them. */
function missesGrants(script: ScriptInfo): boolean {
  return (
    script.trust === "trusted" &&
    script.blocked === null &&
    script.grantTools.some((t) => !script.grants.includes(t))
  );
}

/**
 * The agent scripts of the open vault (ADR 0011): their list, their palette commands, the toolbar
 * pins and a run from the trust dialog to the output target. Desktop only.
 */
@Injectable({ providedIn: "root" })
export class ScriptsService {
  private readonly commands = inject(CommandRegistry);
  private readonly settings = inject(SettingsService);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);

  /** iOS cannot start processes: there are no commands, buttons or calls there. */
  readonly supported = scriptsSupported();

  /** The scripts of the open vault. */
  readonly scripts = signal<ScriptInfo[]>([]);
  /** True while the list is read. */
  readonly loading = signal(false);
  /** True once the list of the open vault was read, or reading it failed. */
  readonly listed = signal(false);
  /** The last reading of the list failed. */
  readonly listFailed = signal(false);
  /** A message for the toast; the app clears it. */
  readonly notice = signal<string | null>(null);
  /** Open while the trust dialog is shown. */
  readonly trustRequest = signal<ScriptRequest<TrustAnswer> | null>(null);
  /** Open while the inputs of a script are asked for. */
  readonly inputsRequest = signal<ScriptRequest<Record<string, string>> | null>(null);
  /** True while the name of a new script is asked for. */
  readonly nameRequest = signal(false);
  /** What the result panel shows. */
  readonly outcome = signal<ScriptOutcome | null>(null);

  private readonly runs = signal<readonly Run[]>([]);
  /** The running scripts of the open vault, each once. */
  readonly running = computed(() => {
    const vault = this.workspace.vaultRoot();
    const here = this.runs().filter((r) => r.vault === vault);
    return here.filter((r, i) => here.findIndex((o) => o.file === r.file) === i);
  });

  private readonly pins = computed(() => {
    const vault = this.workspace.vaultRoot();
    return (vault !== null ? this.settings.scriptPins()[vault] : undefined) ?? [];
  });
  /** The scripts with a toolbar button, in the order they were pinned. */
  readonly pinned = computed(() =>
    this.pins().flatMap((file) => this.scripts().filter((s) => s.file === file)),
  );

  private nextRun = 1;
  /** A start is between the click and the run: it may have a dialog open. */
  private starting = false;
  private creating = false;
  private listing = 0;
  private registered: (() => void)[] = [];

  constructor() {
    if (!this.supported) return;
    const removeNew = this.commands.register({
      id: "new-agent-script",
      group: "Scripts",
      title: $localize`:@@scripts.command.new:New agent script`,
      when: () => this.workspace.vaultRoot() !== null,
      run: () => this.askName(),
    });
    effect(() => {
      this.workspace.vaultRoot();
      untracked(() => {
        // What was asked or shown belongs to the vault that was left.
        this.trustRequest()?.answer(null);
        this.inputsRequest()?.answer(null);
        this.nameRequest.set(false);
        this.outcome.set(null);
        this.scripts.set([]);
        this.listed.set(false);
        this.listFailed.set(false);
        void this.refresh();
      });
    });
    effect(() => {
      const scripts = this.scripts();
      const pins = this.pins();
      untracked(() => this.register(scripts, pins));
    });
    inject(DestroyRef).onDestroy(() => {
      removeNew();
      this.unregister();
    });
  }

  /** Reads the list of the open vault again; a failure keeps no script. */
  async refresh(): Promise<void> {
    if (!this.supported) return;
    const vault = this.workspace.vaultRoot();
    const request = ++this.listing;
    let list: ScriptInfo[] = [];
    let failed = false;
    this.loading.set(true);
    if (vault !== null) {
      try {
        list = await backend.scriptsList();
      } catch (err) {
        failed = true;
        console.warn("agent scripts cannot be listed", err);
      }
    }
    // A newer request, or another vault, has the say.
    if (request !== this.listing || vault !== this.workspace.vaultRoot()) return;
    this.scripts.set(list);
    this.listFailed.set(failed);
    this.listed.set(true);
    this.loading.set(false);
  }

  /** The vault watcher reported changes. */
  async onVaultChanged(changes: readonly VaultChange[]): Promise<void> {
    const touched = changes.some(
      (c) => touchesScripts(c.path) || (c.from !== undefined && touchesScripts(c.from)),
    );
    if (touched) await this.refresh();
  }

  /** Opens the dialog that asks for the name of a new script. */
  askName(): void {
    if (this.supported && this.workspace.vaultRoot() !== null) this.nameRequest.set(true);
  }

  /**
   * Creates the script `name` from `template` and opens it in the editor. Returns why nothing
   * was created, else null; an existing file is never overwritten.
   */
  async create(name: string, template: ScriptTemplate = "empty"): Promise<string | null> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null)
      return $localize`:@@scripts.create.noVault:No vault is open.`;
    if (!isScriptName(name)) {
      const rule = nameRule();
      return $localize`:@@scripts.create.badName:A name has ${rule}:rule:.`;
    }
    if (this.creating) return $localize`:@@scripts.create.busy:A script is being created.`;
    this.creating = true;
    const file = scriptFile(name);
    const path = `${vault}/${file}`;
    try {
      await this.refresh();
      if (this.workspace.vaultRoot() !== vault)
        return $localize`:@@scripts.create.vaultClosed:The vault was closed.`;
      // A script may set a name that is not its file name; two of one name would both be invalid.
      if (this.scripts().some((s) => s.name === name) || (await backend.pathExists(path)))
        return $localize`:@@scripts.create.exists:A script named ${name}:name: already exists.`;
      await backend.createDir(`${vault}/${SCRIPTS_FOLDER}`);
      await backend.createFile(path);
      const content = template === "mind-map" ? mindMapTemplate(name) : scriptTemplate(name);
      await backend.replaceTextFile(path, "", content);
    } catch (err) {
      return $localize`:@@scripts.create.failed:The script was not created: ${commandErrorMessage(err)}:error:`;
    } finally {
      this.creating = false;
    }
    await this.refresh();
    await this.edit(file);
    return null;
  }

  /** Opens the file of a script in the editor, in a tab of its own. */
  async edit(file: string): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null) return;
    try {
      await this.tabs.activeTab().editor.handle?.flush();
      await this.tabs.openPinned(`${vault}/${file}`);
      const editor = this.tabs.activeTab().editor;
      if (!editor.editing()) await editor.toggle(null);
    } catch (err) {
      this.notice.set(
        $localize`:@@scripts.edit.failed:The script could not be opened: ${commandErrorMessage(err)}:error:`,
      );
    }
  }

  isPinned(file: string): boolean {
    return this.pins().includes(file);
  }

  /** Adds the toolbar button of a script, or removes it. */
  togglePin(file: string): void {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null) return;
    const pins = this.pins();
    const next = pins.includes(file) ? pins.filter((f) => f !== file) : [...pins, file];
    this.settings.scriptPins.update((all) => {
      const copy = { ...all, [vault]: next };
      if (next.length === 0) delete copy[vault];
      return copy;
    });
  }

  /**
   * Starts the script `file` on the open note: saves it, asks for trust and inputs, runs and
   * delivers the result. `review` asks for trust again although the script is trusted.
   */
  async start(file: string, options: { review?: boolean } = {}): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null || this.starting) return;
    this.starting = true;
    let prepared: Awaited<ReturnType<ScriptsService["prepare"]>> = null;
    try {
      prepared = await this.prepare(vault, file, options.review ?? false);
    } catch (err) {
      this.notice.set(
        $localize`:@@scripts.start.failed:The script did not start: ${commandErrorMessage(err)}:error:`,
      );
    } finally {
      this.starting = false;
    }
    if (prepared) await this.execute(vault, prepared.script, prepared.context, prepared.inputs);
  }

  /** Everything before the run; null when it does not start. */
  private async prepare(
    vault: string,
    file: string,
    review: boolean,
  ): Promise<{ script: ScriptInfo; context: Context; inputs: Record<string, string> } | null> {
    const context = await this.saveAndCapture();
    // Read again: the dialog must show, and trust, what is on disk now.
    await this.refresh();
    const left = () => this.workspace.vaultRoot() !== vault;
    if (!context || left()) return null;
    let script = this.scripts().find((s) => s.file === file);
    if (!script) {
      this.notice.set($localize`:@@scripts.start.notFound:The script ${file}:file: was not found.`);
      return null;
    }
    // A hash trusted without the trigger statement does not trigger: ask again with it.
    const unstated = script.watch.length > 0 && !script.triggerTrusted;
    const askTrust = script.blocked === null && (review || script.trust !== "trusted" || unstated);
    const refusal = askTrust ? null : startRefusal(script);
    if (refusal !== null) {
      this.refuse(script, refusal);
      return null;
    }
    if (script.usesSelection && !context.selection) {
      this.refuse(
        script,
        // `{selection}` is the placeholder of the script, written as it stands there.
        $localize`:@@scripts.start.needsSelection:The script uses ${"{selection}"}:placeholder:: select text in the editor, then start it again.`,
      );
      return null;
    }
    if (askTrust) {
      const shown = script;
      const answer = await this.ask(this.trustRequest, shown);
      if (answer === null || left()) return null;
      const { grants, trigger } = answer;
      try {
        await backend.scriptTrust(shown.file, shown.sha256, grants, trigger);
      } catch (err) {
        this.refuse(shown, commandErrorMessage(err));
        await this.refresh();
        return null;
      }
      await this.refresh();
      script = { ...shown, trust: "trusted", grants };
    }
    let inputs: Record<string, string> = {};
    if (script.inputs.length > 0) {
      const answer = await this.ask(this.inputsRequest, script);
      if (answer === null) return null;
      inputs = answer;
    }
    return left() ? null : { script, context, inputs };
  }

  /** Writes the unsaved edits of the open note, then takes what the run gets from it. */
  private async saveAndCapture(): Promise<Context | null> {
    const tab = this.tabs.activeTab();
    const path = tab.view() === null ? tab.doc.path() : null;
    const handle = path !== null && tab.editor.editing() ? tab.editor.handle : null;
    const selection = handle?.selection?.() ?? null;
    if (path !== null) {
      // Another tab on the same note may hold what was typed there.
      for (const other of new Set([tab, ...this.tabs.tabsOf(path)])) {
        const editor = other.editor.editing() ? other.editor.handle : null;
        if (!editor) continue;
        await editor.flush();
        if (editor.blocked() || editor.dirty()) {
          this.notice.set(
            $localize`:@@scripts.start.unsaved:The script did not start: the open note is not saved.`,
          );
          return null;
        }
      }
    }
    const text = path === null ? "" : tab.doc.content().replace(/\r\n/g, "\n");
    return { tab, path, text, selection };
  }

  private ask<T>(
    request: { set(value: ScriptRequest<T> | null): void },
    script: ScriptInfo,
  ): Promise<T | null> {
    return new Promise((resolve) => {
      request.set({
        script,
        answer: (value) => {
          request.set(null);
          resolve(value);
        },
      });
    });
  }

  private async execute(
    vault: string,
    script: ScriptInfo,
    context: Context,
    inputs: Record<string, string>,
  ): Promise<void> {
    const run: Run = { id: this.nextRun++, vault, file: script.file, name: script.name };
    this.runs.update((runs) => [...runs, run]);
    let result: ScriptRunResult;
    try {
      result = await backend.scriptRun(script.file, {
        fileArg: context.path?.startsWith(`${vault}/`)
          ? context.path.slice(vault.length + 1)
          : null,
        selection: context.selection?.text ?? null,
        inputs,
      });
    } catch (err) {
      result = {
        status: "failed",
        // Already in the language of the app: a code of its own would translate it twice.
        reason: { code: "other", params: {}, detail: commandErrorMessage(err) },
        text: "",
        changedFiles: null,
        outputError: null,
        target: null,
      };
    } finally {
      this.runs.update((runs) => runs.filter((r) => r.id !== run.id));
    }
    await this.deliver(script, context, result);
  }

  /** Brings the result to its output target; only a run that ended `ok` has one. */
  private async deliver(
    script: ScriptInfo,
    context: Context,
    result: ScriptRunResult,
  ): Promise<void> {
    const show = (note: string | null = null) =>
      this.show({
        name: script.name,
        file: script.file,
        status: result.status,
        reason: result.reason ? scriptReasonText(result.reason) : result.outputError,
        text: result.text,
        note,
        review: result.status === "refused" && missesGrants(script),
      });
    if (result.status !== "ok" || result.outputError !== null) return show();
    switch (result.target) {
      case "file":
      case "append":
        // The runner wrote it; the open note reloads like after every change on disk.
        this.notice.set(
          result.target === "file"
            ? $localize`:@@scripts.result.written:${script.name}:name:: the result was written to a new note.`
            : $localize`:@@scripts.result.appended:${script.name}:name:: the result was appended to the note.`,
        );
        return;
      case "replace": {
        const why = await this.replace(context, result.text);
        if (why === null)
          this.notice.set(
            $localize`:@@scripts.result.replaced:${script.name}:name:: the selection was replaced.`,
          );
        else show(why);
        return;
      }
      default:
        show();
    }
  }

  /** Replaces the selection of the start in its editor; else says why not. */
  private async replace(context: Context, replacement: string): Promise<string | null> {
    const { tab, path, selection, text } = context;
    if (!selection)
      return $localize`:@@scripts.replace.noSelection:There was no selection to replace.`;
    const open = this.tabs.panes().some((p) => p.tabs.includes(tab));
    const handle = open && tab.editor.editing() ? tab.editor.handle : null;
    if (tab.doc.path() !== path || !handle?.editText || handle.holdsNote?.() === false)
      return $localize`:@@scripts.replace.editorGone:The editor of the note is not open any more, so the selection was not replaced.`;
    // The answer of an agent ends with a line break the selection did not have.
    const answer = selection.text.endsWith("\n") ? replacement : replacement.replace(/\r?\n$/, "");
    try {
      await handle.editText((now) => {
        const next = replaceSelection(text, selection, now, answer);
        if (next === null)
          throw new Error(
            $localize`:@@scripts.replace.changed:The selected text changed during the run.`,
          );
        return next;
      });
    } catch (err) {
      const reason = commandErrorMessage(err);
      return $localize`:@@scripts.replace.failed:${reason}:reason: The selection was not replaced.`;
    }
    return null;
  }

  private refuse(script: ScriptInfo, reason: string): void {
    this.show({
      name: script.name,
      file: script.file,
      status: "refused",
      reason,
      text: "",
      note: null,
      review: missesGrants(script),
    });
  }

  private show(outcome: ScriptOutcome): void {
    this.outcome.set(outcome);
    this.settings.showPanelTab("result");
  }

  /** Closes the result panel and forgets its text. */
  dismiss(): void {
    this.outcome.set(null);
    this.settings.togglePanelTab("result");
  }

  /** Stops the run of a script. */
  async stop(file: string): Promise<void> {
    if (!this.supported) return;
    try {
      await backend.scriptStop(file);
    } catch (err) {
      this.notice.set(
        $localize`:@@scripts.stop.failed:The script could not be stopped: ${commandErrorMessage(err)}:error:`,
      );
    }
  }

  private unregister(): void {
    for (const remove of this.registered) remove();
    this.registered = [];
  }

  private register(scripts: readonly ScriptInfo[], pins: readonly string[]): void {
    this.unregister();
    const commands: Command[] = scripts.flatMap((script) => {
      const pinned = pins.includes(script.file);
      return [
        {
          id: `script:${script.file}`,
          group: "Scripts",
          title: $localize`:@@scripts.command.run:Script: ${script.name}:name:`,
          detail: scriptDetail(script),
          run: () => this.start(script.file),
        },
        {
          id: `script-pin:${script.file}`,
          group: "Scripts",
          title: pinned
            ? $localize`:@@scripts.command.unpin:Unpin script from toolbar: ${script.name}:name:`
            : $localize`:@@scripts.command.pin:Pin script to toolbar: ${script.name}:name:`,
          run: () => this.togglePin(script.file),
        },
      ];
    });
    this.registered = commands.map((command) => this.commands.register(command));
  }
}
