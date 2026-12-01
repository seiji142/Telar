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
}

export function offenderFromDelta(
  before: NodeSnap[],
  after: NodeSnap[],
  deviceWidth: number
): { selector: string; tag: string } | null {
  const prior = new Map(before.slice(0, SUBTREE_NODE_CAP).map((node) => [node.selector, node]));
  let best: { selector: string; tag: string; excess: number } | null = null;

  for (const node of after.slice(0, SUBTREE_NODE_CAP)) {
    if (node.width <= deviceWidth + 1) continue;
    const previous = prior.get(node.selector);
    const appeared = !previous || previous.display === "none" || previous.width <= 1;
    if (!appeared) continue;
    const excess = node.width - deviceWidth;
    if (!best || excess > best.excess) {
      best = { selector: node.selector, tag: node.tag, excess };
    }
  }

  return best ? { selector: best.selector, tag: best.tag } : null;
}
