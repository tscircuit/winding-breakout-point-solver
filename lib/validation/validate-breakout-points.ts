import type { ValidatedRegion } from "../input/validate-winding-breakout-input"
import type { BreakoutPoint } from "../types"

type EndpointKey = string
type ConnectionId = string
type RegionLayerKey = string

export const validateBreakoutPoints = ({
  points,
  connectionIds,
  regions,
  atomicGroups,
}: {
  points: readonly BreakoutPoint[]
  connectionIds: readonly string[]
  regions: readonly ValidatedRegion[]
  atomicGroups: readonly (readonly [string, string])[]
}): boolean => {
  const regionIds = regions.map((region) => region.id)
  const regionById = new Map(regions.map((region) => [region.id, region]))
  const endpointCounts = new Map<EndpointKey, number>()
  const layerByConnection = new Map<ConnectionId, string>()
  const axesByRegionLayer = new Map<RegionLayerKey, number[]>()
  let connectionLayersAreValid = true
  let geometryIsValid = true
  for (const point of points) {
    const key = JSON.stringify([point.regionId, point.connectionId])
    endpointCounts.set(key, (endpointCounts.get(key) ?? 0) + 1)
    const previousLayer = layerByConnection.get(point.connectionId)
    if (previousLayer !== undefined && previousLayer !== point.layer) {
      connectionLayersAreValid = false
    }
    layerByConnection.set(point.connectionId, point.layer)
    const region = regionById.get(point.regionId)
    const vertical = region?.edge === "left" || region?.edge === "right"
    const edgeAxis = !region
      ? Number.NaN
      : region.edge === "left"
        ? region.bounds.minX
        : region.edge === "right"
          ? region.bounds.maxX
          : region.edge === "bottom"
            ? region.bounds.minY
            : region.bounds.maxY
    const alongAxis = vertical ? point.y : point.x
    const regionLayerKey = JSON.stringify([point.regionId, point.layer])
    const existingAxes = axesByRegionLayer.get(regionLayerKey) ?? []
    if (
      !region ||
      !(
        point.x >= region.bounds.minX - 1e-9 &&
        point.x <= region.bounds.maxX + 1e-9 &&
        point.y >= region.bounds.minY - 1e-9 &&
        point.y <= region.bounds.maxY + 1e-9 &&
        Math.abs((vertical ? point.x : point.y) - edgeAxis) <= 1e-9
      ) ||
      existingAxes.some((axis) => Math.abs(axis - alongAxis) <= 1e-9)
    ) {
      geometryIsValid = false
    }
    existingAxes.push(alongAxis)
    axesByRegionLayer.set(regionLayerKey, existingAxes)
  }
  const expected = regionIds.flatMap((regionId) =>
    connectionIds.map((connectionId) =>
      JSON.stringify([regionId, connectionId]),
    ),
  )
  const endpointsAreValid =
    endpointCounts.size === expected.length &&
    expected.every((endpoint) => endpointCounts.get(endpoint) === 1)
  const atomicGroupsAreValid = atomicGroups.every((group) => {
    const layer = layerByConnection.get(group[0] ?? "")
    if (!layer) return false
    if (
      group.some(
        (connectionId) => layerByConnection.get(connectionId) !== layer,
      )
    ) {
      return false
    }
    return regions.every((region) => {
      const layerPoints = points.filter(
        (point) => point.regionId === region.id && point.layer === layer,
      )
      const vertical = region.edge === "left" || region.edge === "right"
      const orderedConnectionIds = [...layerPoints]
        .sort((first, second) =>
          vertical ? first.y - second.y : first.x - second.x,
        )
        .map((point) => point.connectionId)
      const firstIndex = orderedConnectionIds.indexOf(group[0] ?? "")
      const secondIndex = orderedConnectionIds.indexOf(group[1] ?? "")
      return (
        firstIndex !== -1 &&
        secondIndex !== -1 &&
        Math.abs(firstIndex - secondIndex) === 1
      )
    })
  })
  return (
    geometryIsValid &&
    endpointsAreValid &&
    connectionLayersAreValid &&
    atomicGroupsAreValid
  )
}
