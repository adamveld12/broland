/** Changes of vector features and towns as undoable steps, kept as before and after values. */
import type { Vec3 } from "../contracts.ts";
import type { Edit } from "../studio/types.ts";
import type { Town, TownId } from "../towns/types.ts";
import type { FeatureId, PlacedCurve, VectorArea, VectorCurve, VectorFeatures } from "../vector/types.ts";

export type CurveShape = Pick<VectorCurve, "controls" | "width" | "footprintWidth" | "profile">;
export type AreaShape = Pick<VectorArea, "outline" | "bankWidth" | "height">;

export type Op =
  | { type: "node"; id: FeatureId; before: Vec3; after: Vec3 }
  | { type: "curve"; id: FeatureId; before: CurveShape; after: CurveShape }
  | { type: "area"; id: FeatureId; before: AreaShape; after: AreaShape }
  | { type: "addCurve" | "removeCurve"; curve: VectorCurve; start: Vec3; end: Vec3 }
  | { type: "addArea" | "removeArea"; area: VectorArea }
  | { type: "swap"; removed: readonly PlacedCurve[]; added: readonly PlacedCurve[] }
  | { type: "town"; id: TownId; before: Town | null; after: Town | null };

export class FeatureEdits {
  /** A feature that is removed and added again gets a new id; this follows the old one to it. */
  private readonly renamed = new Map<FeatureId, FeatureId>();

  /** `applied` is called after an undo or redo has changed the features. */
  constructor(
    private readonly features: VectorFeatures,
    private readonly towns: { put(id: TownId, town: Town | null): void },
    private readonly applied: () => void,
  ) {}

  /** `ops` have already been applied. */
  step(ops: Op[]): Edit {
    return {
      undo: () => {
        this.features.batch(() => {
          for (let i = ops.length - 1; i >= 0; i--) this.apply(ops[i]!, false);
        });
        this.applied();
      },
      redo: () => {
        this.features.batch(() => {
          for (const op of ops) this.apply(op, true);
        });
        this.applied();
      },
    };
  }

  /** For when the features have been replaced, and ids may be used again. */
  forget(): void {
    this.renamed.clear();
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
        break;
      }
      case "swap": {
        const remove = (forward ? op.removed : op.added).map(({ curve }) => this.resolve(curve.id));
        const add = (forward ? op.added : op.removed).map(({ curve, start, end }) =>
          ({ curve: { ...curve, id: this.resolve(curve.id), from: this.resolve(curve.from), to: this.resolve(curve.to) }, start, end }));
        // Nodes that are gone, by now or by this removal, come back under the numbers they are given here.
        features.swapCurves(remove, add).forEach((made, i) => {
          const { curve } = add[i]!;
          this.rename(curve.id, made.id);
          this.rename(curve.from, made.from);
          this.rename(curve.to, made.to);
        });
        break;
      }
      case "town":
        this.towns.put(op.id, forward ? op.after : op.before);
    }
  }
}
