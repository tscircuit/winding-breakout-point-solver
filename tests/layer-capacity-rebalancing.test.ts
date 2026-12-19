import { expect, test } from "bun:test"
import { WindingBreakoutSolver, type WindingBreakoutSolverInput } from "../lib"

const makeConnections = (ids: readonly string[]) =>
  ids.map((id, index) => ({
    id,
    endpoints: [{ regionId: "breakout", position: { x: 6, y: index * 0.2 } }],
  }))

test("rebalancing within active layers does not prematurely apply unused-layer stagger penalty", () => {
  // Edge length 3.6mm with 1mm spacing:
  // - 2 active layers (stagger 0.5mm): capacity = 4 per layer (8 total)
  // - 3 active layers (stagger 1.0mm): capacity = 3 per layer (9 total)
  // Initially top gets 5 nets and bottom gets 3 nets (inner1 unused).
  // Moving one net from top -> bottom achieves 4/4 on the 2 active layers.
  const input: WindingBreakoutSolverInput = {
    regions: [
      {
        id: "breakout",
        bounds: { minX: 0, maxX: 12, minY: 0, maxY: 3.6 },
        edge: "right",
      },
    ],
    connections: makeConnections([
      "A1",
      "A2",
      "A3",
      "A4",
      "A5",
      "B1",
      "B2",
      "C1",
    ]),
    buses: [
      {
        id: "bus_a",
        connectionIds: ["A1", "A2", "A3", "A4", "A5"],
        preferredLayers: ["top", "bottom"],
      },
      {
        id: "bus_b",
        connectionIds: ["B1", "B2"],
        preferredLayer: "top",
      },
      {
        id: "bus_c",
        connectionIds: ["C1"],
        preferredLayers: ["bottom", "inner1"],
      },
    ],
    boundaryPointSpacing: 1,
  }

  const solver = new WindingBreakoutSolver(input)
  solver.solve()
  expect(solver.solved).toBe(true)

  const points = solver.getOutput().breakoutPoints
  expect(points).toHaveLength(8)
  expect(points.filter((point) => point.layer === "top")).toHaveLength(4)
  expect(points.filter((point) => point.layer === "bottom")).toHaveLength(4)
  expect(points.filter((point) => point.layer === "inner1")).toHaveLength(0)
})

test("chained multi-hop rebalancing resolves overfull layers across shared buses", () => {
  // Edge length 3.2mm with 1mm spacing and 3 layers (stagger 1.0mm):
  // capacity = 3 per layer (9 total).
  // Initial assignment: top = 4 (overfull), bottom = 3 (full), inner1 = 1.
  // Rebalancing requires moving bus_d (top -> bottom) and one net of bus_a (bottom -> inner1).
  const input: WindingBreakoutSolverInput = {
    regions: [
      {
        id: "breakout",
        bounds: { minX: 0, maxX: 12, minY: 0, maxY: 3.2 },
        edge: "right",
      },
    ],
    connections: makeConnections([
      "A1",
      "A2",
      "A3",
      "B1",
      "C1",
      "C2",
      "C3",
      "D1",
    ]),
    buses: [
      {
        id: "bus_a",
        connectionIds: ["A1", "A2", "A3"],
        preferredLayers: ["bottom", "inner1"],
      },
      {
        id: "bus_b",
        connectionIds: ["B1"],
        preferredLayer: "bottom",
      },
      {
        id: "bus_c",
        connectionIds: ["C1", "C2", "C3"],
        preferredLayer: "top",
      },
      {
        id: "bus_d",
        connectionIds: ["D1"],
        preferredLayers: ["top", "bottom"],
      },
    ],
    boundaryPointSpacing: 1,
  }

  const solver = new WindingBreakoutSolver(input)
  solver.solve()
  expect(solver.solved).toBe(true)

  const points = solver.getOutput().breakoutPoints
  expect(points).toHaveLength(8)
  expect(
    points.filter((point) => point.layer === "top").length,
  ).toBeLessThanOrEqual(3)
  expect(
    points.filter((point) => point.layer === "bottom").length,
  ).toBeLessThanOrEqual(3)
  expect(
    points.filter((point) => point.layer === "inner1").length,
  ).toBeLessThanOrEqual(3)
})

test("chained multi-hop rebalancing preserves differential pair atomicity", () => {
  // Edge length 3.2mm with 1mm spacing and 3 layers -> capacity = 3 per layer.
  // Initial assignment: top = 4 (2 fixed + diff pair [DP, DN]), bottom = 3 (1 fixed + 2 flex), inner1 = 1.
  // Moving [DP, DN] from top -> bottom requires shifting 2 nets from bottom -> inner1.
  const connections = makeConnections([
    "A1",
    "A2",
    "A3",
    "B1",
    "C1",
    "C2",
    "DP",
    "DN",
  ])
  const input: WindingBreakoutSolverInput = {
    regions: [
      {
        id: "breakout",
        bounds: { minX: 0, maxX: 12, minY: 0, maxY: 3.2 },
        edge: "right",
      },
    ],
    connections: [
      ...connections.slice(0, 6),
      { type: "differential", connections: [connections[6]!, connections[7]!] },
    ],
    buses: [
      {
        id: "bus_a",
        connectionIds: ["A1", "A2", "A3"],
        preferredLayers: ["bottom", "inner1"],
      },
      {
        id: "bus_b",
        connectionIds: ["B1"],
        preferredLayer: "bottom",
      },
      {
        id: "bus_c",
        connectionIds: ["C1", "C2"],
        preferredLayer: "top",
      },
      {
        id: "bus_diff",
        connectionIds: ["DP", "DN"],
        preferredLayers: ["top", "bottom"],
      },
    ],
    boundaryPointSpacing: 1,
  }

  const solver = new WindingBreakoutSolver(input)
  solver.solve()
  expect(solver.solved).toBe(true)

  const points = solver.getOutput().breakoutPoints
  expect(points).toHaveLength(8)
  const dp = points.find((point) => point.connectionId === "DP")!
  const dn = points.find((point) => point.connectionId === "DN")!
  expect(dp.layer).toBe(dn.layer)
  expect(Math.abs(dn.y - dp.y)).toBeCloseTo(1)
  expect(
    points.filter((point) => point.layer === "top").length,
  ).toBeLessThanOrEqual(3)
  expect(
    points.filter((point) => point.layer === "bottom").length,
  ).toBeLessThanOrEqual(3)
  expect(
    points.filter((point) => point.layer === "inner1").length,
  ).toBeLessThanOrEqual(3)
})

test("genuinely infeasible layer capacities still throw WindingBreakoutInfeasibleError", () => {
  const input: WindingBreakoutSolverInput = {
    regions: [
      {
        id: "breakout",
        bounds: { minX: 0, maxX: 12, minY: 0, maxY: 2.0 },
        edge: "right",
      },
    ],
    connections: makeConnections(["A1", "A2", "A3", "A4"]),
    buses: [
      {
        id: "fixed_top",
        connectionIds: ["A1", "A2", "A3", "A4"],
        preferredLayer: "top",
      },
    ],
    boundaryPointSpacing: 1,
  }

  const solver = new WindingBreakoutSolver(input)
  expect(() => solver.solve()).toThrow("declared breakout edges need")
})
