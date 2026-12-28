# Make a town

This page shows how to draw a village with yards and fields round it, then change it, and how to fill a wider area with [farmland](#draw-farmland). All settings are in [Editor](../reference/editor.md) and [Towns](../reference/towns.md).

![Houses in fenced and hedged yards along dirt tracks, with a church by the main road](../images/town-village.webp)
*A village in the savanna.*

## Get into position

1. Open the app and fly over land that is not too steep. Move with `W`, `A`, `S`, `D`, go up with `Space` and down with `C`, and change speed with the mouse wheel. See [Navigation](../reference/navigation.md).
2. Rise to a few hundred metres and look down.
3. Press `V`, or click **Edit world (V)**. The panel **World editor** opens. Drag on empty ground to turn the view.

## Draw the village

1. Open the **Towns** tab.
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

1. In the **Towns** tab, press `Esc`, then click empty ground so that nothing is selected.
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

## Change the outline

1. Press `Esc` for Select, then click the outline.
2. Drag its points and handles. Only the outline moves while you drag; the village is made again after you let go.
3. Double-click the outline to add a point. `Delete` removes the selected point.

## Edit a street by hand

The streets are ordinary roads.

1. Open the **Roads** tab, press `Esc` for Select and click a street.
2. Drag its points, or change its surface and lanes. See [Draw roads and rivers](draw-roads-and-rivers.md).

A change to the layout of that town makes the streets again and discards what you did to them. When you select the town, the panel warns of this. A layout change is one to the outline, the seed, the storeys or any setting from **Houses** to **Borders**, except **Trees kept**. The other rows under **Buildings** and **Trees kept** leave the streets alone.

## Delete and undo

1. In the **Towns** tab, select the town.
2. Click **Delete town**, or press `Shift+Delete`. Its streets go too, and the roads they had cut are mended.

Undo with `Ctrl+Z` or `⌘Z`. One step takes back a whole making of the town, streets and all.

## If the town does not fit

| The panel says | Do this |
|---|---|
| This town has more streets than the ground here can hold. Draw it smaller, or ask for fewer houses. | As it says. Roads and rivers already there take room too. |
| The outline is all water. | Draw it on land. |
| The ground here is too steep or too wet to build on. | Raise **Steepest ground**, or draw on flatter, drier land. |
| No house found room here. Try a larger outline or steeper ground. | As it says, or raise **Steepest ground**. |
| The outline is too small for a town. | Make it at least 40 m across. |
| The outline crosses itself. | Drag the points until it does not. |
| The outline is too large for a village. | Draw it smaller. |
| This area has more tracks than the ground here can hold. Draw it smaller, or ask for fewer farms. | As it says, or switch **Tracks** off. |

Fewer buildings than **Houses** asks for is not an error: there was room for no more.

## Keep your work

The world is saved in the browser. To keep a copy, see [Save and share a world](save-and-share-a-world.md).

## Notes

- A road you drew through the outline is used as the village's first road. See [Roads a town cuts](../reference/towns.md#roads-a-town-cuts).
- Vehicles go through buildings, fences and hedges.
