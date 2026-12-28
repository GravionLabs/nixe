import type { OnDestroy, OnInit } from "@angular/core";
import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  computed,
  inject,
  signal,
} from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxMenu, HxToolbar, HxTooltip } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import type { FormatAction, HeadingLevel, InsertAction } from "../../core/editor/format-core";
import { needsOneSelection } from "../../core/editor/format-core";

/** The distance of the toolbox to the bottom edge of the editor, as in `format-toolbox.component.css`. */
export const TOOLBOX_OFFSET = 16;

/** The id of the one button that is no command: it opens the menu of the heading commands. */
const HEADING = "heading";

/** The buttons in their order: command ids, and the heading menu. */
export const TOOLBOX_BUTTONS: readonly string[] = [
  "format-bold",
  "format-italic",
  HEADING,
  "format-bullet-list",
  "format-task",
  "format-quote",
  "insert-callout",
  "insert-link",
  "insert-wikilink",
  "insert-attachment",
  "insert-table",
  "insert-code-block",
  "insert-template",
];

/** The buttons that show whether their format applies at the cursor. */
const TOGGLES: Readonly<Record<string, FormatAction>> = {
  "format-bold": "bold",
  "format-italic": "italic",
  "format-bullet-list": "bullet-list",
  "format-task": "task",
  "format-quote": "quote",
};

const LEVELS: readonly HeadingLevel[] = [1, 2, 3, 4, 5, 6];

const HEADING_ICON = "M6 5v14M18 5v14M6 12h12";

interface ToolboxButton {
  id: string;
  title: string;
  icon: string;
  /** Undefined for a button without a state. */
  pressed: boolean | undefined;
  /** The command does not work with several selections; the button keeps its place and focus. */
  disabled: boolean;
}

/**
 * The floating bar of formatting buttons at the bottom of an editor (#1211). The buttons run the
 * commands of the registry, which act on the focused pane: a press on the toolbox focuses its pane
 * first (`workspace.component.html`). One tab stop; the arrow keys, Home and End move inside it.
 */
@Component({
  selector: "app-format-toolbox",
  imports: [HxButton, HxMenu, HxToolbar, HxTooltip],
  templateUrl: "./format-toolbox.component.html",
  styleUrl: "./format-toolbox.component.css",
  host: {
    role: "toolbar",
    "[attr.aria-label]": "label",
    // The focus and the selection stay in the editor.
    "(mousedown)": "$event.preventDefault()",
    "(keydown)": "onKeydown($event)",
  },
})
export class FormatToolboxComponent implements OnInit, OnDestroy {
  // A decorator input: the JIT-compiled specs support no signal inputs.
  @Input() set active(value: ReadonlySet<FormatAction>) {
    this.formats.set(value);
  }
  @Input() set multipleSelections(value: boolean) {
    this.multiple.set(value);
  }
  /** The height in px, again when the buttons wrap into more or fewer rows. */
  @Output() readonly heightChange = new EventEmitter<number>();
  /** Escape: back to the editor. */
  @Output() readonly leave = new EventEmitter<void>();

  private readonly commands = inject(CommandRegistry);
  protected readonly shortcuts = inject(ShortcutService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private observer: ResizeObserver | null = null;

  protected readonly label = $localize`:Accessible name of the formatting buttons at the bottom of the editor@@editor.toolbox.label:Formatting`;
  protected readonly menuLabel = $localize`:@@editor.toolbox.heading:Heading`;
  private readonly formats = signal<ReadonlySet<FormatAction>>(new Set<FormatAction>());
  private readonly multiple = signal(false);
  /** The button that takes the one tab stop. */
  protected readonly current = signal(0);
  protected readonly menuItems = signal<HxMenuItem[]>([]);

  protected readonly buttons = computed<ToolboxButton[]>(() => {
    const formats = this.formats();
    const multiple = this.multiple();
    const byId = new Map(this.commands.all().map((command) => [command.id, command]));
    return TOOLBOX_BUTTONS.flatMap((id): ToolboxButton[] => {
      if (id === HEADING) {
        const pressed = LEVELS.some((level) => formats.has(`heading-${level}`));
        return [{ id, title: this.menuLabel, icon: HEADING_ICON, pressed, disabled: false }];
      }
      const command = byId.get(id);
      if (!command) return [];
      const format = TOGGLES[id];
      const pressed = format ? formats.has(format) : undefined;
      const disabled = multiple && needsOneSelection(id.slice("insert-".length) as InsertAction);
      return [{ id, title: command.title, icon: command.icon ?? "", pressed, disabled }];
    });
  });

  ngOnInit(): void {
    if (typeof ResizeObserver === "undefined") return;
    this.observer = new ResizeObserver(() => this.heightChange.emit(this.element.offsetHeight));
    this.observer.observe(this.element);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  protected press(id: string, menu: HxMenu, event: Event): void {
    if (id !== HEADING) {
      this.commands.execute(id);
      return;
    }
    const formats = this.formats();
    const item = (label: string, command: string, active: boolean): HxMenuItem => ({
      label,
      active,
      // After the menu has given the focus back to its button: the command focuses the editor.
      command: () => queueMicrotask(() => this.commands.execute(command)),
    });
    this.menuItems.set([
      ...LEVELS.map((level) =>
        item(
          this.commands.get(`format-heading-${level}`)?.title ?? `${level}`,
          `format-heading-${level}`,
          formats.has(`heading-${level}`),
        ),
      ),
      item(
        $localize`:@@editor.toolbox.normalText:Normal text`,
        "format-heading-none",
        !LEVELS.some((level) => formats.has(`heading-${level}`)),
      ),
    ]);
    menu.toggle(event);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      this.leave.emit();
      return;
    }
    const buttons = [...this.element.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const last = buttons.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = at === last ? 0 : at + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = at === 0 ? last : at - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.current.set(next);
    buttons[next]!.focus();
  }
}
