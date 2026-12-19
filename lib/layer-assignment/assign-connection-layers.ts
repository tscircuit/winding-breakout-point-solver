import { getGateAxisLayout } from "../gate-placement/get-gate-axis-layout"
import type { ValidatedWindingInput } from "../input/validate-winding-breakout-input"
import { getBusLayerCandidates } from "../input/get-bus-layer-candidates"
import type { BreakoutPoint } from "../types"

type BreakoutLayer = BreakoutPoint["layer"]

export interface ConnectionLayerAssignment {
  readonly layerByConnection: Readonly<Record<string, string>>
  readonly layerNames: readonly string[]
}

interface MovableUnit {
  readonly id: number
  readonly connectionIds: readonly string[]
  readonly candidates: readonly string[]
}

interface UnitMove {
  readonly unit: MovableUnit
  readonly from: BreakoutLayer
  readonly to: BreakoutLayer
}

const getAtomicUnits = (
  connectionIds: readonly string[],
  atomicGroups: readonly (readonly [string, string])[],
): readonly (readonly string[])[] => {
  const connectionSet = new Set(connectionIds)
  const groupByConnection = new Map(
    atomicGroups.flatMap((group) =>
      group.map((connectionId) => [connectionId, group] as const),
    ),
  )
  const addedGroups = new Set<readonly [string, string]>()
  const units: Array<readonly string[]> = []
  for (const connectionId of connectionIds) {
    const group = groupByConnection.get(connectionId)
    if (!group) {
      units.push([connectionId])
      continue
    }
    if (addedGroups.has(group)) continue
    addedGroups.add(group)
    units.push(group.filter((memberId) => connectionSet.has(memberId)))
  }
  return units
}

const buildConnectionCountByLayer = (
  assignments: ReadonlyMap<string, string>,
): Map<BreakoutLayer, number> => {
  const connectionCountByLayer = new Map<BreakoutLayer, number>()
  for (const layer of assignments.values()) {
    connectionCountByLayer.set(
      layer,
      (connectionCountByLayer.get(layer) ?? 0) + 1,
    )
  }
  return connectionCountByLayer
}

const getActiveLayerCount = (
  connectionCountByLayer: ReadonlyMap<BreakoutLayer, number>,
): number => {
  let activeLayerCount = 0
  for (const count of connectionCountByLayer.values()) {
    if (count > 0) activeLayerCount += 1
  }
  return activeLayerCount
}

const isWithinEdgeCapacity = ({
  validated,
  boundaryPointSpacing,
  connectionCountByLayer,
}: {
  validated: ValidatedWindingInput
  boundaryPointSpacing: number
  connectionCountByLayer: ReadonlyMap<BreakoutLayer, number>
}): boolean => {
  const activeLayerCount = getActiveLayerCount(connectionCountByLayer)
  const { capacityPerLayer } = getGateAxisLayout({
    regions: validated.regions,
    spacing: boundaryPointSpacing,
    layerCount: activeLayerCount,
  })
  return [...connectionCountByLayer.values()].every(
    (count) => count <= capacityPerLayer,
  )
}

const findAugmentingMoves = ({
  sourceLayer,
  assignments,
  connectionCountByLayer,
  movableUnits,
  targetCapacity,
  maxActiveLayers,
}: {
  sourceLayer: BreakoutLayer
  assignments: ReadonlyMap<string, string>
  connectionCountByLayer: ReadonlyMap<BreakoutLayer, number>
  movableUnits: readonly MovableUnit[]
  targetCapacity: number
  maxActiveLayers: number
}): UnitMove[] | null => {
  const activeLayerCount = getActiveLayerCount(connectionCountByLayer)
  const canUseDestinationLayer = (layer: BreakoutLayer): boolean =>
    (connectionCountByLayer.get(layer) ?? 0) > 0 ||
    activeLayerCount < maxActiveLayers

  interface QueueNode {
    readonly layer: BreakoutLayer
    readonly incomingSize: number
    readonly moves: readonly UnitMove[]
    readonly usedUnitIds: ReadonlySet<number>
  }

  const queue: QueueNode[] = []
  const visited = new Set<string>([`${sourceLayer}:1`, `${sourceLayer}:2`])

  const enqueue = (
    layer: BreakoutLayer,
    incomingSize: number,
    moves: readonly UnitMove[],
    usedUnitIds: ReadonlySet<number>,
  ) => {
    const key = `${layer}:${incomingSize}`
    if (visited.has(key)) return
    visited.add(key)
    queue.push({ layer, incomingSize, moves, usedUnitIds })
  }

  for (const unit of movableUnits) {
    if (assignments.get(unit.connectionIds[0]!) !== sourceLayer) continue
    for (const candidate of unit.candidates) {
      if (candidate === sourceLayer || !canUseDestinationLayer(candidate)) {
        continue
      }
      enqueue(
        candidate,
        unit.connectionIds.length,
        [{ unit, from: sourceLayer, to: candidate }],
        new Set([unit.id]),
      )
    }
  }

  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head]!
    const currentCount = connectionCountByLayer.get(node.layer) ?? 0
    const deficit = currentCount + node.incomingSize - targetCapacity
    if (deficit <= 0) {
      return [...node.moves]
    }
    if (currentCount === 0) continue

    const availableUnits = movableUnits.filter(
      (unit) =>
        !node.usedUnitIds.has(unit.id) &&
        assignments.get(unit.connectionIds[0]!) === node.layer,
    )

    for (const unit of availableUnits) {
      if (unit.connectionIds.length < deficit) continue
      for (const candidate of unit.candidates) {
        if (candidate === node.layer || !canUseDestinationLayer(candidate)) {
          continue
        }
        const nextUsed = new Set(node.usedUnitIds)
        nextUsed.add(unit.id)
        enqueue(
          candidate,
          unit.connectionIds.length,
          [...node.moves, { unit, from: node.layer, to: candidate }],
          nextUsed,
        )
      }
    }

    if (deficit === 2) {
      const singleUnits = availableUnits.filter(
        (unit) => unit.connectionIds.length === 1,
      )
      for (let i = 0; i < singleUnits.length; i += 1) {
        const first = singleUnits[i]!
        for (let j = i + 1; j < singleUnits.length; j += 1) {
          const second = singleUnits[j]!
          for (const firstTarget of first.candidates) {
            if (
              firstTarget === node.layer ||
              !canUseDestinationLayer(firstTarget)
            ) {
              continue
            }
            if (second.candidates.includes(firstTarget)) {
              const nextUsed = new Set(node.usedUnitIds)
              nextUsed.add(first.id)
              nextUsed.add(second.id)
              enqueue(
                firstTarget,
                2,
                [
                  ...node.moves,
                  { unit: first, from: node.layer, to: firstTarget },
                  { unit: second, from: node.layer, to: firstTarget },
                ],
                nextUsed,
              )
              continue
            }
            for (const secondTarget of second.candidates) {
              if (
                secondTarget === node.layer ||
                secondTarget === firstTarget ||
                !canUseDestinationLayer(secondTarget)
              ) {
                continue
              }
              const newLayersNeeded =
                ((connectionCountByLayer.get(firstTarget) ?? 0) === 0 ? 1 : 0) +
                ((connectionCountByLayer.get(secondTarget) ?? 0) === 0 ? 1 : 0)
              if (activeLayerCount + newLayersNeeded > maxActiveLayers) continue
              if (
                (connectionCountByLayer.get(firstTarget) ?? 0) + 1 <=
                  targetCapacity &&
                (connectionCountByLayer.get(secondTarget) ?? 0) + 1 <=
                  targetCapacity
              ) {
                return [
                  ...node.moves,
                  { unit: first, from: node.layer, to: firstTarget },
                  { unit: second, from: node.layer, to: secondTarget },
                ]
              }
            }
          }
        }
      }
    }
  }

  return null
}

const rebalanceWithinLayerLimit = ({
  initialAssignments,
  validated,
  referenceOrder,
  boundaryPointSpacing,
  maxActiveLayers,
}: {
  initialAssignments: ReadonlyMap<string, string>
  validated: ValidatedWindingInput
  referenceOrder: readonly string[]
  boundaryPointSpacing: number
  maxActiveLayers: number
}): Map<string, string> | null => {
  const { capacityPerLayer: targetCapacity } = getGateAxisLayout({
    regions: validated.regions,
    spacing: boundaryPointSpacing,
    layerCount: maxActiveLayers,
  })
  if (targetCapacity <= 0) return null

  const assignments = new Map(initialAssignments)
  const connectionCountByLayer = buildConnectionCountByLayer(assignments)

  const movableUnits: MovableUnit[] = []
  let nextUnitId = 0
  for (const bus of validated.buses.toReversed()) {
    const candidates = getBusLayerCandidates(bus)
    if (candidates.length <= 1) continue
    const busConnectionSet = new Set(bus.connectionIds)
    const orderedBusConnections = referenceOrder.filter((connectionId) =>
      busConnectionSet.has(connectionId),
    )
    const units = getAtomicUnits(
      orderedBusConnections,
      validated.atomicConnectionGroups,
    )
    for (const unit of units) {
      movableUnits.push({
        id: nextUnitId,
        connectionIds: unit,
        candidates,
      })
      nextUnitId += 1
    }
  }

  while (true) {
    const overfullLayer = [...connectionCountByLayer.entries()].find(
      ([, count]) => count > targetCapacity,
    )?.[0]
    if (!overfullLayer) break

    const moves = findAugmentingMoves({
      sourceLayer: overfullLayer,
      assignments,
      connectionCountByLayer,
      movableUnits,
      targetCapacity,
      maxActiveLayers,
    })
    if (!moves) return null

    for (const move of moves) {
      for (const connectionId of move.unit.connectionIds) {
        assignments.set(connectionId, move.to)
      }
      connectionCountByLayer.set(
        move.from,
        (connectionCountByLayer.get(move.from) ?? 0) -
          move.unit.connectionIds.length,
      )
      connectionCountByLayer.set(
        move.to,
        (connectionCountByLayer.get(move.to) ?? 0) +
          move.unit.connectionIds.length,
      )
    }
  }

  return isWithinEdgeCapacity({
    validated,
    boundaryPointSpacing,
    connectionCountByLayer,
  })
    ? assignments
    : null
}

/** Assign fixed buses directly and spread flexible buses over their candidates. */
export const assignConnectionLayers = ({
  validated,
  referenceOrder,
  boundaryPointSpacing,
}: {
  validated: ValidatedWindingInput
  referenceOrder: readonly string[]
  boundaryPointSpacing: number
}): ConnectionLayerAssignment => {
  const assignments = new Map<string, string>()

  for (const bus of validated.buses) {
    const busConnectionSet = new Set(bus.connectionIds)
    const orderedBusConnections = referenceOrder.filter((connectionId) =>
      busConnectionSet.has(connectionId),
    )
    const candidates = getBusLayerCandidates(bus)
    const units = getAtomicUnits(
      orderedBusConnections,
      validated.atomicConnectionGroups,
    )

    // NOTE: preferredLayer is a permanent assignment despite its legacy name;
    // getBusLayerCandidates therefore returns exactly one layer for that case.
    for (const [unitIndex, unit] of units.entries()) {
      const layer = candidates[unitIndex % candidates.length]!
      for (const connectionId of unit) assignments.set(connectionId, layer)
    }
  }

  for (const connectionId of referenceOrder) {
    if (!assignments.has(connectionId)) assignments.set(connectionId, "top")
  }

  const initialAssignments = new Map(assignments)
  const connectionCountByLayer = buildConnectionCountByLayer(assignments)
  const initialActiveLayerCount = getActiveLayerCount(connectionCountByLayer)
  const exceedsEdgeCapacity = !isWithinEdgeCapacity({
    validated,
    boundaryPointSpacing,
    connectionCountByLayer,
  })
  if (exceedsEdgeCapacity) {
    const capacityWithAllLayers = getGateAxisLayout({
      regions: validated.regions,
      spacing: boundaryPointSpacing,
      layerCount: validated.layerNames.length,
    }).capacityPerLayer
    for (const bus of validated.buses.toReversed()) {
      const candidates = getBusLayerCandidates(bus)
      const units = getAtomicUnits(
        bus.connectionIds,
        validated.atomicConnectionGroups,
      )
      for (const unit of units) {
        const layer = assignments.get(unit[0]!)!
        if (connectionCountByLayer.get(layer)! <= capacityWithAllLayers) {
          continue
        }
        const destinationLayer = candidates.find(
          (candidate) =>
            (connectionCountByLayer.get(candidate) ?? 0) + unit.length <=
            capacityWithAllLayers,
        )
        if (!destinationLayer) continue
        for (const connectionId of unit) {
          assignments.set(connectionId, destinationLayer)
        }
        connectionCountByLayer.set(
          layer,
          connectionCountByLayer.get(layer)! - unit.length,
        )
        connectionCountByLayer.set(
          destinationLayer,
          (connectionCountByLayer.get(destinationLayer) ?? 0) + unit.length,
        )
      }
    }

    if (
      !isWithinEdgeCapacity({
        validated,
        boundaryPointSpacing,
        connectionCountByLayer,
      })
    ) {
      for (
        let maxActiveLayers = initialActiveLayerCount;
        maxActiveLayers <= validated.layerNames.length;
        maxActiveLayers += 1
      ) {
        const rebalanced = rebalanceWithinLayerLimit({
          initialAssignments,
          validated,
          referenceOrder,
          boundaryPointSpacing,
          maxActiveLayers,
        })
        if (rebalanced) {
          for (const [connectionId, layer] of rebalanced) {
            assignments.set(connectionId, layer)
          }
          break
        }
      }
    }
  }

  const layerByConnection = Object.fromEntries(
    referenceOrder.map((connectionId) => [
      connectionId,
      assignments.get(connectionId)!,
    ]),
  )
  const layerNames = [...new Set(Object.values(layerByConnection))].sort(
    (first, second) => first.localeCompare(second),
  )
  return { layerByConnection, layerNames }
}
