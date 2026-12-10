/**
 * Attributes overflow to the node that appeared, not to the first element whose
 * scrollWidth matches the document. `main` usually wins that race and sends the
 * repair agent to the wrong rule.
 *
 * The snapshot is capped: a real page has hundreds of nodes, and an unbounded
 * census would open a performance hole while fixing attribution.
 */

export const SUBTREE_NODE_CAP = 200;

export interface NodeSnap {
  selector: string;
  tag: string;
  display: string;
  width: number;
  /**
   * Which occurrence of this selector inside the snapshot it is. Two `.card`
   * nodes share the selector string; without the ordinal the delta keys them as
   * the same node and loses the one that grew.
   */
  index?: number;
  /** A closed <details> keeps its children's width; only the height proves it opened. */
  height?: number;
  /** Set by the runtime census: the node can take focus or a click. */
  interactive?: boolean;
  /** Centre in CSS pixels, read by the covered-control check while the state is active. */
  centerX?: number;
  centerY?: number;
}

/** Identity for the delta: the selector is the label, the ordinal is the node. */
export function nodeKey(node: Pick<NodeSnap, "selector" | "index">): string {
  return `${node.selector}#${node.index ?? 0}`;
}

export function offenderFromDelta(
  before: NodeSnap[],
  after: NodeSnap[],
  deviceWidth: number
): { selector: string; tag: string } | null {
  const prior = new Map(before.slice(0, SUBTREE_NODE_CAP).map((node) => [nodeKey(node), node]));
  let best: { selector: string; tag: string; excess: number } | null = null;

  for (const node of after.slice(0, SUBTREE_NODE_CAP)) {
    if (node.width <= deviceWidth + 1) continue;
    const previous = prior.get(nodeKey(node));
    const appeared = !previous || previous.display === "none" || previous.width <= 1;
    if (!appeared) continue;
    const excess = node.width - deviceWidth;
    if (!best || excess > best.excess) {
      best = { selector: node.selector, tag: node.tag, excess };
    }
  }

  return best ? { selector: best.selector, tag: best.tag } : null;
}

/**
 * Containers the probe made taller. Width is useless here: a closed `<details>`
 * still reports the full width of its children and only grows in height when it
 * opens, so "did something appear?" has to be asked in the height axis.
 */
export function openedContainers(before: NodeSnap[], after: NodeSnap[], minGrowth = 8): NodeSnap[] {
  const prior = new Map(before.slice(0, SUBTREE_NODE_CAP).map((node) => [nodeKey(node), node]));
  return after.slice(0, SUBTREE_NODE_CAP).filter((node) => {
    const previous = prior.get(nodeKey(node));
    if (!previous) return (node.height ?? 0) > minGrowth;
    return (node.height ?? 0) > (previous.height ?? 0) + minGrowth;
  });
}
