/** The one undo and redo history every part of the editor records into. */
import type { Edit, EditHistory } from "./types.ts";

const LIMIT_BYTES = 256 * 2 ** 20;

export class History implements EditHistory {
  private readonly done: Edit[] = [];
  private readonly undone: Edit[] = [];
  private bytes = 0;

  /** Called when what can be undone or redone may have changed. */
  constructor(private readonly changed: () => void) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  record(edit: Edit): void {
    for (const dropped of this.undone) this.bytes -= dropped.bytes ?? 0;
    this.undone.length = 0;
    this.done.push(edit);
    this.bytes += edit.bytes ?? 0;
    while (this.bytes > LIMIT_BYTES && this.done.length > 0) this.bytes -= this.done.shift()!.bytes ?? 0;
    this.changed();
  }

  undo(): void {
    this.step(this.done, this.undone, "undo");
  }

  redo(): void {
    this.step(this.undone, this.done, "redo");
  }

  clear(): void {
    this.done.length = this.undone.length = 0;
    this.bytes = 0;
    this.changed();
  }

  private step(from: Edit[], to: Edit[], direction: "undo" | "redo"): void {
    const edit = from.pop();
    if (!edit) return;
    edit[direction]();
    to.push(edit);
    this.changed();
  }
}
