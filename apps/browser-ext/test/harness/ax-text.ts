// E2E harness: the page's accessibility tree, the one view that reaches text inside the extension's closed shadow roots (the pobb.in toast, the poe.ninja button and modal) the way a screen reader does. Exports accessibleText, liveRegions, axRows.
import type { CDPSession } from 'playwright';

/** Chrome's full accessibility tree of the session's page, serialised: names, roles, live settings and text. */
export const accessibleText = async (cdp: CDPSession): Promise<string> => {
  const tree: unknown = await cdp.send('Accessibility.getFullAXTree');
  return JSON.stringify(tree);
};

type AxNode = {
  readonly id: string;
  readonly role: string;
  readonly name: string;
  readonly childIds: readonly string[];
  readonly backendNodeId: number;
};

const field = (value: unknown, key: string): unknown => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const member: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
  return member;
};
const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const nodeOf = (raw: unknown): AxNode => {
  const children = field(raw, 'childIds');
  return {
    id: text(field(raw, 'nodeId')),
    role: text(field(field(raw, 'role'), 'value')),
    name: text(field(field(raw, 'name'), 'value')),
    childIds: Array.isArray(children) ? children.map(text) : [],
    backendNodeId: Number(field(raw, 'backendDOMNodeId') ?? 0),
  };
};

/** Every `status` and `alert` node of the page in tree order, with the text of its StaticText descendants. */
export const liveRegions = async (
  cdp: CDPSession,
): Promise<readonly { readonly role: string; readonly text: string }[]> => {
  const raw = field(await cdp.send('Accessibility.getFullAXTree'), 'nodes');
  const nodes = Array.isArray(raw) ? raw.map(nodeOf) : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const textOf = (id: string): string => {
    const node = byId.get(id);
    if (node === undefined) {
      return '';
    }
    const own = node.role === 'StaticText' ? node.name : '';
    return own + node.childIds.map(textOf).join('');
  };
  return nodes
    .filter((n) => n.role === 'status' || n.role === 'alert')
    .map((n) => ({ role: n.role, text: n.childIds.map(textOf).join('') }));
};

/** One node of the tree as a user meets it: its role, name, text and the named groups around it. */
export type AxRow = {
  readonly role: string;
  readonly name: string;
  /** The text of its StaticText descendants (its own name for a StaticText). */
  readonly text: string;
  /** The names of the `group` nodes it sits in, outermost first. */
  readonly groups: readonly string[];
  /** The DOM node behind it, for DOM.getBoxModel or DOM.resolveNode. */
  readonly backendNodeId: number;
};

/** Every node of the page's accessibility tree in tree order (closed shadow roots included), as an AxRow. */
export const axRows = async (cdp: CDPSession): Promise<readonly AxRow[]> => {
  const raw = field(await cdp.send('Accessibility.getFullAXTree'), 'nodes');
  const nodes = Array.isArray(raw) ? raw.map(nodeOf) : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Set(nodes.flatMap((n) => n.childIds));
  const textOf = (node: AxNode): string =>
    node.role === 'StaticText'
      ? node.name
      : node.childIds
          .map((id) => byId.get(id))
          .map((c) => (c === undefined ? '' : textOf(c)))
          .join('');
  const rows: AxRow[] = [];
  const walk = (node: AxNode, groups: readonly string[]): void => {
    rows.push({
      role: node.role,
      name: node.name,
      text: textOf(node),
      groups,
      backendNodeId: node.backendNodeId,
    });
    const inner = node.role === 'group' && node.name !== '' ? [...groups, node.name] : groups;
    for (const id of node.childIds) {
      const child = byId.get(id);
      if (child !== undefined) {
        walk(child, inner);
      }
    }
  };
  for (const root of nodes.filter((n) => !children.has(n.id))) {
    walk(root, []);
  }
  return rows;
};
