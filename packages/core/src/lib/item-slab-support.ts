import type { SlabNode } from '../schema'
import { getSlabSlopePlane, sampleSlabSlopePlane } from '../systems/slab/slab-slope'
import { pointInPolygon, SUPPORT_ELEVATION_EPSILON } from '../systems/slab/slab-support'
import { itemOverlapsPolygon } from './item-polygon-overlap'
import { planFootprintCorners } from './plan-footprint'
import { intersection } from './polygon-boolean'

type Footprint = {
  position: [number, number, number]
  dimensions: [number, number, number]
  rotation: [number, number, number]
}

export function slabSupportsItemFootprint(
  slab: SlabNode,
  footprint: Footprint,
  renderedPolygon: [number, number][],
): boolean {
  const { position, dimensions, rotation } = footprint
  return (
    slab.polygon.length >= 3 &&
    itemOverlapsPolygon(position, dimensions, rotation, renderedPolygon, 0.01) &&
    !(slab.holes ?? []).some(
      (hole) => hole.length >= 3 && pointInPolygon(position[0], position[2], hole),
    )
  )
}

/**
 * Lowest walking-surface elevation of `slab` across the solid contact region
 * (item plan footprint intersected with the slab's outer polygon minus holes).
 * Unsupported overhanging corners or vertices over holes are excluded.
 */
export function getSlabMinElevationForFootprint(
  slab: SlabNode,
  footprint: Footprint,
  renderedPolygon?: [number, number][],
): number {
  const plane = getSlabSlopePlane(slab)
  const [px, , pz] = footprint.position
  const originElevation = sampleSlabSlopePlane(plane, px, pz)
  if (!plane.sloped) return originElevation
  const outer = renderedPolygon && renderedPolygon.length >= 3 ? renderedPolygon : slab.polygon
  if (outer.length < 3) return originElevation
  const corners = planFootprintCorners(
    footprint.position,
    footprint.dimensions,
    footprint.rotation[1],
  )
  const solidSlab = {
    outer,
    holes: (slab.holes ?? []).filter((hole) => hole.length >= 3),
  }
  const contact = intersection(corners, solidSlab)
  let minElevation = Number.POSITIVE_INFINITY
  for (const poly of contact) {
    for (const [vx, vz] of poly.outer) {
      const elev = sampleSlabSlopePlane(plane, vx, vz)
      if (elev < minElevation) minElevation = elev
    }
  }
  return Number.isFinite(minElevation) ? minElevation : originElevation
}

/** Rendered polygon of `slab` (with wall/sibling expansion), or `slab.polygon` if none. */
export type SlabPolygonResolver = (slab: SlabNode) => [number, number][]

export type SlabSupportOptions = {
  preferredSlabId?: string | null
  /** Pointer-hit elevation cap: skip slabs strictly above this height + epsilon. */
  maxElevation?: number | null
}

export function selectSlabSupportForItem(
  slabs: readonly SlabNode[],
  footprint: Footprint,
  getPolygon: SlabPolygonResolver,
  options?: SlabSupportOptions,
): SlabNode | undefined {
  const preferredSlabId = options?.preferredSlabId
  const maxElevation = options?.maxElevation
  const [px, , pz] = footprint.position

  const eligible = (slab: SlabNode, renderedPolygon: [number, number][]): boolean => {
    if (!slabSupportsItemFootprint(slab, footprint, renderedPolygon)) return false
    if (
      maxElevation != null &&
      getSlabMinElevationForFootprint(slab, footprint, renderedPolygon) >
        maxElevation + SUPPORT_ELEVATION_EPSILON
    ) {
      return false
    }
    return true
  }

  if (preferredSlabId) {
    const preferred = slabs.find((slab) => slab.id === preferredSlabId)
    if (preferred && eligible(preferred, getPolygon(preferred))) {
      return preferred
    }
  }

  let best: SlabNode | undefined
  let bestElevation = Number.NEGATIVE_INFINITY
  for (const slab of slabs) {
    const renderedPolygon = getPolygon(slab)
    if (!eligible(slab, renderedPolygon)) continue
    const plane = getSlabSlopePlane(slab)
    const elevation = sampleSlabSlopePlane(plane, px, pz)
    if (elevation > bestElevation) {
      bestElevation = elevation
      best = slab
    }
  }
  return best
}
