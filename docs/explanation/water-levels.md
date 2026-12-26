# Water levels

The sea is at 0 m everywhere. Rivers and lakes each need their own level, and the levels have to agree with each other and with the ground. This page says why that is hard and what the engine does about it. Facts and formulas are in [rivers and lakes](../reference/rivers-and-lakes.md).

## Three rules that pull against each other

- A lake is level.
- A river only falls.
- Water stays near the ground: neither on a dam above the land nor at the bottom of an implausible trench.

The terrain was not made for this. A spline follows the ground only roughly, and the ground under it goes up and down. Taking the lowest ground seen so far makes a river fall, but one dip then pulls down the whole course below it. So the ground is first averaged along the curve, limited where it stands above a dip or beside lower land, and then run through a running minimum. The result is a level that a bed can be cut to.

A river that crosses a lake must be level from shore to shore. If it arrives lower than the lake, it cannot climb, so the lake comes down to it. If the lake stands above the land where the river leaves, the lake comes down to the land, so it needs no dam. If the river arrives higher, the river cuts down before the shore. Lowering a lake changes other rivers that pass through it, so the solver puts them back in its queue and repeats until nothing moves.

## Tributaries meet at the edge of the channel, not at the node

In the network, two rivers meet at a point, the node. On the ground they are wide. A tributary enters the main river's water tens of metres before its centre line reaches the node. If only the node had a shared level, the tributary would still stand higher or lower than the main river where their surfaces first overlap, and the step would be visible.

So one river is chosen as the main one at each node, the widest, and the others follow its surface for as long as they run inside its channel. To them it acts like a lake shore. A distributary does the same in the other direction: it keeps the main surface until it has left the channel. The main river must also give way in one case: if a narrow arm arrives lower than the main river can offer, water cannot rise from it, so the main river comes down where they share a channel.

Each of these rules can force a change further upstream. The extra cut is spread upstream at a gentle slope, not taken as a step.

## Basins are generated on their own

The planet is too large to route water over all of it. Routing needs to know what is downhill of each point, which in nature can depend on land hundreds of kilometres away. The engine instead divides each cube face into basins of about 50 km and keeps all water inside its basin. Rivers end in the sea or in a hollow, and lakes are pushed back from the borders.

This makes a basin a function of the seed and its address. It can be generated in a worker in any order, thrown away and made again identically. It also means levels never have to be agreed across a border, because nothing crosses one. The price is that there are no great rivers, and a border can shape where water goes.

Painted ground and hand edits can connect basins. Those are solved as a group, starting again from the unpainted state, so that the result depends on the ground and not on the order in which things loaded or were painted.

## Why river surfaces are not joined at mouths and forks

Each river curve and each lake has its own surface mesh. Where they meet, the meshes overlap. They are not cut and stitched into one.

![Two arms of a river meeting](../images/river-fork.webp)
*A fork is drawn as overlapping surfaces at one level.*

Stitching would mean computing the union of two or more curved, sloping strips and lake polygons, and doing it again whenever any of them loads, is edited, or is rebuilt at another level of detail. Separate meshes can be built one per feature, a few per frame, and replaced one at a time.

Overlap is made invisible instead:

- The solver gives overlapping water the same level.
- Each mesh samples its neighbours, takes the deepest depth, and comes down to lower water under it.
- A depth pass leaves one surface per pixel.
- A river becomes still inside a lake, and all water uses the same wave strength and still pattern, so two surfaces at one place look alike.

This follows the same paper as the flow (Yu et al. 2009), which also draws meshes built from the channel boundaries. The velocity field is different: it is computed from the whole connected network, so the current runs through a junction without a break even though the surfaces are separate.

## What remains imperfect

- Levels are exact only where the rules apply. Arms that cross in other ways, or hand-drawn loops, can end with small steps. A loop is stopped after a limit so it cannot lower itself for ever.
- Rounded ends and narrowed bends are approximations. At close range an edge or a change in wave detail can show where surfaces overlap.
- A river cannot be raised to suit a neighbour, only lowered. Constraints accumulate downhill and can leave deep cuts. Banks widen to soften them, up to a limit, past which the river runs buried.
- The height that walking and simulators read is computed from the packed features, taking the highest water at a point. The mesh lowers an overlapping surface to the lower water. The two can differ where levels differ.
- Coarse distant terrain may not hold a narrow channel, so far water is partly a tint on the ground.
