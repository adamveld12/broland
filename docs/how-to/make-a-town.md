# Make a town

This page shows how to draw a village with yards and fields round it, then change it, how to fill a wider area with [farmland](#draw-farmland), and how to draw an [old town](#draw-an-old-town). All settings are in [Editor](../reference/editor.md) and [Towns](../reference/towns.md).

![Houses in fenced and hedged yards along dirt tracks, with a church by the main road](../images/town-village.webp)
*A village in the savanna.*

## Get into position

1. Open the app and fly over land that is not too steep. Move with `W`, `A`, `S`, `D`, go up with `Space` and down with `C`, and change speed with the mouse wheel. See [Navigation](../reference/navigation.md).
2. Rise to a few hundred metres and look down.
3. Press `V`, or click **Edit world (V)**. The panel **World editor** opens. Drag on empty ground to turn the view.

## Draw the village

1. Open the **Structures** tab.
2. Set **Kind** to **Village**, then press `T`. **Tool** changes to **Town**.
3. Click at least three points around the land of the village, several hundred metres across. Take in the fields too, not only the place for the houses.
4. Click the first point again, or press `Enter`, or double-click at the last point. `Backspace` removes the last point and `Esc` cancels.

The outline is selected and the panel reads **Growing…**. Then the streets, houses, yards and fields appear, and the panel tells how many buildings stand.

## Choose what grows

1. With the town selected, choose **Village**, **Shore** or **Hill** under **Preset**. See [Presets](../reference/towns.md#presets).
2. Change single settings below it: **Houses**, **Closeness**, **Farms**, the two pulls, **Steepest ground** and **Middle**. **Trees kept** says how many trees stay between the buildings.
3. Click **New seed** for another village from the same settings. To get one back, type its number into **Seed**.
4. Open **Buildings** for storeys, roofs, walls and colours.

With nothing selected, the fields set what the next town is made with.

## Set yards, fields and borders

1. **Yards** is the share of the houses with a yard.
2. **Fields** is the share of the free land in the outline that is farmed.
3. **Borders** is **None**, **Fences**, **Hedges** or **Both**.

Look from a few hundred metres up to see the patchwork.

## Draw farmland

Farmland is fields and pastures with hedges and fences, and may have lone farms, dirt tracks and woods. It has no village. One outline can be about 3 km across.

![A straw-coloured field with a hedge beside a wood of round savanna trees, and farms further off](../images/town-farmland-low.webp)
*Farmland from 60 m up, with a wood left between the fields.*

1. In the **Structures** tab, press `Esc`, then click empty ground so that nothing is selected.
2. Set **Kind** to **Farmland**.
3. Press `T` and draw the outline as for a village. To put fields round a village, draw the outline round the whole village: its houses, yards and fields are left as they are. Or draw it alone, away from any town.
4. Choose **Mixed**, **Pasture** or **Crops** under **Preset**.

Then change single settings:

- **Field size** is the usual side of a field. **Farmed** is the share of the land outside the woods that is farmed, **Pasture** the share of those fields that are pasture, and **Steepest ground** the steepest that is farmed.
- **Borders** is what grows or stands along the fields, and **Bordered sides** how many sides have it.
- **Farms** adds lone farms: **Farms per km²** says how many, **Near roads** how strongly roads draw them.
- **Tracks** joins a share of the farms (**Farms with a track**) to the nearest road or track.
- **Woods** leaves patches as they grow: **Share** of the outline and usual **Size**.

The panel tells how many fields and farms were made.

For flying a bush plane at 50 to 500 m, start from **Mixed**: fields of about 90 m, 0.85 farmed, **Both** borders on 0.6 of the sides, about 3 farms to the square kilometre with tracks, and woods on 0.15 of the area at about 200 m.

## Draw an old town

An old town is tight rows of houses with steep roofs on narrow cobbled streets, round a square with a church.

1. In the **Structures** tab, press `Esc`, then click empty ground so that nothing is selected.
2. Set **Kind** to **Old town**.
3. Press `T` and draw the outline, 200 m to 1 km across. Take in some room round the town for fields.
4. Choose **Timber** (framed houses), **Plaster** (taller, in many colours) or **Stone** (grey roofs, lower) under **Preset**.

Then change single settings:

- **Block size** is the usual width of a block, and **Disorder** how irregular they are.
- **Square** adds the paved square, the church and the inns.
- **Gates** is the number of main streets that lead in. At 0 they follow your roads.
- **House width** is the usual width of a front. **Filled in the middle** and **Filled at the edge** say how many places get a house.
- **Gardens** is the share of houses with a garden behind, **Fields** the share of the land round the town that is farmed, and **Borders** what runs along them.
- **Steepest ground** is the steepest to build on. Steeper blocks are left out. On a slope the houses of a row step down. Raise it for a hill town.

**A town of 1 km** fits in one outline; the most is 1.3 km across. If the panel says there are too many streets, ask for larger blocks or draw it smaller.

**A road through it.** Draw the road first, or add it later. Main streets lead to it, houses front it, and a block it crosses is cut in two. The square keeps off it.

**Walls change the plan.** In an old town, another choice of **Walls** under **Buildings** makes the streets and houses anew, and discards changes made to the streets by hand. Colours, roof pitch and storey height do not.

## Change the outline

1. Press `Esc` for Select, then click the outline.
2. Drag its points and handles. Only the outline moves while you drag; the village is made again after you let go.
3. Double-click the outline to add a point. `Delete` removes the selected point.

## Edit a street by hand

The streets are ordinary roads.

1. Open the **Roads** tab, press `Esc` for Select and click a street.
2. Drag its points, or change its surface and lanes. See [Draw roads and rivers](draw-roads-and-rivers.md).

A change to the layout of that town makes the streets again and discards what you did to them. When you select the town, the panel warns of this. A layout change is one to the outline, the seed, the storeys or a setting of the kind, and in an old town to **Walls**. The other rows under **Buildings** and **Trees kept** leave the streets alone.

## Delete and undo

1. In the **Structures** tab, select the town.
2. Click **Delete town**, or press `Shift+Delete`. Its streets go too, and the roads they had cut are mended.

Undo with `Ctrl+Z` or `⌘Z`. One step takes back a whole making of the town, streets and all.

## If the town does not fit

| The panel says | Do this |
|---|---|
| This town has more streets than the ground here can hold. Draw it smaller, or ask for fewer houses. | As it says. Roads and rivers already there take room too. |
| The outline is all water. | Draw it on land. |
| The ground here is too steep or too wet to build on. | Raise **Steepest ground**, or draw on flatter, drier land. |
| No house found room here. Try a larger outline or steeper ground. | As it says, or raise **Steepest ground**. |
| The outline is too small for a town. | Make a village at least 40 m across, an old town 100 m. |
| The outline crosses itself. | Drag the points until it does not. |
| The outline is too large for a village. | Draw it smaller. |
| The outline holds fewer than three blocks. Try a larger outline or smaller cells. | Draw it larger, or lower **Block size**. |
| The outline is too large: keep it within 1.3 km across. | Draw the old town smaller. |
| This town has more streets than the ground here can hold. Draw it smaller, or ask for larger blocks. | As it says, or raise **Block size**. |
| This area has more tracks than the ground here can hold. Draw it smaller, or ask for fewer farms. | As it says, or switch **Tracks** off. |

Fewer buildings than **Houses** asks for is not an error: there was room for no more.

## Keep your work

The world is saved in the browser. To keep a copy, see [Save and share a world](save-and-share-a-world.md).

## Notes

- A road you drew through the outline is used as the village's first road. See [Roads a town cuts](../reference/towns.md#roads-a-town-cuts).
- Buildings, fences and hedges stop a vehicle only in a game that asks for them, as the [backcountry game](https://broland-docs.surge.sh/examples/backcountry/) does. See [structure collision](../reference/simulator-api.md#structure-collision).
