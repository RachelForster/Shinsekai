import type {
  AvatarRuntimesPlatform,
  CharacterRelationGraph,
  CharacterRelationPlatform,
  RelationEdge,
  RelationNode,
  RelationRequest,
} from "./characterTypes";
import type { BrowserPreviewContext } from "./previewContext";
import { withPreviewFallback } from "./previewFallback";

const identity = (name: string) => name.trim().toLowerCase();

const addNode = (graph: CharacterRelationGraph, node: RelationNode) => {
  if (graph.nodes.some((n) => n.key === node.key)) throw new Error("Invalid node operation");
  graph.nodes.push(node);
};

const deleteNode = (graph: CharacterRelationGraph, key: string) => {
  if (key === graph.owner) throw new Error("Cannot delete the owner node");
  if (!graph.nodes.some((n) => n.key === key)) throw new Error("Node does not exist");
  graph.nodes = graph.nodes.filter((n) => n.key !== key);
  graph.edges = graph.edges.filter((e) => e.source !== key && e.target !== key);
};

const upsertEdge = (graph: CharacterRelationGraph, edge: RelationEdge) => {
  graph.edges = graph.edges.filter((e) => e.source !== edge.source || e.target !== edge.target);
  graph.edges.push(edge);
};

const deleteEdge = (graph: CharacterRelationGraph, source: string, target: string) => {
  if (!graph.edges.some((e) => e.source === source && e.target === target)) throw new Error("Edge does not exist");
  graph.edges = graph.edges.filter((e) => e.source !== source || e.target !== target);
};

function applyRelationRequest(graph: CharacterRelationGraph, request: RelationRequest) {
  switch (request.op) {
    case "add_node":
      return addNode(graph, request.node);
    case "delete_node":
      return deleteNode(graph, request.key);
    case "upsert_edge":
      return upsertEdge(graph, request.edge);
    case "delete_edge":
      return deleteEdge(graph, request.source, request.target);
    default:
      throw new Error("Unknown graph operation");
  }
}

export function createAvatarRuntimesPreviewPlatform(): AvatarRuntimesPlatform {
  return withPreviewFallback<AvatarRuntimesPlatform>("avatarRuntimes", {
    async status() {
      throw new Error("SDK installation requires a running Shinsekai bridge");
    },
    async prepare() {
      throw new Error("SDK installation requires a running Shinsekai bridge");
    },
    async install() {
      throw new Error("SDK installation requires a running Shinsekai bridge");
    },
  });
}

export function createCharacterRelationPreviewPlatform(ctx: BrowserPreviewContext): CharacterRelationPlatform {
  const { config } = ctx;
  const findCharacter = (name: string) => config.characters.find((c) => identity(c.name) === identity(name));
  const read = (owner: string) => {
    const c = findCharacter(owner);
    if (!c) throw new Error(`Character not found: ${owner}`);
    const graph = structuredClone(c.relation_graph ?? { nodes: [], edges: [] });
    graph.nodes = graph.nodes.map((node) => ({ key: node.key }));
    if (!graph.nodes.length) graph.nodes = [{ key: c.name }];
    return { ...graph, owner: c.name };
  };

  return withPreviewFallback<CharacterRelationPlatform>("characterRelation", {
    async getRelationGraph(owner) {
      return read(owner);
    },
    async applyRelationChanges(owner, operations) {
      const graph = read(owner);
      if (!operations.length || operations.length > 1000) throw new Error("Invalid graph operations");
      for (const request of operations) {
        applyRelationRequest(graph, request);
      }
      const keys = new Set(graph.nodes.map((n) => n.key));
      if (graph.nodes.length > 100) throw new Error("Too many nodes");
      if (new Set(graph.nodes.map((n) => identity(n.key))).size !== graph.nodes.length)
        throw new Error("Node keys must be unique");
      for (const node of graph.nodes) {
        if (!node.key.trim() || node.key !== node.key.trim() || node.key.length > 200) throw new Error("Invalid node");
      }
      if (graph.edges.length > 156) throw new Error("Too many edges");
      for (const e of graph.edges) {
        if (
          !keys.has(e.source) ||
          !keys.has(e.target) ||
          e.source === e.target ||
          !Number.isInteger(e.temperature) ||
          Math.abs(e.temperature) > 10 ||
          typeof e.content !== "string" ||
          Array.from(e.content).length > 100 ||
          (e.content !== "" && !e.content.trim())
        )
          throw new Error("Invalid relationship");
      }
      findCharacter(graph.owner)!.relation_graph = {
        nodes: graph.nodes.map((node) => ({ key: node.key })),
        edges: structuredClone(graph.edges),
      };
      return structuredClone(graph);
    },
  });
}
