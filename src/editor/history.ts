/** Undo and redo of edits, kept in memory as before and after values. */
import type { Vec3 } from "../contracts.ts";
import type { FeatureId, VectorArea, VectorCurve, VectorFeatures } from "../vector/types.ts";

export type CurveShape = Pick<VectorCurve, "controls" | "width" | "footprintWidth">;
export type AreaShape = Pick<VectorArea, "outline" | "bankWidth">;

export type Op =
  | { type: "node"; id: FeatureId; before: Vec3; after: Vec3 }
  | { type: "curve"; id: FeatureId; before: CurveShape; after: CurveShape }
  | { type: "area"; id: FeatureId; before: AreaShape; after: AreaShape }
  | { type: "addCurve" | "removeCurve"; curve: VectorCurve; start: Vec3; end: Vec3 }
  | { type: "addArea" | "removeArea"; area: VectorArea };

export class History {
  private readonly done: Op[][] = [];
  private readonly undone: Op[][] = [];
  /** A feature that is removed and added again gets a new id; this follows the old one to it. */
  private readonly renamed = new Map<FeatureId, FeatureId>();

  constructor(private readonly features: VectorFeatures) {}

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** `step` has already been applied. */
  record(step: Op[]): void {
    this.done.push(step);
    this.undone.length = 0;
  }

  undo(): void {
    const step = this.done.pop();
    if (!step) return;
    for (let i = step.length - 1; i >= 0; i--) this.apply(step[i]!, false);
    this.undone.push(step);
  }

  redo(): void {
    const step = this.undone.pop();
    if (!step) return;
    for (const op of step) this.apply(op, true);
    this.done.push(step);
  }

  private resolve(id: FeatureId): FeatureId {
    let current = id;
    for (let next = this.renamed.get(current); next !== undefined; next = this.renamed.get(current)) current = next;
    return current;
  }

  private rename(from: FeatureId, to: FeatureId): void {
    if (from !== to) this.renamed.set(from, to);
  }

  private apply(op: Op, forward: boolean): void {
    const { features } = this;
    switch (op.type) {
      case "node":
        features.moveNode(this.resolve(op.id), forward ? op.after : op.before);
        break;
      case "curve":
        features.updateCurve(this.resolve(op.id), forward ? op.after : op.before);
        break;
      case "area":
        features.updateArea(this.resolve(op.id), forward ? op.after : op.before);
        break;
      case "addCurve":
      case "removeCurve": {
        const { curve } = op;
        if ((op.type === "addCurve") !== forward) {
          features.remove(this.resolve(curve.id));
          break;
        }
        const node = (id: FeatureId, position: Vec3): FeatureId => {
          const current = this.resolve(id);
          if (features.node(current)) return current;
          const added = features.addNode(position);
          this.rename(current, added);
          return added;
        };
        const from = node(curve.from, op.start);
        const to = node(curve.to, op.end);
        const { id: _, ...data } = curve;
        this.rename(this.resolve(curve.id), features.addCurve({ ...data, from, to }));
        break;
      }
      case "addArea":
      case "removeArea": {
        if ((op.type === "addArea") !== forward) {
          features.remove(this.resolve(op.area.id));
          break;
        }
        const { id, ...data } = op.area;
        this.rename(this.resolve(id), features.addArea(data));
      }
    }
  }
}
