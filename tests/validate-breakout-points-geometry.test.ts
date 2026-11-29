import { expect, test } from "bun:test"
import { WindingBreakoutInvariantError } from "../lib"
import type { ValidatedWindingInput } from "../lib/input/validate-winding-breakout-input"
import { finalizeWindingBreakoutOutput } from "../lib/validation/finalize-winding-breakout-output"
import { validateBreakoutPoints } from "../lib/validation/validate-breakout-points"

const region = {
  id: "soc",
  bounds: { minX: -6, maxX: -4, minY: -3, maxY: 3 },
  edge: "right" as const,
  center: { x: -5, y: 0 },
}

test("validateBreakoutPoints rejects off-edge, out-of-bounds, NaN, and coincident same-layer points", () => {
  expect(
    validateBreakoutPoints({
      points: [
        {
          regionId: "soc",
          connectionId: "DQS_P",
          layer: "inner1",
          x: -4,
          y: -0.5,
        },
        {
          regionId: "soc",
          connectionId: "DQS_N",
          layer: "inner1",
          x: -4,
          y: 0.5,
        },
        {
          regionId: "soc",
          connectionId: "DQ0",
          layer: "inner2",
          x: -4,
          y: -0.5,
        },
      ],
      connectionIds: ["DQS_P", "DQS_N", "DQ0"],
      regions: [region],
      atomicGroups: [["DQS_P", "DQS_N"]],
    }),
  ).toBe(true)

  expect(
    validateBreakoutPoints({
      points: [
        {
          regionId: "soc",
          connectionId: "DQS_P",
          layer: "inner1",
          x: 50,
          y: -0.5,
        },
        {
          regionId: "soc",
          connectionId: "DQS_N",
          layer: "inner1",
          x: 50,
          y: 0.5,
        },
      ],
      connectionIds: ["DQS_P", "DQS_N"],
      regions: [region],
      atomicGroups: [["DQS_P", "DQS_N"]],
    }),
  ).toBe(false)

  expect(
    validateBreakoutPoints({
      points: [
        {
          regionId: "soc",
          connectionId: "DQS_P",
          layer: "inner1",
          x: -4,
          y: 3.5,
        },
        {
          regionId: "soc",
          connectionId: "DQS_N",
          layer: "inner1",
          x: -4,
          y: 4.0,
        },
      ],
      connectionIds: ["DQS_P", "DQS_N"],
      regions: [region],
      atomicGroups: [["DQS_P", "DQS_N"]],
    }),
  ).toBe(false)

  expect(
    validateBreakoutPoints({
      points: [
        {
          regionId: "soc",
          connectionId: "P",
          layer: "inner1",
          x: -4,
          y: Number.NaN,
        },
      ],
      connectionIds: ["P"],
      regions: [region],
      atomicGroups: [],
    }),
  ).toBe(false)

  const validated: ValidatedWindingInput = {
    regions: [region],
    connections: [
      {
        id: "DQS_P",
        endpoints: [{ regionId: "soc", position: { x: -5, y: -0.5 } }],
      },
      {
        id: "DQS_N",
        endpoints: [{ regionId: "soc", position: { x: -5, y: 0.5 } }],
      },
    ],
    buses: [],
    layerNames: ["inner1"],
    atomicConnectionGroups: [["DQS_P", "DQS_N"]],
  }
  expect(() =>
    finalizeWindingBreakoutOutput({
      validated,
      placement: {
        breakoutPoints: [
          {
            regionId: "soc",
            connectionId: "DQS_P",
            layer: "inner1",
            x: -4,
            y: 0,
          },
          {
            regionId: "soc",
            connectionId: "DQS_N",
            layer: "inner1",
            x: -4,
            y: 0,
          },
        ],
      },
    }),
  ).toThrow(WindingBreakoutInvariantError)
})

test("validateBreakoutPoints avoids colon delimiter collisions between regionId and connectionId", () => {
  const firstRegion = { ...region, id: "u1:bank" }
  const secondRegion = {
    ...region,
    id: "u1",
    bounds: { minX: 4, maxX: 6, minY: -3, maxY: 3 },
  }
  expect(
    validateBreakoutPoints({
      points: [
        {
          regionId: "u1:bank",
          connectionId: "sig",
          layer: "top",
          x: -4,
          y: -1,
        },
        {
          regionId: "u1:bank",
          connectionId: "bank:sig",
          layer: "top",
          x: -4,
          y: 1,
        },
        { regionId: "u1", connectionId: "sig", layer: "top", x: 6, y: -1 },
        { regionId: "bogus", connectionId: "extra", layer: "top", x: 6, y: 1 },
      ],
      connectionIds: ["sig", "bank:sig"],
      regions: [firstRegion, secondRegion],
      atomicGroups: [],
    }),
  ).toBe(false)
})
